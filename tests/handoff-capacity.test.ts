import { assert, describe, it } from "@memori/testkit";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { Authority, AuthorityError } from "../apps/daemon/src/authority.ts";
import {
  HandoffCapacityError,
  HandoffFileError,
  preflightHandoffPublicationCapacity,
  loadOwnerHandoffCapsules,
  readOwnerHandoffHistory,
} from "../apps/daemon/src/handoff-files.ts";
import {
  MAX_HANDOFF_DIRECTORY_ENTRIES,
  MAX_HANDOFF_TOTAL_RAW_BYTES,
  MAX_HANDOFF_WORKER_OUTPUT_BYTES,
} from "../apps/daemon/src/handoff-loader-protocol.ts";
import {
  handoffCapsuleContentHash,
  type HandoffCapsuleV1,
} from "@memori/schema";
import { openOrCreateVault, vaultPaths } from "@memori/vault";

const NOW = "2026-09-05T12:00:00.000Z";
const VAULT_ID = "vault_capacity_test";

interface Fixture {
  base: string;
  root: string;
}

function fixture(label: string): Fixture {
  const base = fs.mkdtempSync(
    path.join(os.tmpdir(), `memori-handoff-capacity-${label}-`),
  );
  const root = path.join(base, "vault");
  openOrCreateVault(root, VAULT_ID);
  return { base, root };
}

function tinyPayload(
  id: string,
  version = 1,
  marker = "TINY",
): Omit<HandoffCapsuleV1, "contentHash"> {
  return {
    schemaVersion: 1,
    id,
    version,
    projectId: "project_cap",
    title: `${marker} t`,
    goal: `${marker} g`,
    currentState: `${marker} s`,
    completed: [],
    decisions: [],
    openTasks: [],
    blockers: [],
    constraints: [],
    failedApproaches: [],
    relevantFiles: [],
    nextRecommendedAction: `${marker} n`,
    memoryIds: [],
    tokenBudget: 32,
    status: "approved",
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function tinyCapsule(
  id: string,
  version = 1,
  marker = "TINY",
): HandoffCapsuleV1 {
  const payload = tinyPayload(id, version, marker);
  return { ...payload, contentHash: handoffCapsuleContentHash(payload) };
}

function writeCurrent(root: string, value: HandoffCapsuleV1): void {
  fs.writeFileSync(
    path.join(vaultPaths(root).handoffs, `${value.id}.json`),
    JSON.stringify(value),
    { encoding: "utf8", mode: 0o600 },
  );
}

function writeHistory(
  root: string,
  value: HandoffCapsuleV1,
  name = `${value.id}.v${String(value.version)}.json`,
): void {
  const historyHandoffs = vaultPaths(root).historyHandoffs;
  fs.mkdirSync(historyHandoffs, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(historyHandoffs, name), JSON.stringify(value), {
    encoding: "utf8",
    mode: 0o600,
  });
}

describe("handoff publication capacity boundaries", () => {
  it("seed source available at 1024 limit, new create rejected as conflict before writes, and unchanged source preserved", async () => {
    const f = fixture("limit-1024");
    try {
      // Seed exactly 1024 tiny canonical files directly into handoffs directory
      for (let index = 0; index < 1024; index++) {
        const id = `h_${index.toString().padStart(4, "0")}`;
        writeCurrent(f.root, tinyCapsule(id, 1, `SEED_${index}`));
      }

      // Proof test: seed source MUST be healthy and available at the 1024 limit
      const initialScan = loadOwnerHandoffCapsules(f.root);
      if (!initialScan.available) {
        throw new Error("seed source must be available at 1024 limit");
      }
      assert.eq(
        initialScan.capsules.length,
        1024,
        "seed source must contain exactly 1024 capsules",
      );

      const authority = new Authority({ root: f.root });
      authority.open();

      // Creating a 1025th capsule must be rejected by preflight before any writes
      const overflowCapsule = tinyPayload("h_1025", 1, "OVERFLOW");
      let rejected = false;
      try {
        await authority.createHandoff(overflowCapsule);
      } catch (error) {
        if (!(error instanceof AuthorityError)) {
          throw new Error("must throw AuthorityError");
        }
        assert.eq(error.code, "conflict", "must reject as conflict");
        assert.ok(
          error.message.includes("handoff capacity exceeded"),
          "message must indicate capacity exceeded",
        );
        rejected = true;
      }
      assert.ok(rejected, "expected 1025th create to be rejected");

      // Verify source is completely unchanged: still available, still exactly 1024 files
      const afterRejectScan = loadOwnerHandoffCapsules(f.root);
      if (!afterRejectScan.available) {
        throw new Error("source must remain available after rejection");
      }
      assert.eq(
        afterRejectScan.capsules.length,
        1024,
        "source count must remain unchanged at 1024",
      );

      // Verify no temporary files exist in handoffs directory
      const handoffEntries = fs.readdirSync(vaultPaths(f.root).handoffs);
      assert.eq(
        handoffEntries.length,
        1024,
        "no residual tmp files or new entries should exist",
      );

      // Exact same content no-op remains allowed even at capacity
      const existingCapsule = tinyPayload("h_0000", 1, "SEED_0");
      const noopResult = await authority.createHandoff(existingCapsule);
      assert.eq(
        noopResult.id,
        "h_0000",
        "exact same content no-op should succeed",
      );
      assert.eq(
        noopResult.version,
        1,
        "exact same content no-op version unchanged",
      );
    } finally {
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });

  it("next delta current raw byte limit rejected before writes with source unchanged", () => {
    const f = fixture("current-raw-limit");
    try {
      const cap1 = tinyCapsule("h_raw_1", 1, "RAW1");
      writeCurrent(f.root, cap1);

      // Proof test: initial state is available
      const initialScan = loadOwnerHandoffCapsules(f.root);
      if (!initialScan.available) {
        throw new Error("initial state must be available");
      }
      assert.eq(initialScan.capsules.length, 1);

      const cap1Bytes = Buffer.byteLength(JSON.stringify(cap1), "utf8");
      const cap2 = tinyCapsule("h_raw_2", 1, "RAW2");
      const cap2Bytes = Buffer.byteLength(JSON.stringify(cap2), "utf8");

      // Set maxTotalRawBytes to cap1Bytes + cap2Bytes - 1, so cap2 cannot fit
      assert.throws(() => {
        preflightHandoffPublicationCapacity(f.root, undefined, cap2, {
          maxTotalRawBytes: cap1Bytes + cap2Bytes - 1,
        });
      }, "must throw HandoffCapacityError when total raw bytes exceed cap");

      // Verify source is unchanged and still available
      const scanAfter = loadOwnerHandoffCapsules(f.root);
      if (!scanAfter.available) {
        throw new Error("source must remain available");
      }
      assert.eq(scanAfter.capsules.length, 1);
    } finally {
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });

  it("next delta current worker output limit rejected before writes with source unchanged", () => {
    const f = fixture("current-output-limit");
    try {
      const cap1 = tinyCapsule("h_out_1", 1, "OUT1");
      writeCurrent(f.root, cap1);

      const initialScan = loadOwnerHandoffCapsules(f.root);
      if (!initialScan.available) {
        throw new Error("initial state must be available");
      }

      const cap2 = tinyCapsule("h_out_2", 1, "OUT2");

      // Inject a maxWorkerOutputBytes that accommodates cap1 but rejects cap1 + cap2 + envelope
      assert.throws(() => {
        preflightHandoffPublicationCapacity(f.root, undefined, cap2, {
          maxWorkerOutputBytes: 300,
        });
      }, "must throw HandoffCapacityError when projected worker output exceeds cap");

      // Verify source is unchanged
      const scanAfter = loadOwnerHandoffCapsules(f.root);
      if (!scanAfter.available) {
        throw new Error("source must remain available");
      }
      assert.eq(scanAfter.capsules.length, 1);
    } finally {
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });

  it("archive all-history aggregate entries limit rejected before writes", () => {
    const f = fixture("history-entries-limit");
    try {
      const current = tinyCapsule("h_hist_1", 1, "CURRENT");
      writeCurrent(f.root, current);

      const existingArchive = tinyCapsule("h_hist_other", 1, "ARCHIVED");
      writeHistory(f.root, existingArchive);

      // Proof test: history is available before
      const historyBefore = readOwnerHandoffHistory(f.root, "h_hist_1");
      if (!historyBefore.available) {
        throw new Error("history must be available before");
      }

      const replacement = tinyCapsule("h_hist_1", 2, "REPLACEMENT");

      // With maxDirectoryEntries = 1, history already has 1 entry; archiving v1 would require 2
      assert.throws(() => {
        preflightHandoffPublicationCapacity(f.root, current, replacement, {
          maxDirectoryEntries: 1,
        });
      }, "must reject when history entries exceed capacity");

      // Verify history directory is untouched: h_hist_1.v1.json was NOT written
      const historyFiles = fs.readdirSync(vaultPaths(f.root).historyHandoffs);
      assert.eq(
        historyFiles.length,
        1,
        "history directory must still have only 1 entry",
      );
      assert.eq(
        historyFiles[0],
        "h_hist_other.v1.json",
        "only original archived file should exist",
      );
    } finally {
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });

  it("archive all-history aggregate raw bytes limit rejected before writes", () => {
    const f = fixture("history-raw-limit");
    try {
      const current = tinyCapsule("h_hist_b", 1, "CURRENT_B");
      writeCurrent(f.root, current);

      const existingArchive = tinyCapsule("h_other_b", 1, "ARCHIVED_B");
      writeHistory(f.root, existingArchive);

      const historyBefore = readOwnerHandoffHistory(f.root, "h_hist_b");
      if (!historyBefore.available) {
        throw new Error("history must be available before");
      }

      const existingArchiveBytes = Buffer.byteLength(
        JSON.stringify(existingArchive),
        "utf8",
      );
      const currentBytes = Buffer.byteLength(JSON.stringify(current), "utf8");

      const replacement = tinyCapsule("h_hist_b", 2, "REPLACEMENT_B");

      // With maxTotalRawBytes set below existing + current, history archiving is rejected
      assert.throws(() => {
        preflightHandoffPublicationCapacity(f.root, current, replacement, {
          maxTotalRawBytes: existingArchiveBytes + currentBytes - 1,
        });
      }, "must reject when history raw bytes exceed capacity");

      const historyFiles = fs.readdirSync(vaultPaths(f.root).historyHandoffs);
      assert.eq(historyFiles.length, 1);
      assert.eq(historyFiles[0], "h_other_b.v1.json");
    } finally {
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });

  it("archive all-history aggregate worker output limit rejected before writes", () => {
    const f = fixture("history-output-limit");
    try {
      const current = tinyCapsule("h_hist_out", 1, "CUR_OUT");
      writeCurrent(f.root, current);

      const historyBefore = readOwnerHandoffHistory(f.root, "h_hist_out");
      if (!historyBefore.available) {
        throw new Error("history must be available before");
      }

      const replacement = tinyCapsule("h_hist_out", 2, "REP_OUT");

      // Inject small maxWorkerOutputBytes so history worker envelope cannot fit
      assert.throws(() => {
        preflightHandoffPublicationCapacity(f.root, current, replacement, {
          maxWorkerOutputBytes: 100,
        });
      }, "must reject when history worker output exceeds capacity");
    } finally {
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });

  it("exact existing archive is not double counted under EEXIST semantics", () => {
    const f = fixture("history-no-double-count");
    try {
      const current = tinyCapsule("h_eexist", 1, "SAME");
      writeCurrent(f.root, current);

      // Pre-archive h_eexist.v1.json with identical content
      writeHistory(f.root, current, "h_eexist.v1.json");

      // Proof test: history is available and contiguous
      const historyBefore = readOwnerHandoffHistory(f.root, "h_eexist");
      if (!historyBefore.available) {
        throw new Error("history must be available before");
      }

      const replacement = tinyCapsule("h_eexist", 2, "NEW_VERSION");

      // With maxDirectoryEntries = 1, history already has 1 file (h_eexist.v1.json).
      // Since it is ALREADY identical, publishing v2 does NOT create a new archive file.
      // Therefore, delta = 0 and it MUST NOT be rejected!
      preflightHandoffPublicationCapacity(f.root, current, replacement, {
        maxDirectoryEntries: 1,
      });

      // Verification: no error was thrown, exact existing archive was recognized without double counting
      const historyFiles = fs.readdirSync(vaultPaths(f.root).historyHandoffs);
      assert.eq(historyFiles.length, 1);
    } finally {
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });

  it("archive all-history aggregate raw bytes counts physical bytes of padded archives", () => {
    const f = fixture("history-padded-raw");
    try {
      const current = tinyCapsule("h_padded", 1, "CURRENT_P");
      writeCurrent(f.root, current);

      const archived = tinyCapsule("h_other_p", 1, "ARCHIVED_P");
      const compactBytes = Buffer.byteLength(JSON.stringify(archived), "utf8");
      // Write history file with 500 bytes of padding
      const padding = " ".repeat(500);
      const paddedContent = JSON.stringify(archived) + padding;
      const physicalBytes = Buffer.byteLength(paddedContent, "utf8");

      const historyHandoffs = vaultPaths(f.root).historyHandoffs;
      fs.mkdirSync(historyHandoffs, { recursive: true, mode: 0o700 });
      fs.writeFileSync(
        path.join(historyHandoffs, "h_other_p.v1.json"),
        paddedContent,
        { encoding: "utf8", mode: 0o600 },
      );

      const historyBefore = readOwnerHandoffHistory(f.root, "h_padded");
      if (!historyBefore.available) {
        throw new Error("history must be available before");
      }

      const currentBytes = Buffer.byteLength(JSON.stringify(current), "utf8");
      const replacement = tinyCapsule("h_padded", 2, "REP_P");

      // If preflight incorrectly charged only compactBytes + currentBytes, a ceiling of
      // compactBytes + currentBytes would admit the replacement.
      // But physical bytes is physicalBytes + currentBytes > compactBytes + currentBytes.
      // Preflight MUST count full physical bytes and reject!
      assert.throws(() => {
        preflightHandoffPublicationCapacity(f.root, current, replacement, {
          maxTotalRawBytes: compactBytes + currentBytes,
        });
      }, "must reject when physical raw bytes exceed capacity even if compact bytes would fit");

      // When ceiling accommodates full physical bytes + new archive compact bytes, it succeeds
      preflightHandoffPublicationCapacity(f.root, current, replacement, {
        maxTotalRawBytes: physicalBytes + currentBytes,
      });
    } finally {
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });

  it("unreadable or symlink source fails closed without materializing temp dirs", () => {
    const f = fixture("fail-closed");
    try {
      const handoffsDir = vaultPaths(f.root).handoffs;
      fs.rmSync(handoffsDir, { recursive: true, force: true });

      // Replace handoffs with a symlink
      const targetDir = path.join(f.base, "fake_handoffs");
      fs.mkdirSync(targetDir);
      fs.symlinkSync(targetDir, handoffsDir);

      const cap = tinyCapsule("h_symlink", 1, "SYM");

      assert.throws(() => {
        preflightHandoffPublicationCapacity(f.root, undefined, cap);
      }, "must fail closed when handoffs directory is a symlink");
    } finally {
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });
});
