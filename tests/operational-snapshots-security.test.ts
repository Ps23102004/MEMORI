import { assert, describe, it } from "@memori/testkit";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { createRequire, syncBuiltinESMExports } from "node:module";
import {
  BackupRestoreError,
  bindRestoreDirectory,
  commitPreparedIsolatedRestore,
  createLocalBackup,
  openOrCreateVault,
  prepareIsolatedRestore,
  readIsolatedRestoreSnapshot,
  readLocalBackupSnapshot,
  recordPreparedIsolatedRestore,
  vaultPaths,
} from "@memori/vault";

const VAULT_ID = "vault_operational_snapshot_security";

function fixture() {
  const base = fs.mkdtempSync(
    path.join(os.tmpdir(), "memori-op-snapshot-sec-"),
  );
  if (process.platform !== "win32") fs.chmodSync(base, 0o700);
  const root = path.join(base, "source vault");
  const destinationParent = path.join(base, "destinations");
  openOrCreateVault(root, VAULT_ID);
  fs.mkdirSync(destinationParent, { mode: 0o700 });
  const backupFilename = "source backup.mbak";
  createLocalBackup(root, backupFilename);
  return {
    base,
    root,
    destinationParent,
    backupDirectory: vaultPaths(root).backups,
    backupFilename,
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  };
}

function identity(binding: { dev: string; ino: string }) {
  return { dev: binding.dev, ino: binding.ino };
}

function prepared(f: ReturnType<typeof fixture>, destinationName: string) {
  const source = bindRestoreDirectory(f.backupDirectory);
  const parent = bindRestoreDirectory(f.destinationParent);
  return {
    source,
    parent,
    value: prepareIsolatedRestore({
      backupDirectory: f.backupDirectory,
      backupFilename: f.backupFilename,
      destinationParent: f.destinationParent,
      destinationName,
      expectedVaultId: VAULT_ID,
      expectedBackupDirectory: identity(source),
      expectedDestinationParent: identity(parent),
    }),
  };
}

function tree(root: string): string {
  const rows: string[] = [];
  const visit = (directory: string, relative: string): void => {
    for (const name of fs.readdirSync(directory).sort()) {
      const target = path.join(directory, name);
      const child = relative === "" ? name : `${relative}/${name}`;
      const stats = fs.lstatSync(target, { bigint: true });
      if (stats.isDirectory()) {
        rows.push(`d ${child} ${stats.mode}:${stats.dev}:${stats.ino}`);
        visit(target, child);
      } else {
        rows.push(
          `f ${child} ${stats.mode}:${stats.dev}:${stats.ino}:${stats.size} ${createHash("sha256").update(fs.readFileSync(target)).digest("hex")}`,
        );
      }
    }
  };
  visit(root, "");
  return rows.join("\n");
}

function restoreError(fn: () => unknown): BackupRestoreError {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof BackupRestoreError);
    assert.ok(!(error as Error).message.includes(VAULT_ID));
    return error as BackupRestoreError;
  }
  throw new Error("expected restore snapshot rejection");
}

describe(
  "operational snapshot independent security",
  () => {
    it("returns an exact private backup projection without changing source authority", () => {
      const f = fixture();
      try {
        const before = tree(f.root);
        const snapshot = readLocalBackupSnapshot(f.root);
        assert.eq(tree(f.root), before);
        assert.eq(Object.keys(snapshot), [
          "schema",
          "historicalComplete",
          "coverage",
          "artifacts",
        ]);
        assert.eq(Object.keys(snapshot.artifacts[0]!), [
          "kind",
          "id",
          "filenameHash",
          "fileHash",
          "vaultId",
          "sourceRevision",
          "byteLength",
        ]);
        assert.eq(snapshot.artifacts.length, 1);
        assert.ok(Object.isFrozen(snapshot.artifacts[0]));
        const json = JSON.stringify(snapshot);
        for (const secret of [
          f.root,
          f.backupFilename,
          "source backup",
          ".mbak",
        ])
          assert.ok(!json.includes(secret));
      } finally {
        f.cleanup();
      }
    });

    it("projects registered unknown and proven complete restores with exact content-free rows", () => {
      for (const state of ["unknown", "complete"] as const) {
        const f = fixture();
        try {
          const plan = prepared(f, `${state} destination`);
          recordPreparedIsolatedRestore(f.root, plan.value);
          if (state === "complete")
            commitPreparedIsolatedRestore({
              backupDirectory: f.backupDirectory,
              destinationParent: f.destinationParent,
              prepared: plan.value,
              expectedBackupDirectory: identity(plan.source),
              expectedDestinationParent: identity(plan.parent),
            });
          const before = tree(f.base);
          const snapshot = readIsolatedRestoreSnapshot(f.root, plan.parent);
          assert.eq(tree(f.base), before);
          assert.eq(snapshot.registry, "present");
          assert.eq(snapshot.restores.length, 1);
          assert.eq(snapshot.restores[0]!.status, state);
          assert.eq(Object.keys(snapshot.restores[0]!), [
            "kind",
            "id",
            "planHash",
            "restorePlanHash",
            "fileHash",
            "sourceRevision",
            "recordCount",
            "policyCount",
            "tombstoneCount",
            "status",
          ]);
          assert.ok(Object.isFrozen(snapshot.restores[0]));
          const json = JSON.stringify(snapshot);
          for (const secret of [
            f.base,
            f.backupFilename,
            plan.value.destinationName,
            "destinationHash",
            "sourceDirectory",
            "destinationParent",
          ])
            assert.ok(!json.includes(secret));
        } finally {
          f.cleanup();
        }
      }
    });

    it("reports actual pending and cleanup-pending proof without recovering it", () => {
      const mutableFs = createRequire(import.meta.url)("node:fs") as {
        linkSync: typeof fs.linkSync;
        unlinkSync: typeof fs.unlinkSync;
      };
      const originalLink = mutableFs.linkSync;
      const originalUnlink = mutableFs.unlinkSync;
      for (const state of ["pending", "cleanup_pending"] as const) {
        const f = fixture();
        try {
          const plan = prepared(f, `${state} destination`);
          recordPreparedIsolatedRestore(f.root, plan.value);
          let injected = false;
          if (state === "pending") {
            let links = 0;
            mutableFs.linkSync = ((
              source: fs.PathLike,
              target: fs.PathLike,
            ) => {
              links++;
              if (links === 3) {
                injected = true;
                throw new Error("SECRET_PENDING_RESTORE");
              }
              return originalLink(source, target);
            }) as typeof fs.linkSync;
          } else {
            mutableFs.unlinkSync = ((target: fs.PathLike) => {
              if (
                !injected &&
                path.basename(String(target)) === ".memori-restore-pending"
              ) {
                injected = true;
                throw new Error("SECRET_CLEANUP_RESTORE");
              }
              return originalUnlink(target);
            }) as typeof fs.unlinkSync;
          }
          syncBuiltinESMExports();
          restoreError(() =>
            commitPreparedIsolatedRestore({
              backupDirectory: f.backupDirectory,
              destinationParent: f.destinationParent,
              prepared: plan.value,
              expectedBackupDirectory: identity(plan.source),
              expectedDestinationParent: identity(plan.parent),
            }),
          );
          assert.ok(injected);
          mutableFs.linkSync = originalLink;
          mutableFs.unlinkSync = originalUnlink;
          syncBuiltinESMExports();
          const before = tree(f.base);
          const row = readIsolatedRestoreSnapshot(f.root, plan.parent)
            .restores[0]!;
          assert.eq(row.status, state);
          assert.eq(tree(f.base), before);
        } finally {
          mutableFs.linkSync = originalLink;
          mutableFs.unlinkSync = originalUnlink;
          syncBuiltinESMExports();
          f.cleanup();
        }
      }
    });

    it("fails closed on registry overflow, malformed authority, and a stale configured binding", () => {
      const capped = fixture();
      try {
        let binding = bindRestoreDirectory(capped.destinationParent);
        for (let index = 0; index < 32; index++) {
          const plan = prepared(
            capped,
            `bounded destination ${String(index).padStart(2, "0")}`,
          );
          binding = plan.parent;
          recordPreparedIsolatedRestore(capped.root, plan.value);
        }
        const registry = path.join(
          capped.root,
          ".transactions",
          "backup-restore-plans",
        );
        fs.writeFileSync(path.join(registry, "UNKNOWN"), "SECRET_REGISTRY", {
          mode: 0o600,
        });
        const before = tree(capped.base);
        const error = restoreError(() =>
          readIsolatedRestoreSnapshot(capped.root, binding),
        );
        assert.eq(error.code, "plan_limit");
        assert.eq(tree(capped.base), before);
      } finally {
        capped.cleanup();
      }

      const stale = fixture();
      const displaced = `${stale.destinationParent}.old`;
      try {
        const plan = prepared(stale, "stale binding destination");
        recordPreparedIsolatedRestore(stale.root, plan.value);
        fs.renameSync(stale.destinationParent, displaced);
        fs.mkdirSync(stale.destinationParent, { mode: 0o700 });
        const before = tree(stale.base);
        const error = restoreError(() =>
          readIsolatedRestoreSnapshot(stale.root, plan.parent),
        );
        assert.eq(error.code, "storage_changed");
        assert.eq(tree(stale.base), before);
      } finally {
        stale.cleanup();
      }
    });

    it("rejects a byte-identical restore registry leaf replacement during status inspection", () => {
      const f = fixture();
      const mutableFs = createRequire(import.meta.url)("node:fs") as {
        openSync: typeof fs.openSync;
      };
      const originalOpen = mutableFs.openSync;
      try {
        const plan = prepared(f, "registry race destination");
        recordPreparedIsolatedRestore(f.root, plan.value);
        const registryFile = path.join(
          f.root,
          ".transactions",
          "backup-restore-plans",
          `${plan.value.planHash}.restore.json`,
        );
        const displaced = path.join(f.base, "displaced-registry-plan");
        let parentOpens = 0;
        let swapped = false;
        mutableFs.openSync = ((...args: Parameters<typeof fs.openSync>) => {
          if (String(args[0]) === plan.parent.path && ++parentOpens === 2) {
            const bytes = fs.readFileSync(registryFile);
            fs.renameSync(registryFile, displaced);
            fs.writeFileSync(registryFile, bytes, { mode: 0o600 });
            swapped = true;
          }
          return originalOpen(...args);
        }) as typeof fs.openSync;
        syncBuiltinESMExports();
        let caught: unknown;
        try {
          readIsolatedRestoreSnapshot(f.root, plan.parent);
        } catch (error) {
          caught = error;
        }
        assert.ok(swapped, "registry replacement hook did not run");
        assert.ok(caught instanceof BackupRestoreError);
        const error = caught as BackupRestoreError;
        assert.eq(error.code, "storage_changed");
      } finally {
        mutableFs.openSync = originalOpen;
        syncBuiltinESMExports();
        f.cleanup();
      }
    });

    it("revalidates transaction-registry absence before returning absent coverage", () => {
      for (const missing of ["transactions", "registry"] as const) {
        const f = fixture();
        const mutableFs = createRequire(import.meta.url)("node:fs") as {
          lstatSync: typeof fs.lstatSync;
        };
        const originalLstat = mutableFs.lstatSync;
        let appeared = false;
        try {
          const transactionRoot = path.join(f.root, ".transactions");
          const absentTarget =
            missing === "transactions"
              ? transactionRoot
              : path.join(transactionRoot, "backup-restore-plans");
          if (missing === "registry")
            fs.mkdirSync(transactionRoot, { mode: 0o700 });
          mutableFs.lstatSync = ((
            target: fs.PathLike,
            options?: fs.StatOptions,
          ) => {
            if (String(target) === absentTarget && !appeared) {
              try {
                return originalLstat(target, options as never);
              } catch (error) {
                fs.mkdirSync(absentTarget, { mode: 0o700 });
                appeared = true;
                throw error;
              }
            }
            return originalLstat(target, options as never);
          }) as typeof fs.lstatSync;
          syncBuiltinESMExports();
          const binding = bindRestoreDirectory(f.destinationParent);
          let caught: unknown;
          try {
            readIsolatedRestoreSnapshot(f.root, binding);
          } catch (error) {
            caught = error;
          }
          assert.ok(appeared, `${missing} absence race hook did not run`);
          assert.ok(caught instanceof BackupRestoreError);
          const error = caught as BackupRestoreError;
          assert.eq(error.code, "storage_changed");
        } finally {
          mutableFs.lstatSync = originalLstat;
          syncBuiltinESMExports();
          f.cleanup();
        }
      }
    });
  },
  ["integration", "security"],
);
