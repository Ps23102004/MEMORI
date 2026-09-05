import { assert, describe, it } from "@memori/testkit";

import {
  validateOwnerActivityListResult,
  validateOwnerOperationalActivityDetailResult,
  validateOwnerOperationalActivityListResult,
} from "@memori/schema";
import type { OwnerActivityCoverageV2 } from "@memori/schema";

const H = "a".repeat(64);
const H2 = "b".repeat(64);
const AT = "2026-01-02T03:04:05.678Z";

function coverage(): OwnerActivityCoverageV2 {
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
      capturedCount: 0,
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
    ownerAssistantMutation: {
      scope: "recent_durable_outcomes",
      limit: 32,
    },
  };
}

function list(activities: unknown[], filters: Record<string, unknown> = {}) {
  return {
    kind: "owner_activity_list",
    schema: "memori-owner-activity-list/2",
    vaultId: "vault_wire",
    vaultRevision: "1",
    normalizedFilters: { includeOperational: true, ...filters },
    coverage: coverage(),
    activities,
  };
}

function rejects(operation: () => void): void {
  let caught: unknown;
  try {
    operation();
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof Error, "validator must reject");
}

const rows = [
  {
    kind: "portable_export",
    id: H,
    state: "recorded_attempt",
    planHash: H,
    outputHash: H2,
    preparedAt: AT,
  },
  {
    kind: "portable_import",
    id: H,
    transactionId: `ptx_${"1".repeat(32)}`,
    planHash: H2,
    state: "pending",
    preparedAt: AT,
    admittedAt: AT,
  },
  {
    kind: "portable_import",
    id: H2,
    transactionId: `ptx_${"2".repeat(32)}`,
    planHash: H,
    state: "cleanup_pending",
    preparedAt: AT,
    admittedAt: AT,
    committedAt: AT,
  },
  {
    kind: "portable_import",
    id: "c".repeat(64),
    transactionId: `ptx_${"3".repeat(32)}`,
    planHash: H,
    state: "compacted_outcome",
  },
  {
    kind: "backup_artifact",
    id: H,
    filenameHash: H,
    fileHash: H2,
    vaultId: "vault_wire",
    sourceRevision: 0,
    byteLength: 1,
  },
  {
    kind: "isolated_restore",
    id: H,
    planHash: H,
    restorePlanHash: H2,
    fileHash: H,
    sourceRevision: 0,
    recordCount: 0,
    policyCount: 0,
    tombstoneCount: 0,
    status: "unknown",
  },
  {
    kind: "owner_memory_mutation",
    id: "mutation_create",
    mutationId: "mutation_create",
    operation: "create",
    status: "committed_with_index_rebuild_required",
    appliedAt: AT,
    memoryId: "memory_create",
    version: 1,
    contentHash: H,
  },
  {
    kind: "owner_memory_mutation",
    id: "mutation_update",
    mutationId: "mutation_update",
    operation: "update",
    status: "committed",
    appliedAt: AT,
    targetMemoryId: "memory_update",
    memoryId: "memory_update",
    version: 2,
    contentHash: H,
  },
  {
    kind: "owner_memory_mutation",
    id: "mutation_supersede",
    mutationId: "mutation_supersede",
    operation: "supersede",
    status: "committed",
    appliedAt: AT,
    targetMemoryId: "memory_old",
    memoryId: "memory_new",
    version: 1,
    contentHash: H,
  },
  {
    kind: "owner_memory_mutation",
    id: "mutation_delete",
    mutationId: "mutation_delete",
    operation: "delete",
    status: "cleanup_pending",
    appliedAt: AT,
    targetMemoryId: "memory_delete",
    memoryId: "memory_delete",
    deleted: true,
  },
  {
    kind: "owner_assistant_mutation",
    id: "assistant_create",
    mutationId: "assistant_create",
    assistantId: "assistant_wire",
    operation: "create",
    status: "committed",
    policyVersion: 1,
    appliedAt: AT,
  },
  {
    kind: "owner_assistant_mutation",
    id: "assistant_expiry",
    mutationId: "assistant_expiry",
    assistantId: "assistant_wire",
    operation: "set_expiry",
    status: "committed",
    policyVersion: 2,
    appliedAt: AT,
    expiresAt: AT,
  },
  {
    kind: "owner_assistant_mutation",
    id: "assistant_rotate",
    mutationId: "assistant_rotate",
    assistantId: "assistant_wire",
    operation: "rotate_credential",
    status: "committed",
    policyVersion: 3,
    appliedAt: AT,
    credentialRotated: true,
  },
] as const;

describe("owner operational Activity wire", () => {
  it("accepts every exact owning activity branch and exact detail rows", () => {
    for (const row of rows) {
      const page = list([row]);
      if (row.kind === "isolated_restore")
        page.coverage.isolatedRestore = {
          scope: "current_prepared_registry",
          registry: "present",
          planLimit: 32,
          statuses: "current_configured_destination_proof",
        };
      validateOwnerOperationalActivityListResult(page);
      validateOwnerOperationalActivityDetailResult({
        kind: "owner_activity_detail",
        schema: "memori-owner-activity-detail/2",
        vaultId: "vault_wire",
        vaultRevision: "1",
        activity: row,
      });
    }
  });

  it("enforces closed fields, matrices, hashes, dates, and identity relations", () => {
    const invalid = [
      { ...rows[0], outputHash: "A".repeat(64) },
      { ...rows[0], preparedAt: "2026-02-30T00:00:00.000Z" },
      { ...rows[1], transactionId: "transaction_1" },
      { ...rows[1], committedAt: AT },
      { ...rows[2], state: "committed", committedAt: undefined },
      { ...rows[3], admittedAt: AT },
      { ...rows[4], byteLength: 0 },
      { ...rows[5], status: "committed" },
      { ...rows[6], targetMemoryId: "memory_create" },
      { ...rows[7], memoryId: "different" },
      { ...rows[8], memoryId: "memory_old" },
      { ...rows[9], deleted: false },
      { ...rows[10], expiresAt: AT },
      { ...rows[11], expiresAt: "2026-02-30T00:00:00.000Z" },
      { ...rows[12], credentialRotated: false },
      { ...rows[12], token: "secret" },
    ];
    for (const row of invalid)
      rejects(() => validateOwnerOperationalActivityListResult(list([row])));
  });

  it("keeps v1 selection exact and validates explicit v2 selectors", () => {
    const v1 = {
      kind: "owner_activity_list",
      schema: "memori-owner-activity-list/1",
      vaultId: "vault_wire",
      vaultRevision: "1",
      normalizedFilters: {},
      activities: [],
    };
    validateOwnerActivityListResult(v1);
    rejects(() =>
      validateOwnerActivityListResult({
        ...v1,
        normalizedFilters: { includeOperational: true },
      }),
    );
    rejects(() =>
      validateOwnerOperationalActivityListResult(
        list([], { includeOperational: false }),
      ),
    );
    rejects(() =>
      validateOwnerOperationalActivityListResult({
        ...list([]),
        normalizedFilters: { mutationOperation: "create" },
      }),
    );
    validateOwnerOperationalActivityListResult(
      list([], { mutationOperation: "rotate_credential" }),
    );
  });

  it("uses the kind and owning id pair for duplicate detection", () => {
    validateOwnerOperationalActivityListResult(list([rows[0], rows[4]]));
    rejects(() =>
      validateOwnerOperationalActivityListResult(list([rows[0], rows[0]])),
    );
  });

  it("requires exact coverage constants and coherent absent source rows", () => {
    const badLimit = {
      ...list([]),
      coverage: {
        ...coverage(),
        portableExport: { scope: "recent_recorded_attempts", limit: 31 },
      },
    };
    rejects(() => validateOwnerOperationalActivityListResult(badLimit));

    const absentBackup = list([rows[4]]);
    absentBackup.coverage.backupArtifact.directory = "absent";
    rejects(() => validateOwnerOperationalActivityListResult(absentBackup));

    const unavailableRestore = list([rows[5]]);
    rejects(() =>
      validateOwnerOperationalActivityListResult(unavailableRestore),
    );

    const impossibleReceiptCount = list([
      {
        kind: "receipt",
        id: "receipt_wire",
        timestamp: AT,
        assistantId: "assistant_wire",
        operation: "search",
        declaredPurpose: "wire",
        policyId: "policy_wire",
        policyVersion: 1,
        vaultRevision: "1",
        returnedCount: 0,
        redactedCount: 0,
        omittedCount: 0,
        payloadHash: H,
        estimatedTokens: 0,
        durationMs: 0,
      },
    ]);
    rejects(() =>
      validateOwnerOperationalActivityListResult(impossibleReceiptCount),
    );

    const tooManyExports = Array.from({ length: 33 }, (_, index) => ({
      ...rows[0],
      id: index.toString(16).padStart(64, "0"),
    }));
    rejects(() =>
      validateOwnerOperationalActivityListResult(list(tooManyExports)),
    );

    const twoPendingImports = [1, 2].map((index) => ({
      ...rows[1],
      id: index.toString(16).padStart(64, "0"),
      transactionId: `ptx_${String(index).repeat(32)}`,
    }));
    rejects(() =>
      validateOwnerOperationalActivityListResult(list(twoPendingImports)),
    );
  });
});
