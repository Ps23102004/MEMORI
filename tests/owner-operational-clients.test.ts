import { assert, describe, it } from "@memori/testkit";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

import {
  openBrowserOwnerSession,
  type BrowserOwnerActivityList,
  type BrowserOwnerOperationalActivityDetail,
  type BrowserOwnerOperationalActivityList,
  type BrowserOwnerResult,
  type BrowserOwnerSession,
} from "@memori/api-client/browser-owner";
import type {
  DaemonClient,
  OwnerActivityFilters,
  OwnerActivityListResult,
  OwnerOperationalActivityDetailResult,
  OwnerOperationalActivityListResult,
} from "@memori/api-client";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
type Assert<T extends true> = T;
function assertOverloads(
  nodeClient: DaemonClient,
  browserClient: BrowserOwnerSession,
  dynamicFilters: OwnerActivityFilters,
): void {
  const nodeDefault = nodeClient.ownerActivityList!();
  const nodeV1 = nodeClient.ownerActivityList!({ kind: "receipt" });
  const nodeV2 = nodeClient.ownerActivityList!({ includeOperational: true });
  const nodeDynamic = nodeClient.ownerActivityList!(dynamicFilters);
  const browserV1 = browserClient.activityList();
  const browserV2 = browserClient.activityList({ includeOperational: true });
  const browserOperationalDetail = browserClient.activityDetail(
    "portable_export",
    "a".repeat(64),
  );
  type _NodeDefault = Assert<
    Equal<typeof nodeDefault, Promise<OwnerActivityListResult>>
  >;
  type _NodeV1 = Assert<Equal<typeof nodeV1, Promise<OwnerActivityListResult>>>;
  type _NodeV2 = Assert<
    Equal<typeof nodeV2, Promise<OwnerOperationalActivityListResult>>
  >;
  type _NodeDynamic = Assert<
    Equal<
      typeof nodeDynamic,
      Promise<OwnerActivityListResult | OwnerOperationalActivityListResult>
    >
  >;
  type _BrowserV1 = Assert<
    Equal<
      typeof browserV1,
      Promise<BrowserOwnerResult<BrowserOwnerActivityList>>
    >
  >;
  type _BrowserV2 = Assert<
    Equal<
      typeof browserV2,
      Promise<BrowserOwnerResult<BrowserOwnerOperationalActivityList>>
    >
  >;
  type _BrowserDetail = Assert<
    Equal<
      typeof browserOperationalDetail,
      Promise<BrowserOwnerResult<BrowserOwnerOperationalActivityDetail>>
    >
  >;
  type _NodeOperationalDetail = OwnerOperationalActivityDetailResult;
  void (undefined as unknown as _NodeDefault);
  void (undefined as unknown as _NodeV1);
  void (undefined as unknown as _NodeV2);
  void (undefined as unknown as _NodeDynamic);
  void (undefined as unknown as _BrowserV1);
  void (undefined as unknown as _BrowserV2);
  void (undefined as unknown as _BrowserDetail);
  void (undefined as unknown as _NodeOperationalDetail);
}

const credential = "a".repeat(64);
const status = {
  vault: { id: "vault_client", indexRevision: 1, available: true },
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
    entryLimit: 10000,
    byteLimit: 8388608,
  },
  auditEvents: {
    scope: "full_bounded_log",
    capturedCount: 0,
    entryLimit: 10000,
    byteLimit: 8388608,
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
    aggregateByteLimit: 67108864,
  },
  isolatedRestore: { scope: "unavailable" },
  ownerMemoryMutation: { scope: "recent_durable_outcomes", limit: 32 },
  ownerAssistantMutation: { scope: "recent_durable_outcomes", limit: 32 },
} as const;
function response(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    headers: { "content-type": "application/json" },
  });
}
function v2(row: unknown, overrides: Record<string, unknown> = {}) {
  return {
    kind: "owner_activity_list",
    schema: "memori-owner-activity-list/2",
    vaultId: "vault_client",
    vaultRevision: "1",
    normalizedFilters: { includeOperational: true },
    coverage,
    activities: Array.isArray(row) ? row : [row],
    ...overrides,
  };
}
async function sessionFor(body: unknown, calls: { count: number }) {
  const opened = await openBrowserOwnerSession(
    "http://127.0.0.1:8787",
    credential,
    {
      pageOrigin: "http://127.0.0.1:4173",
      serviceWorkerControlled: false,
      fetchImpl: async (input) => {
        calls.count++;
        return new URL(String(input)).pathname === "/status"
          ? response(status)
          : response(body);
      },
    },
  );
  if (!opened.ok) throw new Error("session open failed");
  return opened.value.session;
}

describe("owner operational activity clients", () => {
  it("accepts exact v2 rows and rejects malformed coverage, row keys, and pair duplicates", async () => {
    const row = {
      kind: "portable_export",
      id: "a".repeat(64),
      state: "recorded_attempt",
      planHash: "b".repeat(64),
      outputHash: "c".repeat(64),
      preparedAt: "2026-01-01T00:00:00.000Z",
    };
    const compacted = {
      kind: "portable_import",
      id: "a".repeat(64),
      transactionId: "ptx_" + "d".repeat(32),
      planHash: "e".repeat(64),
      state: "compacted_outcome",
    };
    for (const [body, expected] of [
      [v2(row), true],
      [v2([row, compacted]), true],
      [v2({ ...row, canarynoecho: true }), false],
      [
        v2(row, {
          coverage: {
            ...coverage,
            portableExport: { scope: "recent_recorded_attempts", limit: 31 },
          },
        }),
        false,
      ],
      [v2([row, row]), false],
    ] as const) {
      const calls = { count: 0 };
      const session = await sessionFor(body, calls);
      const result = await session.activityList({ includeOperational: true });
      assert.eq(result.ok, expected);
      assert.eq(calls.count, 2, "one status and one GET; no retry");
      session.close();
    }
  });

  it("rejects invalid selectors locally and rejects a version or detail identity mismatch", async () => {
    const calls = { count: 0 };
    const session = await sessionFor(
      v2({
        kind: "portable_export",
        id: "a".repeat(64),
        state: "recorded_attempt",
        planHash: "b".repeat(64),
        outputHash: "c".repeat(64),
        preparedAt: "2026-01-01T00:00:00.000Z",
      }),
      calls,
    );
    assert.eq(
      (await session.activityList({ mutationOperation: "create" } as never)).ok,
      false,
    );
    assert.eq(
      (
        await session.activityList({
          includeOperational: false,
          kind: "portable_export",
        } as never)
      ).ok,
      false,
    );
    assert.eq(calls.count, 1);
    assert.eq(
      (await session.activityList()).ok,
      false,
      "v1 request cannot accept v2 envelope",
    );
    session.close();

    const detailCalls = { count: 0 };
    const wrongDetail = {
      kind: "owner_activity_detail",
      schema: "memori-owner-activity-detail/2",
      vaultId: "vault_client",
      vaultRevision: "1",
      activity: {
        kind: "portable_export",
        id: "d".repeat(64),
        state: "recorded_attempt",
        planHash: "b".repeat(64),
        outputHash: "c".repeat(64),
        preparedAt: "2026-01-01T00:00:00.000Z",
      },
    };
    const opened = await openBrowserOwnerSession(
      "http://127.0.0.1:8787",
      credential,
      {
        pageOrigin: "http://127.0.0.1:4173",
        serviceWorkerControlled: false,
        fetchImpl: async (input) => {
          detailCalls.count++;
          return new URL(String(input)).pathname === "/status"
            ? response(status)
            : response(wrongDetail);
        },
      },
    );
    if (!opened.ok) throw new Error("session open failed");
    assert.eq(
      (
        await opened.value.session.activityDetail(
          "portable_export",
          "a".repeat(64),
        )
      ).ok,
      false,
    );
    assert.eq(detailCalls.count, 2, "detail identity failure is not retried");
    opened.value.session.close();
  });

  it("builds the browser owner entry without a runtime Node builtin", async () => {
    const result = await build({
      entryPoints: [
        fileURLToPath(
          new URL(
            "../packages/api-client/src/browser-owner.ts",
            import.meta.url,
          ),
        ),
      ],
      bundle: true,
      platform: "browser",
      write: false,
      logLevel: "silent",
      conditions: ["source", "browser"],
    });
    assert.ok(result.outputFiles[0]!.text.length > 0);
  });

  it("fails fatal UTF-8 and oversized operational responses in one attempt", async () => {
    for (const reply of [
      new Response(new Uint8Array([0xc3, 0x28]), {
        headers: { "content-type": "application/json" },
      }),
      new Response("{}", {
        headers: {
          "content-type": "application/json",
          "content-length": String(512 * 1024 + 1),
        },
      }),
    ]) {
      let calls = 0;
      const opened = await openBrowserOwnerSession(
        "http://127.0.0.1:8787",
        credential,
        {
          pageOrigin: "http://127.0.0.1:4173",
          serviceWorkerControlled: false,
          fetchImpl: async (input) => {
            calls++;
            return new URL(String(input)).pathname === "/status"
              ? response(status)
              : reply;
          },
        },
      );
      if (!opened.ok) throw new Error("session open failed");
      assert.eq(
        (await opened.value.session.activityList({ includeOperational: true }))
          .ok,
        false,
      );
      assert.eq(calls, 2, "malformed response is never retried");
      opened.value.session.close();
    }
  });
});
