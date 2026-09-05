import { assert, describe, it } from "@memori/testkit";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import * as os from "node:os";
import * as path from "node:path";

import {
  handoffCapsuleContentHash,
  MAX_HANDOFF_CAPSULE_BYTES,
  type HandoffCapsuleV1,
} from "@memori/schema";
import { openOrCreateVault, vaultPaths } from "@memori/vault";
import {
  loadHandoffCapsules,
  loadOwnerHandoffCapsules,
  readOwnerHandoffHistory,
} from "../apps/daemon/src/handoff-files.ts";
import { MAX_HANDOFF_DIRECTORY_ENTRIES } from "../apps/daemon/src/handoff-loader-protocol.ts";

const NOW = "2026-09-05T12:00:00.000Z";
const VAULT_ID = "vault_handoff_reader_security";

interface Fixture {
  base: string;
  root: string;
}

function fixture(label: string): Fixture {
  const base = fs.mkdtempSync(
    path.join(os.tmpdir(), `memori-handoff-reader-${label}-`),
  );
  const root = path.join(base, "vault with spaces Ω");
  openOrCreateVault(root, VAULT_ID);
  return { base, root };
}

function capsule(
  id: string,
  version: number,
  marker: string,
): HandoffCapsuleV1 {
  const payload: Omit<HandoffCapsuleV1, "contentHash"> = {
    schemaVersion: 1,
    id,
    version,
    projectId: "project_handoff_security",
    title: `${marker} title`,
    sourceAssistantId: "assistant_source",
    targetAssistantId: "assistant_target",
    goal: `${marker} goal`,
    currentState: `${marker} current`,
    completed: [`${marker} completed`],
    decisions: [{ decision: `${marker} decision`, memoryIds: [] }],
    openTasks: [{ text: `${marker} task`, status: "todo" }],
    blockers: [],
    constraints: [],
    failedApproaches: [],
    relevantFiles: [],
    nextRecommendedAction: `${marker} next`,
    memoryIds: [],
    tokenBudget: 100,
    status: "approved",
    createdAt: NOW,
    updatedAt: NOW,
  };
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
  fs.writeFileSync(
    path.join(vaultPaths(root).historyHandoffs, name),
    JSON.stringify(value),
    { encoding: "utf8", mode: 0o600 },
  );
}

function inventory(directory: string): string {
  const walk = (target: string): unknown[] =>
    fs
      .readdirSync(target, { withFileTypes: true })
      .sort((left, right) => (left.name < right.name ? -1 : 1))
      .map((entry) => {
        const child = path.join(target, entry.name);
        return entry.isDirectory()
          ? [entry.name, walk(child)]
          : [entry.name, fs.readFileSync(child).toString("base64")];
      });
  return JSON.stringify(walk(directory));
}

function assertDeepFrozen(value: unknown): void {
  if (value === null || typeof value !== "object") return;
  assert.ok(Object.isFrozen(value), "snapshot object must be frozen");
  for (const child of Object.values(value)) assertDeepFrozen(child);
}

describe("handoff file owner-reader security", () => {
  it("keeps assistant peer omission while strict owner current fails malformed JSON candidates", () => {
    const f = fixture("current-compatibility");
    try {
      const valid = capsule("handoff_valid_peer", 1, "VISIBLE_PEER");
      writeCurrent(f.root, valid);
      fs.writeFileSync(
        path.join(vaultPaths(f.root).handoffs, "handoff_invalid_peer.json"),
        '{"schemaVersion":1,"private":"SECRET_BAD_BODY"}',
        "utf8",
      );
      assert.eq(loadHandoffCapsules(f.root), [valid]);
      assert.eq(loadOwnerHandoffCapsules(f.root), { available: false });

      fs.rmSync(
        path.join(vaultPaths(f.root).handoffs, "handoff_invalid_peer.json"),
      );
      fs.writeFileSync(
        path.join(vaultPaths(f.root).handoffs, "bad!.json"),
        "SECRET_BAD_NAME",
        "utf8",
      );
      assert.eq(loadHandoffCapsules(f.root), [valid]);
      assert.eq(loadOwnerHandoffCapsules(f.root), { available: false });

      fs.rmSync(path.join(vaultPaths(f.root).handoffs, "bad!.json"));
      fs.writeFileSync(
        path.join(vaultPaths(f.root).handoffs, "unrelated.txt"),
        "SECRET_UNRELATED",
        "utf8",
      );
      const before = inventory(f.root);
      const strict = loadOwnerHandoffCapsules(f.root);
      assert.eq(strict, { available: true, capsules: [valid] });
      assertDeepFrozen(strict);
      assert.eq(
        inventory(f.root),
        before,
        "owner current read mutated storage",
      );
    } finally {
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });

  it("returns an arbitrary retained baseline in descending order and excludes an identical precommit archive", () => {
    const f = fixture("history-order");
    try {
      const id = "handoff_retained_history";
      const v99 = capsule(id, 99, "VERSION_99");
      const v100 = capsule(id, 100, "VERSION_100");
      const current = capsule(id, 101, "VERSION_101");
      writeHistory(f.root, v100);
      writeHistory(f.root, v99);
      writeHistory(f.root, current);
      writeCurrent(f.root, current);
      const before = inventory(f.root);

      const result = readOwnerHandoffHistory(f.root, id);
      assert.eq(result, {
        available: true,
        current,
        versions: [current, v100, v99],
        earliestRetainedVersion: 99,
        continuity: "contiguous_from_earliest_retained",
      });
      assertDeepFrozen(result);
      assert.eq(inventory(f.root), before, "history read mutated storage");
    } finally {
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });

  it("treats either absent legacy history level as empty without creating it", () => {
    for (const missing of ["handoffs", "history"] as const) {
      const f = fixture(`absent-${missing}`);
      try {
        const current = capsule(
          `handoff_current_500_${missing}`,
          500,
          `CURRENT_500_${missing}`,
        );
        writeCurrent(f.root, current);
        const target =
          missing === "handoffs"
            ? vaultPaths(f.root).historyHandoffs
            : path.dirname(vaultPaths(f.root).historyHandoffs);
        fs.rmSync(target, { recursive: true });
        const before = inventory(f.root);
        assert.eq(readOwnerHandoffHistory(f.root, current.id), {
          available: true,
          current,
          versions: [current],
          earliestRetainedVersion: 500,
          continuity: "contiguous_from_earliest_retained",
        });
        assert.ok(!fs.existsSync(target), `${missing} was created by a read`);
        assert.eq(inventory(f.root), before);
      } finally {
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    }
  });

  it("returns a truthful absent ID and rejects noncanonical requested IDs without filesystem effects", () => {
    const f = fixture("absent-id");
    try {
      const before = inventory(f.root);
      assert.eq(readOwnerHandoffHistory(f.root, "handoff_absent_id"), {
        available: true,
        current: null,
        versions: [],
        earliestRetainedVersion: null,
        continuity: "contiguous_from_earliest_retained",
      });
      for (const invalid of ["../escape", "owner", "tmp_capsule", "bad.id"])
        assert.eq(readOwnerHandoffHistory(f.root, invalid), {
          available: false,
        });
      for (const invalid of [null, 7, { id: "handoff_absent_id" }])
        assert.eq(
          readOwnerHandoffHistory(f.root, invalid as unknown as string),
          { available: false },
        );
      assert.eq(inventory(f.root), before);
    } finally {
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });

  it("fails the complete history source for orphan, conflict, newer, gap, or unrelated corrupt history", () => {
    for (const mode of [
      "orphan",
      "same-version-conflict",
      "newer",
      "gap",
      "unrelated-corrupt",
    ] as const) {
      const f = fixture(`invalid-${mode}`);
      try {
        const id = "handoff_history_target";
        const current = capsule(id, 5, "CURRENT_5");
        if (mode !== "orphan") writeCurrent(f.root, current);
        if (mode === "orphan") writeHistory(f.root, capsule(id, 4, "ORPHAN_4"));
        if (mode === "same-version-conflict")
          writeHistory(f.root, capsule(id, 5, "CONFLICT_5"));
        if (mode === "newer") writeHistory(f.root, capsule(id, 6, "NEWER_6"));
        if (mode === "gap") {
          writeHistory(f.root, capsule(id, 2, "GAP_2"));
          writeHistory(f.root, capsule(id, 4, "GAP_4"));
        }
        if (mode === "unrelated-corrupt")
          fs.writeFileSync(
            path.join(
              vaultPaths(f.root).historyHandoffs,
              "handoff_other.v1.json",
            ),
            '{"private":"SECRET_UNRELATED_HISTORY"}',
            "utf8",
          );
        const before = inventory(f.root);
        assert.eq(readOwnerHandoffHistory(f.root, id), { available: false });
        assert.eq(inventory(f.root), before);
      } finally {
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    }
  });

  it("binds canonical history filenames and supports a current maximum-safe version", () => {
    const maximum = fixture("maximum-version");
    try {
      const current = capsule(
        "handoff_maximum_version",
        Number.MAX_SAFE_INTEGER,
        "MAXIMUM_VERSION",
      );
      writeCurrent(maximum.root, current);
      assert.eq(readOwnerHandoffHistory(maximum.root, current.id), {
        available: true,
        current,
        versions: [current],
        earliestRetainedVersion: Number.MAX_SAFE_INTEGER,
        continuity: "contiguous_from_earliest_retained",
      });
    } finally {
      fs.rmSync(maximum.base, { recursive: true, force: true });
    }

    for (const [name, value] of [
      ["handoff_filename.v01.json", capsule("handoff_filename", 1, "LEADING")],
      ["handoff_filename.v2.json", capsule("handoff_filename", 1, "MISMATCH")],
      ["bad!.v1.json", capsule("handoff_filename", 1, "BAD_ID")],
      [
        "handoff_filename.v9007199254740992.json",
        capsule("handoff_filename", 1, "UNSAFE"),
      ],
    ] as const) {
      const f = fixture("filename-binding");
      try {
        const current = capsule("handoff_filename", 2, "CURRENT_2");
        writeCurrent(f.root, current);
        writeHistory(f.root, value, name);
        assert.eq(readOwnerHandoffHistory(f.root, current.id), {
          available: false,
        });
      } finally {
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    }
  });

  it("distinguishes proven absence from symlinked or missing current storage", () => {
    const f = fixture("untrusted-directories");
    try {
      const current = capsule("handoff_untrusted_directory", 1, "CURRENT");
      writeCurrent(f.root, current);
      const history = vaultPaths(f.root).historyHandoffs;
      fs.rmSync(history, { recursive: true });
      fs.symlinkSync(vaultPaths(f.root).handoffs, history, "dir");
      assert.eq(readOwnerHandoffHistory(f.root, current.id), {
        available: false,
      });

      fs.rmSync(history);
      fs.rmSync(vaultPaths(f.root).handoffs, { recursive: true });
      assert.eq(loadOwnerHandoffCapsules(f.root), { available: false });
      assert.eq(readOwnerHandoffHistory(f.root, current.id), {
        available: false,
      });
    } finally {
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });

  it("fails strict current on invalid UTF-8, hash, symlink, and per-file cap while assistant mode omits each peer", () => {
    for (const mode of ["utf8", "hash", "symlink", "oversize"] as const) {
      const f = fixture(`strict-leaf-${mode}`);
      try {
        const directory = vaultPaths(f.root).handoffs;
        const name = path.join(directory, `handoff_hostile_${mode}.json`);
        if (mode === "utf8") fs.writeFileSync(name, Buffer.from([0xff, 0xfe]));
        if (mode === "hash") {
          const invalid = capsule("handoff_hostile_hash", 1, "BAD_HASH");
          fs.writeFileSync(
            name,
            JSON.stringify({ ...invalid, contentHash: "0".repeat(64) }),
          );
        }
        if (mode === "symlink") {
          const target = path.join(f.base, "outside.json");
          fs.writeFileSync(
            target,
            JSON.stringify(capsule("handoff_hostile_symlink", 1, "OUTSIDE")),
          );
          fs.symlinkSync(target, name);
        }
        if (mode === "oversize") {
          fs.writeFileSync(name, "x");
          fs.truncateSync(name, MAX_HANDOFF_CAPSULE_BYTES + 1);
        }
        assert.eq(loadHandoffCapsules(f.root), []);
        assert.eq(loadOwnerHandoffCapsules(f.root), { available: false });
      } finally {
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    }
  });

  it("rejects duplicate, reordered, and extra-key owner worker output in the parent", () => {
    const f = fixture("owner-protocol");
    const mutableChildProcess = createRequire(import.meta.url)(
      "node:child_process",
    ) as { spawnSync: typeof spawnSync };
    const originalSpawn = mutableChildProcess.spawnSync;
    let mutation:
      | "duplicate"
      | "reverse"
      | "extra"
      | "stamp-dev"
      | "stamp-ino"
      | "stamp-size"
      | "stamp-mtimeNs"
      | "stamp-ctimeNs"
      | "size-zero"
      | "size-over-cap"
      | "missing-stamp"
      | undefined;
    let injections = 0;
    try {
      writeCurrent(f.root, capsule("handoff_protocol_alpha", 1, "ALPHA"));
      writeCurrent(f.root, capsule("handoff_protocol_beta", 1, "BETA"));
      mutableChildProcess.spawnSync = ((
        ...args: Parameters<typeof spawnSync>
      ): ReturnType<typeof spawnSync> => {
        const result = originalSpawn(...args);
        const workerArgs = args[1];
        if (
          mutation === undefined ||
          !Array.isArray(workerArgs) ||
          workerArgs.at(-1) !== "owner-current" ||
          !Buffer.isBuffer(result.stdout)
        )
          return result;
        const body = JSON.parse(result.stdout.toString("utf8")) as {
          capsules: unknown[];
          files: {
            dev: string;
            ino: string;
            size: string;
            mtimeNs: string;
            ctimeNs: string;
          }[];
          extra?: string;
        };
        if (mutation === "duplicate")
          body.capsules = [body.capsules[0], body.capsules[0]];
        if (mutation === "reverse") body.capsules.reverse();
        if (mutation === "extra") body.extra = "SECRET_PROTOCOL_FIELD";
        if (mutation?.startsWith("stamp-")) {
          const field = mutation.slice("stamp-".length) as
            "dev" | "ino" | "size" | "mtimeNs" | "ctimeNs";
          body.files[0]![field] = `0${body.files[0]![field]}`;
        }
        if (mutation === "size-zero") body.files[0]!.size = "0";
        if (mutation === "size-over-cap")
          body.files[0]!.size = String(MAX_HANDOFF_CAPSULE_BYTES + 1);
        if (mutation === "missing-stamp") body.files.pop();
        injections += 1;
        return {
          ...result,
          stdout: Buffer.from(JSON.stringify(body), "utf8"),
        } as ReturnType<typeof spawnSync>;
      }) as typeof spawnSync;
      syncBuiltinESMExports();

      for (mutation of [
        "duplicate",
        "reverse",
        "extra",
        "stamp-dev",
        "stamp-ino",
        "stamp-size",
        "stamp-mtimeNs",
        "stamp-ctimeNs",
        "size-zero",
        "size-over-cap",
        "missing-stamp",
      ] as const)
        assert.eq(
          loadOwnerHandoffCapsules(f.root),
          { available: false },
          `owner protocol accepted ${mutation}`,
        );
      assert.eq(
        injections,
        11,
        "all owner protocol mutations must be injected",
      );
    } finally {
      mutableChildProcess.spawnSync = originalSpawn;
      syncBuiltinESMExports();
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });

  it("applies the directory entry cap to history even when excess entries are unrelated", () => {
    const f = fixture("history-entry-cap");
    try {
      const current = capsule("handoff_history_entry_cap", 1, "CURRENT");
      writeCurrent(f.root, current);
      for (let index = 0; index <= MAX_HANDOFF_DIRECTORY_ENTRIES; index += 1)
        fs.writeFileSync(
          path.join(
            vaultPaths(f.root).historyHandoffs,
            `unrelated-${String(index).padStart(4, "0")}.txt`,
          ),
          "",
        );
      assert.eq(readOwnerHandoffHistory(f.root, current.id), {
        available: false,
      });
    } finally {
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });

  it("bounds absent-history parent inventory before accepting an empty source", () => {
    const f = fixture("absent-history-cap");
    try {
      const current = capsule("handoff_absent_history_cap", 1, "CURRENT");
      writeCurrent(f.root, current);
      fs.rmSync(path.dirname(vaultPaths(f.root).historyHandoffs), {
        recursive: true,
      });
      for (let index = 0; index <= MAX_HANDOFF_DIRECTORY_ENTRIES; index += 1)
        fs.writeFileSync(
          path.join(f.root, `unrelated-${String(index).padStart(4, "0")}.txt`),
          "",
        );
      assert.eq(readOwnerHandoffHistory(f.root, current.id), {
        available: false,
      });
    } finally {
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });

  it("rejects a byte-identical current inode replacement between the two current scans", () => {
    const f = fixture("current-inode-change");
    const mutableFs = createRequire(import.meta.url)("node:fs") as {
      lstatSync: typeof fs.lstatSync;
    };
    const originalLstat = mutableFs.lstatSync;
    let replaced = false;
    try {
      const current = capsule("handoff_current_inode", 1, "CURRENT_INODE");
      writeCurrent(f.root, current);
      mutableFs.lstatSync = ((...args: Parameters<typeof fs.lstatSync>) => {
        if (
          !replaced &&
          path.resolve(String(args[0])) ===
            path.resolve(vaultPaths(f.root).historyHandoffs)
        ) {
          const target = path.join(
            vaultPaths(f.root).handoffs,
            `${current.id}.json`,
          );
          const replacement = path.join(
            vaultPaths(f.root).handoffs,
            ".replacement.tmp",
          );
          fs.writeFileSync(replacement, fs.readFileSync(target), {
            mode: 0o600,
          });
          fs.renameSync(replacement, target);
          replaced = true;
        }
        return originalLstat(...args);
      }) as typeof fs.lstatSync;
      syncBuiltinESMExports();

      assert.eq(readOwnerHandoffHistory(f.root, current.id), {
        available: false,
      });
      assert.ok(replaced, "inode race was not injected");
      assert.eq(loadHandoffCapsules(f.root), [current]);
    } finally {
      mutableFs.lstatSync = originalLstat;
      syncBuiltinESMExports();
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });

  it("rejects a byte-identical same-inode rewrite between the two current scans", () => {
    const f = fixture("current-same-inode-change");
    const mutableFs = createRequire(import.meta.url)("node:fs") as {
      lstatSync: typeof fs.lstatSync;
    };
    const originalLstat = mutableFs.lstatSync;
    let rewritten = false;
    let sameInode = false;
    let changedTimes = false;
    try {
      const current = capsule("handoff_current_rewrite", 1, "CURRENT_REWRITE");
      writeCurrent(f.root, current);
      const target = path.join(
        vaultPaths(f.root).handoffs,
        `${current.id}.json`,
      );
      assert.eq(loadOwnerHandoffCapsules(f.root), {
        available: true,
        capsules: [current],
      });
      const originalIdentity = fs.statSync(target, { bigint: true });
      mutableFs.lstatSync = ((...args: Parameters<typeof fs.lstatSync>) => {
        if (
          !rewritten &&
          path.resolve(String(args[0])) ===
            path.resolve(vaultPaths(f.root).historyHandoffs)
        ) {
          const bytes = fs.readFileSync(target);
          fs.writeFileSync(target, bytes);
          fs.utimesSync(target, new Date(1_000), new Date(2_000));
          const changed = fs.statSync(target, { bigint: true });
          sameInode = changed.ino === originalIdentity.ino;
          changedTimes =
            changed.mtimeNs !== originalIdentity.mtimeNs ||
            changed.ctimeNs !== originalIdentity.ctimeNs;
          rewritten = true;
        }
        return originalLstat(...args);
      }) as typeof fs.lstatSync;
      syncBuiltinESMExports();

      assert.eq(readOwnerHandoffHistory(f.root, current.id), {
        available: false,
      });
      assert.ok(rewritten, "same-inode rewrite was not injected");
      assert.ok(sameInode, "rewrite unexpectedly replaced the inode");
      assert.ok(changedTimes, "rewrite did not change observable times");
    } finally {
      mutableFs.lstatSync = originalLstat;
      syncBuiltinESMExports();
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });

  it("rejects a history ancestor swapped after the current scan even when the replacement is empty", () => {
    const f = fixture("history-ancestor-swap");
    const mutableFs = createRequire(import.meta.url)("node:fs") as {
      lstatSync: typeof fs.lstatSync;
    };
    const originalLstat = mutableFs.lstatSync;
    const history = path.dirname(vaultPaths(f.root).historyHandoffs);
    const held = path.join(f.base, "held-history");
    const alternate = path.join(f.base, "alternate-history");
    let swapped = false;
    try {
      const current = capsule("handoff_history_ancestor", 1, "CURRENT");
      writeCurrent(f.root, current);
      fs.mkdirSync(path.join(alternate, "handoffs"), { recursive: true });
      mutableFs.lstatSync = ((...args: Parameters<typeof fs.lstatSync>) => {
        if (
          !swapped &&
          path.resolve(String(args[0])) === path.resolve(history)
        ) {
          fs.renameSync(history, held);
          fs.renameSync(alternate, history);
          swapped = true;
        }
        return originalLstat(...args);
      }) as typeof fs.lstatSync;
      syncBuiltinESMExports();

      assert.eq(readOwnerHandoffHistory(f.root, current.id), {
        available: false,
      });
      assert.ok(swapped, "history ancestor swap was not injected");
    } finally {
      mutableFs.lstatSync = originalLstat;
      syncBuiltinESMExports();
      if (swapped) {
        fs.rmSync(history, { recursive: true, force: true });
        fs.renameSync(held, history);
      }
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });

  it("rejects replacement of the current directory even when every capsule file is the same hardlink", () => {
    const f = fixture("current-directory-swap");
    const mutableFs = createRequire(import.meta.url)("node:fs") as {
      lstatSync: typeof fs.lstatSync;
    };
    const originalLstat = mutableFs.lstatSync;
    const currentDirectory = vaultPaths(f.root).handoffs;
    const held = path.join(f.base, "held-current");
    const alternate = path.join(f.base, "alternate-current");
    let swapped = false;
    try {
      const current = capsule("handoff_current_directory", 1, "CURRENT");
      writeCurrent(f.root, current);
      fs.mkdirSync(alternate);
      fs.linkSync(
        path.join(currentDirectory, `${current.id}.json`),
        path.join(alternate, `${current.id}.json`),
      );
      mutableFs.lstatSync = ((...args: Parameters<typeof fs.lstatSync>) => {
        if (
          !swapped &&
          path.resolve(String(args[0])) ===
            path.resolve(vaultPaths(f.root).historyHandoffs)
        ) {
          fs.renameSync(currentDirectory, held);
          fs.renameSync(alternate, currentDirectory);
          swapped = true;
        }
        return originalLstat(...args);
      }) as typeof fs.lstatSync;
      syncBuiltinESMExports();

      assert.eq(readOwnerHandoffHistory(f.root, current.id), {
        available: false,
      });
      assert.ok(swapped, "current directory swap was not injected");
    } finally {
      mutableFs.lstatSync = originalLstat;
      syncBuiltinESMExports();
      if (swapped) {
        fs.rmSync(currentDirectory, { recursive: true, force: true });
        fs.renameSync(held, currentDirectory);
      }
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });
});
