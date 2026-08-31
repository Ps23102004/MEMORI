import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { createHash } from "node:crypto";
import { describe, it, assert } from "@memori/testkit";
import {
  BackupRestoreError,
  backupFileHash,
  createLocalBackup,
  loadVaultBackup,
  openOrCreateVault,
  readVault,
  renderCanonicalRecordMarkdown,
  recoverIsolatedRestore,
  restoreBackupIsolated,
  serializeBackupFile,
  vaultPaths,
} from "@memori/vault";
import {
  contentHashOf,
  type AssistantPolicyV1,
  type MemoryRecordV1,
} from "@memori/schema";
import type { Tombstone } from "@memori/audit";
import { Authority } from "../apps/daemon/src/authority.ts";
import { isoNow, makeMemory, makePolicy } from "./helpers.ts";

const VAULT_ID = "vault_backup_restore";

interface Fixture {
  base: string;
  source: string;
  destinationParent: string;
  backupDirectory: string;
  backupFilename: string;
}

function record(id: string): MemoryRecordV1 {
  const value = makeMemory({
    vaultId: VAULT_ID,
    title: `Restore ${id}`,
    canonicalText: `strict isolated restore ${id}`,
  });
  value.id = id;
  value.contentHash = contentHashOf(value);
  return value;
}

function policy(): AssistantPolicyV1 {
  return makePolicy({
    assistantId: "assistant_restore",
    policyId: "policy_assistant_restore",
    displayName: "Restore assistant",
  });
}

function writeRecord(root: string, value: MemoryRecordV1): void {
  fs.writeFileSync(
    path.join(vaultPaths(root).memories, `${value.id}.md`),
    renderCanonicalRecordMarkdown(value),
    { mode: 0o600 },
  );
}

function writeJsonl(file: string, rows: readonly unknown[]): void {
  fs.writeFileSync(
    file,
    rows.map((row) => `${JSON.stringify(row)}\n`).join(""),
    { mode: 0o600 },
  );
}

function fixture(): Fixture {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "memori-restore-"));
  if (process.platform !== "win32") fs.chmodSync(base, 0o700);
  const source = path.join(base, "source vault");
  const manifest = openOrCreateVault(source, VAULT_ID);
  manifest.indexRevision = 9;
  manifest.updatedAt = isoNow();
  fs.writeFileSync(
    path.join(source, "manifest.json"),
    JSON.stringify(manifest, null, 2),
  );
  const active = record("mem_active");
  const deleted = record("mem_deleted");
  writeRecord(source, active);
  writeRecord(source, deleted);
  const assistantPolicy = policy();
  fs.writeFileSync(
    path.join(
      vaultPaths(source).assistants,
      `${assistantPolicy.assistantId}.policy.json`,
    ),
    JSON.stringify(assistantPolicy, null, 2),
    { mode: 0o600 },
  );
  const tombstones: Tombstone[] = [
    {
      schemaVersion: 1,
      id: "tomb_first",
      targetId: deleted.id,
      kind: "memory",
      reason: "restore fixture deletion",
      deletedAt: isoNow(),
    },
    {
      schemaVersion: 1,
      id: "tomb_repeat",
      targetId: deleted.id,
      kind: "memory",
      reason: "restore fixture repeated deletion",
      deletedAt: isoNow(),
    },
  ];
  writeJsonl(
    path.join(vaultPaths(source).audit, "tombstones.jsonl"),
    tombstones,
  );
  const backupFilename = "restore source.mbak";
  createLocalBackup(source, backupFilename);
  const destinationParent = path.join(base, "destinations Ω");
  fs.mkdirSync(destinationParent, { mode: 0o700 });
  return {
    base,
    source,
    destinationParent,
    backupDirectory: vaultPaths(source).backups,
    backupFilename,
  };
}

function cleanup(value: Fixture): void {
  fs.rmSync(value.base, { recursive: true, force: true });
}

function restoreStage(parent: string, destinationName: string): string {
  const digest = createHash("sha256")
    .update(destinationName)
    .digest("hex")
    .slice(0, 40);
  return path.join(parent, `.memori-restore-${digest}`);
}

function snapshotTree(root: string): string {
  const rows: string[] = [];
  const visit = (directory: string, relative: string): void => {
    for (const name of fs.readdirSync(directory).sort()) {
      const entryPath = path.join(directory, name);
      const entryRelative = relative === "" ? name : `${relative}/${name}`;
      const stats = fs.lstatSync(entryPath, { bigint: true });
      if (stats.isDirectory()) {
        rows.push(`d ${entryRelative} ${stats.dev}:${stats.ino}`);
        visit(entryPath, entryRelative);
      } else {
        const digest = createHash("sha256")
          .update(fs.readFileSync(entryPath))
          .digest("hex");
        rows.push(
          `f ${entryRelative} ${stats.dev}:${stats.ino}:${stats.nlink}:${stats.mode}:${stats.size} ${digest}`,
        );
      }
    }
  };
  visit(root, "");
  return rows.join("\n");
}

function expectRestoreError(
  operation: () => unknown,
  code?: string,
): BackupRestoreError {
  let caught: unknown;
  try {
    operation();
  } catch (error) {
    caught = error;
  }
  if (!(caught instanceof BackupRestoreError))
    throw new Error("expected BackupRestoreError");
  if (code !== undefined) assert.eq(caught.code, code);
  assert.ok(!caught.message.includes(VAULT_ID));
  return caught;
}

describe(
  "isolated backup restore transaction",
  () => {
    it("restores an absent vault with byte-identical backup authority", () => {
      const value = fixture();
      const destinationName = "restored vault Ω";
      const destination = path.join(value.destinationParent, destinationName);
      try {
        const sourceBundle = loadVaultBackup(value.source);
        const sourceBytes = Buffer.from(serializeBackupFile(sourceBundle));
        const result = restoreBackupIsolated({
          backupDirectory: value.backupDirectory,
          backupFilename: value.backupFilename,
          destinationParent: value.destinationParent,
          destinationName,
          expectedVaultId: VAULT_ID,
        });
        assert.eq(result.status, "restored");
        assert.eq(result.fileHash, backupFileHash(sourceBundle));
        const restored = loadVaultBackup(destination);
        assert.eq(
          Buffer.from(serializeBackupFile(restored)).toString("hex"),
          sourceBytes.toString("hex"),
        );
        assert.eq(restored.manifest.source, sourceBundle.manifest.source);
        assert.eq(
          restored.tombstones.map((row) => row.id),
          ["tomb_first", "tomb_repeat"],
        );
        assert.eq(fs.readdirSync(vaultPaths(destination).memories), [
          "mem_active.md",
        ]);
        assert.eq(
          fs.readFileSync(
            path.join(vaultPaths(destination).memories, "mem_active.md"),
            "utf8",
          ),
          renderCanonicalRecordMarkdown(restored.records[0]!),
        );
        assert.ok(!fs.existsSync(path.join(destination, "tokens")));
        assert.eq(fs.readdirSync(value.destinationParent).sort(), [
          destinationName,
        ]);
      } finally {
        cleanup(value);
      }
    });

    it("preserves the exact Markdown emitted by the live Authority writer", async () => {
      const base = fs.mkdtempSync(
        path.join(os.tmpdir(), "memori-restore-authority-writer-"),
      );
      if (process.platform !== "win32") fs.chmodSync(base, 0o700);
      const source = path.join(base, "source");
      const destinationName = "restored";
      const destination = path.join(base, destinationName);
      try {
        openOrCreateVault(source, VAULT_ID);
        const authority = new Authority({ root: source });
        authority.open();
        const value = record("mem_authority");
        await authority.createDurableRecord(value);
        createLocalBackup(source, "authority.mbak");
        restoreBackupIsolated({
          backupDirectory: vaultPaths(source).backups,
          backupFilename: "authority.mbak",
          destinationParent: base,
          destinationName,
          expectedVaultId: VAULT_ID,
        });
        assert.eq(
          fs.readFileSync(
            path.join(vaultPaths(destination).memories, `${value.id}.md`),
            "utf8",
          ),
          fs.readFileSync(
            path.join(vaultPaths(source).memories, `${value.id}.md`),
            "utf8",
          ),
        );
      } finally {
        fs.rmSync(base, { recursive: true, force: true });
      }
    });

    it("rejects vault mismatch and every pre-existing destination", () => {
      const value = fixture();
      try {
        expectRestoreError(
          () =>
            restoreBackupIsolated({
              backupDirectory: value.backupDirectory,
              backupFilename: value.backupFilename,
              destinationParent: value.destinationParent,
              destinationName: "wrong identity",
              expectedVaultId: "vault_other",
            }),
          "vault_mismatch",
        );
        fs.mkdirSync(path.join(value.destinationParent, "already there"));
        expectRestoreError(
          () =>
            restoreBackupIsolated({
              backupDirectory: value.backupDirectory,
              backupFilename: value.backupFilename,
              destinationParent: value.destinationParent,
              destinationName: "already there",
              expectedVaultId: VAULT_ID,
            }),
          "target_exists",
        );
      } finally {
        cleanup(value);
      }
    });

    it("rejects linked source files and insecure source directories", () => {
      const value = fixture();
      try {
        const linked = "linked.mbak";
        fs.linkSync(
          path.join(value.backupDirectory, value.backupFilename),
          path.join(value.backupDirectory, linked),
        );
        expectRestoreError(() =>
          restoreBackupIsolated({
            backupDirectory: value.backupDirectory,
            backupFilename: linked,
            destinationParent: value.destinationParent,
            destinationName: "hardlink target",
            expectedVaultId: VAULT_ID,
          }),
        );
        fs.unlinkSync(path.join(value.backupDirectory, linked));
        if (process.platform !== "win32") {
          fs.chmodSync(value.backupDirectory, 0o755);
          expectRestoreError(() =>
            restoreBackupIsolated({
              backupDirectory: value.backupDirectory,
              backupFilename: value.backupFilename,
              destinationParent: value.destinationParent,
              destinationName: "insecure source",
              expectedVaultId: VAULT_ID,
            }),
          );
        }
      } finally {
        cleanup(value);
      }
    });

    it("removes only its exact empty reservation after a parent swap", () => {
      const value = fixture();
      const destinationName = "parent swap vault";
      const displaced = path.join(value.base, "displaced destinations");
      const require = createRequire(import.meta.url);
      const mutableFs = require("node:fs") as typeof import("node:fs");
      const originalMkdir = mutableFs.mkdirSync;
      let swapped = false;
      try {
        mutableFs.mkdirSync = ((target: fs.PathLike, options?: unknown) => {
          if (
            !swapped &&
            path.basename(String(target)).startsWith(".memori-restore-")
          ) {
            swapped = true;
            fs.renameSync(value.destinationParent, displaced);
            originalMkdir(value.destinationParent, { mode: 0o700 });
          }
          return originalMkdir(
            target,
            options as fs.MakeDirectoryOptions & { recursive?: false },
          );
        }) as typeof fs.mkdirSync;
        syncBuiltinESMExports();
        expectRestoreError(() =>
          restoreBackupIsolated({
            backupDirectory: value.backupDirectory,
            backupFilename: value.backupFilename,
            destinationParent: value.destinationParent,
            destinationName,
            expectedVaultId: VAULT_ID,
          }),
        );
        assert.ok(swapped);
        assert.eq(fs.readdirSync(value.destinationParent), []);
        assert.eq(fs.readdirSync(displaced), []);
      } finally {
        mutableFs.mkdirSync = originalMkdir;
        syncBuiltinESMExports();
        cleanup(value);
      }
    });

    it("fails before writing if the private parent is replaced after mkdir", () => {
      const value = fixture();
      const destinationName = "post mkdir parent swap";
      const displaced = path.join(value.base, "post mkdir displaced");
      const replacementSentinel = path.join(
        value.destinationParent,
        "replacement-sentinel",
      );
      const require = createRequire(import.meta.url);
      const mutableFs = require("node:fs") as typeof import("node:fs");
      const originalMkdir = mutableFs.mkdirSync;
      let swapped = false;
      try {
        mutableFs.mkdirSync = ((target: fs.PathLike, options?: unknown) => {
          const result = originalMkdir(
            target,
            options as fs.MakeDirectoryOptions & { recursive?: false },
          );
          if (
            !swapped &&
            path.basename(String(target)).startsWith(".memori-restore-")
          ) {
            swapped = true;
            fs.renameSync(value.destinationParent, displaced);
            originalMkdir(value.destinationParent, { mode: 0o700 });
            fs.writeFileSync(replacementSentinel, "replacement-owned\n", {
              mode: 0o600,
            });
          }
          return result;
        }) as typeof fs.mkdirSync;
        syncBuiltinESMExports();
        expectRestoreError(() =>
          restoreBackupIsolated({
            backupDirectory: value.backupDirectory,
            backupFilename: value.backupFilename,
            destinationParent: value.destinationParent,
            destinationName,
            expectedVaultId: VAULT_ID,
          }),
        );
        assert.ok(swapped);
        assert.eq(
          fs.readFileSync(replacementSentinel, "utf8"),
          "replacement-owned\n",
        );
        const displacedEntries = fs.readdirSync(displaced);
        assert.eq(displacedEntries.length, 1);
        assert.ok(displacedEntries[0]!.startsWith(".memori-restore-"));
        assert.eq(
          fs.readdirSync(path.join(displaced, displacedEntries[0]!)),
          [],
        );
      } finally {
        mutableFs.mkdirSync = originalMkdir;
        syncBuiltinESMExports();
        cleanup(value);
      }
    });

    it("blocks normal vault opening while a durable restore is pending", () => {
      const value = fixture();
      const destinationName = "pending vault";
      const destination = path.join(value.destinationParent, destinationName);
      const require = createRequire(import.meta.url);
      const mutableFs = require("node:fs") as typeof import("node:fs");
      const originalLink = mutableFs.linkSync;
      let links = 0;
      try {
        mutableFs.linkSync = ((source: fs.PathLike, target: fs.PathLike) => {
          links++;
          if (links === 3) throw new Error("FAULT_AFTER_INTENT");
          return originalLink(source, target);
        }) as typeof fs.linkSync;
        syncBuiltinESMExports();
        expectRestoreError(() =>
          restoreBackupIsolated({
            backupDirectory: value.backupDirectory,
            backupFilename: value.backupFilename,
            destinationParent: value.destinationParent,
            destinationName,
            expectedVaultId: VAULT_ID,
          }),
        );
        assert.throws(() => {
          openOrCreateVault(destination, VAULT_ID);
        });
        assert.throws(() => {
          readVault(destination);
        });
      } finally {
        mutableFs.linkSync = originalLink;
        syncBuiltinESMExports();
      }
      try {
        fs.unlinkSync(path.join(value.backupDirectory, value.backupFilename));
        const authority = new Authority({
          root: destination,
          createIfMissing: false,
        });
        authority.open();
        assert.eq(
          recoverIsolatedRestore({
            destinationParent: value.destinationParent,
            destinationName,
            expectedVaultId: VAULT_ID,
          }),
          { status: "not_pending" },
        );
        assert.eq(loadVaultBackup(destination).manifest.vaultId, VAULT_ID);
      } finally {
        cleanup(value);
      }
    });

    it("publishes tombstones first and preserves unknown recovery state", () => {
      const value = fixture();
      const destinationName = "unknown recovery vault";
      const destination = path.join(value.destinationParent, destinationName);
      const require = createRequire(import.meta.url);
      const mutableFs = require("node:fs") as typeof import("node:fs");
      const originalLink = mutableFs.linkSync;
      let links = 0;
      try {
        mutableFs.linkSync = ((source: fs.PathLike, target: fs.PathLike) => {
          links++;
          if (links === 5) throw new Error("FAULT_AFTER_TOMBSTONES");
          return originalLink(source, target);
        }) as typeof fs.linkSync;
        syncBuiltinESMExports();
        expectRestoreError(() =>
          restoreBackupIsolated({
            backupDirectory: value.backupDirectory,
            backupFilename: value.backupFilename,
            destinationParent: value.destinationParent,
            destinationName,
            expectedVaultId: VAULT_ID,
          }),
        );
      } finally {
        mutableFs.linkSync = originalLink;
        syncBuiltinESMExports();
      }
      try {
        assert.ok(
          fs.existsSync(
            path.join(vaultPaths(destination).audit, "tombstones.jsonl"),
          ),
        );
        assert.eq(fs.readdirSync(vaultPaths(destination).memories), []);
        const sentinel = path.join(vaultPaths(destination).cache, "sentinel");
        fs.writeFileSync(sentinel, "OUTSIDE_REPLACEMENT", { mode: 0o600 });
        expectRestoreError(
          () =>
            recoverIsolatedRestore({
              destinationParent: value.destinationParent,
              destinationName,
              expectedVaultId: VAULT_ID,
            }),
          "divergent_state",
        );
        assert.eq(fs.readFileSync(sentinel, "utf8"), "OUTSIDE_REPLACEMENT");
        assert.throws(() => {
          readVault(destination);
        });
      } finally {
        cleanup(value);
      }
    });

    it("reports no pending recovery after committed cleanup", () => {
      const value = fixture();
      const destinationName = "complete vault";
      try {
        restoreBackupIsolated({
          backupDirectory: value.backupDirectory,
          backupFilename: value.backupFilename,
          destinationParent: value.destinationParent,
          destinationName,
          expectedVaultId: VAULT_ID,
        });
        assert.eq(
          recoverIsolatedRestore({
            destinationParent: value.destinationParent,
            destinationName,
            expectedVaultId: VAULT_ID,
          }),
          { status: "not_pending" },
        );
      } finally {
        cleanup(value);
      }
    });

    it("resumes an exact pending COMMIT after its publication link fails", () => {
      const value = fixture();
      const destinationName = "commit link restart vault";
      const stage = restoreStage(value.destinationParent, destinationName);
      const require = createRequire(import.meta.url);
      const mutableFs = require("node:fs") as typeof import("node:fs");
      const originalLink = mutableFs.linkSync;
      let faulted = false;
      try {
        mutableFs.linkSync = ((source: fs.PathLike, target: fs.PathLike) => {
          if (
            !faulted &&
            path.basename(String(source)) === ".commit.pending" &&
            path.basename(String(target)) === "COMMIT"
          ) {
            faulted = true;
            throw new Error("FAULT_BEFORE_COMMIT_LINK");
          }
          return originalLink(source, target);
        }) as typeof fs.linkSync;
        syncBuiltinESMExports();
        expectRestoreError(() =>
          restoreBackupIsolated({
            backupDirectory: value.backupDirectory,
            backupFilename: value.backupFilename,
            destinationParent: value.destinationParent,
            destinationName,
            expectedVaultId: VAULT_ID,
          }),
        );
        assert.ok(faulted);
        assert.ok(fs.existsSync(path.join(stage, ".commit.pending")));
        assert.ok(!fs.existsSync(path.join(stage, "COMMIT")));
      } finally {
        mutableFs.linkSync = originalLink;
        syncBuiltinESMExports();
      }
      try {
        assert.eq(
          recoverIsolatedRestore({
            destinationParent: value.destinationParent,
            destinationName,
            expectedVaultId: VAULT_ID,
          }).status,
          "recovered",
        );
        assert.eq(fs.readdirSync(value.destinationParent), [destinationName]);
      } finally {
        cleanup(value);
      }
    });

    it("fails closed on a partial pending COMMIT", () => {
      const value = fixture();
      const destinationName = "partial commit vault";
      const destination = path.join(value.destinationParent, destinationName);
      const pending = path.join(
        restoreStage(value.destinationParent, destinationName),
        ".commit.pending",
      );
      const require = createRequire(import.meta.url);
      const mutableFs = require("node:fs") as typeof import("node:fs");
      const originalLink = mutableFs.linkSync;
      let faulted = false;
      try {
        mutableFs.linkSync = ((source: fs.PathLike, target: fs.PathLike) => {
          if (
            !faulted &&
            path.basename(String(source)) === ".commit.pending" &&
            path.basename(String(target)) === "COMMIT"
          ) {
            faulted = true;
            throw new Error("FAULT_BEFORE_PARTIAL_COMMIT_LINK");
          }
          return originalLink(source, target);
        }) as typeof fs.linkSync;
        syncBuiltinESMExports();
        expectRestoreError(() =>
          restoreBackupIsolated({
            backupDirectory: value.backupDirectory,
            backupFilename: value.backupFilename,
            destinationParent: value.destinationParent,
            destinationName,
            expectedVaultId: VAULT_ID,
          }),
        );
      } finally {
        mutableFs.linkSync = originalLink;
        syncBuiltinESMExports();
      }
      try {
        fs.truncateSync(pending, 7);
        expectRestoreError(() =>
          recoverIsolatedRestore({
            destinationParent: value.destinationParent,
            destinationName,
            expectedVaultId: VAULT_ID,
          }),
        );
        assert.eq(fs.statSync(pending).size, 7);
        assert.throws(() => {
          readVault(destination);
        });
      } finally {
        cleanup(value);
      }
    });

    it("recovers when COMMIT is linked but its pending name remains", () => {
      const value = fixture();
      const destinationName = "commit unlink restart vault";
      const stage = restoreStage(value.destinationParent, destinationName);
      const require = createRequire(import.meta.url);
      const mutableFs = require("node:fs") as typeof import("node:fs");
      const originalUnlink = mutableFs.unlinkSync;
      let faulted = false;
      try {
        mutableFs.unlinkSync = ((target: fs.PathLike) => {
          if (!faulted && path.basename(String(target)) === ".commit.pending") {
            faulted = true;
            throw new Error("FAULT_AFTER_COMMIT_LINK");
          }
          return originalUnlink(target);
        }) as typeof fs.unlinkSync;
        syncBuiltinESMExports();
        expectRestoreError(() =>
          restoreBackupIsolated({
            backupDirectory: value.backupDirectory,
            backupFilename: value.backupFilename,
            destinationParent: value.destinationParent,
            destinationName,
            expectedVaultId: VAULT_ID,
          }),
        );
        assert.ok(faulted);
        assert.ok(fs.existsSync(path.join(stage, ".commit.pending")));
        assert.ok(fs.existsSync(path.join(stage, "COMMIT")));
      } finally {
        mutableFs.unlinkSync = originalUnlink;
        syncBuiltinESMExports();
      }
      try {
        assert.eq(
          recoverIsolatedRestore({
            destinationParent: value.destinationParent,
            destinationName,
            expectedVaultId: VAULT_ID,
          }).status,
          "recovered",
        );
        assert.eq(fs.readdirSync(value.destinationParent), [destinationName]);
      } finally {
        cleanup(value);
      }
    });

    it("preserves a byte-identical replacement pending COMMIT inode", () => {
      const value = fixture();
      const destinationName = "replaced pending commit vault";
      const destination = path.join(value.destinationParent, destinationName);
      const stage = restoreStage(value.destinationParent, destinationName);
      const pending = path.join(stage, ".commit.pending");
      const commit = path.join(stage, "COMMIT");
      const require = createRequire(import.meta.url);
      const mutableFs = require("node:fs") as typeof import("node:fs");
      const originalUnlink = mutableFs.unlinkSync;
      let faulted = false;
      try {
        mutableFs.unlinkSync = ((target: fs.PathLike) => {
          if (!faulted && path.basename(String(target)) === ".commit.pending") {
            faulted = true;
            throw new Error("FAULT_RETAIN_COMMIT_PAIR");
          }
          return originalUnlink(target);
        }) as typeof fs.unlinkSync;
        syncBuiltinESMExports();
        expectRestoreError(() =>
          restoreBackupIsolated({
            backupDirectory: value.backupDirectory,
            backupFilename: value.backupFilename,
            destinationParent: value.destinationParent,
            destinationName,
            expectedVaultId: VAULT_ID,
          }),
        );
      } finally {
        mutableFs.unlinkSync = originalUnlink;
        syncBuiltinESMExports();
      }
      try {
        const bytes = fs.readFileSync(commit);
        fs.unlinkSync(pending);
        fs.writeFileSync(pending, bytes, { mode: 0o600, flag: "wx" });
        assert.ok(fs.statSync(pending).ino !== fs.statSync(commit).ino);
        expectRestoreError(() =>
          recoverIsolatedRestore({
            destinationParent: value.destinationParent,
            destinationName,
            expectedVaultId: VAULT_ID,
          }),
        );
        assert.eq(fs.readFileSync(pending), bytes);
        assert.eq(fs.readFileSync(commit), bytes);
        assert.throws(() => {
          readVault(destination);
        });
      } finally {
        cleanup(value);
      }
    });

    it("does not normalize a proven intent pair before full validation", () => {
      const value = fixture();
      const destinationName = "invalid marker retained intent pair";
      const destination = path.join(value.destinationParent, destinationName);
      const stage = restoreStage(value.destinationParent, destinationName);
      const pendingIntent = path.join(stage, ".intent.pending");
      const markerSource = path.join(stage, ".destination-marker");
      const require = createRequire(import.meta.url);
      const mutableFs = require("node:fs") as typeof import("node:fs");
      const originalUnlink = mutableFs.unlinkSync;
      let faulted = false;
      try {
        mutableFs.unlinkSync = ((target: fs.PathLike) => {
          if (!faulted && path.basename(String(target)) === ".intent.pending") {
            faulted = true;
            throw new Error("FAULT_RETAIN_INTENT_PAIR");
          }
          return originalUnlink(target);
        }) as typeof fs.unlinkSync;
        syncBuiltinESMExports();
        expectRestoreError(() =>
          restoreBackupIsolated({
            backupDirectory: value.backupDirectory,
            backupFilename: value.backupFilename,
            destinationParent: value.destinationParent,
            destinationName,
            expectedVaultId: VAULT_ID,
          }),
        );
      } finally {
        mutableFs.unlinkSync = originalUnlink;
        syncBuiltinESMExports();
      }
      try {
        assert.ok(faulted);
        assert.ok(fs.existsSync(pendingIntent));
        fs.truncateSync(markerSource, 1);
        const before = snapshotTree(stage);
        expectRestoreError(() =>
          recoverIsolatedRestore({
            destinationParent: value.destinationParent,
            destinationName,
            expectedVaultId: VAULT_ID,
          }),
        );
        assert.eq(snapshotTree(stage), before);
        assert.ok(!fs.existsSync(destination));
      } finally {
        cleanup(value);
      }
    });

    it("rejects external hard links to final transaction authority", () => {
      for (const relativePath of [
        "incoming.mbak",
        "intent.json",
        ".destination-marker",
        "outputs/audit/tombstones.jsonl",
      ]) {
        const value = fixture();
        const destinationName = `external link ${relativePath.replaceAll("/", "-")}`;
        const destination = path.join(value.destinationParent, destinationName);
        const stage = restoreStage(value.destinationParent, destinationName);
        const pendingIntent = path.join(stage, ".intent.pending");
        const external = path.join(
          value.base,
          `external-${path.basename(relativePath)}`,
        );
        const require = createRequire(import.meta.url);
        const mutableFs = require("node:fs") as typeof import("node:fs");
        const originalUnlink = mutableFs.unlinkSync;
        let faulted = false;
        try {
          mutableFs.unlinkSync = ((target: fs.PathLike) => {
            if (
              !faulted &&
              path.basename(String(target)) === ".intent.pending"
            ) {
              faulted = true;
              throw new Error("FAULT_BEFORE_EXTERNAL_LINK");
            }
            return originalUnlink(target);
          }) as typeof fs.unlinkSync;
          syncBuiltinESMExports();
          expectRestoreError(() =>
            restoreBackupIsolated({
              backupDirectory: value.backupDirectory,
              backupFilename: value.backupFilename,
              destinationParent: value.destinationParent,
              destinationName,
              expectedVaultId: VAULT_ID,
            }),
          );
        } finally {
          mutableFs.unlinkSync = originalUnlink;
          syncBuiltinESMExports();
        }
        try {
          assert.ok(faulted);
          fs.unlinkSync(pendingIntent);
          fs.linkSync(path.join(stage, relativePath), external);
          const before = snapshotTree(stage);
          expectRestoreError(() =>
            recoverIsolatedRestore({
              destinationParent: value.destinationParent,
              destinationName,
              expectedVaultId: VAULT_ID,
            }),
          );
          assert.eq(snapshotTree(stage), before);
          assert.ok(fs.existsSync(external));
          assert.ok(!fs.existsSync(destination));
        } finally {
          cleanup(value);
        }
      }
    });

    it("rolls back exact complete staging when intent publication fails", () => {
      const value = fixture();
      const destinationName = "pre-intent vault";
      const require = createRequire(import.meta.url);
      const mutableFs = require("node:fs") as typeof import("node:fs");
      const originalLink = mutableFs.linkSync;
      let links = 0;
      try {
        mutableFs.linkSync = ((source: fs.PathLike, target: fs.PathLike) => {
          links++;
          if (links === 2) throw new Error("FAULT_BEFORE_INTENT_LINK");
          return originalLink(source, target);
        }) as typeof fs.linkSync;
        syncBuiltinESMExports();
        expectRestoreError(() =>
          restoreBackupIsolated({
            backupDirectory: value.backupDirectory,
            backupFilename: value.backupFilename,
            destinationParent: value.destinationParent,
            destinationName,
            expectedVaultId: VAULT_ID,
          }),
        );
        assert.eq(fs.readdirSync(value.destinationParent), []);
      } finally {
        mutableFs.linkSync = originalLink;
        syncBuiltinESMExports();
        cleanup(value);
      }
    });

    it("recovers cleanup after staged backup removal", () => {
      const value = fixture();
      const destinationName = "cleanup restart vault";
      const destination = path.join(value.destinationParent, destinationName);
      const require = createRequire(import.meta.url);
      const mutableFs = require("node:fs") as typeof import("node:fs");
      const originalUnlink = mutableFs.unlinkSync;
      let faulted = false;
      try {
        mutableFs.unlinkSync = ((target: fs.PathLike) => {
          const result = originalUnlink(target);
          if (!faulted && path.basename(String(target)) === "incoming.mbak") {
            faulted = true;
            throw new Error("FAULT_AFTER_STAGED_BACKUP_REMOVAL");
          }
          return result;
        }) as typeof fs.unlinkSync;
        syncBuiltinESMExports();
        expectRestoreError(() =>
          restoreBackupIsolated({
            backupDirectory: value.backupDirectory,
            backupFilename: value.backupFilename,
            destinationParent: value.destinationParent,
            destinationName,
            expectedVaultId: VAULT_ID,
          }),
        );
        assert.ok(faulted);
        assert.throws(() => {
          readVault(destination);
        });
      } finally {
        mutableFs.unlinkSync = originalUnlink;
        syncBuiltinESMExports();
      }
      try {
        const recovered = recoverIsolatedRestore({
          destinationParent: value.destinationParent,
          destinationName,
          expectedVaultId: VAULT_ID,
        });
        assert.eq(recovered.status, "recovered");
        assert.eq(loadVaultBackup(destination).manifest.vaultId, VAULT_ID);
        assert.eq(fs.readdirSync(value.destinationParent), [destinationName]);
      } finally {
        cleanup(value);
      }
    });

    it("preserves unjournaled deterministic restore slots", () => {
      const value = fixture();
      const destinationName = "unowned slot vault";
      const destination = path.join(value.destinationParent, destinationName);
      const stage = restoreStage(value.destinationParent, destinationName);
      try {
        fs.mkdirSync(destination, { mode: 0o700 });
        const source = loadVaultBackup(value.source);
        const paths = vaultPaths(destination);
        for (const directory of [paths.memories, paths.assistants, paths.audit])
          fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
        fs.writeFileSync(
          path.join(destination, "manifest.json"),
          JSON.stringify(source.manifest.source, null, 2),
          { mode: 0o600 },
        );
        fs.mkdirSync(stage, { mode: 0o700 });
        expectRestoreError(
          () =>
            recoverIsolatedRestore({
              destinationParent: value.destinationParent,
              destinationName,
              expectedVaultId: VAULT_ID,
            }),
          "cleanup_pending",
        );
        assert.ok(fs.existsSync(stage));

        fs.rmSync(destination, { recursive: true });
        const sentinel = path.join(stage, ".intent.pending");
        fs.writeFileSync(sentinel, "UNJOURNALED_SENTINEL", { mode: 0o600 });
        expectRestoreError(
          () =>
            recoverIsolatedRestore({
              destinationParent: value.destinationParent,
              destinationName,
              expectedVaultId: VAULT_ID,
            }),
          "cleanup_pending",
        );
        assert.eq(fs.readFileSync(sentinel, "utf8"), "UNJOURNALED_SENTINEL");

        fs.unlinkSync(sentinel);
        const incoming = path.join(stage, "incoming.mbak");
        fs.copyFileSync(
          path.join(value.backupDirectory, value.backupFilename),
          incoming,
        );
        if (process.platform !== "win32") fs.chmodSync(incoming, 0o600);
        expectRestoreError(
          () =>
            recoverIsolatedRestore({
              destinationParent: value.destinationParent,
              destinationName,
              expectedVaultId: VAULT_ID,
            }),
          "cleanup_pending",
        );
        assert.ok(fs.existsSync(incoming));
      } finally {
        cleanup(value);
      }
    });

    it("recovers both sides of final transaction-directory removal", () => {
      for (const timing of ["before", "after"] as const) {
        const value = fixture();
        const destinationName = `terminal cleanup ${timing}`;
        const destination = path.join(value.destinationParent, destinationName);
        const require = createRequire(import.meta.url);
        const mutableFs = require("node:fs") as typeof import("node:fs");
        const originalRmdir = mutableFs.rmdirSync;
        let faulted = false;
        try {
          mutableFs.rmdirSync = ((target: fs.PathLike) => {
            if (
              !faulted &&
              path.basename(String(target)).startsWith(".memori-restore-")
            ) {
              faulted = true;
              if (timing === "before") throw new Error("FAULT_BEFORE_RMDIR");
              originalRmdir(target);
              throw new Error("FAULT_AFTER_RMDIR");
            }
            return originalRmdir(target);
          }) as typeof fs.rmdirSync;
          syncBuiltinESMExports();
          expectRestoreError(() =>
            restoreBackupIsolated({
              backupDirectory: value.backupDirectory,
              backupFilename: value.backupFilename,
              destinationParent: value.destinationParent,
              destinationName,
              expectedVaultId: VAULT_ID,
            }),
          );
          assert.ok(faulted);
          assert.throws(() => {
            readVault(destination);
          });
        } finally {
          mutableFs.rmdirSync = originalRmdir;
          syncBuiltinESMExports();
        }
        try {
          const recovered = recoverIsolatedRestore({
            destinationParent: value.destinationParent,
            destinationName,
            expectedVaultId: VAULT_ID,
          });
          assert.eq(recovered.status, "recovered");
          assert.eq(loadVaultBackup(destination).manifest.vaultId, VAULT_ID);
          assert.eq(fs.readdirSync(value.destinationParent), [destinationName]);
        } finally {
          cleanup(value);
        }
      }
    });
  },
  ["integration", "security"],
);
