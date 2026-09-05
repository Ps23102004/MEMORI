import { assert, describe, it } from "@memori/testkit";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createRequire, syncBuiltinESMExports } from "node:module";

import {
  handoffCapsuleContentHash,
  type HandoffCapsuleV1,
} from "@memori/schema";
import {
  createLocalBackup,
  loadVaultBackup,
  openOrCreateVault,
  recoverIsolatedRestore,
  restoreBackupIsolated,
  serializeBackupFileAny,
  vaultPaths,
} from "@memori/vault";

const NOW = "2026-09-05T12:00:00.000Z";

function capsule(id: string, version: number): HandoffCapsuleV1 {
  const value: Omit<HandoffCapsuleV1, "contentHash"> = {
    schemaVersion: 1,
    id,
    version,
    projectId: "backup_v2_faults",
    title: `v${version}`,
    goal: "fault recovery",
    currentState: "ready",
    completed: [],
    decisions: [],
    openTasks: [],
    blockers: [],
    constraints: [],
    failedApproaches: [],
    relevantFiles: [],
    nextRecommendedAction: "recover",
    memoryIds: [],
    tokenBudget: 1,
    status: "approved",
    createdAt: NOW,
    updatedAt: NOW,
  };
  return { ...value, contentHash: handoffCapsuleContentHash(value) };
}

describe("backup V2 restore faults", () => {
  it(
    "recovers a V2 restore interrupted after tombstone-first output publication without changing source authority",
    () => {
      for (const faultTarget of [
        "tombstones.jsonl",
        "handoff_fault.v1.json",
        "handoff_fault.json",
        "COMMIT",
        "CLEANUP",
      ]) {
        const base = fs.mkdtempSync(path.join(os.tmpdir(), "memori-v2-fault-"));
        const require = createRequire(import.meta.url);
        const mutableFs = require("node:fs") as typeof import("node:fs");
        const originalLink = mutableFs.linkSync;
        let injected = false;
        try {
          const source = path.join(base, "source");
          const destinations = path.join(base, "destinations");
          const vaultId = "vault_backup_v2_fault";
          openOrCreateVault(source, vaultId);
          const old = capsule("handoff_fault", 1);
          const current = capsule("handoff_fault", 2);
          fs.writeFileSync(
            path.join(
              vaultPaths(source).historyHandoffs,
              "handoff_fault.v1.json",
            ),
            JSON.stringify(old),
          );
          fs.writeFileSync(
            path.join(vaultPaths(source).handoffs, "handoff_fault.json"),
            JSON.stringify(current),
          );
          const publication = createLocalBackup(source, "source.mbak");
          const sourceBytes = fs.readFileSync(
            path.join(vaultPaths(source).backups, publication.filename),
          );
          fs.mkdirSync(destinations, { mode: 0o700 });
          mutableFs.linkSync = ((from: fs.PathLike, to: fs.PathLike) => {
            if (!injected && String(to).endsWith(faultTarget)) {
              injected = true;
              throw new Error("V2_TEST_FAULT_AFTER_TOMBSTONES");
            }
            return originalLink(from, to);
          }) as typeof fs.linkSync;
          syncBuiltinESMExports();
          assert.throws(
            () =>
              void restoreBackupIsolated({
                backupDirectory: vaultPaths(source).backups,
                backupFilename: publication.filename,
                destinationParent: destinations,
                destinationName: "restored",
                expectedVaultId: vaultId,
              }),
          );
          assert.ok(injected);
          mutableFs.linkSync = originalLink;
          syncBuiltinESMExports();
          assert.eq(
            recoverIsolatedRestore({
              destinationParent: destinations,
              destinationName: "restored",
              expectedVaultId: vaultId,
            }).status,
            "recovered",
          );
          const destination = path.join(destinations, "restored");
          assert.eq(
            Buffer.from(serializeBackupFileAny(loadVaultBackup(destination))),
            sourceBytes,
          );
          assert.eq(
            Buffer.from(serializeBackupFileAny(loadVaultBackup(source))),
            sourceBytes,
          );
        } finally {
          mutableFs.linkSync = originalLink;
          syncBuiltinESMExports();
          fs.rmSync(base, { recursive: true, force: true });
        }
      }
    },
    ["integration", "security"],
  );
});
