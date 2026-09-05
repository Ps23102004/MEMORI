import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { assert, describe, it } from "@memori/testkit";
import {
  handoffCapsuleContentHash,
  type HandoffCapsuleV1,
} from "@memori/schema";
import {
  createLocalBackup,
  loadVaultBackup,
  openOrCreateVault,
  parseBackupFileAny,
  restoreBackupIsolated,
  serializeBackupFileAny,
  vaultPaths,
} from "@memori/vault";

describe("V2 isolated restore", () => {
  it("preserves V2 framing through an isolated restore strict round trip", () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "memori-v2-restore-"));
    try {
      if (process.platform !== "win32") fs.chmodSync(base, 0o700);
      const source = path.join(base, "source");
      const vaultId = "vault_v2_restore";
      openOrCreateVault(source, vaultId);
      createLocalBackup(source, "source.mbak");
      const parent = path.join(base, "destinations");
      fs.mkdirSync(parent, { mode: 0o700 });
      const result = restoreBackupIsolated({
        backupDirectory: vaultPaths(source).backups,
        backupFilename: "source.mbak",
        destinationParent: parent,
        destinationName: "restored",
        expectedVaultId: vaultId,
      });
      assert.eq(result.status, "restored");
      const restored = loadVaultBackup(path.join(parent, "restored"));
      assert.eq(restored.schema, "memori-backup/2");
      assert.eq(
        Buffer.from(serializeBackupFileAny(restored)),
        fs.readFileSync(path.join(vaultPaths(source).backups, "source.mbak")),
      );
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });

  it("restores populated handoffs and history across an isolated roundtrip with exact bytes and schemas", () => {
    const base = fs.mkdtempSync(
      path.join(os.tmpdir(), "memori-v2-restore-populated-"),
    );
    try {
      if (process.platform !== "win32") fs.chmodSync(base, 0o700);
      const source = path.join(base, "source");
      const vaultId = "vault_v2_populated";
      openOrCreateVault(source, vaultId);

      const now = "2026-09-05T12:00:00.000Z";
      function makeHandoff(id: string, version: number): HandoffCapsuleV1 {
        const payload: Omit<HandoffCapsuleV1, "contentHash"> = {
          schemaVersion: 1,
          id,
          version,
          projectId: "project_backup_v2_restore",
          title: `handoff title ${version}`,
          goal: "preserve strict handoff state across v2 restore",
          currentState: "ready",
          completed: [],
          decisions: [],
          openTasks: [],
          blockers: [],
          constraints: [],
          failedApproaches: [],
          relevantFiles: [],
          nextRecommendedAction: "verify",
          memoryIds: [],
          tokenBudget: 1,
          status: "approved",
          createdAt: now,
          updatedAt: now,
        };
        return { ...payload, contentHash: handoffCapsuleContentHash(payload) };
      }

      function writeCapsule(
        root: string,
        capsuleValue: HandoffCapsuleV1,
        history = false,
      ): void {
        const target = history
          ? path.join(
              vaultPaths(root).historyHandoffs,
              `${capsuleValue.id}.v${String(capsuleValue.version)}.json`,
            )
          : path.join(vaultPaths(root).handoffs, `${capsuleValue.id}.json`);
        fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
        fs.writeFileSync(target, JSON.stringify(capsuleValue), { mode: 0o600 });
      }

      // Active handoff with history: h1 versions 1, 2 (history) and 3 (current)
      const h1v1 = makeHandoff("handoff_alpha", 1);
      const h1v2 = makeHandoff("handoff_alpha", 2);
      const h1v3 = makeHandoff("handoff_alpha", 3);
      writeCapsule(source, h1v1, true);
      writeCapsule(source, h1v2, true);
      writeCapsule(source, h1v3, false);

      // Another active current handoff without history: h2 version 1
      const h2v1 = makeHandoff("handoff_beta", 1);
      writeCapsule(source, h2v1, false);

      // Tombstoned handoff: h3 in current handoffs, but tombstoned in audit/tombstones.jsonl
      const h3v1 = makeHandoff("handoff_deleted", 1);
      writeCapsule(source, h3v1, false);
      const tombstoneLine = `${JSON.stringify({
        schemaVersion: 1,
        id: "tomb_handoff_v2_restore",
        kind: "handoff",
        targetId: "handoff_deleted",
        deletedAt: now,
        reason: "obsolete",
      })}\n`;
      fs.appendFileSync(
        path.join(vaultPaths(source).audit, "tombstones.jsonl"),
        tombstoneLine,
        { mode: 0o600 },
      );

      // Create canonical V2 backup
      const publication = createLocalBackup(source, "populated.mbak");
      const backupPath = path.join(
        vaultPaths(source).backups,
        "populated.mbak",
      );
      const originalArchiveBytes = fs.readFileSync(backupPath);
      const originalArchiveHash = createHash("sha256")
        .update(originalArchiveBytes)
        .digest("hex");
      assert.eq(publication.fileHash, originalArchiveHash);

      const parsedArchive = parseBackupFileAny(originalArchiveBytes);
      assert.eq(parsedArchive.schema, "memori-backup/2");
      if (parsedArchive.schema === "memori-backup/2") {
        assert.eq(parsedArchive.handoffs.map((c) => c.id).sort(), [
          "handoff_alpha",
          "handoff_beta",
        ]);
        assert.eq(
          parsedArchive.handoffHistory
            .map((c) => `${c.id}.v${c.version}`)
            .sort(),
          ["handoff_alpha.v1", "handoff_alpha.v2"],
        );
      }

      // Isolated restore into separate destination
      const parent = path.join(base, "destinations");
      fs.mkdirSync(parent, { mode: 0o700 });
      const result = restoreBackupIsolated({
        backupDirectory: vaultPaths(source).backups,
        backupFilename: "populated.mbak",
        destinationParent: parent,
        destinationName: "restored_populated",
        expectedVaultId: vaultId,
      });
      assert.eq(result.status, "restored");
      assert.eq(result.fileHash, originalArchiveHash);
      assert.eq(result.byteLength, originalArchiveBytes.byteLength);

      const restoredRoot = path.join(parent, "restored_populated");
      const restored = loadVaultBackup(restoredRoot);
      assert.eq(restored.schema, "memori-backup/2");

      if (restored.schema === "memori-backup/2") {
        assert.eq(
          restored.handoffs.map((c) => ({ id: c.id, version: c.version })),
          [
            { id: "handoff_alpha", version: 3 },
            { id: "handoff_beta", version: 1 },
          ],
        );
        assert.eq(
          restored.handoffHistory.map((c) => ({
            id: c.id,
            version: c.version,
          })),
          [
            { id: "handoff_alpha", version: 1 },
            { id: "handoff_alpha", version: 2 },
          ],
        );
      }

      // Assert archive bytes match exact source backup
      const restoredArchiveBytes = Buffer.from(
        serializeBackupFileAny(restored),
      );
      assert.eq(restoredArchiveBytes, originalArchiveBytes);

      // Verify physical layout: tombstoned handoff is NOT published into restored destination
      assert.ok(
        fs.existsSync(
          path.join(vaultPaths(restoredRoot).handoffs, "handoff_alpha.json"),
        ),
      );
      assert.ok(
        fs.existsSync(
          path.join(vaultPaths(restoredRoot).handoffs, "handoff_beta.json"),
        ),
      );
      assert.ok(
        !fs.existsSync(
          path.join(vaultPaths(restoredRoot).handoffs, "handoff_deleted.json"),
        ),
      );
      assert.ok(
        fs.existsSync(
          path.join(
            vaultPaths(restoredRoot).historyHandoffs,
            "handoff_alpha.v1.json",
          ),
        ),
      );
      assert.ok(
        fs.existsSync(
          path.join(
            vaultPaths(restoredRoot).historyHandoffs,
            "handoff_alpha.v2.json",
          ),
        ),
      );
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });
});
