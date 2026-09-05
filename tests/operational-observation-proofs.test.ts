import { assert, describe, it } from "@memori/testkit";
import { createRequire, syncBuiltinESMExports } from "node:module";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { Authority } from "@memori/daemon";
import {
  backupArtifactActivityId,
  createLocalBackup,
  readLocalBackupSnapshot,
} from "@memori/vault";
import { portableImportOperationIdentity } from "@memori/schema";
import {
  commitPortableExportFile,
  commitPreparedPortableImport,
  portableExportActivityId,
  portableImportActivityId,
  preparePortableExport,
  preparePortableImport,
  readPortableOperationSnapshot,
  recordPortableExportAttempt,
  recoverPortableImportTransactions,
  recoverPortableImportTransactionsWithObservation,
} from "../apps/daemon/src/portable-transaction.ts";

function fixture() {
  const base = fs.mkdtempSync(
    path.join(os.tmpdir(), "memori-observation-proof-"),
  );
  const root = path.join(base, "vault");
  const transfer = path.join(base, "transfer");
  fs.mkdirSync(transfer);
  const authority = new Authority({
    root,
    vaultId: "vault_observation_proof",
    createIfMissing: true,
    now: () => "2026-08-01T00:00:00.000Z",
  });
  authority.open();
  return {
    root,
    transfer,
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  };
}

function pendingImport(f: ReturnType<typeof fixture>) {
  const exported = preparePortableExport({
    root: f.root,
    directory: f.transfer,
    filename: "pending.mem",
    preparedAt: "2026-08-01T00:00:01.000Z",
  });
  commitPortableExportFile(exported);
  const prepared = preparePortableImport({
    root: f.root,
    directory: f.transfer,
    filename: "pending.mem",
    preparedAt: "2026-08-01T00:00:02.000Z",
  });
  const mutableFs = createRequire(import.meta.url)("node:fs") as {
    renameSync: typeof fs.renameSync;
  };
  const originalRename = mutableFs.renameSync;
  let injected = false;
  mutableFs.renameSync = ((oldPath: fs.PathLike, newPath: fs.PathLike) => {
    if (!injected && String(newPath) === path.join(f.root, "manifest.json")) {
      injected = true;
      throw new Error("pending proof injection");
    }
    return originalRename(oldPath, newPath);
  }) as typeof fs.renameSync;
  syncBuiltinESMExports();
  try {
    assert.throws(() => {
      commitPreparedPortableImport({
        root: f.root,
        prepared,
        admittedAt: "2026-08-01T00:00:03.000Z",
      });
    });
  } finally {
    mutableFs.renameSync = originalRename;
    syncBuiltinESMExports();
  }
  assert.ok(injected);
  const pending = readPortableOperationSnapshot(f.root).imports[0]!;
  assert.eq(pending.state, "pending");
  return { pending, planHash: prepared.plan.planHash };
}

describe("owned operational identity and recovery proofs", () => {
  it("keeps all three pure helper identities equal to real snapshot identities", () => {
    const f = fixture();
    try {
      const prepared = preparePortableExport({
        root: f.root,
        directory: f.transfer,
        filename: "identity.mem",
        preparedAt: "2026-08-01T00:00:01.000Z",
      });
      recordPortableExportAttempt(f.root, prepared);
      assert.eq(
        portableExportActivityId({
          filename: prepared.filename,
          locationHash: prepared.plan.locationHash,
          outputHash: prepared.plan.outputHash,
          planHash: prepared.plan.planHash,
        }),
        readPortableOperationSnapshot(f.root).exports[0]!.id,
      );

      const publication = createLocalBackup(f.root, "identity.mbak");
      assert.eq(
        backupArtifactActivityId({
          filename: publication.filename,
          fileHash: publication.fileHash,
        }),
        readLocalBackupSnapshot(f.root).artifacts[0]!.id,
      );

      const transactionId = "ptx_0123456789abcdef0123456789abcdef";
      const expected = portableImportOperationIdentity(transactionId);
      assert.eq(portableImportActivityId(transactionId), expected);
    } finally {
      f.cleanup();
    }
  });

  it("rejects invalid helper inputs without creating or reading storage", () => {
    const absent = path.join(
      os.tmpdir(),
      `memori-no-io-${process.pid}-${Date.now()}`,
    );
    assert.throws(() => {
      portableExportActivityId({
        filename: "../secret.mem",
        locationHash: "0".repeat(64),
        outputHash: "1".repeat(64),
        planHash: "2".repeat(64),
      });
    });
    assert.throws(() => {
      portableImportActivityId("ptx_NOT_HEX");
    });
    assert.throws(() => {
      backupArtifactActivityId({ filename: "../secret.mbak", fileHash: "x" });
    });
    assert.ok(!fs.existsSync(absent));
  });

  it("returns exact proof only for a real pending intent rolled forward", () => {
    const f = fixture();
    try {
      const evidence = pendingImport(f);
      const observed = recoverPortableImportTransactionsWithObservation(
        f.root,
        "2026-08-01T00:00:04.000Z",
      );
      assert.eq(Object.keys(observed.result).sort(), [
        "cleanupPending",
        "committed",
        "recovered",
        "transactionId",
      ]);
      assert.eq(observed.result, {
        recovered: true,
        transactionId: evidence.pending.transactionId,
        committed: true,
        cleanupPending: false,
      });
      assert.eq(observed.transition, {
        transactionId: evidence.pending.transactionId,
        planHash: evidence.planHash,
      });
      assert.ok(!JSON.stringify(observed.result).includes(evidence.planHash));
    } finally {
      f.cleanup();
    }
  });

  it("keeps the public result unchanged and invents no clean or historical proof", () => {
    const clean = fixture();
    try {
      assert.eq(
        recoverPortableImportTransactionsWithObservation(
          clean.root,
          "2026-08-01T00:00:01.000Z",
        ),
        {
          result: {
            recovered: false,
            committed: false,
            cleanupPending: false,
          },
        },
      );
    } finally {
      clean.cleanup();
    }

    const historical = fixture();
    try {
      const exported = preparePortableExport({
        root: historical.root,
        directory: historical.transfer,
        filename: "complete.mem",
        preparedAt: "2026-08-01T00:00:01.000Z",
      });
      commitPortableExportFile(exported);
      const prepared = preparePortableImport({
        root: historical.root,
        directory: historical.transfer,
        filename: "complete.mem",
        preparedAt: "2026-08-01T00:00:02.000Z",
      });
      commitPreparedPortableImport({
        root: historical.root,
        prepared,
        admittedAt: "2026-08-01T00:00:03.000Z",
      });
      const internal = recoverPortableImportTransactionsWithObservation(
        historical.root,
        "2026-08-01T00:00:04.000Z",
      );
      assert.ok(!("transition" in internal));
      assert.eq(
        recoverPortableImportTransactions(
          historical.root,
          "2026-08-01T00:00:05.000Z",
        ),
        internal.result,
      );
    } finally {
      historical.cleanup();
    }
  });

  it("does not turn cleanup-only work into a recovered transition", () => {
    const f = fixture();
    const mutableFs = createRequire(import.meta.url)("node:fs") as {
      unlinkSync: typeof fs.unlinkSync;
    };
    const originalUnlink = mutableFs.unlinkSync;
    try {
      const exported = preparePortableExport({
        root: f.root,
        directory: f.transfer,
        filename: "cleanup.mem",
        preparedAt: "2026-08-01T00:00:01.000Z",
      });
      commitPortableExportFile(exported);
      const prepared = preparePortableImport({
        root: f.root,
        directory: f.transfer,
        filename: "cleanup.mem",
        preparedAt: "2026-08-01T00:00:02.000Z",
      });
      mutableFs.unlinkSync = ((target: fs.PathLike) => {
        if (
          /[/\\]\.transactions[/\\]ptx_[0-9a-f]{32}[/\\]incoming\.mem$/.test(
            String(target),
          )
        )
          throw new Error("cleanup proof injection");
        return originalUnlink(target);
      }) as typeof fs.unlinkSync;
      syncBuiltinESMExports();
      const committed = commitPreparedPortableImport({
        root: f.root,
        prepared,
        admittedAt: "2026-08-01T00:00:03.000Z",
      });
      assert.eq(committed.cleanupPending, true);
      const observed = recoverPortableImportTransactionsWithObservation(
        f.root,
        "2026-08-01T00:00:04.000Z",
      );
      assert.eq(observed.result, {
        recovered: false,
        committed: true,
        cleanupPending: true,
      });
      assert.ok(!("transition" in observed));
    } finally {
      mutableFs.unlinkSync = originalUnlink;
      syncBuiltinESMExports();
      f.cleanup();
    }
  });
});
