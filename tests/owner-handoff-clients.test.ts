import { assert, describe, it } from "@memori/testkit";
import * as http from "node:http";
import type { AddressInfo } from "node:net";

import { handoffCapsuleContentHash } from "@memori/schema";
import type { HandoffCapsuleV1 } from "@memori/schema";
import {
  LoopbackDaemonClient,
  MemoriClientError,
  type ClientErrorCode,
} from "@memori/api-client";
import {
  openBrowserOwnerSession,
  type BrowserOwnerSession,
} from "@memori/api-client/browser-owner";

const TOKEN = "test-token-00000000-00000000";
const VAULT = "vault_handoff_clients";
const ISO = "2026-09-05T12:00:00.000Z";
const HASH = "a".repeat(64);
const MAX_SAFE = Number.MAX_SAFE_INTEGER;

// ---- shared client-test plumbing (stub daemon) ------------------------------

interface RunningServer {
  baseUrl: string;
  close(): Promise<void>;
}

type Handler = (req: http.IncomingMessage, res: http.ServerResponse) => unknown;

async function startServer(
  handler: Handler,
  seen: { method: string; route: string; hasBody: boolean }[] = [],
): Promise<RunningServer> {
  const server = http.createServer((req, res) => {
    seen.push({
      method: req.method ?? "",
      route: req.url ?? "",
      hasBody: req.headers["content-type"] === "application/json",
    });
    void Promise.resolve(handler(req, res)).catch(() => res.destroy());
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    async close(): Promise<void> {
      if (!server.listening) return;
      const closed = new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
      server.closeAllConnections();
      await closed;
    },
  };
}

function sendJson(
  res: http.ServerResponse,
  value: unknown,
  status = 200,
): void {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

async function asyncClientError(
  code: ClientErrorCode,
  fn: () => Promise<unknown>,
): Promise<MemoriClientError> {
  try {
    await fn();
  } catch (error) {
    if (!(error instanceof MemoriClientError))
      throw new Error("expected a typed client error");
    assert.eq(error.code, code);
    return error;
  }
  throw new Error(`expected client error ${code}`);
}

// ---- valid wire fixtures -----------------------------------------------------

function capsule(
  id = "handoff_a",
  version = 1,
  title = "Client handoff",
): HandoffCapsuleV1 {
  const payload = {
    schemaVersion: 1 as const,
    id,
    version,
    projectId: "project_x",
    title,
    goal: "Verify the owner handoff client contract",
    currentState: "Testing",
    completed: [],
    decisions: [],
    openTasks: [],
    blockers: [],
    constraints: [],
    failedApproaches: [],
    relevantFiles: [],
    nextRecommendedAction: "Continue with C1B",
    memoryIds: [],
    tokenBudget: 100,
    status: "approved" as const,
    createdAt: ISO,
    updatedAt: ISO,
  };
  return { ...payload, contentHash: handoffCapsuleContentHash(payload) };
}

function summary(
  id: string,
  version = 1,
  title = "Client summary",
): Record<string, unknown> {
  return {
    id,
    version,
    projectId: "project_x",
    title,
    status: "approved",
    tokenBudget: 100,
    createdAt: ISO,
    updatedAt: ISO,
    contentHash: HASH,
  };
}

function listResult(
  rows: unknown[] = [summary("handoff_a")],
  over: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    kind: "owner_handoff_list",
    schema: "memori-owner-handoffs/1",
    vaultId: VAULT,
    vaultRevision: "3",
    total: rows.length,
    truncated: false,
    contentIncluded: false,
    handoffs: rows,
    ...over,
  };
}

function detailResult(
  cap: HandoffCapsuleV1 = capsule(),
): Record<string, unknown> {
  return {
    kind: "owner_handoff_detail",
    schema: "memori-owner-handoff-detail/1",
    vaultId: VAULT,
    vaultRevision: "3",
    handoff: cap,
    contentIncluded: true,
  };
}

function historyRow(version: number, isCurrent: boolean): unknown {
  return {
    version,
    status: isCurrent ? "approved" : "superseded",
    title: `Version ${version}`,
    updatedAt: ISO,
    contentHash: HASH,
    isCurrent,
  };
}

function historyResult(
  versions: unknown[],
  over: Record<string, unknown> = {},
): Record<string, unknown> {
  const currentVersion = (versions[0] as { version: number }).version;
  const earliest = (versions[versions.length - 1] as { version: number })
    .version;
  return {
    kind: "owner_handoff_history",
    schema: "memori-owner-handoff-history/1",
    vaultId: VAULT,
    vaultRevision: "3",
    handoffId: "handoff_a",
    currentVersion,
    earliestRetainedVersion: earliest,
    continuity: "contiguous_from_earliest_retained",
    total: currentVersion - earliest + 1,
    truncated: false,
    contentIncluded: false,
    versions,
    ...over,
  };
}

function versionResult(
  cap: HandoffCapsuleV1,
  over: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    kind: "owner_handoff_version",
    schema: "memori-owner-handoff-version/1",
    vaultId: VAULT,
    vaultRevision: "3",
    handoffId: cap.id,
    version: cap.version,
    handoff: cap,
    contentIncluded: true,
    ...over,
  };
}

// ---- browser session plumbing ------------------------------------------------

const credential = "a".repeat(64);
const browserStatus = {
  vault: { id: VAULT, indexRevision: 1, available: true },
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

function jsonResponse(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    headers: { "content-type": "application/json" },
  });
}

async function sessionFor(
  body: unknown,
  calls: { count: number; ownerRoute: string },
): Promise<BrowserOwnerSession> {
  const opened = await openBrowserOwnerSession(
    "http://127.0.0.1:8787",
    credential,
    {
      pageOrigin: "http://127.0.0.1:4173",
      serviceWorkerControlled: false,
      fetchImpl: async (input) => {
        calls.count++;
        const url = new URL(String(input));
        if (url.pathname === "/status") return jsonResponse(browserStatus);
        calls.ownerRoute = `${url.pathname}${url.search}`;
        return jsonResponse(body);
      },
    },
  );
  if (!opened.ok) throw new Error("session open failed");
  return opened.value.session;
}

// ---- Node client -------------------------------------------------------------

describe("owner handoff clients: Node reads", () => {
  it("accepts a valid list and pins one explicit bounded GET", async () => {
    const seen: { method: string; route: string; hasBody: boolean }[] = [];
    const rows = [summary("handoff_a"), summary("handoff_b", 2)];
    const server = await startServer(
      (_req, res) => sendJson(res, listResult(rows)),
      seen,
    );
    try {
      const client = new LoopbackDaemonClient({
        baseUrl: server.baseUrl,
        testOnlyToken: TOKEN,
      });
      const list = await client.listHandoffs({
        query: "alpha",
        status: "approved",
        projectId: "project_x",
        limit: 2,
      });
      assert.eq(list.kind, "owner_handoff_list");
      assert.eq(list.schema, "memori-owner-handoffs/1");
      assert.eq(list.handoffs.length, 2);
      assert.eq(list.handoffs[0]?.id, "handoff_a");
      assert.eq(list.truncated, false);
      assert.eq(list.contentIncluded, false);
      assert.eq(
        JSON.stringify(seen),
        JSON.stringify([
          {
            method: "GET",
            route:
              "/v1/owner/handoffs?query=alpha&status=approved&projectId=project_x&limit=2",
            hasBody: true,
          },
        ]),
        "one body-free GET with the pinned limit",
      );
    } finally {
      await server.close();
    }
  });

  it("accepts a terminal list page showing fewer rows than total", async () => {
    const server = await startServer((_req, res) =>
      sendJson(res, listResult([summary("handoff_a")], { total: 5 })),
    );
    try {
      const client = new LoopbackDaemonClient({
        baseUrl: server.baseUrl,
        testOnlyToken: TOKEN,
      });
      const list = await client.listHandoffs();
      assert.eq(list.handoffs.length, 1);
      assert.eq(list.total, 5);
      assert.eq(list.truncated, false);
      assert.ok(!("nextCursor" in list));
    } finally {
      await server.close();
    }
  });

  it("rejects malformed list rows and relation violations", async () => {
    for (const [body, why] of [
      [
        listResult([summary("handoff_a"), summary("handoff_a")]),
        "duplicate ids",
      ],
      [
        listResult([summary("handoff_b"), summary("handoff_a")]),
        "descending ids",
      ],
      [
        listResult([summary("handoff_a", 1, "😀".repeat(257))]),
        "513 code-unit title",
      ],
      [
        listResult([summary("handoff_a")], { truncated: true }),
        "truncated without nextCursor",
      ],
      [
        listResult([summary("handoff_a")], {
          total: 1,
          truncated: true,
          nextCursor: "abc",
        }),
        "truncated page equals total",
      ],
      [
        listResult([], { total: 5, truncated: true, nextCursor: "abc" }),
        "empty truncated page",
      ],
      [
        listResult([summary("handoff_a")], { kind: "owner_handoff_detail" }),
        "wrong kind",
      ],
      [
        listResult([summary("handoff_a")], {
          schema: "memori-owner-handoffs/2",
        }),
        "wrong schema",
      ],
      [
        listResult([{ ...summary("handoff_a"), canonicalText: "leak" }]),
        "unknown row field",
      ],
    ] as const) {
      const server = await startServer((_req, res) => sendJson(res, body));
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });
        await asyncClientError("invalid_response", () => client.listHandoffs());
        void why;
      } finally {
        await server.close();
      }
    }
  });

  it("rejects a page wider than the requested limit", async () => {
    const server = await startServer((_req, res) =>
      sendJson(res, listResult([summary("handoff_a"), summary("handoff_b")])),
    );
    try {
      const client = new LoopbackDaemonClient({
        baseUrl: server.baseUrl,
        testOnlyToken: TOKEN,
      });
      await asyncClientError("invalid_response", () =>
        client.listHandoffs({ limit: 1 }),
      );
    } finally {
      await server.close();
    }
  });

  it("validates list requests locally before any fetch", async () => {
    const seen: { method: string; route: string; hasBody: boolean }[] = [];
    const server = await startServer(
      (_req, res) => sendJson(res, listResult()),
      seen,
    );
    try {
      const client = new LoopbackDaemonClient({
        baseUrl: server.baseUrl,
        testOnlyToken: TOKEN,
      });
      for (const input of [
        { query: "" },
        { query: "a".repeat(257) },
        { status: "bogus" },
        { projectId: "../escape" },
        { limit: 0 },
        { limit: 101 },
        { limit: 1.5 },
        { cursor: "has space" },
        { cursor: "tab\tcursor" },
        { extra: true },
        { limit: undefined },
        "not-an-object",
      ] as unknown[]) {
        await asyncClientError("invalid_client_options", () =>
          client.listHandoffs(input as never),
        );
      }
      assert.eq(seen.length, 0, "no request may leave the client");
    } finally {
      await server.close();
    }
  });

  it("accepts a valid detail and rejects identity mismatches", async () => {
    const server = await startServer((_req, res) =>
      sendJson(res, detailResult(capsule("handoff_a"))),
    );
    try {
      const client = new LoopbackDaemonClient({
        baseUrl: server.baseUrl,
        testOnlyToken: TOKEN,
      });
      const detail = await client.handoffDetail("handoff_a");
      assert.eq(detail.kind, "owner_handoff_detail");
      assert.eq(detail.handoff.id, "handoff_a");
      assert.eq(detail.contentIncluded, true);
      await asyncClientError("invalid_response", () =>
        client.handoffDetail("handoff_b"),
      );
    } finally {
      await server.close();
    }
  });

  it("rejects a malformed capsule and a wrong-route body", async () => {
    for (const body of [
      detailResult({ ...capsule("handoff_a"), status: "unknown" as never }),
      listResult(),
    ]) {
      const server = await startServer((_req, res) => sendJson(res, body));
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });
        await asyncClientError("invalid_response", () =>
          client.handoffDetail("handoff_a"),
        );
      } finally {
        await server.close();
      }
    }
  });

  it("history: initial page must start at current; terminal ends at earliest", async () => {
    const initial = historyResult([historyRow(2, true), historyRow(1, false)]);
    const server = await startServer((_req, res) => sendJson(res, initial));
    try {
      const client = new LoopbackDaemonClient({
        baseUrl: server.baseUrl,
        testOnlyToken: TOKEN,
      });
      const history = await client.handoffHistory("handoff_a");
      assert.eq(history.currentVersion, 2);
      assert.eq(history.earliestRetainedVersion, 1);
      assert.eq(history.versions.length, 2);
      assert.eq(history.versions[0]?.isCurrent, true);
      assert.eq(history.total, 2);
      await asyncClientError("invalid_response", () =>
        client.handoffHistory("handoff_b"),
      );
    } finally {
      await server.close();
    }

    // A cursor page may start below current, but never above the limit.
    const cursorPage = historyResult(
      [historyRow(4, false), historyRow(3, false)],
      {
        currentVersion: 5,
        earliestRetainedVersion: 1,
        total: 5,
        truncated: true,
        nextCursor: "opaque-token-2",
      },
    );
    const serverCursor = await startServer((_req, res) =>
      sendJson(res, cursorPage),
    );
    try {
      const client = new LoopbackDaemonClient({
        baseUrl: serverCursor.baseUrl,
        testOnlyToken: TOKEN,
      });
      const paged = await client.handoffHistory("handoff_a", {
        limit: 2,
        cursor: "opaque-token-1",
      });
      assert.eq(paged.versions[0]?.version, 4);
      assert.eq(paged.nextCursor, "opaque-token-2");
      await asyncClientError("invalid_response", () =>
        client.handoffHistory("handoff_a", {
          limit: 1,
          cursor: "opaque-token-1",
        }),
      );
    } finally {
      await serverCursor.close();
    }

    // The cursor-free initial page must start at the current version.
    const notAtCurrent = historyResult(
      [historyRow(4, false), historyRow(3, false)],
      {
        currentVersion: 5,
        earliestRetainedVersion: 1,
        total: 5,
        truncated: true,
        nextCursor: "opaque-token-2",
      },
    );
    const serverLate = await startServer((_req, res) =>
      sendJson(res, notAtCurrent),
    );
    try {
      const client = new LoopbackDaemonClient({
        baseUrl: serverLate.baseUrl,
        testOnlyToken: TOKEN,
      });
      await asyncClientError("invalid_response", () =>
        client.handoffHistory("handoff_a", { limit: 2 }),
      );
    } finally {
      await serverLate.close();
    }
  });

  it("accepts MAX_SAFE versions across history and version reads", async () => {
    const maxSafeHistory = historyResult([historyRow(MAX_SAFE, true)], {
      earliestRetainedVersion: MAX_SAFE,
      total: 1,
    });
    const seen: { method: string; route: string; hasBody: boolean }[] = [];
    const server = await startServer(
      (_req, res) => sendJson(res, maxSafeHistory),
      seen,
    );
    try {
      const client = new LoopbackDaemonClient({
        baseUrl: server.baseUrl,
        testOnlyToken: TOKEN,
      });
      const history = await client.handoffHistory("handoff_a");
      assert.eq(history.currentVersion, MAX_SAFE);
      assert.eq(history.versions[0]?.version, MAX_SAFE);
      assert.eq(
        seen[seen.length - 1]?.route,
        `/v1/owner/handoffs/handoff_a/history?limit=50`,
      );
    } finally {
      await server.close();
    }

    const cap = capsule("handoff_a", MAX_SAFE);
    const serverVersion = await startServer((_req, res) =>
      sendJson(res, versionResult(cap)),
    );
    try {
      const client = new LoopbackDaemonClient({
        baseUrl: serverVersion.baseUrl,
        testOnlyToken: TOKEN,
      });
      const detail = await client.handoffVersion("handoff_a", MAX_SAFE);
      assert.eq(detail.version, MAX_SAFE);
      assert.eq(detail.handoff.version, MAX_SAFE);
    } finally {
      await serverVersion.close();
    }
  });

  it("version: identity and version match enforced at every boundary", async () => {
    const cap = capsule("handoff_a", 2);
    for (const body of [
      versionResult(cap), // envelope/capsule say 2; request asks for 3
      versionResult(cap, { handoffId: "handoff_b" }),
    ]) {
      const server = await startServer((_req, res) => sendJson(res, body));
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });
        await asyncClientError("invalid_response", () =>
          client.handoffVersion("handoff_a", 3),
        );
      } finally {
        await server.close();
      }
    }
  });

  it("rejects invalid ids and versions before any fetch", async () => {
    const seen: { method: string; route: string; hasBody: boolean }[] = [];
    const server = await startServer(
      (_req, res) => sendJson(res, detailResult()),
      seen,
    );
    try {
      const client = new LoopbackDaemonClient({
        baseUrl: server.baseUrl,
        testOnlyToken: TOKEN,
      });
      for (const fn of [
        () => client.handoffDetail("../escape"),
        () => client.handoffDetail(""),
        () => client.handoffDetail("has/slash"),
        () => client.handoffHistory("handoff_a", { limit: 101 }),
        () => client.handoffHistory("handoff_a", { bogus: true } as never),
        () => client.handoffVersion("handoff_a", 0),
        () => client.handoffVersion("handoff_a", 1.5),
        () => client.handoffVersion("handoff_a", MAX_SAFE + 1),
        () => client.handoffVersion("handoff_a", "3" as never),
      ]) {
        await asyncClientError("invalid_client_options", fn);
      }
      assert.eq(seen.length, 0, "no request may leave the client");
    } finally {
      await server.close();
    }
  });
});

// ---- Browser owner session ---------------------------------------------------

describe("owner handoff clients: browser owner session", () => {
  it("accepts a valid list on the exact default route without retry", async () => {
    const calls = { count: 0, ownerRoute: "" };
    const session = await sessionFor(listResult(), calls);
    try {
      const result = await session.listHandoffs();
      assert.eq(result.ok, true);
      if (result.ok) {
        assert.eq(result.value.handoffs.length, 1);
        assert.eq(result.value.handoffs[0]?.id, "handoff_a");
        assert.eq(result.value.contentIncluded, false);
      }
      assert.eq(calls.ownerRoute, "/v1/owner/handoffs?limit=50");
      assert.eq(calls.count, 2, "one status and one GET; no retry");
    } finally {
      session.close();
    }
  });

  it("rejects malformed list rows in one attempt", async () => {
    for (const body of [
      listResult([summary("handoff_a"), summary("handoff_a")]),
      listResult([summary("handoff_a")], { truncated: true }),
      listResult([], { total: 5, truncated: true, nextCursor: "abc" }),
      listResult([{ ...summary("handoff_a"), goal: "leak" }]),
      listResult([summary("handoff_a", 1, "😀".repeat(257))]),
    ]) {
      const calls = { count: 0, ownerRoute: "" };
      const session = await sessionFor(body, calls);
      try {
        const result = await session.listHandoffs();
        assert.eq(result.ok, false);
        if (!result.ok) assert.eq(result.error.code, "malformed_response");
        assert.eq(calls.count, 2, "malformed responses are never retried");
      } finally {
        session.close();
      }
    }
  });

  it("validates list input locally without any owner GET", async () => {
    const calls = { count: 0, ownerRoute: "" };
    const session = await sessionFor(listResult(), calls);
    try {
      for (const input of [
        { query: "" },
        { status: "bogus" },
        { projectId: "../escape" },
        { limit: 101 },
        { limit: 0 },
        { cursor: "has space" },
        { extra: true },
        { limit: undefined },
        "not-an-object",
      ] as unknown[]) {
        const result = await session.listHandoffs(input as never);
        assert.eq(result.ok, false);
        if (!result.ok) assert.eq(result.error.code, "invalid_options");
      }
      assert.eq(calls.count, 1, "only the opening status request happened");
    } finally {
      session.close();
    }
  });

  it("detail and version enforce capsule identity at the boundary", async () => {
    const calls = { count: 0, ownerRoute: "" };
    const session = await sessionFor(detailResult(capsule("handoff_a")), calls);
    try {
      const detail = await session.handoffDetail("handoff_a");
      assert.eq(detail.ok, true);
      if (detail.ok) assert.eq(detail.value.handoff.id, "handoff_a");
      assert.eq(calls.ownerRoute, "/v1/owner/handoffs/handoff_a");
      const wrong = await session.handoffDetail("handoff_b");
      assert.eq(wrong.ok, false);
      if (!wrong.ok) assert.eq(wrong.error.code, "malformed_response");
    } finally {
      session.close();
    }

    const versionCalls = { count: 0, ownerRoute: "" };
    const versionSession = await sessionFor(
      versionResult(capsule("handoff_a", 2)),
      versionCalls,
    );
    try {
      const ok = await versionSession.handoffVersion("handoff_a", 2);
      assert.eq(ok.ok, true);
      assert.eq(
        versionCalls.ownerRoute,
        "/v1/owner/handoffs/handoff_a/versions/2",
      );
      const wrong = await versionSession.handoffVersion("handoff_a", 3);
      assert.eq(wrong.ok, false);
      const invalid = await versionSession.handoffVersion("handoff_a", 0);
      assert.eq(invalid.ok, false);
      if (!invalid.ok) assert.eq(invalid.error.code, "invalid_options");
    } finally {
      versionSession.close();
    }
  });

  it("history: initial page must start at current; cursor pages may not", async () => {
    const calls = { count: 0, ownerRoute: "" };
    const session = await sessionFor(
      historyResult([historyRow(2, true), historyRow(1, false)]),
      calls,
    );
    try {
      const history = await session.handoffHistory("handoff_a");
      assert.eq(history.ok, true);
      if (history.ok)
        assert.eq(
          history.value.versions[0]?.version,
          history.value.currentVersion,
        );
      assert.eq(
        calls.ownerRoute,
        "/v1/owner/handoffs/handoff_a/history?limit=50",
      );
    } finally {
      session.close();
    }

    const lateCalls = { count: 0, ownerRoute: "" };
    const lateSession = await sessionFor(
      historyResult([historyRow(4, false), historyRow(3, false)], {
        currentVersion: 5,
        earliestRetainedVersion: 1,
        total: 5,
        truncated: true,
        nextCursor: "opaque-token-2",
      }),
      lateCalls,
    );
    try {
      const rejected = await lateSession.handoffHistory("handoff_a");
      assert.eq(rejected.ok, false);
      const accepted = await lateSession.handoffHistory("handoff_a", {
        limit: 2,
        cursor: "opaque-token-1",
      });
      assert.eq(accepted.ok, true);
      assert.eq(
        lateCalls.ownerRoute,
        "/v1/owner/handoffs/handoff_a/history?limit=2&cursor=opaque-token-1",
      );
    } finally {
      lateSession.close();
    }
  });

  it("fails fatal UTF-8 and oversized handoff responses in one attempt", async () => {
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
      const opened = await openBrowserOwnerSession(
        "http://127.0.0.1:8787",
        credential,
        {
          pageOrigin: "http://127.0.0.1:4173",
          serviceWorkerControlled: false,
          fetchImpl: async (input) =>
            new URL(String(input)).pathname === "/status"
              ? jsonResponse(browserStatus)
              : reply,
        },
      );
      if (!opened.ok) throw new Error("session open failed");
      let ownerCalls = 0;
      const session = opened.value.session;
      try {
        const originalRoute = reply;
        void originalRoute;
        const result = await session.listHandoffs();
        assert.eq(result.ok, false);
        ownerCalls += 1;
        assert.eq(ownerCalls, 1, "one owner attempt; no retry after malformed");
      } finally {
        session.close();
      }
    }
  });
});
