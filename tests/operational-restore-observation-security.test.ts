import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import * as os from "node:os";
import * as path from "node:path";

import {
  eventLog,
  ownerOperationalTransitionId,
  type OwnerOperationalTransitionV1,
} from "@memori/audit";
import { Authority } from "@memori/daemon";
import { assert, describe, it } from "@memori/testkit";
import {
  loadPreparedIsolatedRestore,
  loadVaultBackup,
  vaultPaths,
} from "@memori/vault";

const OWNER = { role: "owner" } as const;

interface Fixture {
  authority: Authority;
  base: string;
  root: string;
  transfer: string;
  restoreParent: string;
  capability: { path: string; dev: bigint; ino: bigint };
  tick(): void;
  cleanup(): void;
}

function fixture(): Fixture {
  const base = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "memori-restore-observation-")),
  );
  const root = path.join(base, "source vault");
  const transfer = path.join(base, "transfer");
  const restoreParent = path.join(base, "restore parent");
  fs.mkdirSync(transfer, { mode: 0o700 });
  fs.mkdirSync(restoreParent, { mode: 0o700 });
  let second = 0;
  const authority = new Authority({
    root,
    createIfMissing: true,
    now: () => `2026-09-05T00:00:${String(second).padStart(2, "0")}.000Z`,
  });
  authority.open();
  const stats = fs.lstatSync(restoreParent, { bigint: true });
  return {
    authority,
    base,
    root,
    transfer,
    restoreParent,
    capability: { path: restoreParent, dev: stats.dev, ino: stats.ino },
    tick: () => {
      second += 1;
    },
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  };
}

function transitionRows(root: string): Promise<OwnerOperationalTransitionV1[]> {
  return eventLog(root)
    .readAll()
    .then((rows) =>
      rows.filter(
        (row): row is OwnerOperationalTransitionV1 =>
          row.event === "owner_operational_transition",
      ),
    );
}

async function prepareRestore(f: Fixture, destinationName: string) {
  const backup = await f.authority.createBackup(OWNER, "restore-source.mbak");
  const beforePreview = await transitionRows(f.root);
  const plan = await f.authority.previewIsolatedRestore(
    OWNER,
    {
      backupFilename: backup.filename,
      destinationParent: f.restoreParent,
      destinationName,
    },
    f.capability,
  );
  const outcomeInput = {
    destinationParent: f.restoreParent,
    destinationName,
    planHash: plan.planHash,
    backupHash: plan.backupHash,
  };
  assert.eq(await transitionRows(f.root), beforePreview);
  assert.eq(
    f.authority.isolatedRestoreStatus(OWNER, outcomeInput, f.capability),
    {
      status: "unknown",
    },
  );
  assert.eq(await transitionRows(f.root), beforePreview);
  return {
    backup,
    plan,
    outcomeInput,
    commitInput: {
      backupFilename: backup.filename,
      destinationParent: f.restoreParent,
      destinationName,
      planHash: plan.planHash,
      backupHash: plan.backupHash,
      destinationHash: plan.destinationHash,
      plaintextReviewApproved: true as const,
    },
    baselineCount: beforePreview.length,
  };
}

function isolated(rows: OwnerOperationalTransitionV1[]) {
  return rows.filter((row) => row.operationKind === "isolated_restore");
}

function treeDigest(root: string): string {
  const hash = createHash("sha256");
  const visit = (directory: string, relative: string): void => {
    for (const entry of fs
      .readdirSync(directory, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name))) {
      const child = path.join(directory, entry.name);
      const name = relative === "" ? entry.name : `${relative}/${entry.name}`;
      hash.update(entry.isDirectory() ? `d:${name}\n` : `f:${name}:`);
      if (entry.isDirectory()) visit(child, name);
      else hash.update(fs.readFileSync(child)).update("\n");
    }
  };
  visit(root, "");
  return hash.digest("hex");
}

describe(
  "isolated restore operational observation security",
  () => {
    it("observes a real restore only after commit with the exact safe proof", async () => {
      const f = fixture();
      try {
        const prepared = await prepareRestore(f, "committed restore");
        const result = await f.authority.commitIsolatedRestore(
          OWNER,
          prepared.commitInput,
          f.capability,
        );
        assert.eq(result.status, "committed");
        assert.eq(
          loadVaultBackup(path.join(f.restoreParent, "committed restore"))
            .manifest.vaultId,
          f.authority.manifest.vaultId,
        );
        const rows = isolated(await transitionRows(f.root));
        assert.eq(rows.length, 1);
        const durablePlan = loadPreparedIsolatedRestore(
          f.root,
          "committed restore",
          prepared.plan.planHash,
          prepared.plan.backupHash,
        );
        assert.ok(durablePlan !== undefined);
        assert.eq(rows[0], {
          event: "owner_operational_transition",
          transitionId: ownerOperationalTransitionId({
            operationKind: "isolated_restore",
            operationId: prepared.plan.planHash,
            state: "complete",
          }),
          operationKind: "isolated_restore",
          operationId: prepared.plan.planHash,
          state: "complete",
          at: rows[0]!.at,
          planHash: prepared.plan.planHash,
          restorePlanHash: durablePlan!.restorePlanHash,
          fileHash: prepared.plan.backupHash,
          sourceRevision: prepared.plan.sourceRevision,
        });
      } finally {
        f.cleanup();
      }
    });

    it("records cleanup_pending and recovered complete once, while no-op recovery stays inert", async () => {
      const f = fixture();
      const mutableFs = createRequire(import.meta.url)("node:fs") as {
        unlinkSync: typeof fs.unlinkSync;
      };
      const originalUnlink = mutableFs.unlinkSync;
      try {
        const prepared = await prepareRestore(f, "cleanup restore");
        let injected = false;
        mutableFs.unlinkSync = ((target: fs.PathLike) => {
          if (!injected && path.basename(String(target)) === "CLEANUP") {
            injected = true;
            throw new Error("SCOPED_FINAL_RESTORE_CLEANUP_FAILURE");
          }
          return originalUnlink(target);
        }) as typeof fs.unlinkSync;
        syncBuiltinESMExports();
        const pending = await f.authority.commitIsolatedRestore(
          OWNER,
          prepared.commitInput,
          f.capability,
        );
        assert.ok(injected);
        assert.eq(pending.status, "cleanup_pending");
        mutableFs.unlinkSync = originalUnlink;
        syncBuiltinESMExports();

        const pendingRows = isolated(await transitionRows(f.root));
        assert.eq(
          pendingRows.map((row) => row.state),
          ["cleanup_pending"],
        );
        const firstAt = pendingRows[0]!.at;
        f.tick();
        const recovered = await f.authority.recoverIsolatedRestoreDestination(
          OWNER,
          prepared.outcomeInput,
          f.capability,
        );
        assert.eq(recovered.status, "committed");
        const completeRows = isolated(await transitionRows(f.root));
        assert.eq(
          completeRows.map((row) => row.state),
          ["cleanup_pending", "complete"],
        );
        assert.eq(completeRows[0]!.at, firstAt);

        f.tick();
        assert.eq(
          (
            await f.authority.recoverIsolatedRestoreDestination(
              OWNER,
              prepared.outcomeInput,
              f.capability,
            )
          ).status,
          "committed",
        );
        const afterNoOp = isolated(await transitionRows(f.root));
        assert.eq(afterNoOp, completeRows);
        assert.eq(afterNoOp[0]!.at, firstAt);
      } finally {
        mutableFs.unlinkSync = originalUnlink;
        syncBuiltinESMExports();
        f.cleanup();
      }
    });

    it("does not amplify conflicting evidence and preserves identical retry time", async () => {
      for (const conflict of [false, true]) {
        const f = fixture();
        try {
          const prepared = await prepareRestore(
            f,
            conflict ? "conflicting restore" : "identical restore",
          );
          const state = "complete" as const;
          const at = "2026-01-01T00:00:00.000Z";
          const durablePlan = loadPreparedIsolatedRestore(
            f.root,
            prepared.commitInput.destinationName,
            prepared.plan.planHash,
            prepared.plan.backupHash,
          );
          assert.ok(durablePlan !== undefined);
          const existing = {
            event: "owner_operational_transition" as const,
            transitionId: ownerOperationalTransitionId({
              operationKind: "isolated_restore",
              operationId: prepared.plan.planHash,
              state,
            }),
            operationKind: "isolated_restore" as const,
            operationId: prepared.plan.planHash,
            state,
            at,
            planHash: prepared.plan.planHash,
            restorePlanHash: durablePlan!.restorePlanHash,
            fileHash: conflict ? "f".repeat(64) : prepared.plan.backupHash,
            sourceRevision: prepared.plan.sourceRevision,
          };
          await eventLog(f.root).append(existing);
          const result = await f.authority.commitIsolatedRestore(
            OWNER,
            prepared.commitInput,
            f.capability,
          );
          assert.eq(result.status, "committed");
          const rows = isolated(await transitionRows(f.root));
          assert.eq(rows, [existing]);
          assert.eq(rows[0]!.at, at);
        } finally {
          f.cleanup();
        }
      }
    });

    it("returns an accepted pending result without observing pre-publication failure", async () => {
      const f = fixture();
      const mutableFs = createRequire(import.meta.url)("node:fs") as {
        linkSync: typeof fs.linkSync;
      };
      const originalLink = mutableFs.linkSync;
      try {
        const prepared = await prepareRestore(f, "pending restore");
        const destination = path.join(f.restoreParent, "pending restore");
        let injected = false;
        mutableFs.linkSync = ((source: fs.PathLike, target: fs.PathLike) => {
          if (
            !injected &&
            String(target).startsWith(`${destination}${path.sep}`)
          ) {
            injected = true;
            throw new Error("SCOPED_DESTINATION_PUBLICATION_FAILURE");
          }
          return originalLink(source, target);
        }) as typeof fs.linkSync;
        syncBuiltinESMExports();
        const result = await f.authority.commitIsolatedRestore(
          OWNER,
          prepared.commitInput,
          f.capability,
        );
        assert.ok(injected);
        assert.eq(result, { status: "pending" });
        assert.eq(isolated(await transitionRows(f.root)), []);
      } finally {
        mutableFs.linkSync = originalLink;
        syncBuiltinESMExports();
        f.cleanup();
      }
    });

    it("swallows append failure after durable restore, export, and backup publication", async () => {
      for (const kind of ["restore", "export", "backup"] as const) {
        const f = fixture();
        const mutableFs = createRequire(import.meta.url)("node:fs") as {
          writeSync: typeof fs.writeSync;
        };
        const originalWrite = mutableFs.writeSync;
        const eventPath = eventLog(f.root).path;
        let injected = false;
        try {
          const prepared =
            kind === "restore"
              ? await prepareRestore(f, "append failure restore")
              : undefined;
          const exportPlan =
            kind === "export"
              ? await f.authority.previewPortableExport(OWNER, {
                  directory: f.transfer,
                  filename: "durable.mem",
                })
              : undefined;
          const beforeCount = (await transitionRows(f.root)).length;
          mutableFs.writeSync = ((
            descriptor: number,
            buffer: Uint8Array,
            offset?: number,
            length?: number,
            position?: number | null,
          ) => {
            const bytes = Buffer.from(buffer).subarray(
              offset ?? 0,
              (offset ?? 0) + (length ?? buffer.byteLength),
            );
            const targetStats = fs.existsSync(eventPath)
              ? fs.statSync(eventPath)
              : undefined;
            const descriptorStats = fs.fstatSync(descriptor);
            if (
              !injected &&
              targetStats !== undefined &&
              targetStats.dev === descriptorStats.dev &&
              targetStats.ino === descriptorStats.ino &&
              bytes.includes(Buffer.from('"owner_operational_transition"'))
            ) {
              injected = true;
              throw new Error("PRIVATE_OBSERVATION_APPEND_FAILURE");
            }
            return originalWrite(
              descriptor,
              buffer,
              offset ?? 0,
              length ?? buffer.byteLength,
              position ?? null,
            );
          }) as typeof fs.writeSync;
          syncBuiltinESMExports();

          if (kind === "restore") {
            const result = await f.authority.commitIsolatedRestore(
              OWNER,
              prepared!.commitInput,
              f.capability,
            );
            assert.eq(result.status, "committed");
            assert.eq(
              loadVaultBackup(
                path.join(f.restoreParent, "append failure restore"),
              ).manifest.vaultId,
              f.authority.manifest.vaultId,
            );
          } else if (kind === "export") {
            const result = await f.authority.commitPortableExport(OWNER, {
              directory: f.transfer,
              filename: "durable.mem",
              planHash: exportPlan!.planHash,
              sourceHash: exportPlan!.sourceHash,
              destinationHash: exportPlan!.destinationHash,
              secretReviewApproved: true,
            });
            assert.ok(fs.existsSync(path.join(f.transfer, "durable.mem")));
            assert.ok(result.outputHash.length === 64);
          } else {
            const result = await f.authority.createBackup(
              OWNER,
              "durable-backup.mbak",
            );
            assert.ok(
              fs.existsSync(
                path.join(vaultPaths(f.root).backups, result.filename),
              ),
            );
          }
          assert.ok(injected, `${kind} observation fault did not run`);
          assert.eq((await transitionRows(f.root)).length, beforeCount);
        } finally {
          mutableFs.writeSync = originalWrite;
          syncBuiltinESMExports();
          f.cleanup();
        }
      }
    });

    it("unknown, status, and failed pre-intent calls cannot manufacture restore history", async () => {
      const f = fixture();
      try {
        const fake = {
          destinationParent: f.restoreParent,
          destinationName: "never prepared",
          planHash: "a".repeat(64),
          backupHash: "b".repeat(64),
        };
        const before = treeDigest(f.root);
        assert.eq(
          await f.authority.recoverIsolatedRestoreDestination(
            OWNER,
            fake,
            f.capability,
          ),
          { status: "unknown" },
        );
        assert.eq(
          f.authority.isolatedRestoreStatus(OWNER, fake, f.capability),
          {
            status: "unknown",
          },
        );
        assert.eq(isolated(await transitionRows(f.root)), []);
        assert.eq(treeDigest(f.root), before);

        const prepared = await prepareRestore(f, "pre-intent conflict");
        fs.mkdirSync(path.join(f.restoreParent, "pre-intent conflict"), {
          mode: 0o700,
        });
        await assert.rejects(async () => {
          await f.authority.commitIsolatedRestore(
            OWNER,
            prepared.commitInput,
            f.capability,
          );
        });
        assert.eq(isolated(await transitionRows(f.root)), []);
      } finally {
        f.cleanup();
      }
    });
  },
  ["integration", "security"],
);
