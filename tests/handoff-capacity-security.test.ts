import { assert, describe, it } from "@memori/testkit";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { Authority, AuthorityError } from "../apps/daemon/src/authority.ts";
import {
  loadOwnerHandoffCapsules,
  readOwnerHandoffHistory,
} from "../apps/daemon/src/handoff-files.ts";
import {
  MAX_HANDOFF_CAPSULE_BYTES,
  handoffCapsuleContentHash,
  type HandoffCapsuleV1,
} from "@memori/schema";
import { MAX_HANDOFF_TOTAL_RAW_BYTES } from "../apps/daemon/src/handoff-loader-protocol.ts";
import { openOrCreateVault, vaultPaths } from "@memori/vault";

const NOW = "2026-09-05T12:00:00.000Z";

function capsule(
  id: string,
  version: number,
  marker: string,
): HandoffCapsuleV1 {
  const payload: Omit<HandoffCapsuleV1, "contentHash"> = {
    schemaVersion: 1,
    id,
    version,
    projectId: "project_capacity_security",
    title: `${marker} title`,
    goal: `${marker} goal`,
    currentState: `${marker} state`,
    completed: [],
    decisions: [],
    openTasks: [],
    blockers: [],
    constraints: [],
    failedApproaches: [],
    relevantFiles: [],
    nextRecommendedAction: `${marker} next`,
    memoryIds: [],
    tokenBudget: 32,
    status: "approved",
    createdAt: NOW,
    updatedAt: NOW,
  };
  return { ...payload, contentHash: handoffCapsuleContentHash(payload) };
}

function treeSnapshot(directory: string): readonly [string, string][] {
  return fs
    .readdirSync(directory)
    .sort()
    .map((name) => [name, fs.readFileSync(path.join(directory, name), "utf8")]);
}

describe("handoff capacity security", () => {
  it("refuses a replacement whose compact archive crosses padded history raw capacity before writing", async () => {
    const base = fs.mkdtempSync(
      path.join(os.tmpdir(), "memori-handoff-capacity-security-"),
    );
    const root = path.join(base, "vault");
    try {
      openOrCreateVault(root, "vault_handoff_capacity_security");
      const paths = vaultPaths(root);
      const current = capsule("handoff_capacity_target", 1, "CURRENT");
      fs.writeFileSync(
        path.join(paths.handoffs, `${current.id}.json`),
        JSON.stringify(current),
        "utf8",
      );

      const archiveBytes = Buffer.byteLength(JSON.stringify(current), "utf8");
      const desiredHistoryBytes =
        MAX_HANDOFF_TOTAL_RAW_BYTES - archiveBytes + 1;
      const archiveCount = Math.ceil(
        desiredHistoryBytes / MAX_HANDOFF_CAPSULE_BYTES,
      );
      let remaining = desiredHistoryBytes;
      fs.mkdirSync(paths.historyHandoffs, { recursive: true, mode: 0o700 });
      for (let index = 0; index < archiveCount; index += 1) {
        const archived = capsule(
          `handoff_capacity_pad_${String(index).padStart(2, "0")}`,
          1,
          `PAD_${index}`,
        );
        const serialized = JSON.stringify(archived);
        const physicalBytes = Math.min(MAX_HANDOFF_CAPSULE_BYTES, remaining);
        assert.ok(
          Buffer.byteLength(serialized, "utf8") <= physicalBytes,
          "each padded archive must remain within the per-file reader cap",
        );
        fs.writeFileSync(
          path.join(
            paths.historyHandoffs,
            `${archived.id}.v${String(archived.version)}.json`,
          ),
          serialized +
            " ".repeat(physicalBytes - Buffer.byteLength(serialized, "utf8")),
          "utf8",
        );
        remaining -= physicalBytes;
      }
      assert.eq(remaining, 0, "history padding must hit the exact boundary");

      const sourceBefore = loadOwnerHandoffCapsules(root);
      const historyBefore = readOwnerHandoffHistory(root, current.id);
      assert.ok(
        sourceBefore.available,
        "current source must be readable before mutation",
      );
      assert.ok(
        historyBefore.available,
        "padded history must be readable before mutation",
      );

      const currentBefore = treeSnapshot(paths.handoffs);
      const archivesBefore = treeSnapshot(paths.historyHandoffs);
      const authority = new Authority({ root });
      authority.open();
      const replacement = capsule(current.id, 2, "REPLACEMENT");
      const { contentHash: _contentHash, ...replacementInput } = replacement;

      let thrown: unknown;
      try {
        await authority.createHandoff(replacementInput);
      } catch (error) {
        thrown = error;
      }
      assert.ok(
        thrown instanceof AuthorityError,
        "capacity must reject before writer mutation",
      );
      assert.eq((thrown as AuthorityError).code, "conflict");
      assert.ok(
        String(thrown).includes("handoff capacity exceeded"),
        "capacity rejection must identify the admission failure",
      );

      assert.eq(treeSnapshot(paths.handoffs), currentBefore);
      assert.eq(treeSnapshot(paths.historyHandoffs), archivesBefore);
      assert.ok(loadOwnerHandoffCapsules(root).available);
      assert.ok(readOwnerHandoffHistory(root, current.id).available);
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });
});
