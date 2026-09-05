import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { describe, it, assert } from "@memori/testkit";
import {
  BackupStorageError,
  createLocalBackup,
  inspectLocalBackup,
  openOrCreateVault,
  readLocalBackupSnapshot,
  recordBody,
  vaultPaths,
  type LocalBackupSnapshotV1,
} from "@memori/vault";
import {
  contentHashOf,
  type AssistantPolicyV1,
  type MemoryRecordV1,
} from "@memori/schema";
import { isoNow, makeMemory, makePolicy } from "./helpers.ts";

const VAULT_ID = "vault_local_backup_snapshot";
const MEBI = 1024 * 1024;

interface Fixture {
  base: string;
  root: string;
}

function record(id: string): MemoryRecordV1 {
  const value = makeMemory({
    vaultId: VAULT_ID,
    title: `Local snapshot ${id}`,
    canonicalText: `strict local snapshot marker ${id}`,
  });
  value.id = id;
  value.contentHash = contentHashOf(value);
  return value;
}

function policy(assistantId: string): AssistantPolicyV1 {
  return makePolicy({
    assistantId,
    policyId: `policy_${assistantId}`,
    displayName: `Snapshot ${assistantId}`,
  });
}

function fixture(prefix = "memori-local-backup-snapshot-"): Fixture {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const root = path.join(base, "vault with spaces Ω");
  const manifest = openOrCreateVault(root, VAULT_ID);
  manifest.indexRevision = 7;
  manifest.updatedAt = isoNow();
  fs.writeFileSync(
    path.join(root, "manifest.json"),
    JSON.stringify(manifest, null, 2),
    "utf8",
  );
  const value = record("mem_active");
  fs.writeFileSync(
    path.join(vaultPaths(root).memories, `${value.id}.md`),
    `---\nid: ${value.id}\n---\n${recordBody(value)}\n`,
    "utf8",
  );
  const assistantPolicy = policy("assistant_alpha");
  fs.writeFileSync(
    path.join(
      vaultPaths(root).assistants,
      `${assistantPolicy.assistantId}.policy.json`,
    ),
    JSON.stringify(assistantPolicy, null, 2),
    "utf8",
  );
  return { base, root };
}

function cleanup(f: Fixture): void {
  fs.rmSync(f.base, { recursive: true, force: true });
}

function expectStorageError(
  operation: () => unknown,
  code?: string,
): BackupStorageError {
  let caught: unknown;
  try {
    operation();
  } catch (error) {
    caught = error;
  }
  if (!(caught instanceof BackupStorageError))
    throw new Error("expected BackupStorageError");
  if (code !== undefined) assert.eq(caught.code, code);
  assert.ok(!caught.message.includes("SECRET_"));
  assert.ok(!caught.message.includes(VAULT_ID));
  return caught;
}

function filenameHashOf(filename: string): string {
  return createHash("sha256").update(filename, "utf8").digest("hex");
}

// Independent recomputation of the owning module's canonical identity
// encoding: sorted keys, JSON string values, SHA256 over the UTF8 bytes.
function expectedArtifactId(filenameHash: string, fileHash: string): string {
  return createHash("sha256")
    .update(
      `{"domain":"memori-backup-activity-id/1","fileHash":${JSON.stringify(fileHash)},"filenameHash":${JSON.stringify(filenameHash)}}`,
      "utf8",
    )
    .digest("hex");
}

// A sparse regular file keeps the stat-charging surface cheap while the
// content is never read: the injected sizes must fail before any read.
function sparseBackupLeaf(f: Fixture, filename: string, size: number): void {
  const target = path.join(vaultPaths(f.root).backups, filename);
  fs.writeFileSync(target, "x", { mode: 0o600 });
  fs.truncateSync(target, size);
  fs.chmodSync(target, 0o600);
}

describe(
  "local backup snapshot reader",
  () => {
    it("returns an exact absent snapshot without creating or repairing the backup directory", () => {
      const f = fixture();
      try {
        fs.rmdirSync(vaultPaths(f.root).backups);
        const rootBefore = fs.readdirSync(f.root).sort();
        const snapshot = readLocalBackupSnapshot(f.root);
        assert.eq(snapshot, {
          schema: "memori-local-backup-snapshot/1",
          historicalComplete: false,
          coverage: {
            artifacts: "current_artifacts",
            artifactLimit: 32,
            aggregateByteLimit: 64 * MEBI,
            directory: "absent",
          },
          artifacts: [],
        });
        assert.ok(!fs.existsSync(vaultPaths(f.root).backups));
        assert.eq(fs.readdirSync(f.root).sort(), rootBefore);
      } finally {
        cleanup(f);
      }
    });

    it("returns an exact present-empty snapshot without side effects", () => {
      const f = fixture();
      try {
        const backups = vaultPaths(f.root).backups;
        const rootBefore = fs.readdirSync(f.root).sort();
        const modeBefore = fs.statSync(backups).mode & 0o7777;
        const snapshot = readLocalBackupSnapshot(f.root);
        assert.eq(snapshot.coverage.directory, "present");
        assert.eq(snapshot.artifacts, []);
        assert.eq(snapshot.coverage.artifactLimit, 32);
        assert.eq(snapshot.coverage.aggregateByteLimit, 64 * MEBI);
        assert.eq(fs.readdirSync(backups), []);
        assert.eq(fs.statSync(backups).mode & 0o7777, modeBefore);
        assert.eq(fs.readdirSync(f.root).sort(), rootBefore);
      } finally {
        cleanup(f);
      }
    });

    it("returns exact opaque artifact DTOs with distinct IDs for identical bytes under two names", () => {
      const f = fixture();
      try {
        const zeta = createLocalBackup(f.root, "zeta.mbak");
        const alpha = createLocalBackup(f.root, "alpha.mbak");
        assert.eq(
          fs
            .readFileSync(path.join(vaultPaths(f.root).backups, "zeta.mbak"))
            .toString("hex"),
          fs
            .readFileSync(path.join(vaultPaths(f.root).backups, "alpha.mbak"))
            .toString("hex"),
        );
        assert.eq(zeta.fileHash, alpha.fileHash);
        // The public single-file inspector keeps its exact prior contract.
        assert.eq(inspectLocalBackup(f.root, "alpha.mbak"), alpha);

        const backups = vaultPaths(f.root).backups;
        const listingBefore = fs.readdirSync(backups).sort();
        const bytesBefore = listingBefore.map((name) =>
          fs.readFileSync(path.join(backups, name)).toString("hex"),
        );
        const modesBefore = listingBefore.map(
          (name) => fs.statSync(path.join(backups, name)).mode & 0o7777,
        );

        const snapshot = readLocalBackupSnapshot(f.root);
        assert.eq(snapshot.coverage.directory, "present");
        assert.eq(snapshot.artifacts.length, 2);
        // Internal ordinal filename sort: alpha precedes zeta regardless of
        // publication order.
        const alphaHash = filenameHashOf("alpha.mbak");
        const zetaHash = filenameHashOf("zeta.mbak");
        assert.eq(snapshot.artifacts[0], {
          kind: "backup_artifact",
          id: expectedArtifactId(alphaHash, alpha.fileHash),
          filenameHash: alphaHash,
          fileHash: alpha.fileHash,
          vaultId: VAULT_ID,
          sourceRevision: 7,
          byteLength: alpha.byteLength,
        });
        assert.eq(snapshot.artifacts[1], {
          kind: "backup_artifact",
          id: expectedArtifactId(zetaHash, zeta.fileHash),
          filenameHash: zetaHash,
          fileHash: zeta.fileHash,
          vaultId: VAULT_ID,
          sourceRevision: 7,
          byteLength: zeta.byteLength,
        });
        assert.ok(snapshot.artifacts[0]!.id !== snapshot.artifacts[1]!.id);
        assert.ok(/^[0-9a-f]{64}$/.test(snapshot.artifacts[0]!.id));
        assert.ok(/^[0-9a-f]{64}$/.test(snapshot.artifacts[0]!.filenameHash));

        // No raw leaf name, path, or artifact content crosses the boundary.
        const serialized = JSON.stringify(snapshot);
        for (const secret of [
          "alpha",
          "zeta",
          ".mbak",
          f.root,
          f.base,
          os.tmpdir(),
          "mem_active",
          "strict local snapshot marker",
        ])
          assert.ok(!serialized.includes(secret), secret);

        // A read-only observation leaves bytes, modes and inventory unchanged.
        assert.eq(fs.readdirSync(backups).sort(), listingBefore);
        assert.eq(
          listingBefore.map((name) =>
            fs.readFileSync(path.join(backups, name)).toString("hex"),
          ),
          bytesBefore,
        );
        assert.eq(
          listingBefore.map(
            (name) => fs.statSync(path.join(backups, name)).mode & 0o7777,
          ),
          modesBefore,
        );
      } finally {
        cleanup(f);
      }
    });

    it("returns stable fresh deeply frozen results", () => {
      const f = fixture();
      try {
        createLocalBackup(f.root, "stable.mbak");
        const first: LocalBackupSnapshotV1 = readLocalBackupSnapshot(f.root);
        const second = readLocalBackupSnapshot(f.root);
        assert.eq(first, second);
        assert.ok(first !== second);
        assert.ok(first.coverage !== second.coverage);
        assert.ok(first.artifacts !== second.artifacts);
        assert.ok(first.artifacts[0] !== second.artifacts[0]);
        assert.ok(Object.isFrozen(first));
        assert.ok(Object.isFrozen(first.coverage));
        assert.ok(Object.isFrozen(first.artifacts));
        assert.ok(Object.isFrozen(first.artifacts[0]));
        assert.throws(() => {
          (first as unknown as { schema: string }).schema = "tampered";
        });
        assert.throws(() => {
          (first.artifacts[0] as unknown as { id: string }).id = "tampered";
        });
        assert.throws(() => {
          (first.coverage as unknown as { directory: string }).directory =
            "absent";
        });
      } finally {
        cleanup(f);
      }
    });

    it("rejects 33 entries and the aggregate byte budget before any artifact read", () => {
      const f = fixture();
      const mutableFs = createRequire(import.meta.url)("node:fs") as {
        readSync: typeof fs.readSync;
      };
      const originalRead = mutableFs.readSync;
      try {
        for (let index = 0; index < 33; index += 1)
          fs.writeFileSync(
            path.join(
              vaultPaths(f.root).backups,
              `bulk-${String(index).padStart(2, "0")}.mbak`,
            ),
            "x",
            { mode: 0o600 },
          );
        mutableFs.readSync = (() => {
          throw new Error("SECRET_SNAPSHOT_MUST_NOT_READ");
        }) as typeof fs.readSync;
        syncBuiltinESMExports();
        expectStorageError(
          () => readLocalBackupSnapshot(f.root),
          "entry_limit",
        );
        assert.eq(fs.readdirSync(vaultPaths(f.root).backups).length, 33);
      } finally {
        mutableFs.readSync = originalRead;
        syncBuiltinESMExports();
        cleanup(f);
      }

      const aggregate = fixture("memori-local-snapshot-aggregate-");
      const aggregateFs = createRequire(import.meta.url)("node:fs") as {
        readSync: typeof fs.readSync;
      };
      const aggregateRead = aggregateFs.readSync;
      try {
        sparseBackupLeaf(aggregate, "a-sparse.mbak", 40 * MEBI);
        sparseBackupLeaf(aggregate, "b-sparse.mbak", 40 * MEBI);
        aggregateFs.readSync = (() => {
          throw new Error("SECRET_SNAPSHOT_MUST_NOT_READ");
        }) as typeof fs.readSync;
        syncBuiltinESMExports();
        expectStorageError(
          () => readLocalBackupSnapshot(aggregate.root),
          "source_limit",
        );
        assert.eq(
          fs.statSync(
            path.join(vaultPaths(aggregate.root).backups, "a-sparse.mbak"),
          ).size,
          40 * MEBI,
        );
        assert.eq(
          fs.statSync(
            path.join(vaultPaths(aggregate.root).backups, "b-sparse.mbak"),
          ).size,
          40 * MEBI,
        );
      } finally {
        aggregateFs.readSync = aggregateRead;
        syncBuiltinESMExports();
        cleanup(aggregate);
      }

      const perFile = fixture("memori-local-snapshot-perfile-");
      const perFileFs = createRequire(import.meta.url)("node:fs") as {
        readSync: typeof fs.readSync;
      };
      const perFileRead = perFileFs.readSync;
      try {
        sparseBackupLeaf(perFile, "huge.mbak", 64 * MEBI + 1);
        perFileFs.readSync = (() => {
          throw new Error("SECRET_SNAPSHOT_MUST_NOT_READ");
        }) as typeof fs.readSync;
        syncBuiltinESMExports();
        expectStorageError(
          () => readLocalBackupSnapshot(perFile.root),
          "invalid_storage",
        );
      } finally {
        perFileFs.readSync = perFileRead;
        syncBuiltinESMExports();
        cleanup(perFile);
      }
    });

    it("rejects malformed, symlinked, hardlinked, nested, wrong-mode and unknown leaves", () => {
      const hostile: Array<{
        code: string;
        posixOnly?: boolean;
        mutate: (f: Fixture) => void;
        verify?: (f: Fixture) => void;
      }> = [
        {
          code: "invalid_backup",
          mutate: (f) =>
            fs.writeFileSync(
              path.join(vaultPaths(f.root).backups, "broken.mbak"),
              "not a canonical backup",
              { mode: 0o600 },
            ),
        },
        {
          code: "invalid_storage",
          mutate: (f) => {
            const sentinel = path.join(f.base, "outside-sentinel");
            fs.writeFileSync(sentinel, "OUTSIDE_UNCHANGED", "utf8");
            fs.symlinkSync(
              sentinel,
              path.join(vaultPaths(f.root).backups, "linked.mbak"),
            );
          },
          verify: (f) =>
            assert.eq(
              fs.readFileSync(path.join(f.base, "outside-sentinel"), "utf8"),
              "OUTSIDE_UNCHANGED",
            ),
        },
        {
          code: "invalid_storage",
          posixOnly: true,
          mutate: (f) => {
            const target = path.join(vaultPaths(f.root).backups, "hard.mbak");
            fs.writeFileSync(target, "HARDLINK_PARTNER_UNCHANGED", {
              mode: 0o600,
            });
            fs.linkSync(target, path.join(f.base, "hardlink-partner"));
          },
          verify: (f) =>
            assert.eq(
              fs.readFileSync(path.join(f.base, "hardlink-partner"), "utf8"),
              "HARDLINK_PARTNER_UNCHANGED",
            ),
        },
        {
          code: "invalid_storage",
          mutate: (f) =>
            fs.mkdirSync(path.join(vaultPaths(f.root).backups, "nested.mbak")),
        },
        {
          code: "invalid_storage",
          posixOnly: true,
          mutate: (f) => {
            const target = path.join(vaultPaths(f.root).backups, "loose.mbak");
            fs.writeFileSync(target, "x", { mode: 0o600 });
            fs.chmodSync(target, 0o644);
          },
        },
        {
          code: "invalid_path",
          mutate: (f) =>
            fs.writeFileSync(
              path.join(vaultPaths(f.root).backups, "unknown.txt"),
              "x",
              { mode: 0o600 },
            ),
        },
        {
          code: "invalid_path",
          mutate: (f) =>
            fs.writeFileSync(
              path.join(vaultPaths(f.root).backups, ".memori-backup-1-abc.tmp"),
              "x",
              { mode: 0o600 },
            ),
        },
      ];
      for (const host of hostile) {
        if (host.posixOnly && process.platform === "win32") continue;
        const f = fixture();
        try {
          host.mutate(f);
          expectStorageError(() => readLocalBackupSnapshot(f.root), host.code);
          host.verify?.(f);
        } finally {
          cleanup(f);
        }
      }
    });

    it("rejects a backup leaf owned by another user", () => {
      if (process.platform === "win32" || process.getuid === undefined) return;
      const f = fixture();
      const target = path.join(vaultPaths(f.root).backups, "foreign.mbak");
      const mutableFs = createRequire(import.meta.url)("node:fs") as {
        lstatSync: typeof fs.lstatSync;
      };
      const originalLstat = mutableFs.lstatSync;
      try {
        fs.writeFileSync(target, "x", { mode: 0o600 });
        mutableFs.lstatSync = ((
          candidate: fs.PathLike,
          options?: fs.StatOptions,
        ) => {
          const stats = originalLstat(candidate, options as never);
          if (String(candidate) !== target) return stats;
          return new Proxy(stats, {
            get(value, property, receiver) {
              if (property === "uid") return BigInt(process.getuid!() + 1);
              return Reflect.get(value, property, receiver);
            },
          });
        }) as typeof fs.lstatSync;
        syncBuiltinESMExports();
        expectStorageError(
          () => readLocalBackupSnapshot(f.root),
          "invalid_storage",
        );
      } finally {
        mutableFs.lstatSync = originalLstat;
        syncBuiltinESMExports();
        cleanup(f);
      }
    });

    it("rejects a grown or swapped artifact after stat charging before reading its bytes", () => {
      for (const mode of ["grown", "swapped"] as const) {
        const f = fixture(`memori-local-snapshot-${mode}-`);
        const mutableFs = createRequire(import.meta.url)("node:fs") as {
          lstatSync: typeof fs.lstatSync;
          readSync: typeof fs.readSync;
        };
        const originalLstat = mutableFs.lstatSync;
        const originalRead = mutableFs.readSync;
        const target = path.join(vaultPaths(f.root).backups, "single.mbak");
        createLocalBackup(f.root, "single.mbak");
        const original = fs.readFileSync(target);
        let stats = 0;
        try {
          mutableFs.lstatSync = ((
            candidate: fs.PathLike,
            options?: fs.StatOptions,
          ) => {
            if (String(candidate) === target) {
              stats += 1;
              if (stats === 2) {
                if (mode === "grown") fs.appendFileSync(target, "x", "utf8");
                else {
                  const swapped = Buffer.from(original);
                  const last = swapped.length - 1;
                  swapped[last] = swapped[last]! ^ 1;
                  fs.writeFileSync(target, swapped);
                }
              }
            }
            return originalLstat(candidate, options as never);
          }) as typeof fs.lstatSync;
          mutableFs.readSync = (() => {
            throw new Error("SECRET_SNAPSHOT_MUST_NOT_READ");
          }) as typeof fs.readSync;
          syncBuiltinESMExports();
          expectStorageError(
            () => readLocalBackupSnapshot(f.root),
            "storage_changed",
          );
          assert.ok(stats >= 2);
          mutableFs.readSync = originalRead;
          syncBuiltinESMExports();
          if (mode === "grown")
            assert.eq(fs.statSync(target).size, original.length + 1);
          else assert.ok(!fs.readFileSync(target).equals(original));
        } finally {
          mutableFs.lstatSync = originalLstat;
          mutableFs.readSync = originalRead;
          syncBuiltinESMExports();
          cleanup(f);
        }
      }
    });

    it("detects a later mutation of an already-read artifact at final revalidation", () => {
      const f = fixture();
      const mutableFs = createRequire(import.meta.url)("node:fs") as {
        lstatSync: typeof fs.lstatSync;
      };
      const originalLstat = mutableFs.lstatSync;
      const first = path.join(vaultPaths(f.root).backups, "a-first.mbak");
      const second = path.join(vaultPaths(f.root).backups, "b-second.mbak");
      createLocalBackup(f.root, "a-first.mbak");
      createLocalBackup(f.root, "b-second.mbak");
      const secondBytes = fs.readFileSync(second);
      let stats = 0;
      try {
        mutableFs.lstatSync = ((
          candidate: fs.PathLike,
          options?: fs.StatOptions,
        ) => {
          if (String(candidate) === first && ++stats === 4)
            fs.appendFileSync(first, "x", "utf8");
          return originalLstat(candidate, options as never);
        }) as typeof fs.lstatSync;
        syncBuiltinESMExports();
        expectStorageError(
          () => readLocalBackupSnapshot(f.root),
          "storage_changed",
        );
        assert.ok(stats >= 4);
        assert.ok(fs.readFileSync(second).equals(secondBytes));
      } finally {
        mutableFs.lstatSync = originalLstat;
        syncBuiltinESMExports();
        cleanup(f);
      }
    });

    it("detects a swapped inventory at final revalidation without deleting state", () => {
      const f = fixture();
      const mutableFs = createRequire(import.meta.url)("node:fs") as {
        lstatSync: typeof fs.lstatSync;
      };
      const originalLstat = mutableFs.lstatSync;
      const first = path.join(vaultPaths(f.root).backups, "a-first.mbak");
      createLocalBackup(f.root, "a-first.mbak");
      createLocalBackup(f.root, "b-second.mbak");
      const late = path.join(vaultPaths(f.root).backups, "zz-late.mbak");
      let stats = 0;
      try {
        mutableFs.lstatSync = ((
          candidate: fs.PathLike,
          options?: fs.StatOptions,
        ) => {
          if (String(candidate) === first && ++stats === 4)
            fs.writeFileSync(late, "x", { mode: 0o600 });
          return originalLstat(candidate, options as never);
        }) as typeof fs.lstatSync;
        syncBuiltinESMExports();
        expectStorageError(
          () => readLocalBackupSnapshot(f.root),
          "storage_changed",
        );
        assert.ok(stats >= 4);
        assert.ok(fs.existsSync(late));
        assert.eq(fs.readdirSync(vaultPaths(f.root).backups).sort(), [
          "a-first.mbak",
          "b-second.mbak",
          "zz-late.mbak",
        ]);
      } finally {
        mutableFs.lstatSync = originalLstat;
        syncBuiltinESMExports();
        cleanup(f);
      }
    });

    it("treats final checked close as part of snapshot success", () => {
      const f = fixture();
      const mutableFs = createRequire(import.meta.url)("node:fs") as {
        openSync: typeof fs.openSync;
        closeSync: typeof fs.closeSync;
      };
      const originalOpen = mutableFs.openSync;
      const originalClose = mutableFs.closeSync;
      const backupsPath = vaultPaths(f.root).backups;
      createLocalBackup(f.root, "close.mbak");
      let backupsDescriptor = -1;
      let injected = false;
      try {
        mutableFs.openSync = ((...args: Parameters<typeof fs.openSync>) => {
          const descriptor = originalOpen(...args);
          if (
            String(args[0]) === backupsPath &&
            typeof args[1] === "number" &&
            (args[1] & fs.constants.O_DIRECTORY) !== 0 &&
            backupsDescriptor === -1
          )
            backupsDescriptor = descriptor;
          return descriptor;
        }) as typeof fs.openSync;
        mutableFs.closeSync = ((descriptor: number): void => {
          if (!injected && descriptor === backupsDescriptor) {
            injected = true;
            throw new Error("SECRET_SNAPSHOT_CLOSE");
          }
          originalClose(descriptor);
        }) as typeof fs.closeSync;
        syncBuiltinESMExports();
        expectStorageError(
          () => readLocalBackupSnapshot(f.root),
          "close_failed",
        );
        assert.ok(injected);
        // closeCleanup's bounded retry released the held descriptor.
        assert.throws(() => {
          fs.fstatSync(backupsDescriptor);
        });
      } finally {
        mutableFs.openSync = originalOpen;
        mutableFs.closeSync = originalClose;
        syncBuiltinESMExports();
      }
      try {
        const snapshot = readLocalBackupSnapshot(f.root);
        assert.eq(snapshot.coverage.directory, "present");
        assert.eq(snapshot.artifacts.length, 1);
        assert.eq(
          snapshot.artifacts[0]!.filenameHash,
          filenameHashOf("close.mbak"),
        );
      } finally {
        cleanup(f);
      }
    });
  },
  ["integration", "security"],
);
