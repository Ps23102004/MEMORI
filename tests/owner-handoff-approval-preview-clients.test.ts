import { assert, describe, it } from "@memori/testkit";
import * as http from "node:http";
import type { AddressInfo } from "node:net";

import {
  LoopbackDaemonClient,
  MemoriClientError,
  type ClientErrorCode,
  OWNER_HANDOFF_APPROVAL_PREVIEW_RESPONSE_BYTES,
  type OwnerHandoffApprovalPreviewResult,
} from "@memori/api-client";
import {
  openBrowserOwnerSession,
  type BrowserOwnerSession,
} from "@memori/api-client/browser-owner";

const TOKEN = "test-token-00000000-00000000";
const VAULT = "vault_handoff_preview_clients";
const ISO = "2026-09-05T12:00:00.000Z";
const HASH = "a".repeat(64);

// ---- shared client-test plumbing (stub daemon) ------------------------------

interface RunningServer {
  baseUrl: string;
  close(): Promise<void>;
}

type Handler = (req: http.IncomingMessage, res: http.ServerResponse) => unknown;

async function startServer(
  handler: Handler,
  seen: {
    method: string;
    route: string;
    hasBody: boolean;
    auth?: string;
  }[] = [],
): Promise<RunningServer> {
  const server = http.createServer((req, res) => {
    seen.push({
      method: req.method ?? "",
      route: req.url ?? "",
      hasBody:
        req.headers["content-length"] !== undefined ||
        req.headers["transfer-encoding"] !== undefined,
      auth: req.headers["authorization"],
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
    "content-length": Buffer.byteLength(body, "utf8"),
  });
  res.end(body);
}

function sendRaw(res: http.ServerResponse, raw: string, status = 200): void {
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(raw, "utf8"),
  });
  res.end(raw);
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

function previewResult(
  handoffId = "handoff_a",
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    kind: "owner_handoff_approval_preview",
    schema: "memori-owner-handoff-approval-preview/1",
    vaultId: VAULT,
    vaultRevision: "3",
    checkedAt: ISO,
    handoffId,
    version: 1,
    contentHash: HASH,
    projectId: "project_x",
    targetAssistantId: "assistant_target",
    reason: "eligible",
    targetPolicy: {
      assistantId: "assistant_target",
      policyId: "policy_x",
      policyVersion: 1,
      enabled: true,
      expiresAt: null,
      tokenBudget: 5000,
    },
    requestedTokenBudget: 2000,
    effectiveTokenBudget: 5000,
    referenceCounts: {
      total: 3,
      eligible: 3,
      denied: 0,
      deleted: 0,
      unavailable: 0,
    },
    ...overrides,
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

function jsonResponse(value: unknown, status = 200): Response {
  const body = JSON.stringify(value);
  return new Response(body, {
    status,
    headers: {
      "content-type": "application/json",
      "content-length": String(new TextEncoder().encode(body).byteLength),
    },
  });
}

function rawResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: {
      "content-type": "application/json",
      "content-length": String(new TextEncoder().encode(body).byteLength),
    },
  });
}

async function sessionFor(
  responseFactory: (url: URL, req: RequestInit | undefined) => Response,
  calls: { count: number; ownerRoutes: string[]; csrfRequested: boolean },
): Promise<BrowserOwnerSession> {
  const opened = await openBrowserOwnerSession(
    "http://127.0.0.1:8787",
    credential,
    {
      pageOrigin: "http://127.0.0.1:4173",
      serviceWorkerControlled: false,
      fetchImpl: async (input, init) => {
        calls.count++;
        const url = new URL(String(input));
        if (url.pathname === "/status") return jsonResponse(browserStatus);
        if (url.pathname === "/v1/csrf") {
          calls.csrfRequested = true;
          return jsonResponse({ csrfToken: "c".repeat(64) });
        }
        calls.ownerRoutes.push(`${url.pathname}${url.search}`);
        return responseFactory(url, init);
      },
    },
  );
  if (!opened.ok) throw new Error("session open failed");
  return opened.value.session;
}

// ---- Node client tests -------------------------------------------------------

describe("owner handoff approval-preview clients: Node client", () => {
  it("accepts a valid preview result and pins one body-free GET", async () => {
    const seen: {
      method: string;
      route: string;
      hasBody: boolean;
      auth?: string;
    }[] = [];
    const server = await startServer(
      (_req, res) => sendJson(res, previewResult("handoff_a")),
      seen,
    );
    try {
      const client = new LoopbackDaemonClient({
        baseUrl: server.baseUrl,
        testOnlyToken: TOKEN,
      });
      const result: OwnerHandoffApprovalPreviewResult =
        await client.handoffApprovalPreview("handoff_a");

      if (result.kind !== "owner_handoff_approval_preview") {
        throw new Error("unexpected result kind");
      }
      assert.eq(result.kind, "owner_handoff_approval_preview");
      assert.eq(result.schema, "memori-owner-handoff-approval-preview/1");
      assert.eq(result.handoffId, "handoff_a");
      assert.eq(result.reason, "eligible");
      assert.eq(result.requestedTokenBudget, 2000);
      assert.eq(result.effectiveTokenBudget, 5000);

      const targetPolicy = result.targetPolicy;
      if (targetPolicy === null) {
        throw new Error("expected non-null targetPolicy");
      }
      assert.eq(targetPolicy.assistantId, "assistant_target");
      assert.eq(targetPolicy.enabled, true);

      const referenceCounts = result.referenceCounts;
      if (referenceCounts === null) {
        throw new Error("expected non-null referenceCounts");
      }
      assert.eq(referenceCounts.total, 3);
      assert.eq(referenceCounts.eligible, 3);

      assert.eq(seen.length, 1);
      const firstSeen = seen[0];
      if (firstSeen === undefined) {
        throw new Error("expected seen entry");
      }
      assert.eq(firstSeen.method, "GET");
      assert.eq(
        firstSeen.route,
        "/v1/owner/handoffs/handoff_a/approval-preview",
      );
      assert.eq(firstSeen.hasBody, false);
      assert.eq(firstSeen.auth, `Bearer ${TOKEN}`);
    } finally {
      await server.close();
    }
  });

  it("accepts a valid non-eligible preview with null target policy and reference counts", async () => {
    const server = await startServer((_req, res) =>
      sendJson(
        res,
        previewResult("handoff_a", {
          targetAssistantId: null,
          reason: "target_required",
          targetPolicy: null,
          effectiveTokenBudget: null,
          referenceCounts: null,
        }),
      ),
    );
    try {
      const client = new LoopbackDaemonClient({
        baseUrl: server.baseUrl,
        testOnlyToken: TOKEN,
      });
      const result = await client.handoffApprovalPreview("handoff_a");
      assert.eq(result.reason, "target_required");
      assert.eq(result.targetAssistantId, null);
      assert.eq(result.targetPolicy, null);
      assert.eq(result.effectiveTokenBudget, null);
      assert.eq(result.referenceCounts, null);
    } finally {
      await server.close();
    }
  });

  it("alias method ownerHandoffApprovalPreview works identically", async () => {
    const server = await startServer((_req, res) =>
      sendJson(res, previewResult("handoff_a")),
    );
    try {
      const client = new LoopbackDaemonClient({
        baseUrl: server.baseUrl,
        testOnlyToken: TOKEN,
      });
      const result = await client.ownerHandoffApprovalPreview("handoff_a");
      assert.eq(result.handoffId, "handoff_a");
      assert.eq(result.reason, "eligible");
    } finally {
      await server.close();
    }
  });

  it("binds returned handoffId to requested handoffId and rejects mismatch", async () => {
    const server = await startServer((_req, res) =>
      sendJson(res, previewResult("handoff_mismatch")),
    );
    try {
      const client = new LoopbackDaemonClient({
        baseUrl: server.baseUrl,
        testOnlyToken: TOKEN,
      });
      const error = await asyncClientError("invalid_response", () =>
        client.handoffApprovalPreview("handoff_a"),
      );
      assert.eq(error.code, "invalid_response");
    } finally {
      await server.close();
    }
  });

  it("rejects invalid handoff identifiers before network dispatch", async () => {
    const invalidIds = [
      "",
      "..",
      "con",
      "aux",
      "temp1",
      "handoff/bad",
      "a".repeat(129),
    ];
    for (const invalidId of invalidIds) {
      const client = new LoopbackDaemonClient({
        baseUrl: "http://127.0.0.1:9999",
        testOnlyToken: TOKEN,
      });
      const error = await asyncClientError("invalid_client_options", () =>
        client.handoffApprovalPreview(invalidId),
      );
      assert.eq(error.code, "invalid_client_options");
    }
  });

  it("rejects malformed daemon responses with invalid_response", async () => {
    const malformedBodies = [
      previewResult("handoff_a", { kind: "wrong_kind" }),
      previewResult("handoff_a", { schema: "wrong_schema" }),
      previewResult("handoff_a", { reason: "unknown_reason" }),
      previewResult("handoff_a", { requestedTokenBudget: -1 }),
      previewResult("handoff_a", { requestedTokenBudget: 25_000 }),
      previewResult("handoff_a", { vaultRevision: "" }),
      previewResult("handoff_a", { checkedAt: "not-an-iso-date" }),
      previewResult("handoff_a", { contentHash: "not-a-hash" }),
      previewResult("handoff_a", { extraField: true }),
      { not: "a preview result" },
    ];
    for (const badBody of malformedBodies) {
      const server = await startServer((_req, res) => sendJson(res, badBody));
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });
        const error = await asyncClientError("invalid_response", () =>
          client.handoffApprovalPreview("handoff_a"),
        );
        assert.eq(error.code, "invalid_response");
      } finally {
        await server.close();
      }
    }
  });

  it("enforces 16KiB envelope cap and rejects oversized responses", async () => {
    // Generate an oversized body by padding a string past 16KiB limit
    const oversizedBody = JSON.stringify(
      previewResult("handoff_a", {
        projectId: "p".repeat(17 * 1024),
      }),
    );
    const server = await startServer((_req, res) =>
      sendRaw(res, oversizedBody),
    );
    try {
      const client = new LoopbackDaemonClient({
        baseUrl: server.baseUrl,
        testOnlyToken: TOKEN,
      });
      const error = await asyncClientError("response_too_large", () =>
        client.handoffApprovalPreview("handoff_a"),
      );
      assert.eq(error.code, "response_too_large");
    } finally {
      await server.close();
    }
  });

  it("maps HTTP error responses to typed client errors", async () => {
    const statusCodes: [number, string][] = [
      [404, "not_found"],
      [403, "owner_required"],
      [401, "unauthenticated"],
      [500, "internal"],
    ];
    for (const [status, code] of statusCodes) {
      const server = await startServer((_req, res) =>
        sendJson(res, { error: { code, message: "request rejected" } }, status),
      );
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });
        const error = await asyncClientError("http_error", () =>
          client.handoffApprovalPreview("handoff_a"),
        );
        assert.eq(error.code, "http_error");
      } finally {
        await server.close();
      }
    }
  });
});

// ---- Browser client tests -----------------------------------------------------

describe("owner handoff approval-preview clients: Browser client", () => {
  it("accepts a valid preview result without CSRF or retry", async () => {
    const calls = {
      count: 0,
      ownerRoutes: [] as string[],
      csrfRequested: false,
    };
    const session = await sessionFor(
      () => jsonResponse(previewResult("handoff_a")),
      calls,
    );

    const result = await session.handoffApprovalPreview("handoff_a");
    if (!result.ok) {
      throw new Error(`expected ok result, got failure: ${result.error.code}`);
    }

    assert.eq(result.value.kind, "owner_handoff_approval_preview");
    assert.eq(result.value.schema, "memori-owner-handoff-approval-preview/1");
    assert.eq(result.value.handoffId, "handoff_a");
    assert.eq(result.value.reason, "eligible");
    assert.eq(result.value.requestedTokenBudget, 2000);
    assert.eq(result.value.effectiveTokenBudget, 5000);

    const policy = result.value.targetPolicy;
    if (policy === null) {
      throw new Error("expected targetPolicy to be non-null");
    }
    assert.eq(policy.assistantId, "assistant_target");
    assert.eq(policy.tokenBudget, 5000);

    const counts = result.value.referenceCounts;
    if (counts === null) {
      throw new Error("expected referenceCounts to be non-null");
    }
    assert.eq(counts.total, 3);
    assert.eq(counts.eligible, 3);

    assert.eq(calls.csrfRequested, false);
    assert.eq(calls.ownerRoutes.length, 1);
    const firstRoute = calls.ownerRoutes[0];
    if (firstRoute === undefined) {
      throw new Error("expected owner route");
    }
    assert.eq(firstRoute, "/v1/owner/handoffs/handoff_a/approval-preview");
  });

  it("alias method ownerHandoffApprovalPreview works identically in browser", async () => {
    const calls = {
      count: 0,
      ownerRoutes: [] as string[],
      csrfRequested: false,
    };
    const session = await sessionFor(
      () => jsonResponse(previewResult("handoff_a")),
      calls,
    );

    const result = await session.ownerHandoffApprovalPreview("handoff_a");
    if (!result.ok) {
      throw new Error(`expected ok result, got failure: ${result.error.code}`);
    }
    assert.eq(result.value.handoffId, "handoff_a");
    assert.eq(result.value.reason, "eligible");
  });

  it("binds returned handoffId to requested handoffId and fails on mismatch", async () => {
    const calls = {
      count: 0,
      ownerRoutes: [] as string[],
      csrfRequested: false,
    };
    const session = await sessionFor(
      () => jsonResponse(previewResult("handoff_mismatch")),
      calls,
    );

    const result = await session.handoffApprovalPreview("handoff_a");
    if (result.ok) {
      throw new Error("expected mismatch failure, got ok");
    }
    assert.eq(result.error.code, "malformed_response");
  });

  it("rejects invalid input options before fetch", async () => {
    const calls = {
      count: 0,
      ownerRoutes: [] as string[],
      csrfRequested: false,
    };
    const session = await sessionFor(
      () => jsonResponse(previewResult("handoff_a")),
      calls,
    );

    const invalidInputs = [
      "",
      "..",
      "con",
      "aux",
      "temp_x",
      "a/b",
      "c".repeat(129),
    ];
    for (const invalid of invalidInputs) {
      const beforeCount = calls.count;
      const result = await session.handoffApprovalPreview(invalid);
      if (result.ok) {
        throw new Error(`expected failure for input ${invalid}`);
      }
      assert.eq(result.error.code, "invalid_options");
      assert.eq(calls.count, beforeCount);
    }
  });

  it("rejects malformed server responses in browser with malformed_response", async () => {
    const badResponses = [
      previewResult("handoff_a", { kind: "unexpected_kind" }),
      previewResult("handoff_a", { schema: "unexpected_schema" }),
      previewResult("handoff_a", { reason: "invalid_reason" }),
      previewResult("handoff_a", { requestedTokenBudget: -1 }),
      previewResult("handoff_a", { extraKey: "not allowed" }),
      { corrupt: true },
    ];
    for (const bad of badResponses) {
      const calls = {
        count: 0,
        ownerRoutes: [] as string[],
        csrfRequested: false,
      };
      const session = await sessionFor(() => jsonResponse(bad), calls);
      const result = await session.handoffApprovalPreview("handoff_a");
      if (result.ok) {
        throw new Error("expected failure on malformed response");
      }
      assert.eq(result.error.code, "malformed_response");
    }
  });

  it("rejects responses exceeding 16KiB cap with payload_too_large or malformed_response", async () => {
    const calls = {
      count: 0,
      ownerRoutes: [] as string[],
      csrfRequested: false,
    };
    const hugeBody = JSON.stringify(
      previewResult("handoff_a", {
        projectId: "x".repeat(17 * 1024),
      }),
    );
    const session = await sessionFor(() => rawResponse(hugeBody), calls);
    const result = await session.handoffApprovalPreview("handoff_a");
    if (result.ok) {
      throw new Error("expected failure for response exceeding 16KiB");
    }
    const isExpectedReason =
      result.error.code === "response_too_large" ||
      result.error.code === "malformed_response";
    assert.eq(isExpectedReason, true);
  });

  it("maps server error statuses to browser failure codes without leaking errors", async () => {
    const errorStatuses = [
      { status: 404, code: "not_found", expectedReason: "request_rejected" },
      {
        status: 403,
        code: "owner_required",
        expectedReason: "authentication_rejected",
      },
      { status: 500, code: "internal", expectedReason: "http_error" },
    ];
    for (const { status, code, expectedReason } of errorStatuses) {
      const calls = {
        count: 0,
        ownerRoutes: [] as string[],
        csrfRequested: false,
      };
      const session = await sessionFor(
        () =>
          jsonResponse(
            { error: { code, message: "request rejected" } },
            status,
          ),
        calls,
      );
      const result = await session.handoffApprovalPreview("handoff_a");
      if (result.ok) {
        throw new Error(`expected failure for status ${status}`);
      }
      assert.eq(result.error.code, expectedReason);
    }
  });

  it("returns session_closed when called after close", async () => {
    const calls = {
      count: 0,
      ownerRoutes: [] as string[],
      csrfRequested: false,
    };
    const session = await sessionFor(
      () => jsonResponse(previewResult("handoff_a")),
      calls,
    );
    session.close();
    const result = await session.handoffApprovalPreview("handoff_a");
    if (result.ok) {
      throw new Error("expected failure after session close");
    }
    assert.eq(result.error.code, "session_closed");
  });
});
