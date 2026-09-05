import { assert, describe, it } from "@memori/testkit";
import * as http from "node:http";

import { LoopbackDaemonClient, MemoriClientError } from "@memori/api-client";
import { openBrowserOwnerSession } from "@memori/api-client/browser-owner";

const ID = "a".repeat(64);
const PLAN = "b".repeat(64);
const OUTPUT = "c".repeat(64);
const TOKEN = "t".repeat(32);
const observedAt = "2026-01-02T03:04:05.678Z";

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
    entryLimit: 10_000,
    byteLimit: 8_388_608,
  },
  auditEvents: {
    scope: "full_bounded_log",
    capturedCount: 1,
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
const activity = {
  kind: "operational_event",
  id: ID,
  observedAt,
  operationKind: "portable_export",
  operationId: PLAN,
  state: "published",
  planHash: PLAN,
  outputHash: OUTPUT,
} as const;

function list(row: unknown) {
  return {
    kind: "owner_activity_list",
    schema: "memori-owner-activity-list/2",
    vaultId: "vault_client",
    vaultRevision: "1",
    normalizedFilters: { kind: "operational_event" },
    coverage,
    activities: [row],
  };
}

async function withServer(
  activityResponse: unknown,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = http.createServer((request, response) => {
    const payload =
      request.url === "/status"
        ? status
        : request.url === `/v1/owner/activity/operational_event/${ID}`
          ? {
              kind: "owner_activity_detail",
              schema: "memori-owner-activity-detail/2",
              vaultId: "vault_client",
              vaultRevision: "1",
              activity: activityResponse,
            }
          : list(activityResponse);
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify(payload));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string")
    throw new Error("listen");
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) =>
        error === undefined ? resolve() : reject(error),
      ),
    );
  }
}

describe("operational event client integration", () => {
  it("accepts the exact v2 transition in real Node and browser transports", async () => {
    await withServer(activity, async (baseUrl) => {
      const node = new LoopbackDaemonClient({ baseUrl, testOnlyToken: TOKEN });
      const nodeList = await node.ownerActivityList!({
        kind: "operational_event",
      });
      assert.eq(nodeList.activities[0]?.kind, "operational_event");
      const nodeDetail = await node.ownerActivityDetail!(
        "operational_event",
        ID,
      );
      assert.eq(nodeDetail.activity.id, ID);

      const opened = await openBrowserOwnerSession(baseUrl, TOKEN, {
        pageOrigin: "http://127.0.0.1:4173",
        serviceWorkerControlled: false,
      });
      assert.eq(opened.ok, true);
      if (!opened.ok) return;
      const browserList = await opened.value.session.activityList({
        kind: "operational_event",
      });
      assert.eq(browserList.ok, true);
      const browserDetail = await opened.value.session.activityDetail(
        "operational_event",
        ID,
      );
      assert.eq(browserDetail.ok, true);
      opened.value.session.close();
    });
  });

  it("rejects hostile unknown fields without echoing them in either transport", async () => {
    const canary = "SECRET_OPERATIONAL_EVENT_CANARY";
    await withServer({ ...activity, canary }, async (baseUrl) => {
      const node = new LoopbackDaemonClient({ baseUrl, testOnlyToken: TOKEN });
      let nodeError: unknown;
      try {
        await node.ownerActivityList!({ kind: "operational_event" });
      } catch (error) {
        nodeError = error;
      }
      assert.ok(nodeError instanceof MemoriClientError);
      if (nodeError instanceof MemoriClientError) {
        assert.eq(nodeError.code, "invalid_response");
        assert.ok(!nodeError.message.includes(canary));
      }
      const opened = await openBrowserOwnerSession(baseUrl, TOKEN, {
        pageOrigin: "http://127.0.0.1:4173",
        serviceWorkerControlled: false,
      });
      assert.eq(opened.ok, true);
      if (!opened.ok) return;
      const result = await opened.value.session.activityList({
        kind: "operational_event",
      });
      assert.eq(result.ok, false);
      if (!result.ok) assert.ok(!result.error.message.includes(canary));
      opened.value.session.close();
    });
  });
});
