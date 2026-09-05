import { assert, describe, it } from "@memori/testkit";
import { openBrowserOwnerSession } from "@memori/api-client/browser-owner";
import type { BrowserOwnerSession } from "@memori/api-client/browser-owner";
import type { DaemonClient } from "@memori/api-client";

function legacyUndefinedOptions(
  node: DaemonClient,
  browser: BrowserOwnerSession,
): void {
  const nodeResult = node.ownerActivityList!(undefined, { timeoutMs: 1 });
  const browserResult = browser.activityList(undefined, { timeoutMs: 1 });
  void nodeResult;
  void browserResult;
}
void legacyUndefinedOptions;

const TOKEN = "a".repeat(64);
const status = {
  vault: { id: "vault_client_security", indexRevision: 1, available: true },
  counts: {
    records: 0,
    policies: 0,
    handoffs: 0,
    tombstones: 0,
    proposals: 0,
    receipts: 0,
  },
  provider: { id: "none", ok: true },
  loopback: true,
};
const coverage = {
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
    directory: "absent",
    artifactLimit: 32,
    aggregateByteLimit: 67_108_864,
  },
  isolatedRestore: { scope: "unavailable" },
  ownerMemoryMutation: { scope: "recent_durable_outcomes", limit: 32 },
  ownerAssistantMutation: { scope: "recent_durable_outcomes", limit: 32 },
} as const;
const exportRow = {
  kind: "portable_export",
  id: "a".repeat(64),
  state: "recorded_attempt",
  planHash: "b".repeat(64),
  outputHash: "c".repeat(64),
  preparedAt: "2026-01-01T00:00:00.000Z",
};
function response(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    headers: { "content-type": "application/json" },
  });
}
function page(
  schema: 1 | 2,
  activities: unknown[],
  overrides: Record<string, unknown> = {},
) {
  return schema === 1
    ? {
        kind: "owner_activity_list",
        schema: "memori-owner-activity-list/1",
        vaultId: "vault_client_security",
        vaultRevision: "1",
        normalizedFilters: {},
        activities,
        ...overrides,
      }
    : {
        kind: "owner_activity_list",
        schema: "memori-owner-activity-list/2",
        vaultId: "vault_client_security",
        vaultRevision: "1",
        normalizedFilters: { includeOperational: true },
        coverage,
        activities,
        ...overrides,
      };
}
async function resultFor(body: unknown, operational = true) {
  let calls = 0;
  const opened = await openBrowserOwnerSession("http://127.0.0.1:8787", TOKEN, {
    pageOrigin: "http://127.0.0.1:4173",
    serviceWorkerControlled: false,
    fetchImpl: async (input) => {
      calls++;
      return new URL(String(input)).pathname === "/status"
        ? response(status)
        : response(body);
    },
  });
  if (!opened.ok) throw new Error("session failed");
  const result = operational
    ? await opened.value.session.activityList({ includeOperational: true })
    : await opened.value.session.activityList();
  opened.value.session.close();
  return { result, calls };
}

describe("owner operational client security", () => {
  it("rejects contradictory v2 coverage and source caps once without echo", async () => {
    const canary = "SECRET_CLIENT_CANARY";
    const cases = [
      page(2, [exportRow], {
        coverage: {
          ...coverage,
          portableExport: { ...coverage.portableExport, limit: 32 },
          backupArtifact: { ...coverage.backupArtifact, canary },
        },
      }),
      page(2, [
        {
          kind: "backup_artifact",
          id: "d".repeat(64),
          filenameHash: "a".repeat(64),
          fileHash: "b".repeat(64),
          vaultId: "vault_x",
          sourceRevision: 0,
          byteLength: 1,
        },
      ]),
      page(2, [
        {
          kind: "isolated_restore",
          id: "d".repeat(64),
          planHash: "a".repeat(64),
          restorePlanHash: "b".repeat(64),
          fileHash: "c".repeat(64),
          sourceRevision: 0,
          recordCount: 0,
          policyCount: 0,
          tombstoneCount: 0,
          status: "unknown",
        },
      ]),
      page(
        2,
        Array.from({ length: 33 }, (_, i) => ({
          ...exportRow,
          id: i.toString(16).padStart(64, "0"),
        })),
      ),
    ];
    for (const body of cases) {
      const { result, calls } = await resultFor(body);
      assert.eq(result.ok, false);
      assert.eq(calls, 2);
      assert.ok(!JSON.stringify(result).includes(canary));
    }
  });

  it("keeps v1 raw-id duplicates distinct from v2 kind-pair identity and selector versions", async () => {
    const receipt = {
      kind: "receipt",
      id: "same_id",
      timestamp: "2026-01-01T00:00:00.000Z",
      assistantId: "assistant_x",
      operation: "search",
      declaredPurpose: "test",
      policyId: "policy_x",
      policyVersion: 1,
      vaultRevision: "1",
      returnedCount: 0,
      redactedCount: 0,
      omittedCount: 0,
      payloadHash: "a".repeat(64),
      estimatedTokens: 0,
      durationMs: 0,
    };
    const event = {
      kind: "audit_event",
      id: "same_id",
      timestamp: "2026-01-01T00:00:00.000Z",
      eventType: "index_rebuild",
      actor: "owner",
      counts: { entries: 1 },
    };
    assert.eq(
      (await resultFor(page(1, [receipt, event]), false)).result.ok,
      false,
    );
    const pairPage = page(
      2,
      [
        exportRow,
        {
          kind: "backup_artifact",
          id: exportRow.id,
          filenameHash: "a".repeat(64),
          fileHash: "b".repeat(64),
          vaultId: "vault_x",
          sourceRevision: 0,
          byteLength: 1,
        },
      ],
      {
        coverage: {
          ...coverage,
          backupArtifact: { ...coverage.backupArtifact, directory: "present" },
        },
      },
    );
    assert.eq((await resultFor(pairPage)).result.ok, true);
    assert.eq(
      (
        await resultFor(
          page(1, [], { normalizedFilters: { includeOperational: true } }),
          false,
        )
      ).result.ok,
      false,
    );
    assert.eq(
      (await resultFor(page(2, [], { normalizedFilters: {} }))).result.ok,
      false,
    );
    assert.eq(
      (await resultFor(page(2, [], { vaultRevision: "x".repeat(17) }))).result
        .ok,
      false,
    );
  });
});
