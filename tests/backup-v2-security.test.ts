import { assert, describe, it } from "@memori/testkit";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import {
  handoffCapsuleContentHash,
  type HandoffCapsuleV1,
} from "@memori/schema";
import {
  BACKUP_FILE_HEADER_BYTES,
  BACKUP_FILE_MAGIC,
  createBackupBundle,
  createBackupBundleV2,
  createLocalBackup,
  loadVaultBackup,
  openOrCreateVault,
  parseBackupFile,
  parseBackupFileAny,
  readOwnerHandoffHistory,
  restoreBackupIsolated,
  serializeBackupFile,
  serializeBackupFileAny,
  validateBackupBundleV2,
  vaultPaths,
} from "@memori/vault";
import type { Tombstone } from "@memori/audit";

const NOW = "2026-09-05T12:00:00.000Z";

function capsule(
  id: string,
  version: number,
  marker: string,
): HandoffCapsuleV1 {
  const value: Omit<HandoffCapsuleV1, "contentHash"> = {
    schemaVersion: 1,
    id,
    version,
    projectId: "backup_v2_security",
    title: marker,
    goal: marker,
    currentState: marker,
    completed: [],
    decisions: [],
    openTasks: [],
    blockers: [],
    constraints: [],
    failedApproaches: [],
    relevantFiles: [],
    nextRecommendedAction: marker,
    memoryIds: [],
    tokenBudget: 1,
    status: "approved",
    createdAt: NOW,
    updatedAt: NOW,
  };
  return { ...value, contentHash: handoffCapsuleContentHash(value) };
}

function writeCapsule(
  root: string,
  value: HandoffCapsuleV1,
  history = false,
): void {
  const file = history
    ? path.join(
        vaultPaths(root).historyHandoffs,
        `${value.id}.v${value.version}.json`,
      )
    : path.join(vaultPaths(root).handoffs, `${value.id}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
}

function base(vaultId = "vault_backup_v2_security") {
  return {
    manifest: {
      schemaVersion: 1 as const,
      vaultId,
      createdAt: NOW,
      updatedAt: NOW,
      indexRevision: 0,
      capabilities: [],
    },
    records: [],
    policies: [],
    tombstones: [],
    audit: { receipts: [], events: [] },
  };
}

describe("backup V2 security", () => {
  it(
    "retains populated current and v3/v4 history through isolated restore and strict owner reads",
    () => {
      const directory = fs.mkdtempSync(
        path.join(os.tmpdir(), "memori-v2-populated-"),
      );
      try {
        const source = path.join(directory, "source");
        const destinationParent = path.join(directory, "destinations");
        const vaultId = "vault_backup_v2_populated";
        openOrCreateVault(source, vaultId);
        const v3 = capsule("handoff_retained", 3, "v3");
        const v4 = capsule("handoff_retained", 4, "v4");
        const v5 = capsule("handoff_retained", 5, "v5");
        writeCapsule(source, v3, true);
        writeCapsule(source, v4, true);
        writeCapsule(source, v5);
        // A live file need not be canonical JSON bytes; backup must emit canonical bytes.
        fs.writeFileSync(
          path.join(
            vaultPaths(source).historyHandoffs,
            "handoff_retained.v3.json",
          ),
          `\n ${JSON.stringify(v3)}\n`,
          { mode: 0o600 },
        );
        const publication = createLocalBackup(source, "source.mbak");
        const sourceBytes = fs.readFileSync(
          path.join(vaultPaths(source).backups, "source.mbak"),
        );
        const archived = parseBackupFileAny(sourceBytes);
        assert.eq(archived.schema, "memori-backup/2");
        if (archived.schema !== "memori-backup/2")
          throw new Error("expected V2");
        assert.eq(
          archived.handoffs.map((row) => [
            row.id,
            row.version,
            row.contentHash,
          ]),
          [[v5.id, v5.version, v5.contentHash]],
        );
        assert.eq(
          archived.handoffHistory.map((row) => [
            row.id,
            row.version,
            row.contentHash,
          ]),
          [
            [v3.id, v3.version, v3.contentHash],
            [v4.id, v4.version, v4.contentHash],
          ],
        );
        assert.ok(sourceBytes.readUInt32BE(40) > 0);
        assert.ok(sourceBytes.readUInt32BE(44) > 0);
        fs.mkdirSync(destinationParent, { mode: 0o700 });
        const restored = restoreBackupIsolated({
          backupDirectory: vaultPaths(source).backups,
          backupFilename: publication.filename,
          destinationParent,
          destinationName: "restored",
          expectedVaultId: vaultId,
        });
        assert.eq(restored.status, "restored");
        const destination = path.join(destinationParent, "restored");
        const history = readOwnerHandoffHistory(destination, v5.id);
        assert.ok(history.available);
        if (!history.available)
          throw new Error("strict owner history unavailable");
        assert.eq(history.current?.contentHash, v5.contentHash);
        assert.eq(
          history.versions.map((row) => [row.id, row.version, row.contentHash]),
          [
            [v5.id, v5.version, v5.contentHash],
            [v4.id, v4.version, v4.contentHash],
            [v3.id, v3.version, v3.contentHash],
          ],
        );
        assert.eq(history.earliestRetainedVersion, 3);
        assert.eq(history.continuity, "contiguous_from_earliest_retained");
        assert.eq(
          Buffer.from(serializeBackupFileAny(loadVaultBackup(destination))),
          sourceBytes,
        );
        assert.eq(
          fs.readFileSync(
            path.join(
              vaultPaths(destination).historyHandoffs,
              "handoff_retained.v3.json",
            ),
            "utf8",
          ),
          JSON.stringify(archived.handoffHistory[0]),
        );
      } finally {
        fs.rmSync(directory, { recursive: true, force: true });
      }
    },
    ["integration", "security"],
  );

  it(
    "omits a normal tombstoned live handoff, and rejects a tombstoned archive row",
    () => {
      const directory = fs.mkdtempSync(
        path.join(os.tmpdir(), "memori-v2-tombstone-"),
      );
      try {
        const root = path.join(directory, "vault");
        openOrCreateVault(root, "vault_backup_v2_tombstone");
        const current = capsule("handoff_deleted", 2, "live-but-deleted");
        const retained = capsule("handoff_deleted", 1, "retained-but-deleted");
        writeCapsule(root, current);
        writeCapsule(root, retained, true);
        const tombstone: Tombstone = {
          schemaVersion: 1,
          id: "tomb_handoff_deleted",
          targetId: current.id,
          kind: "handoff",
          reason: "owner deletion",
          deletedAt: NOW,
        };
        fs.writeFileSync(
          path.join(vaultPaths(root).audit, "tombstones.jsonl"),
          `${JSON.stringify(tombstone)}\n`,
          { mode: 0o600 },
        );
        const live = loadVaultBackup(root);
        if (live.schema !== "memori-backup/2") throw new Error("expected V2");
        assert.eq(live.handoffs, []);
        assert.eq(live.handoffHistory, []);
        assert.throws(
          () =>
            void validateBackupBundleV2({
              ...createBackupBundleV2({
                ...base("vault_backup_v2_tombstone"),
                tombstones: [tombstone],
                handoffs: [],
                handoffHistory: [],
              }),
              handoffs: [current],
            }),
        );
      } finally {
        fs.rmSync(directory, { recursive: true, force: true });
      }
    },
    ["security"],
  );

  it(
    "keeps V1 header framing and reserved-zero rejection while dispatching V2 explicitly",
    () => {
      const v1 = Buffer.from(serializeBackupFile(createBackupBundle(base())));
      assert.eq(v1.subarray(0, 8).toString("ascii"), BACKUP_FILE_MAGIC);
      assert.eq(v1.readUInt16BE(8), 1);
      assert.eq(v1.readUInt32BE(12), BACKUP_FILE_HEADER_BYTES);
      assert.eq(v1.readUInt32BE(40), 0);
      assert.eq(v1.readUInt32BE(44), 0);
      assert.eq(parseBackupFileAny(v1).schema, "memori-backup/1");
      const reserved = Buffer.from(v1);
      reserved.writeUInt32BE(1, 40);
      assert.throws(() => void parseBackupFile(reserved));
      assert.throws(() => void parseBackupFileAny(reserved));
      const v2 = Buffer.from(
        serializeBackupFileAny(
          createBackupBundleV2({
            ...base(),
            handoffs: [capsule("handoff_dispatch", 2, "current")],
            handoffHistory: [capsule("handoff_dispatch", 1, "history")],
          }),
        ),
      );
      v2.writeUInt16BE(1, 8);
      assert.throws(() => void parseBackupFileAny(v2));
    },
    ["security"],
  );

  it(
    "rejects an oversized declared Handoff section from the header before decoding it",
    () => {
      // The payload is intentionally absent: rejection must be decided from
      // the bounded header length, before any section view/UTF-8/JSON work.
      const crafted = Buffer.alloc(BACKUP_FILE_HEADER_BYTES);
      crafted.write(BACKUP_FILE_MAGIC, 0, "ascii");
      crafted.writeUInt16BE(2, 8);
      crafted.writeUInt16BE(0, 10);
      crafted.writeUInt32BE(BACKUP_FILE_HEADER_BYTES, 12);
      crafted.writeUInt32BE(8 * 1024 * 1024 + 1025, 40);
      assert.throws(() => void parseBackupFileAny(crafted));
    },
    ["security"],
  );

  it(
    "rejects duplicate, conflicting, orphan, and gapped V2 Handoff topology",
    () => {
      const current = capsule("handoff_topology", 5, "current");
      const v3 = capsule("handoff_topology", 3, "v3");
      const v4 = capsule("handoff_topology", 4, "v4");
      const valid = createBackupBundleV2({
        ...base(),
        handoffs: [current],
        handoffHistory: [v3, v4],
      });
      assert.throws(
        () =>
          void validateBackupBundleV2({
            ...valid,
            handoffs: [current, current],
          }),
      );
      assert.throws(
        () =>
          void validateBackupBundleV2({
            ...valid,
            handoffHistory: [v3, v3],
          }),
      );
      assert.throws(
        () =>
          void validateBackupBundleV2({
            ...valid,
            handoffHistory: [v3],
          }),
      );
      assert.throws(
        () =>
          void validateBackupBundleV2({
            ...valid,
            handoffHistory: [capsule("orphan_handoff", 1, "orphan")],
          }),
      );
    },
    ["security"],
  );
});
