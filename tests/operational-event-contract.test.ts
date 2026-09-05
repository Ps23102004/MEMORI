import { assert, describe, it } from "@memori/testkit";
import {
  ownerOperationalTransitionId,
  validateBackupAuditEvent,
} from "@memori/audit";
import {
  validateOwnerActivityFilters,
  validateOwnerActivityListResult,
  validateOwnerOperationalActivityDetailResult,
  validateOwnerOperationalActivityListResult,
  portableImportOperationIdentity,
} from "@memori/schema";
import type { OwnerActivityCoverageV2 } from "@memori/schema";

const A = "a".repeat(64);
const B = "b".repeat(64);
const C = "c".repeat(64);
const AT = "2026-01-02T03:04:05.678Z";
const IMPORT_TRANSACTION_ID = `ptx_${"d".repeat(32)}`;
const IMPORT_OPERATION_ID = portableImportOperationIdentity(
  IMPORT_TRANSACTION_ID,
);

function transition(
  operationKind:
    | "portable_export"
    | "portable_import"
    | "backup_artifact"
    | "isolated_restore",
  operationId: string,
  state: "published" | "committed" | "cleanup_pending" | "complete",
) {
  return ownerOperationalTransitionId({ operationKind, operationId, state });
}

const privateRows = [
  {
    event: "owner_operational_transition",
    transitionId: transition("portable_export", A, "published"),
    operationKind: "portable_export",
    operationId: A,
    state: "published",
    at: AT,
    planHash: B,
    outputHash: C,
  },
  ...(["committed", "cleanup_pending"] as const).map((state) => ({
    event: "owner_operational_transition" as const,
    transitionId: transition("portable_import", IMPORT_OPERATION_ID, state),
    operationKind: "portable_import" as const,
    operationId: IMPORT_OPERATION_ID,
    state,
    at: AT,
    transactionId: IMPORT_TRANSACTION_ID,
    planHash: B,
  })),
  {
    event: "owner_operational_transition",
    transitionId: transition("backup_artifact", A, "published"),
    operationKind: "backup_artifact",
    operationId: A,
    state: "published",
    at: AT,
    artifactId: A,
    fileHash: B,
    sourceRevision: 0,
    byteLength: 1,
  },
  ...(["complete", "cleanup_pending"] as const).map((state) => ({
    event: "owner_operational_transition" as const,
    transitionId: transition("isolated_restore", A, state),
    operationKind: "isolated_restore" as const,
    operationId: A,
    state,
    at: AT,
    planHash: A,
    restorePlanHash: B,
    fileHash: C,
    sourceRevision: 0,
  })),
] as const;

function publicRow(row: (typeof privateRows)[number]) {
  const { event: _event, transitionId: id, at: observedAt, ...rest } = row;
  return { kind: "operational_event" as const, id, observedAt, ...rest };
}

function coverage(capturedCount = 10): OwnerActivityCoverageV2 {
  return {
    historicalComplete: false,
    receipts: {
      scope: "full_bounded_log",
      capturedCount: 0,
      entryLimit: 10_000,
      byteLimit: 8_388_608,
    },
    auditEvents: {
      scope: "full_bounded_log",
      capturedCount,
      entryLimit: 10_000,
      byteLimit: 8_388_608,
    },
    portableExport: { scope: "recent_recorded_attempts", limit: 32 },
    portableImport: {
      scope: "current_journal_plus_recent_checkpoint",
      recentLimit: 32,
      pendingLimit: 1,
    },
    backupArtifact: {
      scope: "current_artifacts",
      directory: "present",
      artifactLimit: 32,
      aggregateByteLimit: 67_108_864,
    },
    isolatedRestore: { scope: "unavailable" },
    ownerMemoryMutation: { scope: "recent_durable_outcomes", limit: 32 },
    ownerAssistantMutation: { scope: "recent_durable_outcomes", limit: 32 },
  };
}

function v2(activities: unknown[], capturedCount = 10) {
  return {
    kind: "owner_activity_list",
    schema: "memori-owner-activity-list/2",
    vaultId: "vault_contract",
    vaultRevision: "1",
    normalizedFilters: { kind: "operational_event" },
    coverage: coverage(capturedCount),
    activities,
  };
}

function rejects(fn: () => void) {
  assert.throws(fn);
}

describe("operational event contracts", () => {
  it("accepts every private and public transition branch", () => {
    for (const row of privateRows) {
      validateBackupAuditEvent(row);
      const activity = publicRow(row);
      validateOwnerOperationalActivityListResult(v2([activity]));
      validateOwnerOperationalActivityDetailResult({
        kind: "owner_activity_detail",
        schema: "memori-owner-activity-detail/2",
        vaultId: "vault_contract",
        vaultRevision: "1",
        activity,
      });
    }
  });

  it("rejects bad transition tuples, calendars, identities, fields, and relationships", () => {
    const row = privateRows[0];
    rejects(() => validateBackupAuditEvent({ ...row, transitionId: A }));
    rejects(() =>
      validateBackupAuditEvent({ ...row, at: "2026-02-30T00:00:00.000Z" }),
    );
    rejects(() =>
      validateBackupAuditEvent({
        ...privateRows[1],
        operationId: "a".repeat(63),
      }),
    );
    rejects(() =>
      validateBackupAuditEvent({
        ...privateRows[1],
        transactionId: "ptx_" + "A".repeat(32),
      }),
    );
    rejects(() =>
      validateBackupAuditEvent({ ...privateRows[3], artifactId: B }),
    );
    rejects(() => validateBackupAuditEvent({ ...privateRows[4], planHash: B }));
    rejects(() =>
      validateBackupAuditEvent({
        ...row,
        destination: "/private/vault",
        token: "canary",
      }),
    );
    rejects(() =>
      validateOwnerOperationalActivityListResult(
        v2([{ ...publicRow(row), transitionId: row.transitionId }]),
      ),
    );
    rejects(() =>
      validateOwnerOperationalActivityListResult(
        v2([{ ...publicRow(row), observedAt: "2026-02-30T00:00:00.000Z" }]),
      ),
    );
    rejects(() =>
      validateOwnerOperationalActivityListResult(
        v2([{ ...publicRow(privateRows[3]!), operationId: B }]),
      ),
    );
    rejects(() =>
      validateOwnerOperationalActivityListResult(
        v2([{ ...publicRow(row), path: "/private/vault" }]),
      ),
    );
  });

  it("keeps v1 closed and binds both public projections to one physical count", () => {
    validateOwnerActivityFilters({ kind: "operational_event" });
    rejects(() =>
      validateOwnerActivityListResult({
        kind: "owner_activity_list",
        schema: "memori-owner-activity-list/1",
        vaultId: "vault_contract",
        vaultRevision: "1",
        normalizedFilters: { kind: "operational_event" },
        activities: [],
      }),
    );
    const auditEvent = {
      kind: "audit_event",
      id: C,
      timestamp: AT,
      eventType: "quarantine",
      actor: "owner",
    };
    rejects(() =>
      validateOwnerOperationalActivityListResult(
        v2([auditEvent, publicRow(privateRows[0])], 1),
      ),
    );
    validateOwnerOperationalActivityListResult(
      v2([auditEvent, publicRow(privateRows[0])], 2),
    );
  });
});
