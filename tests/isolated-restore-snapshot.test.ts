import { assert, describe, it } from "@memori/testkit";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Authority } from "@memori/daemon";
import {
  bindRestoreDirectory,
  commitPreparedIsolatedRestore,
  createLocalBackup,
  prepareIsolatedRestore,
  readIsolatedRestoreSnapshot,
  recordPreparedIsolatedRestore,
} from "@memori/vault";

function fixture() {
  const base = fs.mkdtempSync(
    path.join(os.tmpdir(), "memori-restore-snapshot-"),
  );
  const root = path.join(base, "vault");
  const destination = path.join(base, "destinations");
  fs.mkdirSync(destination, { mode: 0o700 });
  const authority = new Authority({
    root,
    vaultId: "vault_restore_snapshot",
    createIfMissing: true,
  });
  authority.open();
  return {
    root,
    destination,
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  };
}

describe("isolated restore snapshot", () => {
  it("reports a verified absent registry without creating transaction state", () => {
    const f = fixture();
    try {
      const binding = bindRestoreDirectory(f.destination);
      const before = fs.existsSync(path.join(f.root, ".transactions"));
      const first = readIsolatedRestoreSnapshot(f.root, binding);
      const second = readIsolatedRestoreSnapshot(f.root, binding);
      assert.eq(first, {
        schema: "memori-isolated-restore-snapshot/1",
        historicalComplete: false,
        coverage: {
          plans: "current_prepared_registry",
          planLimit: 32,
          statuses: "current_configured_destination_proof",
        },
        registry: "absent",
        restores: [],
      });
      assert.eq(fs.existsSync(path.join(f.root, ".transactions")), before);
      assert.ok(first !== second);
      assert.ok(Object.isFrozen(first));
      assert.ok(Object.isFrozen(first.coverage));
    } finally {
      f.cleanup();
    }
  });

  it("projects a registered plan without destination or backup identities", () => {
    const f = fixture();
    try {
      createLocalBackup(f.root, "snapshot-source.mbak");
      const backupDirectory = path.join(f.root, "backups");
      const backup = bindRestoreDirectory(backupDirectory);
      const destination = bindRestoreDirectory(f.destination);
      const prepared = prepareIsolatedRestore({
        backupDirectory,
        backupFilename: "snapshot-source.mbak",
        destinationParent: f.destination,
        destinationName: "future-restored-vault",
        expectedVaultId: "vault_restore_snapshot",
        expectedBackupDirectory: { dev: backup.dev, ino: backup.ino },
        expectedDestinationParent: {
          dev: destination.dev,
          ino: destination.ino,
        },
      });
      recordPreparedIsolatedRestore(f.root, prepared);

      const snapshot = readIsolatedRestoreSnapshot(f.root, destination);
      assert.eq(snapshot.registry, "present");
      assert.eq(snapshot.restores, [
        {
          kind: "isolated_restore",
          id: prepared.planHash,
          planHash: prepared.planHash,
          restorePlanHash: prepared.restorePlanHash,
          fileHash: prepared.fileHash,
          sourceRevision: prepared.sourceRevision,
          recordCount: prepared.recordCount,
          policyCount: prepared.policyCount,
          tombstoneCount: prepared.tombstoneCount,
          status: "unknown",
        },
      ]);
      assert.eq(Object.keys(snapshot.restores[0]!).sort(), [
        "fileHash",
        "id",
        "kind",
        "planHash",
        "policyCount",
        "recordCount",
        "restorePlanHash",
        "sourceRevision",
        "status",
        "tombstoneCount",
      ]);
      assert.ok(Object.isFrozen(snapshot.restores));
      assert.ok(Object.isFrozen(snapshot.restores[0]));
    } finally {
      f.cleanup();
    }
  });

  it("fails closed for an invalid configured destination binding and a malformed registry", () => {
    const f = fixture();
    try {
      const binding = bindRestoreDirectory(f.destination);
      assert.throws(() => {
        readIsolatedRestoreSnapshot(f.root, { ...binding, ino: "1" });
      });

      const transactions = path.join(f.root, ".transactions");
      const registry = path.join(transactions, "backup-restore-plans");
      fs.mkdirSync(transactions, { mode: 0o700 });
      fs.mkdirSync(registry, { mode: 0o700 });
      assert.eq(
        readIsolatedRestoreSnapshot(f.root, binding).registry,
        "present",
      );
      assert.eq(readIsolatedRestoreSnapshot(f.root, binding).restores, []);
      fs.writeFileSync(path.join(registry, "UNRELATED"), "unrelated", {
        mode: 0o600,
      });
      assert.throws(() => {
        readIsolatedRestoreSnapshot(f.root, binding);
      });
      assert.eq(
        fs.readFileSync(path.join(registry, "UNRELATED"), "utf8"),
        "unrelated",
      );
    } finally {
      f.cleanup();
    }
  });

  it("reports complete only through the configured destination proof", () => {
    const f = fixture();
    try {
      createLocalBackup(f.root, "completed-source.mbak");
      const backupDirectory = path.join(f.root, "backups");
      const backup = bindRestoreDirectory(backupDirectory);
      const destination = bindRestoreDirectory(f.destination);
      const prepared = prepareIsolatedRestore({
        backupDirectory,
        backupFilename: "completed-source.mbak",
        destinationParent: f.destination,
        destinationName: "completed-restored-vault",
        expectedVaultId: "vault_restore_snapshot",
        expectedBackupDirectory: { dev: backup.dev, ino: backup.ino },
        expectedDestinationParent: {
          dev: destination.dev,
          ino: destination.ino,
        },
      });
      recordPreparedIsolatedRestore(f.root, prepared);
      assert.eq(
        commitPreparedIsolatedRestore({
          backupDirectory,
          destinationParent: f.destination,
          prepared,
          expectedBackupDirectory: { dev: backup.dev, ino: backup.ino },
          expectedDestinationParent: {
            dev: destination.dev,
            ino: destination.ino,
          },
        }).status,
        "restored",
      );
      assert.eq(
        readIsolatedRestoreSnapshot(f.root, destination).restores[0]!.status,
        "complete",
      );
    } finally {
      f.cleanup();
    }
  });
});
