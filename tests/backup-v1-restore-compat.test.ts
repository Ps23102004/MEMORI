import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { createHash } from "node:crypto";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { assert, describe, it } from "@memori/testkit";
import {
  openOrCreateVault,
  createLocalBackup,
  loadVaultBackup,
  createBackupBundle,
  serializeBackupFileAny,
  parseBackupFileAny,
  vaultPaths,
  renderCanonicalRecordMarkdown,
  restoreBackupIsolated,
  recoverIsolatedRestore,
  readVault,
  prepareIsolatedRestore,
  commitPreparedIsolatedRestore,
  inspectIsolatedRestoreStatus,
} from "@memori/vault";
import { makeMemory } from "./helpers.ts";

const require = createRequire(import.meta.url);
const nodeFs = require("node:fs") as typeof import("node:fs");

function createV1Fixture() {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "memori-v1-compat-"));
  if (process.platform !== "win32") {
    fs.chmodSync(baseDir, 0o700);
  }
  const vaultId = "vault_v1_compat";
  const sourceRoot = path.join(baseDir, "vault ёмкость source");
  openOrCreateVault(sourceRoot, vaultId);

  const mem = makeMemory({
    vaultId,
    title: "Legacy V1",
    canonicalText: "V1 restore compatibility fixture",
  });
  const memDir = vaultPaths(sourceRoot).memories;
  const memPath = path.join(memDir, `${mem.id}.md`);
  fs.writeFileSync(memPath, renderCanonicalRecordMarkdown(mem), {
    mode: 0o600,
  });

  createLocalBackup(sourceRoot, "source.mbak");
  const initialBundle = loadVaultBackup(sourceRoot);
  const v1Bundle = createBackupBundle({
    manifest: initialBundle.manifest.source,
    records: initialBundle.records,
    policies: initialBundle.policies,
    tombstones: initialBundle.tombstones,
    audit: initialBundle.audit,
  });

  const v1Bytes = serializeBackupFileAny(v1Bundle);
  const parsed = parseBackupFileAny(v1Bytes);
  assert.eq(parsed.schema, "memori-backup/1");

  const backupDir = vaultPaths(sourceRoot).backups;
  const backupPath = path.join(backupDir, "source.mbak");
  fs.writeFileSync(backupPath, v1Bytes, { mode: 0o600 });

  const originalBytes = fs.readFileSync(backupPath);
  const originalHash = createHash("sha256").update(originalBytes).digest("hex");

  const destinationParent = path.join(baseDir, "dest parent");
  fs.mkdirSync(destinationParent, { mode: 0o700 });
  const destinationName = "dest vault";

  function assertRoundTrip(destRoot: string) {
    const loaded = loadVaultBackup(destRoot);
    assert.eq(loaded.records.length, 1);
    const reconstructed = createBackupBundle({
      manifest: loaded.manifest.source,
      records: loaded.records,
      policies: loaded.policies,
      tombstones: loaded.tombstones,
      audit: loaded.audit,
    });
    const roundTripBytes = serializeBackupFileAny(reconstructed);
    assert.eq(Buffer.from(roundTripBytes), Buffer.from(originalBytes));
    assert.eq(parseBackupFileAny(roundTripBytes).schema, "memori-backup/1");
  }

  function cleanup() {
    fs.rmSync(baseDir, { recursive: true, force: true });
  }

  return {
    baseDir,
    sourceRoot,
    vaultId,
    backupDir,
    originalBytes,
    originalHash,
    destinationParent,
    destinationName,
    assertRoundTrip,
    cleanup,
  };
}

describe("legacy V1 restore compatibility", () => {
  it("normal restore matches exact fileHash, byteLength, and V1 roundtrip", () => {
    const f = createV1Fixture();
    try {
      const res = restoreBackupIsolated({
        backupDirectory: f.backupDir,
        backupFilename: "source.mbak",
        destinationParent: f.destinationParent,
        destinationName: f.destinationName,
        expectedVaultId: f.vaultId,
      });

      assert.eq(res.status, "restored");
      assert.eq(res.fileHash, f.originalHash);
      assert.eq(res.byteLength, f.originalBytes.byteLength);

      const destRoot = path.join(f.destinationParent, f.destinationName);
      f.assertRoundTrip(destRoot);

      const entries = fs.readdirSync(f.destinationParent);
      assert.eq(entries, [f.destinationName]);
    } finally {
      f.cleanup();
    }
  });

  it("fault after removal of incoming.mbak is recovered cleanly", () => {
    const f = createV1Fixture();
    const originalUnlink = nodeFs.unlinkSync;
    let faulted = false;

    try {
      nodeFs.unlinkSync = function (p: fs.PathLike) {
        originalUnlink(p);
        if (!faulted && path.basename(p.toString()) === "incoming.mbak") {
          faulted = true;
          throw new Error("synthetic marker fault after incoming removal");
        }
      };
      syncBuiltinESMExports();

      assert.throws(() => {
        restoreBackupIsolated({
          backupDirectory: f.backupDir,
          backupFilename: "source.mbak",
          destinationParent: f.destinationParent,
          destinationName: f.destinationName,
          expectedVaultId: f.vaultId,
        });
      });

      assert.ok(faulted);

      nodeFs.unlinkSync = originalUnlink;
      syncBuiltinESMExports();

      const destRoot = path.join(f.destinationParent, f.destinationName);
      assert.throws(() => {
        readVault(destRoot);
      });

      const rec = recoverIsolatedRestore({
        destinationParent: f.destinationParent,
        destinationName: f.destinationName,
        expectedVaultId: f.vaultId,
      });
      assert.eq(rec.status, "recovered");

      f.assertRoundTrip(destRoot);

      const entries = fs.readdirSync(f.destinationParent);
      assert.eq(entries, [f.destinationName]);
    } finally {
      nodeFs.unlinkSync = originalUnlink;
      syncBuiltinESMExports();
      f.cleanup();
    }
  });

  for (const timing of ["before", "after"] as const) {
    it(`terminal stage removal fault timing: ${timing}`, () => {
      const f = createV1Fixture();
      const originalRmdir = nodeFs.rmdirSync;
      let faulted = false;

      try {
        nodeFs.rmdirSync = function (
          p: fs.PathLike,
          options?: fs.RmDirOptions,
        ) {
          const base = path.basename(p.toString());
          if (!faulted && base.startsWith(".memori-restore-")) {
            faulted = true;
            if (timing === "before") {
              throw new Error(`synthetic marker before rmdir ${base}`);
            } else {
              originalRmdir(p, options);
              throw new Error(`synthetic marker after rmdir ${base}`);
            }
          }
          return originalRmdir(p, options);
        };
        syncBuiltinESMExports();

        assert.throws(() => {
          restoreBackupIsolated({
            backupDirectory: f.backupDir,
            backupFilename: "source.mbak",
            destinationParent: f.destinationParent,
            destinationName: f.destinationName,
            expectedVaultId: f.vaultId,
          });
        });

        assert.ok(faulted);

        nodeFs.rmdirSync = originalRmdir;
        syncBuiltinESMExports();

        const destRoot = path.join(f.destinationParent, f.destinationName);
        const rec = recoverIsolatedRestore({
          destinationParent: f.destinationParent,
          destinationName: f.destinationName,
          expectedVaultId: f.vaultId,
        });
        assert.eq(rec.status, "recovered");

        f.assertRoundTrip(destRoot);

        const entries = fs.readdirSync(f.destinationParent);
        assert.eq(entries, [f.destinationName]);
      } finally {
        nodeFs.rmdirSync = originalRmdir;
        syncBuiltinESMExports();
        f.cleanup();
      }
    });
  }

  it("inspectIsolatedRestoreStatus resolves complete with V1 bindings after backup deletion", () => {
    const f = createV1Fixture();
    try {
      const destStats = fs.statSync(f.destinationParent, { bigint: true });
      const backupDirStats = fs.statSync(f.backupDir, { bigint: true });
      const expectedDestinationParent = {
        dev: destStats.dev.toString(),
        ino: destStats.ino.toString(),
      };
      const expectedBackupDirectory = {
        dev: backupDirStats.dev.toString(),
        ino: backupDirStats.ino.toString(),
      };

      const prepared = prepareIsolatedRestore({
        backupDirectory: f.backupDir,
        backupFilename: "source.mbak",
        destinationParent: f.destinationParent,
        destinationName: f.destinationName,
        expectedVaultId: f.vaultId,
        expectedBackupDirectory,
        expectedDestinationParent,
      });

      assert.eq(prepared.vaultId, f.vaultId);
      assert.eq(prepared.fileHash, f.originalHash);
      assert.eq(prepared.byteLength, f.originalBytes.byteLength);

      const commitResult = commitPreparedIsolatedRestore({
        backupDirectory: f.backupDir,
        destinationParent: f.destinationParent,
        prepared,
        expectedBackupDirectory,
        expectedDestinationParent,
      });
      assert.eq(commitResult.status, "restored");
      assert.eq(commitResult.fileHash, f.originalHash);
      assert.eq(commitResult.byteLength, f.originalBytes.byteLength);

      const backupFilePath = path.join(f.backupDir, "source.mbak");
      fs.unlinkSync(backupFilePath);
      assert.ok(!fs.existsSync(backupFilePath));

      const statusResult = inspectIsolatedRestoreStatus({
        destinationParent: f.destinationParent,
        prepared,
        expectedDestinationParent,
      });

      assert.eq(statusResult.status, "complete");
      assert.eq(statusResult.result?.status, "recovered");
      assert.eq(statusResult.result?.vaultId, f.vaultId);
      assert.eq(statusResult.result?.fileHash, f.originalHash);
      assert.eq(statusResult.result?.byteLength, f.originalBytes.byteLength);
      assert.eq(statusResult.result?.recordCount, 1);
      assert.eq(statusResult.result?.policyCount, 0);
      assert.eq(statusResult.result?.tombstoneCount, 0);

      const destRoot = path.join(f.destinationParent, f.destinationName);
      f.assertRoundTrip(destRoot);
    } finally {
      f.cleanup();
    }
  });
});
