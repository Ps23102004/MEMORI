import { assert, describe, it } from "@memori/testkit";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Authority } from "@memori/daemon";
import { eventLog, receiptLog } from "@memori/audit";
import {
  validateOwnerActivityListResult,
  type AccessReceiptV1,
} from "@memori/schema";

function receipt(
  id: string,
  timestamp: string,
  projectId = "project_a",
): AccessReceiptV1 {
  return {
    schemaVersion: 1,
    id,
    timestamp,
    assistantId: "assistant_a",
    operation: "preview",
    declaredPurpose: "review",
    projectId,
    policyId: "policy_a",
    policyVersion: 2,
    vaultRevision: "1",
    returnedMemoryIds: [],
    returnedVersions: [],
    redactedMemoryIds: [],
    omittedReasonCounts: {},
    payloadHash: "a".repeat(64),
    estimatedTokens: 0,
    durationMs: 1,
  };
}

async function fixture(): Promise<{ authority: Authority; cleanup(): void }> {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "memori-activity-"));
  const root = path.join(base, "vault");
  const authority = new Authority({ root, createIfMissing: true });
  authority.open();
  await receiptLog(root).append(
    receipt("receipt_1", "2026-01-01T00:00:00.000Z"),
  );
  await receiptLog(root).append(
    receipt("receipt_2", "2026-01-02T00:00:00.000Z", "project_b"),
  );
  await eventLog(root).append({
    event: "index_rebuild",
    at: "2026-01-03T00:00:00.000Z",
    entries: 2,
    hostile: "must-not-cross",
  });
  return {
    authority,
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  };
}

describe("owner activity", () => {
  it("projects receipts and allowlisted events without raw fields and honors persisted filters", async () => {
    const f = await fixture();
    try {
      const rows = await f.authority.ownerActivityList({
        projectId: "project_a",
        limit: 10,
      });
      assert.eq(rows.activities.length, 1);
      assert.eq(rows.activities[0]?.kind, "receipt");
      const events = await f.authority.ownerActivityList({
        kind: "audit_event",
        limit: 10,
      });
      assert.eq(events.activities.length, 1);
      assert.ok(!Object.hasOwn(events.activities[0]!, "hostile"));
    } finally {
      f.cleanup();
    }
  });

  it("captures complete prefixes so append is stable and tampering is rejected", async () => {
    const f = await fixture();
    try {
      const first = await f.authority.ownerActivityList({ limit: 1 });
      assert.ok(first.nextCursor !== undefined);
      await receiptLog(f.authority.root).append(
        receipt("receipt_3", "2026-01-04T00:00:00.000Z"),
      );
      const second = await f.authority.ownerActivityList({
        limit: 1,
        cursor: first.nextCursor,
      });
      assert.eq(second.activities.length, 1);
      await assert.rejects(async () => {
        await f.authority.ownerActivityList({
          limit: 1,
          cursor: `${first.nextCursor}x`,
        });
      }, "cursor must reject");
    } finally {
      f.cleanup();
    }
  });

  it("rejects unknown, duplicate-equivalent, and malformed persisted activity sources", async () => {
    const f = await fixture();
    try {
      await assert.rejects(async () => {
        await f.authority.ownerActivityList({ eventType: "unrecognized" });
      }, "unknown event must reject");
      await eventLog(f.authority.root).append({
        event: "index_rebuild",
        at: "bad",
        entries: 1,
      });
      await assert.rejects(async () => {
        await f.authority.ownerActivityList();
      }, "malformed event must reject");
    } finally {
      f.cleanup();
    }
  });

  it("rejects hostile nested activity DTO fields and duplicate response identities", () => {
    const row = {
      kind: "receipt",
      id: "receipt_1",
      timestamp: "2026-01-01T00:00:00.000Z",
      assistantId: "assistant_a",
      operation: "preview",
      declaredPurpose: "review",
      policyId: "policy_a",
      policyVersion: 2,
      vaultRevision: "1",
      returnedCount: 0,
      redactedCount: 0,
      omittedCount: 0,
      payloadHash: "a".repeat(64),
      estimatedTokens: 0,
      durationMs: 0,
    };
    const envelope = {
      kind: "owner_activity_list",
      schema: "memori-owner-activity-list/1",
      vaultId: "vault_local",
      vaultRevision: "1",
      normalizedFilters: { limit: 50 },
      activities: [row, { ...row }],
    };
    assert.throws(() => validateOwnerActivityListResult(envelope));
    assert.throws(() =>
      validateOwnerActivityListResult({
        ...envelope,
        activities: [{ ...row, query: "must-not-cross" }],
      }),
    );
  });

  it("returns explicit owner receipt references only from a direct activity detail", async () => {
    const f = await fixture();
    try {
      await receiptLog(f.authority.root).append({
        ...receipt("receipt_detail", "2026-01-05T00:00:00.000Z"),
        returnedMemoryIds: ["memory_detail"],
        returnedVersions: [3],
        redactedMemoryIds: ["memory_redacted"],
        omittedReasonCounts: { scope_denied: 1 },
        queryHash: "b".repeat(64),
      });
      const detail = await f.authority.ownerActivityDetail(
        "receipt",
        "receipt_detail",
      );
      assert.eq(detail.activity.kind, "receipt");
      if (detail.activity.kind === "receipt") {
        assert.eq(detail.activity.returnedRefs, [
          { memoryId: "memory_detail", version: 3 },
        ]);
        assert.eq(detail.activity.redactedMemoryIds, ["memory_redacted"]);
        assert.eq(detail.activity.queryHash, "b".repeat(64));
      }
    } finally {
      f.cleanup();
    }
  });

  it("projects event targets and deletion outcomes through explicit metadata only", async () => {
    const f = await fixture();
    try {
      await eventLog(f.authority.root).append({
        event: "delete_memory",
        at: "2026-01-06T00:00:00.000Z",
        memoryId: "memory_deleted",
        tombstoned: true,
        alreadyTombstoned: false,
        removedCanonical: true,
        indexPurged: false,
        cleanupPending: true,
        privatePath: "/must-not-cross",
      });
      const page = await f.authority.ownerActivityList({
        eventType: "delete_memory",
      });
      assert.eq(page.activities.length, 1);
      const activity = page.activities[0];
      assert.eq(activity?.kind, "audit_event");
      if (activity?.kind === "audit_event") {
        assert.eq(activity.logicalTargetKind, "memory");
        assert.eq(activity.logicalTargetId, "memory_deleted");
        assert.eq(activity.booleans, {
          tombstoned: true,
          alreadyTombstoned: false,
          removedCanonical: true,
          indexPurged: false,
          cleanupPending: true,
        });
        assert.ok(!Object.hasOwn(activity, "privatePath"));
      }
    } finally {
      f.cleanup();
    }
  });

  it("keeps mutation and proposal decision operation associations coherent", async () => {
    const f = await fixture();
    try {
      await eventLog(f.authority.root).append({
        event: "owner_memory_mutation",
        mutationId: "mutation_expire",
        operation: "expire",
        targetMemoryId: "memory_expire",
        memoryId: "memory_expire",
        version: 2,
        contentHash: "c".repeat(64),
        at: "2026-01-07T00:00:00.000Z",
      });
      await eventLog(f.authority.root).append({
        event: "proposal_decision",
        at: "2026-01-08T00:00:00.000Z",
        proposalId: "proposal_merge",
        decision: "merge",
        operation: "create",
        status: "merged",
        decisionNotePresent: false,
        memoryId: "memory_merged",
        version: 1,
        contentHash: "d".repeat(64),
        duplicateIds: ["memory_duplicate"],
      });
      const events = await f.authority.ownerActivityList({
        kind: "audit_event",
        limit: 10,
      });
      const expire = events.activities.find(
        (row) =>
          row.kind === "audit_event" &&
          row.eventType === "owner_memory_mutation",
      );
      const merge = events.activities.find(
        (row) =>
          row.kind === "audit_event" && row.eventType === "proposal_decision",
      );
      assert.eq(
        expire?.kind === "audit_event"
          ? [
              expire.logicalTargetKind,
              expire.logicalTargetId,
              expire.targetMemoryId,
            ]
          : undefined,
        ["memory", "memory_expire", "memory_expire"],
      );
      assert.eq(
        merge?.kind === "audit_event"
          ? [
              merge.logicalTargetKind,
              merge.targetMemoryId,
              merge.decision,
              merge.status,
              merge.counts,
            ]
          : undefined,
        ["proposal", "memory_merged", "merge", "merged", { duplicateIds: 1 }],
      );
    } finally {
      f.cleanup();
    }
  });
});
