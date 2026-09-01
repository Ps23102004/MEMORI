import { describe, it, assert } from "@memori/testkit";
import {
  atomicWrite,
  vaultPaths,
  rebuildIndex,
  deleteMemory,
  recordBody,
  openOrCreateVault,
} from "@memori/vault";
import { contentHashOf, type HandoffCapsuleV1 } from "@memori/schema";
import { tombstoneLog, type Tombstone } from "@memori/audit";
import { Authority, AuthorityError } from "@memori/daemon";
import { makeMemory, makePolicy, isoNow } from "./helpers.ts";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { createRequire, syncBuiltinESMExports } from "node:module";

async function tempVault(prefix: string): Promise<string> {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function recordMarkdown(record: ReturnType<typeof makeMemory>): string {
  return `---\nid: ${record.id}\n---\n${recordBody(record)}\n`;
}

function memoryTombstone(memoryId: string): Tombstone {
  return {
    schemaVersion: 1,
    id: `tomb_${memoryId}`,
    targetId: memoryId,
    kind: "memory",
    reason: "user-requested",
    deletedAt: isoNow(),
  };
}

function handoffInput(
  id: string,
  overrides: Partial<Omit<HandoffCapsuleV1, "contentHash">> = {},
): Omit<HandoffCapsuleV1, "contentHash"> {
  return {
    schemaVersion: 1,
    id,
    version: 1,
    projectId: "project_delete",
    title: `Deletion handoff ${id}`,
    sourceAssistantId: "assistant_source",
    targetAssistantId: "assistant_delete",
    goal: "Continue deletion verification",
    currentState: "Deletion boundary ready",
    completed: [],
    decisions: [],
    openTasks: [],
    blockers: [],
    constraints: [],
    failedApproaches: [],
    relevantFiles: [],
    nextRecommendedAction: "Verify deletion noninterference",
    memoryIds: [],
    tokenBudget: 800,
    status: "approved",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe(
  "deletion propagation & non-resurrection",
  () => {
    it("removes the record and blocks resurrection from a stale copy", async () => {
      const root = await tempVault("memori-del-");
      try {
        const dirs = vaultPaths(root);
        fs.mkdirSync(dirs.memories, { recursive: true });
        fs.mkdirSync(dirs.audit, { recursive: true });

        const m = makeMemory({
          canonicalText: "must be gone",
          status: "active",
        });
        openOrCreateVault(root, m.vaultId);
        await atomicWrite(
          path.join(dirs.memories, `${m.id}.md`),
          recordMarkdown(m),
        );

        let entries = rebuildIndex(root, []);
        assert.ok(
          entries.some((e) => e.id === m.id),
          "indexed before delete",
        );

        // Delete: tombstone first, then remove canonical, then purge projection.
        const tombPath = path.join(dirs.audit, "tombstones.jsonl");
        const tombstone = memoryTombstone(m.id);
        await tombstoneLog(root).append(tombstone);
        const res = await deleteMemory(root, m.id, [tombstone]);
        assert.ok(res.removedCanonical, "canonical file removed");
        assert.ok(res.indexPurged, "projection purged");
        assert.ok(!res.cleanupPending, "cleanup completed");
        assert.ok(
          !fs.existsSync(path.join(dirs.memories, `${m.id}.md`)),
          "canonical .md removed",
        );

        // A STALE copy of the same id (e.g. restored from a backup) must NOT
        // resurrect the record, because the tombstone is consulted on rebuild.
        fs.mkdirSync(dirs.quarantine, { recursive: true });
        const stale = {
          ...m,
          canonicalText: "zombie",
          status: "active" as const,
        };
        stale.contentHash = contentHashOf(stale);
        fs.writeFileSync(
          path.join(dirs.memories, `${m.id}.md`),
          recordMarkdown(stale),
        );
        const raw = fs
          .readFileSync(tombPath, "utf8")
          .trim()
          .split("\n")
          .filter(Boolean);
        const tombstones = raw.map((line) => JSON.parse(line));
        const after = rebuildIndex(root, tombstones);
        assert.ok(
          !after.some((e) => e.id === m.id),
          "deleted id absent from rebuilt index even with a stale copy present",
        );
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("fails closed on symlink and non-regular canonical entries without following targets", async () => {
      const root = await tempVault("memori-del-special-");
      try {
        const dirs = vaultPaths(root);
        openOrCreateVault(root, "vault_local");
        const outside = path.join(root, "outside-target.txt");
        fs.writeFileSync(outside, "outside must survive");

        const symlinkId = "mem_delete_symlink";
        const symlinkPath = path.join(dirs.memories, `${symlinkId}.md`);
        fs.symlinkSync(outside, symlinkPath);
        const symlinkTombstone = memoryTombstone(symlinkId);
        const symlinkResult = await deleteMemory(root, symlinkId, [
          symlinkTombstone,
        ]);
        assert.eq(symlinkResult, {
          removedCanonical: false,
          indexPurged: true,
          cleanupPending: true,
        });
        assert.eq(fs.readFileSync(outside, "utf8"), "outside must survive");
        assert.ok(fs.lstatSync(symlinkPath).isSymbolicLink());

        const directoryId = "mem_delete_directory";
        const directoryPath = path.join(dirs.memories, `${directoryId}.md`);
        fs.mkdirSync(directoryPath);
        const directoryResult = await deleteMemory(root, directoryId, [
          symlinkTombstone,
          memoryTombstone(directoryId),
        ]);
        assert.eq(directoryResult, {
          removedCanonical: false,
          indexPurged: true,
          cleanupPending: true,
        });
        assert.ok(fs.lstatSync(directoryPath).isDirectory());
        assert.eq(fs.readFileSync(outside, "utf8"), "outside must survive");
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("replaces a projection-file symlink without following it and rejects an index-directory symlink", async () => {
      const base = await tempVault("memori-projection-link-");
      const root = path.join(base, "vault");
      try {
        const dirs = vaultPaths(root);
        openOrCreateVault(root, "vault_local");
        const record = makeMemory({ vaultId: "vault_local" });
        await atomicWrite(
          path.join(dirs.memories, `${record.id}.md`),
          recordMarkdown(record),
        );

        const externalFile = path.join(base, "external-projection-sentinel");
        fs.writeFileSync(externalFile, "external file unchanged", {
          mode: 0o600,
        });
        const projectionPath = path.join(dirs.index, "projection.json");
        fs.symlinkSync(externalFile, projectionPath);
        const rebuilt = rebuildIndex(root, []);
        assert.ok(rebuilt.some((entry) => entry.id === record.id));
        assert.eq(
          fs.readFileSync(externalFile, "utf8"),
          "external file unchanged",
        );
        assert.ok(fs.lstatSync(projectionPath).isFile());
        assert.ok(!fs.lstatSync(projectionPath).isSymbolicLink());
        assert.eq(fs.readdirSync(dirs.index), ["projection.json"]);

        fs.unlinkSync(projectionPath);
        fs.rmdirSync(dirs.index);
        const externalDirectory = path.join(base, "external-index");
        fs.mkdirSync(externalDirectory);
        const externalDirectorySentinel = path.join(
          externalDirectory,
          "sentinel",
        );
        fs.writeFileSync(externalDirectorySentinel, "directory unchanged", {
          mode: 0o600,
        });
        fs.symlinkSync(externalDirectory, dirs.index);
        const cleanup = await deleteMemory(root, record.id, [
          memoryTombstone(record.id),
        ]);
        assert.eq(cleanup, {
          removedCanonical: true,
          indexPurged: false,
          cleanupPending: true,
        });
        assert.eq(
          fs.readFileSync(externalDirectorySentinel, "utf8"),
          "directory unchanged",
        );
        assert.eq(fs.readdirSync(externalDirectory), ["sentinel"]);
      } finally {
        fs.rmSync(base, { recursive: true, force: true });
      }
    });
  },
  ["unit", "security"],
);

describe(
  "Authority deletion transaction",
  () => {
    it("is tombstone-first, idempotent, and rebuilds from the complete deletion set", async () => {
      const root = await tempVault("memori-authority-delete-");
      try {
        const authority = new Authority({
          root,
          vaultId: "vault_local",
          createIfMissing: true,
          now: isoNow,
        });
        authority.open();
        const first = makeMemory({
          vaultId: "vault_local",
          canonicalText: "first independently deleted marker",
        });
        const second = makeMemory({
          vaultId: "vault_local",
          canonicalText: "second independently deleted marker",
        });
        await authority.createDurableRecord(first);
        await authority.createDurableRecord(second);
        await authority.rebuild();

        const receiptCountBefore = (await authority.receipts()).length;
        const deletedFirst = await authority.deleteMemory(
          first.id,
          "owner requested deletion",
        );
        assert.eq(deletedFirst, {
          tombstoned: true,
          alreadyTombstoned: false,
          removedCanonical: true,
          indexPurged: true,
          cleanupPending: false,
        });
        const retriedFirst = await authority.deleteMemory(
          first.id,
          "owner retried deletion",
        );
        assert.eq(retriedFirst, {
          tombstoned: false,
          alreadyTombstoned: true,
          removedCanonical: false,
          indexPurged: true,
          cleanupPending: false,
        });
        const deletedSecond = await authority.deleteMemory(
          second.id,
          "second deletion",
        );
        assert.ok(deletedSecond.tombstoned);
        assert.ok(!deletedSecond.cleanupPending);

        const absentId = "mem_delete_absent";
        const absent = await authority.deleteMemory(absentId, "absent delete");
        assert.eq(absent, {
          tombstoned: true,
          alreadyTombstoned: false,
          removedCanonical: false,
          indexPurged: true,
          cleanupPending: false,
        });
        const absentRetry = await authority.deleteMemory(
          absentId,
          "absent retry",
        );
        assert.ok(absentRetry.alreadyTombstoned);
        assert.ok(!absentRetry.tombstoned);

        const tombstones = await tombstoneLog(root).readAll();
        assert.eq(
          tombstones.filter(
            (entry) => entry.kind === "memory" && entry.targetId === first.id,
          ).length,
          1,
        );
        assert.eq(
          tombstones.find((entry) => entry.targetId === first.id)
            ?.contentHashAtDelete,
          first.contentHash,
        );
        assert.eq(
          tombstones.filter((entry) => entry.kind === "memory").length,
          3,
        );
        assert.eq(
          (await authority.receipts()).length,
          receiptCountBefore,
          "deletion does not fabricate an access receipt",
        );

        // Simulate two independent, hash-valid stale restores. A rebuild must
        // consult every persisted tombstone, not merely the newest one.
        const dirs = vaultPaths(root);
        await atomicWrite(
          path.join(dirs.memories, `${first.id}.md`),
          recordMarkdown(first),
        );
        await atomicWrite(
          path.join(dirs.memories, `${second.id}.md`),
          recordMarkdown(second),
        );
        const rebuilt = await authority.rebuild();
        assert.eq(rebuilt.entries, 0);
        const projection = JSON.parse(
          fs.readFileSync(path.join(dirs.index, "projection.json"), "utf8"),
        ) as Array<{ id: string }>;
        assert.ok(!projection.some((entry) => entry.id === first.id));
        assert.ok(!projection.some((entry) => entry.id === second.id));

        const search = await authority.search(
          { role: "owner" },
          { query: "independently deleted marker", purpose: "review" },
        );
        const preview = await authority.preview(
          { role: "owner" },
          { query: "independently deleted marker", purpose: "review" },
        );
        const output = JSON.stringify([search.passport, preview.passport]);
        assert.ok(!output.includes(first.id));
        assert.ok(!output.includes(second.id));
        assert.ok(!output.includes("first independently deleted marker"));
        assert.ok(!output.includes("second independently deleted marker"));

        const status = authority.status();
        assert.eq(
          status.counts.records,
          2,
          "status reports residual stale files",
        );
        assert.eq(status.counts.tombstones, 3);
        const deleteEvents = (await authority.events()).filter(
          (entry) => entry.event === "delete_memory",
        );
        assert.eq(deleteEvents.length, 5);
        assert.ok(
          deleteEvents.some(
            (entry) =>
              entry.memoryId === first.id &&
              entry.tombstoned === true &&
              entry.cleanupPending === false,
          ),
        );
        assert.ok(
          deleteEvents.some(
            (entry) =>
              entry.memoryId === first.id && entry.alreadyTombstoned === true,
          ),
        );
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("does no cleanup when tombstone append fails", async () => {
      const root = await tempVault("memori-delete-append-fail-");
      try {
        const authority = new Authority({
          root,
          vaultId: "vault_local",
          createIfMissing: true,
          now: isoNow,
        });
        authority.open();
        let malformedReasonError: unknown;
        try {
          await authority.deleteMemory(
            "mem_malformed_reason",
            "bad\ud800reason",
          );
        } catch (error) {
          malformedReasonError = error;
        }
        if (!(malformedReasonError instanceof AuthorityError))
          throw new Error("expected a bounded authority validation error");
        assert.eq(malformedReasonError.code, "invalid_request");
        assert.eq(await tombstoneLog(root).readAll(), []);
        const record = makeMemory({
          vaultId: "vault_local",
          canonicalText: "append failure marker",
        });
        await authority.createDurableRecord(record);
        await authority.rebuild();
        const dirs = vaultPaths(root);
        const canonicalPath = path.join(dirs.memories, `${record.id}.md`);
        const beforeCanonical = fs.readFileSync(canonicalPath);
        const beforeProjection = fs.readFileSync(
          path.join(dirs.index, "projection.json"),
        );

        const auditBackup = path.join(root, "audit-backup");
        const attackerAudit = path.join(root, "attacker-audit");
        fs.renameSync(dirs.audit, auditBackup);
        fs.mkdirSync(attackerAudit);
        fs.symlinkSync(attackerAudit, dirs.audit);
        await assert.rejects(async () => {
          await authority.deleteMemory(record.id, "fail before append");
        });
        fs.unlinkSync(dirs.audit);
        fs.renameSync(auditBackup, dirs.audit);
        assert.eq((await tombstoneLog(root).readAll()).length, 0);
        assert.eq(fs.readdirSync(attackerAudit), []);
        assert.eq(
          fs.readFileSync(canonicalPath).toString("hex"),
          beforeCanonical.toString("hex"),
        );
        assert.eq(
          fs
            .readFileSync(path.join(dirs.index, "projection.json"))
            .toString("hex"),
          beforeProjection.toString("hex"),
        );
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("keeps deletion logical through cleanup failures and resumes with one tombstone", async () => {
      const canonicalRoot = await tempVault("memori-delete-canonical-fail-");
      const projectionRoot = await tempVault("memori-delete-projection-fail-");
      try {
        const canonicalAuthority = new Authority({
          root: canonicalRoot,
          vaultId: "vault_local",
          createIfMissing: true,
          now: isoNow,
        });
        canonicalAuthority.open();
        const canonicalRecord = makeMemory({
          vaultId: "vault_local",
          canonicalText: "canonical cleanup failure marker",
        });
        await canonicalAuthority.createDurableRecord(canonicalRecord);
        await canonicalAuthority.rebuild();
        const canonicalDirs = vaultPaths(canonicalRoot);
        const canonicalPath = path.join(
          canonicalDirs.memories,
          `${canonicalRecord.id}.md`,
        );
        const backupPath = path.join(canonicalRoot, "canonical-backup.md");
        fs.renameSync(canonicalPath, backupPath);
        fs.mkdirSync(canonicalPath);

        const canonicalFailure = await canonicalAuthority.deleteMemory(
          canonicalRecord.id,
          "canonical cleanup fails",
        );
        assert.ok(canonicalFailure.tombstoned);
        assert.ok(!canonicalFailure.removedCanonical);
        assert.ok(canonicalFailure.indexPurged);
        assert.ok(canonicalFailure.cleanupPending);
        const hiddenAfterCanonicalFailure = await canonicalAuthority.search(
          { role: "owner" },
          { query: "canonical cleanup failure marker", purpose: "review" },
        );
        assert.ok(
          !JSON.stringify(hiddenAfterCanonicalFailure).includes(
            "canonical cleanup failure marker",
          ),
        );
        fs.rmdirSync(canonicalPath);
        fs.renameSync(backupPath, canonicalPath);
        const canonicalRetry = await canonicalAuthority.deleteMemory(
          canonicalRecord.id,
          "canonical cleanup retry",
        );
        assert.ok(canonicalRetry.alreadyTombstoned);
        assert.ok(canonicalRetry.removedCanonical);
        assert.ok(canonicalRetry.indexPurged);
        assert.ok(!canonicalRetry.cleanupPending);
        assert.eq(
          (await tombstoneLog(canonicalRoot).readAll()).filter(
            (entry) => entry.targetId === canonicalRecord.id,
          ).length,
          1,
        );

        const projectionAuthority = new Authority({
          root: projectionRoot,
          vaultId: "vault_local",
          createIfMissing: true,
          now: isoNow,
        });
        projectionAuthority.open();
        const projectionRecord = makeMemory({
          vaultId: "vault_local",
          canonicalText: "projection cleanup failure marker",
        });
        await projectionAuthority.createDurableRecord(projectionRecord);
        await projectionAuthority.rebuild();
        const projectionDirs = vaultPaths(projectionRoot);
        const projectionPath = path.join(
          projectionDirs.index,
          "projection.json",
        );
        fs.unlinkSync(projectionPath);
        fs.mkdirSync(projectionPath);

        const projectionFailure = await projectionAuthority.deleteMemory(
          projectionRecord.id,
          "projection cleanup fails",
        );
        assert.ok(projectionFailure.tombstoned);
        assert.ok(projectionFailure.removedCanonical);
        assert.ok(
          projectionFailure.indexPurged,
          "runtime SQLite projection is purged even when compatibility JSON cleanup fails",
        );
        assert.ok(projectionFailure.cleanupPending);
        const hiddenAfterProjectionFailure = await projectionAuthority.preview(
          { role: "owner" },
          { query: "projection cleanup failure marker", purpose: "review" },
        );
        assert.ok(
          !JSON.stringify(hiddenAfterProjectionFailure).includes(
            "projection cleanup failure marker",
          ),
        );
        fs.rmdirSync(projectionPath);
        const projectionRetry = await projectionAuthority.deleteMemory(
          projectionRecord.id,
          "projection cleanup retry",
        );
        assert.ok(projectionRetry.alreadyTombstoned);
        assert.ok(!projectionRetry.removedCanonical);
        assert.ok(projectionRetry.indexPurged);
        assert.ok(!projectionRetry.cleanupPending);
        assert.eq(
          (await tombstoneLog(projectionRoot).readAll()).filter(
            (entry) => entry.targetId === projectionRecord.id,
          ).length,
          1,
        );
      } finally {
        fs.rmSync(canonicalRoot, { recursive: true, force: true });
        fs.rmSync(projectionRoot, { recursive: true, force: true });
      }
    });

    it("suppresses every handoff that references a tombstoned memory", async () => {
      const root = await tempVault("memori-delete-handoff-");
      try {
        const authority = new Authority({
          root,
          vaultId: "vault_local",
          createIfMissing: true,
          now: isoNow,
        });
        authority.open();
        const policy = makePolicy({
          assistantId: "assistant_delete",
          defaultProjectId: "project_delete",
          allowedScopes: [{ kind: "project", id: "project_delete" }],
          allowedPurposes: ["review", "handoff"],
        });
        const caller = {
          role: "assistant" as const,
          assistantId: "assistant_delete",
          policy,
        };
        const record = makeMemory({
          vaultId: "vault_local",
          canonicalText: "handoff tombstone secret marker",
          scope: { kind: "project", id: "project_delete" },
        });
        await authority.createDurableRecord(record);
        const good = await authority.createHandoff(
          handoffInput("handoff_delete_good", {
            goal: "safe surviving handoff goal",
            updatedAt: "2026-01-01T00:00:01.000Z",
          }),
        );
        const badTop = await authority.createHandoff(
          handoffInput("handoff_delete_bad_top", {
            goal: "top reference secret goal",
            memoryIds: [record.id],
            updatedAt: "2026-01-01T00:00:03.000Z",
          }),
        );
        const badDecision = await authority.createHandoff(
          handoffInput("handoff_delete_bad_decision", {
            goal: "nested reference secret goal",
            decisions: [
              {
                decision: "do not leak nested reference",
                memoryIds: [record.id],
              },
            ],
            updatedAt: "2026-01-01T00:00:04.000Z",
          }),
        );
        await authority.deleteMemory(record.id, "suppress capsule references");

        const explicitAssistant = await authority.readHandoff(caller, {
          handoffId: badTop.id,
        });
        const explicitOwner = await authority.readHandoff(
          { role: "owner" },
          { handoffId: badDecision.id },
        );
        assert.ok(explicitAssistant.handoff === undefined);
        assert.ok(explicitOwner.handoff === undefined);

        const latestAssistant = await authority.readHandoff(caller, {
          projectId: "project_delete",
        });
        const latestOwner = await authority.readHandoff(
          { role: "owner" },
          { projectId: "project_delete" },
        );
        const preview = await authority.preview(caller, {
          purpose: "review",
          projectId: "project_delete",
          includeActiveHandoff: true,
        });
        assert.eq(latestAssistant.handoff?.id, good.id);
        assert.eq(latestOwner.handoff?.id, good.id);
        assert.ok(
          preview.passport.items.some((item) =>
            item.ref.startsWith(`handoff:${good.id}@v`),
          ),
        );
        const assistantVisible = JSON.stringify([
          explicitAssistant,
          latestAssistant,
          preview,
        ]);
        assert.ok(!assistantVisible.includes(record.id));
        assert.ok(!assistantVisible.includes(badTop.id));
        assert.ok(!assistantVisible.includes(badDecision.id));
        assert.ok(
          !assistantVisible.includes("handoff tombstone secret marker"),
        );
        assert.ok(!assistantVisible.includes("top reference secret goal"));
        assert.ok(!assistantVisible.includes("nested reference secret goal"));

        const dirs = vaultPaths(root);
        assert.ok(
          fs.existsSync(path.join(dirs.handoffs, `${badTop.id}.json`)),
          "suppressed handoff remains as durable audit evidence",
        );
        assert.ok(
          fs.existsSync(path.join(dirs.handoffs, `${badDecision.id}.json`)),
        );
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("rejects zombie record and handoff writes without durable mutation", async () => {
      const root = await tempVault("memori-delete-zombie-");
      try {
        const authority = new Authority({
          root,
          vaultId: "vault_local",
          createIfMissing: true,
          now: isoNow,
        });
        authority.open();
        const record = makeMemory({
          vaultId: "vault_local",
          canonicalText: "zombie write marker",
        });
        await authority.createDurableRecord(record);
        await authority.deleteMemory(record.id, "block zombie writes");

        const dirs = vaultPaths(root);
        const beforeStatus = authority.status();
        const beforeManifest = fs.readFileSync(
          path.join(root, "manifest.json"),
          "utf8",
        );
        const beforeEvents = fs.readFileSync(
          path.join(dirs.audit, "events.jsonl"),
          "utf8",
        );
        await assert.rejects(async () => {
          await authority.createDurableRecord(record);
        });
        await assert.rejects(async () => {
          await authority.createHandoff(
            handoffInput("handoff_zombie_top", {
              memoryIds: [record.id],
            }),
          );
        });
        await assert.rejects(async () => {
          await authority.createHandoff(
            handoffInput("handoff_zombie_nested", {
              decisions: [
                {
                  decision: "must remain rejected",
                  memoryIds: [record.id],
                },
              ],
            }),
          );
        });
        assert.eq(authority.status(), beforeStatus);
        assert.eq(
          fs.readFileSync(path.join(root, "manifest.json"), "utf8"),
          beforeManifest,
        );
        assert.eq(
          fs.readFileSync(path.join(dirs.audit, "events.jsonl"), "utf8"),
          beforeEvents,
        );
        assert.ok(!fs.existsSync(path.join(dirs.memories, `${record.id}.md`)));
        assert.ok(
          !fs.existsSync(path.join(dirs.handoffs, "handoff_zombie_top.json")),
        );
        assert.ok(
          !fs.existsSync(
            path.join(dirs.handoffs, "handoff_zombie_nested.json"),
          ),
        );
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("serializes create and delete ordering deterministically", async () => {
      const createFirstRoot = await tempVault("memori-create-first-");
      const deleteFirstRoot = await tempVault("memori-delete-first-");
      try {
        const createFirst = new Authority({
          root: createFirstRoot,
          vaultId: "vault_local",
          createIfMissing: true,
          now: isoNow,
        });
        createFirst.open();
        const createdThenDeleted = makeMemory({
          vaultId: "vault_local",
          canonicalText: "create first ordering",
        });
        const createPromise =
          createFirst.createDurableRecord(createdThenDeleted);
        const deletePromise = createFirst.deleteMemory(
          createdThenDeleted.id,
          "ordered after create",
        );
        await createPromise;
        const deleted = await deletePromise;
        assert.ok(deleted.tombstoned);
        assert.ok(deleted.removedCanonical);
        assert.ok(
          !fs.existsSync(
            path.join(
              vaultPaths(createFirstRoot).memories,
              `${createdThenDeleted.id}.md`,
            ),
          ),
        );

        const deleteFirst = new Authority({
          root: deleteFirstRoot,
          vaultId: "vault_local",
          createIfMissing: true,
          now: isoNow,
        });
        deleteFirst.open();
        const deletedBeforeCreate = makeMemory({
          vaultId: "vault_local",
          canonicalText: "delete first ordering",
        });
        const firstDelete = deleteFirst.deleteMemory(
          deletedBeforeCreate.id,
          "ordered before create",
        );
        const rejectedCreate =
          deleteFirst.createDurableRecord(deletedBeforeCreate);
        const rejectedHandoff = deleteFirst.createHandoff(
          handoffInput("handoff_after_delete", {
            decisions: [
              {
                decision: "must remain ordered after deletion",
                memoryIds: [deletedBeforeCreate.id],
              },
            ],
          }),
        );
        assert.ok((await firstDelete).tombstoned);
        await assert.rejects(async () => {
          await rejectedCreate;
        });
        await assert.rejects(async () => {
          await rejectedHandoff;
        });
        assert.ok(
          !fs.existsSync(
            path.join(
              vaultPaths(deleteFirstRoot).memories,
              `${deletedBeforeCreate.id}.md`,
            ),
          ),
        );
        assert.ok(
          !fs.existsSync(
            path.join(
              vaultPaths(deleteFirstRoot).handoffs,
              "handoff_after_delete.json",
            ),
          ),
        );
      } finally {
        fs.rmSync(createFirstRoot, { recursive: true, force: true });
        fs.rmSync(deleteFirstRoot, { recursive: true, force: true });
      }
    });

    it("serializes rebuild publication with deletion so stale state cannot win", async () => {
      const root = await tempVault("memori-rebuild-delete-race-");
      const mutableFs = createRequire(import.meta.url)("node:fs") as {
        unlinkSync: typeof fs.unlinkSync;
      };
      const originalUnlink = mutableFs.unlinkSync;
      let releaseSnapshot: (() => void) | undefined;
      const snapshotGate = new Promise<void>((resolve) => {
        releaseSnapshot = resolve;
      });
      let signalSnapshot: (() => void) | undefined;
      const snapshotCaptured = new Promise<void>((resolve) => {
        signalSnapshot = resolve;
      });
      let rebuildPromise: ReturnType<Authority["rebuild"]> | undefined;
      let deletePromise: ReturnType<Authority["deleteMemory"]> | undefined;
      try {
        const authority = new Authority({
          root,
          vaultId: "vault_local",
          createIfMissing: true,
          now: isoNow,
        });
        authority.open();
        const record = makeMemory({
          vaultId: "vault_local",
          canonicalText: "rebuild delete publication race marker",
        });
        await authority.createDurableRecord(record);
        await authority.rebuild();
        const dirs = vaultPaths(root);
        const canonicalPath = path.join(dirs.memories, `${record.id}.md`);

        const originalSnapshot = Reflect.get(authority, "snapshot").bind(
          authority,
        );
        Reflect.set(authority, "snapshot", async () => {
          const captured = await originalSnapshot();
          signalSnapshot?.();
          await snapshotGate;
          return captured;
        });
        mutableFs.unlinkSync = ((candidate: fs.PathLike): void => {
          if (path.resolve(String(candidate)) === canonicalPath)
            throw new Error("injected canonical unlink failure");
          originalUnlink(candidate);
        }) as typeof fs.unlinkSync;
        syncBuiltinESMExports();

        rebuildPromise = authority.rebuild();
        await snapshotCaptured;
        let deleteSettled = false;
        deletePromise = authority
          .deleteMemory(record.id, "race deletion")
          .then((result) => {
            deleteSettled = true;
            return result;
          });
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.ok(
          !deleteSettled,
          "delete cannot overtake an in-flight serialized rebuild",
        );

        releaseSnapshot?.();
        const [rebuilt, deletion] = await Promise.all([
          rebuildPromise,
          deletePromise,
        ]);
        assert.ok(rebuilt.entries >= 1);
        assert.ok(deletion.tombstoned);
        assert.ok(!deletion.removedCanonical);
        assert.ok(deletion.indexPurged);
        assert.ok(deletion.cleanupPending);
        assert.ok(fs.existsSync(canonicalPath));
        const finalProjection: unknown = JSON.parse(
          fs.readFileSync(path.join(dirs.index, "projection.json"), "utf8"),
        );
        if (!Array.isArray(finalProjection))
          throw new Error("expected the durable projection array");
        assert.ok(
          !finalProjection.some(
            (entry: unknown) =>
              entry !== null &&
              typeof entry === "object" &&
              "id" in entry &&
              entry.id === record.id,
          ),
          "the tombstone-aware delete publishes after the earlier rebuild",
        );
      } finally {
        releaseSnapshot?.();
        const pending: Promise<unknown>[] = [];
        if (rebuildPromise !== undefined) pending.push(rebuildPromise);
        if (deletePromise !== undefined) pending.push(deletePromise);
        await Promise.allSettled(pending);
        mutableFs.unlinkSync = originalUnlink;
        syncBuiltinESMExports();
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("fails closed on forged or duplicate persisted tombstone rows before cleanup", async () => {
      const malformedRoot = await tempVault("memori-tombstone-malformed-");
      const duplicateRoot = await tempVault("memori-tombstone-duplicate-");
      try {
        for (const [root, duplicate] of [
          [malformedRoot, false],
          [duplicateRoot, true],
        ] as const) {
          const authority = new Authority({
            root,
            vaultId: "vault_local",
            createIfMissing: true,
            now: isoNow,
          });
          authority.open();
          const record = makeMemory({
            vaultId: "vault_local",
            canonicalText: `forged tombstone guard ${duplicate}`,
          });
          await authority.createDurableRecord(record);
          await authority.rebuild();
          const dirs = vaultPaths(root);
          const tombstonePath = path.join(dirs.audit, "tombstones.jsonl");
          if (duplicate) {
            const rows = [
              memoryTombstone("mem_other_first"),
              memoryTombstone("mem_other_second"),
            ].map((row) => ({ ...row, id: "tomb_duplicate_persisted" }));
            fs.writeFileSync(
              tombstonePath,
              `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`,
              { mode: 0o600 },
            );
          } else {
            fs.writeFileSync(tombstonePath, '{"schemaVersion":1}\n', {
              mode: 0o600,
            });
          }
          assert.throws(() => {
            void authority.status();
          });
          const canonicalPath = path.join(dirs.memories, `${record.id}.md`);
          const beforeCanonical = fs.readFileSync(canonicalPath);
          const beforeProjection = fs.readFileSync(
            path.join(dirs.index, "projection.json"),
          );
          await assert.rejects(async () => {
            await authority.deleteMemory(record.id, "must fail closed");
          });
          assert.eq(
            fs.readFileSync(canonicalPath).toString("hex"),
            beforeCanonical.toString("hex"),
          );
          assert.eq(
            fs
              .readFileSync(path.join(dirs.index, "projection.json"))
              .toString("hex"),
            beforeProjection.toString("hex"),
          );
        }
      } finally {
        fs.rmSync(malformedRoot, { recursive: true, force: true });
        fs.rmSync(duplicateRoot, { recursive: true, force: true });
      }
    });
  },
  ["integration", "security"],
);
