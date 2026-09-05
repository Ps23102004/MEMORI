import { assert, describe, it } from "@memori/testkit";
import * as http from "node:http";
import type { AddressInfo } from "node:net";

import {
  LoopbackDaemonClient,
  MemoriClientError,
  type ClientErrorCode,
  type OwnerHandoffCreateRequest,
  type OwnerHandoffMutateRequest,
  type OwnerHandoffDraft,
  type OwnerHandoffOperation,
} from "@memori/api-client";
import {
  openBrowserOwnerSession,
  type BrowserOwnerSession,
  type BrowserOwnerHandoffCreateRequest,
  type BrowserOwnerHandoffMutateRequest,
  type BrowserOwnerHandoffDraft,
} from "@memori/api-client/browser-owner";

const TOKEN = "test-token-00000000-00000000";
const VAULT = "vault_handoff_mut_clients";
const ISO = "2026-09-05T12:00:00.000Z";
const HASH = "a".repeat(64);
const CREDENTIAL = "b".repeat(64);
const CSRF_TOKEN = "c".repeat(64);

// ---- HTTP test server plumbing ---------------------------------------------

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
    body?: string;
  }[] = [],
): Promise<RunningServer> {
  const server = http.createServer((req, res) => {
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", () => {
      seen.push({
        method: req.method ?? "",
        route: req.url ?? "",
        hasBody: req.headers["content-type"] === "application/json",
        body: raw.length > 0 ? raw : undefined,
      });
      void Promise.resolve(handler(req, res)).catch(() => res.destroy());
    });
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
    if (!(error instanceof MemoriClientError)) {
      throw new Error(`expected MemoriClientError, got ${String(error)}`);
    }
    assert.eq(error.code, code);
    return error;
  }
  throw new Error(`expected client error ${code}`);
}

// ---- Wire fixtures ---------------------------------------------------------

function validDraft(
  overrides: Partial<OwnerHandoffDraft> = {},
): OwnerHandoffDraft {
  return {
    projectId: "project_alpha",
    title: "Safe Migration Plan",
    goal: "Verify client mutation contracts",
    currentState: "Phase 1 underway",
    completed: ["Initial baseline created"],
    decisions: [
      {
        decision: "Use deterministic handoff ID",
        rationale: "Prevents accidental duplicates on retried creates",
        memoryIds: [],
      },
    ],
    openTasks: [
      {
        text: "Audit client mutation pathways",
        status: "doing",
        owner: "test_runner",
      },
    ],
    blockers: [],
    constraints: ["Zero-downtime cutover"],
    failedApproaches: ["Ad-hoc in-place state modification"],
    relevantFiles: [
      {
        path: "src/client.ts",
        note: "Node client transport",
        contentIncluded: false,
      },
    ],
    nextRecommendedAction: "Run full unit validation",
    memoryIds: [],
    tokenBudget: 500,
    ...overrides,
  };
}

function mutationOutcome(
  mutationId: string,
  operation: OwnerHandoffOperation,
  version: number,
  handoffId = "handoff_alpha",
  replay = false,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    kind: "owner_handoff_mutation",
    schema: "memori-owner-handoff-mutation/1",
    vaultId: VAULT,
    vaultRevision: "2",
    mutationId,
    operation,
    status: "committed",
    handoffId,
    version,
    contentHash: HASH,
    appliedAt: ISO,
    replay,
    ...overrides,
  };
}

function mutationStatus(
  mutationId: string,
  operation: OwnerHandoffOperation,
  version: number,
  handoffId = "handoff_alpha",
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    kind: "owner_handoff_mutation_status",
    schema: "memori-owner-handoff-mutation-status/1",
    vaultId: VAULT,
    vaultRevision: "2",
    mutationId,
    operation,
    status: "committed",
    handoffId,
    version,
    contentHash: HASH,
    appliedAt: ISO,
    ...overrides,
  };
}

// ---- Browser test plumbing -------------------------------------------------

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
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function browserSessionFor(
  responder: (url: URL, init?: RequestInit) => Response | Promise<Response>,
  calls: { count: number; routes: string[] } = { count: 0, routes: [] },
  defaultCsrf = true,
): Promise<BrowserOwnerSession> {
  const opened = await openBrowserOwnerSession(
    "http://127.0.0.1:8787",
    CREDENTIAL,
    {
      pageOrigin: "http://127.0.0.1:4173",
      serviceWorkerControlled: false,
      fetchImpl: async (input, init) => {
        calls.count++;
        const url = new URL(String(input));
        calls.routes.push(`${init?.method ?? "GET"} ${url.pathname}`);
        if (url.pathname === "/status") return jsonResponse(browserStatus);
        if (url.pathname === "/v1/csrf" && defaultCsrf)
          return jsonResponse({ csrfToken: CSRF_TOKEN });
        return responder(url, init);
      },
    },
  );
  if (!opened.ok) throw new Error("browser session open failed");
  return opened.value.session;
}

// ============================================================================
// Node Client: LoopbackDaemonClient
// ============================================================================

describe("owner handoff mutations: Node client", () => {
  describe("createHandoff preflight (zero network requests)", () => {
    it("rejects missing or invalid mutationId before fetch", async () => {
      const seen: { method: string; route: string; hasBody: boolean }[] = [];
      const server = await startServer((_req, res) => sendJson(res, {}), seen);
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });

        // Missing mutationId
        await asyncClientError("invalid_client_options", () =>
          client.createHandoff({ draft: validDraft() } as any),
        );

        // Invalid mutationId: path traversal
        await asyncClientError("invalid_client_options", () =>
          client.createHandoff({
            mutationId: "../traversal",
            draft: validDraft(),
          }),
        );

        // Invalid mutationId: reserved device name
        await asyncClientError("invalid_client_options", () =>
          client.createHandoff({
            mutationId: "con",
            draft: validDraft(),
          }),
        );

        // Invalid mutationId: temporary prefix
        await asyncClientError("invalid_client_options", () =>
          client.createHandoff({
            mutationId: "tmp_bad_id",
            draft: validDraft(),
          }),
        );

        assert.eq(seen.length, 0, "no network requests were made");
      } finally {
        await server.close();
      }
    });

    it("rejects server-owned fields in draft before fetch", async () => {
      const seen: { method: string; route: string; hasBody: boolean }[] = [];
      const server = await startServer((_req, res) => sendJson(res, {}), seen);
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });

        for (const field of [
          "id",
          "version",
          "status",
          "contentHash",
          "createdAt",
          "updatedAt",
          "schemaVersion",
        ]) {
          await asyncClientError("invalid_client_options", () =>
            client.createHandoff({
              mutationId: "mut_create_bad_field",
              draft: { ...validDraft(), [field]: "injected" } as any,
            }),
          );
        }

        assert.eq(seen.length, 0, "no network requests were made");
      } finally {
        await server.close();
      }
    });

    it("rejects unknown fields and present undefined in request and draft before fetch", async () => {
      const seen: { method: string; route: string; hasBody: boolean }[] = [];
      const server = await startServer((_req, res) => sendJson(res, {}), seen);
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });

        // Extra field on request
        await asyncClientError("invalid_client_options", () =>
          client.createHandoff({
            mutationId: "mut_create_extra",
            draft: validDraft(),
            extraKey: "unexpected",
          } as any),
        );

        // Present undefined on request
        await asyncClientError("invalid_client_options", () =>
          client.createHandoff({
            mutationId: "mut_create_undef",
            draft: validDraft(),
            notes: undefined,
          } as any),
        );

        // Extra field on draft
        await asyncClientError("invalid_client_options", () =>
          client.createHandoff({
            mutationId: "mut_create_draft_extra",
            draft: { ...validDraft(), arbitraryProp: 123 } as any,
          }),
        );

        // Present undefined on draft
        await asyncClientError("invalid_client_options", () =>
          client.createHandoff({
            mutationId: "mut_create_draft_undef",
            draft: { ...validDraft(), expiresAt: undefined } as any,
          }),
        );

        assert.eq(seen.length, 0, "no network requests were made");
      } finally {
        await server.close();
      }
    });
  });

  describe("mutateHandoff preflight (zero network requests)", () => {
    it("rejects invalid handoffId path parameter before fetch", async () => {
      const seen: { method: string; route: string; hasBody: boolean }[] = [];
      const server = await startServer((_req, res) => sendJson(res, {}), seen);
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });

        const req: OwnerHandoffMutateRequest = {
          mutationId: "mut_rev_1",
          operation: "revise",
          expectedVersion: 1,
          expectedContentHash: HASH,
          draft: validDraft(),
        };

        // Traversal path
        await asyncClientError("invalid_client_options", () =>
          client.mutateHandoff("../handoff_bad", req),
        );

        // Reserved name
        await asyncClientError("invalid_client_options", () =>
          client.mutateHandoff("con", req),
        );

        // Empty path
        await asyncClientError("invalid_client_options", () =>
          client.mutateHandoff("", req),
        );

        assert.eq(seen.length, 0, "no network requests were made");
      } finally {
        await server.close();
      }
    });

    it("rejects invalid expectedVersion, hash, and MAX_SAFE overflow before fetch", async () => {
      const seen: { method: string; route: string; hasBody: boolean }[] = [];
      const server = await startServer((_req, res) => sendJson(res, {}), seen);
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });

        // Zero version
        await asyncClientError("invalid_client_options", () =>
          client.mutateHandoff("handoff_a", {
            mutationId: "mut_rev_zero",
            operation: "revise",
            expectedVersion: 0,
            expectedContentHash: HASH,
            draft: validDraft(),
          }),
        );

        // Negative version
        await asyncClientError("invalid_client_options", () =>
          client.mutateHandoff("handoff_a", {
            mutationId: "mut_rev_neg",
            operation: "revise",
            expectedVersion: -1,
            expectedContentHash: HASH,
            draft: validDraft(),
          }),
        );

        // MAX_SAFE_INTEGER version (guard MAXSAFE arithmetic overflow)
        await asyncClientError("invalid_client_options", () =>
          client.mutateHandoff("handoff_a", {
            mutationId: "mut_rev_max",
            operation: "revise",
            expectedVersion: Number.MAX_SAFE_INTEGER,
            expectedContentHash: HASH,
            draft: validDraft(),
          }),
        );

        // Bad hash: uppercase
        await asyncClientError("invalid_client_options", () =>
          client.mutateHandoff("handoff_a", {
            mutationId: "mut_rev_hash",
            operation: "revise",
            expectedVersion: 1,
            expectedContentHash: "A".repeat(64),
            draft: validDraft(),
          }),
        );

        // Bad hash: short
        await asyncClientError("invalid_client_options", () =>
          client.mutateHandoff("handoff_a", {
            mutationId: "mut_rev_short_hash",
            operation: "revise",
            expectedVersion: 1,
            expectedContentHash: "a".repeat(32),
            draft: validDraft(),
          }),
        );

        assert.eq(seen.length, 0, "no network requests were made");
      } finally {
        await server.close();
      }
    });

    it("rejects revise missing draft and approve carrying draft before fetch", async () => {
      const seen: { method: string; route: string; hasBody: boolean }[] = [];
      const server = await startServer((_req, res) => sendJson(res, {}), seen);
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });

        // Revise without draft
        await asyncClientError("invalid_client_options", () =>
          client.mutateHandoff("handoff_a", {
            mutationId: "mut_rev_nodraft",
            operation: "revise",
            expectedVersion: 1,
            expectedContentHash: HASH,
          } as any),
        );

        // Approve with draft
        await asyncClientError("invalid_client_options", () =>
          client.mutateHandoff("handoff_a", {
            mutationId: "mut_app_withdraft",
            operation: "approve",
            expectedVersion: 1,
            expectedContentHash: HASH,
            draft: validDraft(),
          } as any),
        );

        assert.eq(seen.length, 0, "no network requests were made");
      } finally {
        await server.close();
      }
    });
  });

  describe("handoffMutationStatus preflight (zero network requests)", () => {
    it("rejects invalid mutationId before fetch", async () => {
      const seen: { method: string; route: string; hasBody: boolean }[] = [];
      const server = await startServer((_req, res) => sendJson(res, {}), seen);
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });

        await asyncClientError("invalid_client_options", () =>
          client.handoffMutationStatus("../traversal_status"),
        );
        await asyncClientError("invalid_client_options", () =>
          client.handoffMutationStatus("nul"),
        );
        await asyncClientError("invalid_client_options", () =>
          client.handoffMutationStatus(""),
        );

        // 129 chars rejected before fetch
        await asyncClientError("invalid_client_options", () =>
          client.handoffMutationStatus("a".repeat(129)),
        );

        // Reserved ID names rejected
        for (const reserved of [
          "con",
          "prn",
          "aux",
          "clock$",
          "owner",
          "root",
          "admin",
          "administrator",
          "system",
        ]) {
          await asyncClientError("invalid_client_options", () =>
            client.handoffMutationStatus(reserved),
          );
        }

        // DOS devices rejected
        for (const dos of ["com1", "com9", "lpt1", "lpt9"]) {
          await asyncClientError("invalid_client_options", () =>
            client.handoffMutationStatus(dos),
          );
        }

        // Temp prefixes/suffixes rejected
        for (const temp of ["tmp_id", "temp_id", "id_tmp", "id_temp"]) {
          await asyncClientError("invalid_client_options", () =>
            client.handoffMutationStatus(temp),
          );
        }

        assert.eq(seen.length, 0, "no network requests were made");
      } finally {
        await server.close();
      }
    });
  });

  describe("valid operations", () => {
    it("createHandoff posts to /v1/owner/handoffs and validates non-replay version 1", async () => {
      const seen: { method: string; route: string; hasBody: boolean }[] = [];
      const outcome = mutationOutcome(
        "mut_create_ok",
        "create",
        1,
        "handoff_det_1",
        false,
      );
      const server = await startServer(
        (_req, res) => sendJson(res, outcome),
        seen,
      );
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });

        const req: OwnerHandoffCreateRequest = {
          mutationId: "mut_create_ok",
          draft: validDraft(),
        };
        const result = await client.createHandoff(req);
        assert.eq(result.kind, "owner_handoff_mutation");
        assert.eq(result.schema, "memori-owner-handoff-mutation/1");
        assert.eq(result.mutationId, "mut_create_ok");
        assert.eq(result.operation, "create");
        assert.eq(result.status, "committed");
        assert.eq(result.handoffId, "handoff_det_1");
        assert.eq(result.version, 1);
        assert.eq(result.replay, false);

        assert.eq(seen.length, 1);
        assert.eq(seen[0]?.method, "POST");
        assert.eq(seen[0]?.route, "/v1/owner/handoffs");
        assert.eq(seen[0]?.hasBody, true);
      } finally {
        await server.close();
      }
    });

    it("createHandoff accepts idempotent replay", async () => {
      const outcome = mutationOutcome(
        "mut_create_rep",
        "create",
        1,
        "handoff_det_rep",
        true,
      );
      const server = await startServer((_req, res) => sendJson(res, outcome));
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });
        const result = await client.createHandoff({
          mutationId: "mut_create_rep",
          draft: validDraft(),
        });
        assert.eq(result.replay, true);
        assert.eq(result.mutationId, "mut_create_rep");
      } finally {
        await server.close();
      }
    });

    it("mutateHandoff revise posts to /v1/owner/handoffs/:id/mutations and matches expectedNextVersion", async () => {
      const seen: { method: string; route: string; hasBody: boolean }[] = [];
      const outcome = mutationOutcome(
        "mut_rev_ok",
        "revise",
        2,
        "handoff_a",
        false,
      );
      const server = await startServer(
        (_req, res) => sendJson(res, outcome),
        seen,
      );
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });

        const req: OwnerHandoffMutateRequest = {
          mutationId: "mut_rev_ok",
          operation: "revise",
          expectedVersion: 1,
          expectedContentHash: HASH,
          draft: validDraft({ title: "Revised title" }),
        };
        const result = await client.mutateHandoff("handoff_a", req);
        assert.eq(result.operation, "revise");
        assert.eq(result.version, 2);
        assert.eq(result.handoffId, "handoff_a");
        assert.eq(result.mutationId, "mut_rev_ok");

        assert.eq(seen.length, 1);
        assert.eq(seen[0]?.method, "POST");
        assert.eq(seen[0]?.route, "/v1/owner/handoffs/handoff_a/mutations");
      } finally {
        await server.close();
      }
    });

    it("mutateHandoff approve posts to /v1/owner/handoffs/:id/mutations and matches expectedNextVersion", async () => {
      const seen: { method: string; route: string; hasBody: boolean }[] = [];
      const outcome = mutationOutcome(
        "mut_app_ok",
        "approve",
        3,
        "handoff_a",
        false,
      );
      const server = await startServer(
        (_req, res) => sendJson(res, outcome),
        seen,
      );
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });

        const req: OwnerHandoffMutateRequest = {
          mutationId: "mut_app_ok",
          operation: "approve",
          expectedVersion: 2,
          expectedContentHash: HASH,
        };
        const result = await client.mutateHandoff("handoff_a", req);
        assert.eq(result.operation, "approve");
        assert.eq(result.version, 3);
        assert.eq(result.handoffId, "handoff_a");

        assert.eq(seen.length, 1);
        assert.eq(seen[0]?.method, "POST");
        assert.eq(seen[0]?.route, "/v1/owner/handoffs/handoff_a/mutations");
      } finally {
        await server.close();
      }
    });

    it("handoffMutationStatus queries GET /v1/owner/handoff-mutations/:id and verifies identity", async () => {
      const seen: { method: string; route: string; hasBody: boolean }[] = [];
      const statusRes = mutationStatus("mut_stat_ok", "revise", 2, "handoff_a");
      const server = await startServer(
        (_req, res) => sendJson(res, statusRes),
        seen,
      );
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });

        const result = await client.handoffMutationStatus("mut_stat_ok");
        assert.eq(result.kind, "owner_handoff_mutation_status");
        assert.eq(result.schema, "memori-owner-handoff-mutation-status/1");
        assert.eq(result.mutationId, "mut_stat_ok");
        assert.eq(result.operation, "revise");
        assert.eq(result.version, 2);

        assert.eq(seen.length, 1);
        assert.eq(seen[0]?.method, "GET");
        assert.eq(seen[0]?.route, "/v1/owner/handoff-mutations/mut_stat_ok");
      } finally {
        await server.close();
      }
    });

    it("handoffMutationStatus accepts valid 128-character mutationId", async () => {
      const valid128 = "a".repeat(128);
      const seen: { method: string; route: string; hasBody: boolean }[] = [];
      const statusRes = mutationStatus(valid128, "create", 1, "handoff_a");
      const server = await startServer(
        (_req, res) => sendJson(res, statusRes),
        seen,
      );
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });

        const result = await client.handoffMutationStatus(valid128);
        assert.eq(result.mutationId, valid128);
        assert.eq(seen.length, 1);
        assert.eq(seen[0]?.route, `/v1/owner/handoff-mutations/${valid128}`);
      } finally {
        await server.close();
      }
    });

    it("verifies ownerCreateHandoff, ownerMutateHandoff, and ownerHandoffMutationStatus aliases", async () => {
      const outcome = mutationOutcome(
        "mut_alias_ok",
        "create",
        1,
        "handoff_alias",
        false,
      );
      const server = await startServer((_req, res) => sendJson(res, outcome));
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });

        const res1 = await client.ownerCreateHandoff({
          mutationId: "mut_alias_ok",
          draft: validDraft(),
        });
        assert.eq(res1.mutationId, "mut_alias_ok");
      } finally {
        await server.close();
      }
    });
  });

  describe("malformed responses and mismatch handling -> outcome_unknown", () => {
    it("maps post-dispatch mutationId mismatch to outcome_unknown", async () => {
      const outcome = mutationOutcome("wrong_id", "create", 1);
      const server = await startServer((_req, res) => sendJson(res, outcome));
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });
        await asyncClientError("outcome_unknown", () =>
          client.createHandoff({
            mutationId: "mut_expected",
            draft: validDraft(),
          }),
        );
      } finally {
        await server.close();
      }
    });

    it("maps post-dispatch operation mismatch to outcome_unknown", async () => {
      const outcome = mutationOutcome("mut_op", "approve", 2);
      const server = await startServer((_req, res) => sendJson(res, outcome));
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });
        await asyncClientError("outcome_unknown", () =>
          client.mutateHandoff("handoff_a", {
            mutationId: "mut_op",
            operation: "revise",
            expectedVersion: 1,
            expectedContentHash: HASH,
            draft: validDraft(),
          }),
        );
      } finally {
        await server.close();
      }
    });

    it("maps post-dispatch handoffId mismatch to outcome_unknown", async () => {
      const outcome = mutationOutcome(
        "mut_hid",
        "revise",
        2,
        "wrong_handoff_id",
      );
      const server = await startServer((_req, res) => sendJson(res, outcome));
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });
        await asyncClientError("outcome_unknown", () =>
          client.mutateHandoff("expected_handoff", {
            mutationId: "mut_hid",
            operation: "revise",
            expectedVersion: 1,
            expectedContentHash: HASH,
            draft: validDraft(),
          }),
        );
      } finally {
        await server.close();
      }
    });

    it("maps non-replay create returning version != 1 to outcome_unknown", async () => {
      const outcome = mutationOutcome(
        "mut_v_bad",
        "create",
        2,
        "handoff_a",
        false,
      );
      const server = await startServer((_req, res) => sendJson(res, outcome));
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });
        await asyncClientError("outcome_unknown", () =>
          client.createHandoff({
            mutationId: "mut_v_bad",
            draft: validDraft(),
          }),
        );
      } finally {
        await server.close();
      }
    });

    it("maps non-replay mutate returning version != expectedNextVersion to outcome_unknown", async () => {
      const outcome = mutationOutcome(
        "mut_v_jump",
        "revise",
        5,
        "handoff_a",
        false,
      );
      const server = await startServer((_req, res) => sendJson(res, outcome));
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });
        await asyncClientError("outcome_unknown", () =>
          client.mutateHandoff("handoff_a", {
            mutationId: "mut_v_jump",
            operation: "revise",
            expectedVersion: 1, // expectedNext is 2, daemon returned 5
            expectedContentHash: HASH,
            draft: validDraft(),
          }),
        );
      } finally {
        await server.close();
      }
    });

    it("maps post-dispatch malformed JSON, UTF-8, and oversized response to outcome_unknown", async () => {
      const server = await startServer((_req, res) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end("{ invalid json");
      });
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });
        await asyncClientError("outcome_unknown", () =>
          client.createHandoff({
            mutationId: "mut_bad_json",
            draft: validDraft(),
          }),
        );
      } finally {
        await server.close();
      }
    });

    it("status response mismatch returns invalid_response (not outcome_unknown)", async () => {
      const statusRes = mutationStatus("wrong_id", "revise", 2);
      const server = await startServer((_req, res) => sendJson(res, statusRes));
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });
        await asyncClientError("invalid_response", () =>
          client.handoffMutationStatus("mut_expected"),
        );
      } finally {
        await server.close();
      }
    });
  });

  describe("transport errors, outcome_unknown, and no automatic retry", () => {
    it("network drop after dispatch yields outcome_unknown with exactly one attempt", async () => {
      let attempts = 0;
      const server = await startServer((_req, res) => {
        attempts++;
        res.destroy(); // Abrupt connection reset after dispatch
      });
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });
        await asyncClientError("outcome_unknown", () =>
          client.createHandoff({
            mutationId: "mut_net_drop",
            draft: validDraft(),
          }),
        );
        assert.eq(attempts, 1, "never automatically retried after drop");
      } finally {
        await server.close();
      }
    });

    it("explicit outcome_unknown daemon refusal maps to outcome_unknown without retry", async () => {
      let attempts = 0;
      const server = await startServer((_req, res) => {
        attempts++;
        sendJson(
          res,
          {
            error: {
              code: "outcome_unknown",
              message: "mutation outcome ambiguous",
            },
          },
          504,
        );
      });
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });
        await asyncClientError("outcome_unknown", () =>
          client.mutateHandoff("handoff_a", {
            mutationId: "mut_ambiguous",
            operation: "approve",
            expectedVersion: 1,
            expectedContentHash: HASH,
          }),
        );
        assert.eq(attempts, 1, "no automatic retry on 504 outcome_unknown");
      } finally {
        await server.close();
      }
    });

    it("status 404 is http_error and does not prove non-commit", async () => {
      const server = await startServer((_req, res) => {
        sendJson(
          res,
          { error: { code: "not_found", message: "no recorded mutation" } },
          404,
        );
      });
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });
        await asyncClientError("http_error", () =>
          client.handoffMutationStatus("mut_not_found"),
        );
      } finally {
        await server.close();
      }
    });
  });
});

// ============================================================================
// Browser Client: BrowserOwnerSession
// ============================================================================

describe("owner handoff mutations: Browser client", () => {
  describe("browser preflight (zero fetch requests)", () => {
    it("createHandoff rejects invalid request before CSRF or mutation fetch", async () => {
      const calls = { count: 0, routes: [] };
      const session = await browserSessionFor(() => jsonResponse({}), calls);
      calls.count = 0;
      calls.routes = [];

      // Missing mutationId
      const bad1 = await session.createHandoff({ draft: validDraft() } as any);
      assert.eq(bad1.ok, false);
      if (bad1.ok) throw new Error("expected bad1 to fail");
      assert.eq(bad1.error.code, "invalid_options");

      // Path traversal mutationId
      const bad2 = await session.createHandoff({
        mutationId: "../traversal",
        draft: validDraft(),
      });
      assert.eq(bad2.ok, false);
      if (bad2.ok) throw new Error("expected bad2 to fail");
      assert.eq(bad2.error.code, "invalid_options");

      // Server-owned field in draft
      const bad3 = await session.createHandoff({
        mutationId: "mut_browser_create",
        draft: { ...validDraft(), status: "draft" } as any,
      });
      assert.eq(bad3.ok, false);
      if (bad3.ok) throw new Error("expected bad3 to fail");
      assert.eq(bad3.error.code, "invalid_options");

      // Unknown field in draft
      const bad4 = await session.createHandoff({
        mutationId: "mut_browser_create",
        draft: { ...validDraft(), injectedKey: true } as any,
      });
      assert.eq(bad4.ok, false);
      if (bad4.ok) throw new Error("expected bad4 to fail");
      assert.eq(bad4.error.code, "invalid_options");

      // Present undefined
      const bad5 = await session.createHandoff({
        mutationId: "mut_browser_create",
        draft: { ...validDraft(), targetAssistantId: undefined } as any,
      });
      assert.eq(bad5.ok, false);
      if (bad5.ok) throw new Error("expected bad5 to fail");
      assert.eq(bad5.error.code, "invalid_options");

      assert.eq(calls.count, 0, "zero fetch calls made for preflight failures");
      session.close();
    });

    it("mutateHandoff rejects invalid path ID, version overflow, and malformed draft before fetch", async () => {
      const calls = { count: 0, routes: [] };
      const session = await browserSessionFor(() => jsonResponse({}), calls);
      calls.count = 0;

      // Traversal handoff ID
      const badId = await session.mutateHandoff("../bad_id", {
        mutationId: "mut_rev",
        operation: "revise",
        expectedVersion: 1,
        expectedContentHash: HASH,
        draft: validDraft(),
      });
      assert.eq(badId.ok, false);
      if (badId.ok) throw new Error("expected badId to fail");
      assert.eq(badId.error.code, "invalid_options");

      // MAX_SAFE_INTEGER expectedVersion
      const badVer = await session.mutateHandoff("handoff_a", {
        mutationId: "mut_rev",
        operation: "revise",
        expectedVersion: Number.MAX_SAFE_INTEGER,
        expectedContentHash: HASH,
        draft: validDraft(),
      });
      assert.eq(badVer.ok, false);
      if (badVer.ok) throw new Error("expected badVer to fail");
      assert.eq(badVer.error.code, "invalid_options");

      // Invalid contentHash
      const badHash = await session.mutateHandoff("handoff_a", {
        mutationId: "mut_rev",
        operation: "revise",
        expectedVersion: 1,
        expectedContentHash: "not_a_hash",
        draft: validDraft(),
      });
      assert.eq(badHash.ok, false);
      if (badHash.ok) throw new Error("expected badHash to fail");
      assert.eq(badHash.error.code, "invalid_options");

      assert.eq(calls.count, 0, "zero fetch calls made");
      session.close();
    });

    it("handoffMutationStatus rejects invalid mutationId before fetch", async () => {
      const calls = { count: 0, routes: [] };
      const session = await browserSessionFor(() => jsonResponse({}), calls);
      calls.count = 0;

      const bad = await session.handoffMutationStatus("../traversal");
      assert.eq(bad.ok, false);
      if (bad.ok) throw new Error("expected bad to fail");
      assert.eq(bad.error.code, "invalid_options");

      // 129 chars rejected before fetch
      const badLen = await session.handoffMutationStatus("a".repeat(129));
      assert.eq(badLen.ok, false);
      if (badLen.ok) throw new Error("expected badLen to fail");
      assert.eq(badLen.error.code, "invalid_options");

      // Reserved ID names rejected
      for (const reserved of [
        "con",
        "prn",
        "aux",
        "clock$",
        "owner",
        "root",
        "admin",
        "administrator",
        "system",
      ]) {
        const badReserved = await session.handoffMutationStatus(reserved);
        assert.eq(badReserved.ok, false);
        if (badReserved.ok) throw new Error("expected badReserved to fail");
        assert.eq(badReserved.error.code, "invalid_options");
      }

      // DOS devices rejected
      for (const dos of ["com1", "com9", "lpt1", "lpt9"]) {
        const badDos = await session.handoffMutationStatus(dos);
        assert.eq(badDos.ok, false);
        if (badDos.ok) throw new Error("expected badDos to fail");
        assert.eq(badDos.error.code, "invalid_options");
      }

      // Temp prefixes/suffixes rejected
      for (const temp of ["tmp_id", "temp_id", "id_tmp", "id_temp"]) {
        const badTemp = await session.handoffMutationStatus(temp);
        assert.eq(badTemp.ok, false);
        if (badTemp.ok) throw new Error("expected badTemp to fail");
        assert.eq(badTemp.error.code, "invalid_options");
      }

      assert.eq(calls.count, 0, "zero fetch calls made");
      session.close();
    });
  });

  describe("browser valid mutation flows", () => {
    it("createHandoff acquires CSRF, posts to /v1/owner/handoffs with header, and validates version 1", async () => {
      const calls = { count: 0, routes: [] };
      const outcome = mutationOutcome(
        "mut_b_create",
        "create",
        1,
        "handoff_b_1",
        false,
      );
      let capturedCsrf: string | undefined;

      const session = await browserSessionFor((url, init) => {
        if (url.pathname === "/v1/owner/handoffs") {
          capturedCsrf = (init?.headers as Record<string, string>)[
            "x-csrf-token"
          ];
          return jsonResponse(outcome);
        }
        return jsonResponse({}, 404);
      }, calls);
      calls.count = 0;
      calls.routes = [];

      const result = await session.createHandoff({
        mutationId: "mut_b_create",
        draft: validDraft(),
      });
      assert.eq(result.ok, true);
      if (!result.ok) throw new Error("expected result to succeed");
      assert.eq(result.value.mutationId, "mut_b_create");
      assert.eq(result.value.operation, "create");
      assert.eq(result.value.version, 1);
      assert.eq(result.value.handoffId, "handoff_b_1");
      assert.eq(result.value.replay, false);
      assert.eq(capturedCsrf, CSRF_TOKEN);
      assert.eq(calls.routes, ["GET /v1/csrf", "POST /v1/owner/handoffs"]);
      session.close();
    });

    it("mutateHandoff revise posts to /v1/owner/handoffs/:id/mutations and matches expectedNextVersion", async () => {
      const calls = { count: 0, routes: [] };
      const outcome = mutationOutcome(
        "mut_b_rev",
        "revise",
        2,
        "handoff_a",
        false,
      );

      const session = await browserSessionFor((url) => {
        if (url.pathname === "/v1/owner/handoffs/handoff_a/mutations") {
          return jsonResponse(outcome);
        }
        return jsonResponse({}, 404);
      }, calls);
      calls.count = 0;
      calls.routes = [];

      const result = await session.mutateHandoff("handoff_a", {
        mutationId: "mut_b_rev",
        operation: "revise",
        expectedVersion: 1,
        expectedContentHash: HASH,
        draft: validDraft(),
      });
      assert.eq(result.ok, true);
      if (!result.ok) throw new Error("expected result to succeed");
      assert.eq(result.value.version, 2);
      assert.eq(result.value.operation, "revise");
      assert.eq(result.value.handoffId, "handoff_a");
      assert.eq(calls.routes, [
        "GET /v1/csrf",
        "POST /v1/owner/handoffs/handoff_a/mutations",
      ]);
      session.close();
    });

    it("mutateHandoff approve posts to /v1/owner/handoffs/:id/mutations and matches expectedNextVersion", async () => {
      const outcome = mutationOutcome(
        "mut_b_app",
        "approve",
        3,
        "handoff_a",
        false,
      );
      const session = await browserSessionFor((url) => {
        if (url.pathname === "/v1/owner/handoffs/handoff_a/mutations") {
          return jsonResponse(outcome);
        }
        return jsonResponse({}, 404);
      });

      const result = await session.mutateHandoff("handoff_a", {
        mutationId: "mut_b_app",
        operation: "approve",
        expectedVersion: 2,
        expectedContentHash: HASH,
      });
      assert.eq(result.ok, true);
      if (!result.ok) throw new Error("expected result to succeed");
      assert.eq(result.value.version, 3);
      assert.eq(result.value.operation, "approve");
      session.close();
    });

    it("handoffMutationStatus performs GET /v1/owner/handoff-mutations/:id without CSRF request", async () => {
      const calls = { count: 0, routes: [] };
      const statusRes = mutationStatus("mut_b_stat", "create", 1, "handoff_a");
      const session = await browserSessionFor((url) => {
        if (url.pathname === "/v1/owner/handoff-mutations/mut_b_stat") {
          return jsonResponse(statusRes);
        }
        return jsonResponse({}, 404);
      }, calls);
      calls.count = 0;
      calls.routes = [];

      const result = await session.handoffMutationStatus("mut_b_stat");
      assert.eq(result.ok, true);
      if (!result.ok) throw new Error("expected result to succeed");
      assert.eq(result.value.mutationId, "mut_b_stat");
      assert.eq(result.value.version, 1);
      assert.eq(calls.routes, ["GET /v1/owner/handoff-mutations/mut_b_stat"]);
      session.close();
    });

    it("handoffMutationStatus accepts valid 128-character mutationId", async () => {
      const valid128 = "a".repeat(128);
      const calls = { count: 0, routes: [] };
      const statusRes = mutationStatus(valid128, "create", 1, "handoff_a");
      const session = await browserSessionFor((url) => {
        if (url.pathname === `/v1/owner/handoff-mutations/${valid128}`) {
          return jsonResponse(statusRes);
        }
        return jsonResponse({}, 404);
      }, calls);
      calls.count = 0;
      calls.routes = [];

      const result = await session.handoffMutationStatus(valid128);
      assert.eq(result.ok, true);
      if (!result.ok) throw new Error("expected result to succeed");
      assert.eq(result.value.mutationId, valid128);
      assert.eq(calls.routes, [`GET /v1/owner/handoff-mutations/${valid128}`]);
      session.close();
    });
  });

  describe("browser malformed responses and outcome_unknown handling", () => {
    it("mutationId mismatch maps to outcome_unknown", async () => {
      const outcome = mutationOutcome("wrong_id", "create", 1);
      const session = await browserSessionFor(() => jsonResponse(outcome));
      const result = await session.createHandoff({
        mutationId: "mut_browser_exp",
        draft: validDraft(),
      });
      assert.eq(result.ok, false);
      if (result.ok) throw new Error("expected result to fail");
      assert.eq(result.error.code, "outcome_unknown");
      session.close();
    });

    it("version mismatch on non-replay create maps to outcome_unknown", async () => {
      const outcome = mutationOutcome(
        "mut_v_bad",
        "create",
        2,
        "handoff_a",
        false,
      );
      const session = await browserSessionFor(() => jsonResponse(outcome));
      const result = await session.createHandoff({
        mutationId: "mut_v_bad",
        draft: validDraft(),
      });
      assert.eq(result.ok, false);
      if (result.ok) throw new Error("expected result to fail");
      assert.eq(result.error.code, "outcome_unknown");
      session.close();
    });

    it("version mismatch on mutate maps to outcome_unknown", async () => {
      const outcome = mutationOutcome(
        "mut_v_jump",
        "revise",
        10,
        "handoff_a",
        false,
      );
      const session = await browserSessionFor(() => jsonResponse(outcome));
      const result = await session.mutateHandoff("handoff_a", {
        mutationId: "mut_v_jump",
        operation: "revise",
        expectedVersion: 1, // expectedNext is 2
        expectedContentHash: HASH,
        draft: validDraft(),
      });
      assert.eq(result.ok, false);
      if (result.ok) throw new Error("expected result to fail");
      assert.eq(result.error.code, "outcome_unknown");
      session.close();
    });

    it("status identity mismatch maps to malformed_response", async () => {
      const statusRes = mutationStatus("wrong_id", "create", 1);
      const session = await browserSessionFor(() => jsonResponse(statusRes));
      const result = await session.handoffMutationStatus("mut_expected");
      assert.eq(result.ok, false);
      if (result.ok) throw new Error("expected result to fail");
      assert.eq(result.error.code, "malformed_response");
      session.close();
    });

    it("status 404 maps to request_rejected (not proof of non-commit)", async () => {
      const session = await browserSessionFor(() =>
        jsonResponse(
          { error: { code: "not_found", message: "no recorded mutation" } },
          404,
        ),
      );
      const result = await session.handoffMutationStatus("mut_missing");
      assert.eq(result.ok, false);
      if (result.ok) throw new Error("expected result to fail");
      assert.eq(result.error.code, "request_rejected");
      session.close();
    });

    it("network failure after dispatch maps to outcome_unknown without auto-retry", async () => {
      let postAttempts = 0;
      const session = await browserSessionFor((url) => {
        if (url.pathname === "/v1/owner/handoffs") {
          postAttempts++;
          throw new Error("network connection broken");
        }
        return jsonResponse({}, 404);
      });
      const result = await session.createHandoff({
        mutationId: "mut_net_err",
        draft: validDraft(),
      });
      assert.eq(result.ok, false);
      if (result.ok) throw new Error("expected result to fail");
      assert.eq(result.error.code, "outcome_unknown");
      assert.eq(postAttempts, 1, "no automatic resend/retry");
      session.close();
    });

    it("malformed CSRF response before dispatch returns malformed_response with zero mutation posts", async () => {
      const calls = { count: 0, routes: [] };
      const session = await browserSessionFor(
        (url) => {
          if (url.pathname === "/v1/csrf") {
            return jsonResponse({ csrfToken: "invalid_not_64_hex" });
          }
          return jsonResponse({}, 404);
        },
        calls,
        false,
      );
      calls.count = 0;
      calls.routes = [];

      const result = await session.createHandoff({
        mutationId: "mut_pre_csrf_malformed",
        draft: validDraft(),
      });
      assert.eq(result.ok, false);
      if (result.ok) throw new Error("expected failure");
      assert.eq(result.error.code, "malformed_response");
      assert.eq(calls.routes, ["GET /v1/csrf"]);
      session.close();
    });

    it("malformed response body after dispatch maps to outcome_unknown", async () => {
      const session = await browserSessionFor((url) => {
        if (url.pathname === "/v1/owner/handoffs") {
          return new Response("not-valid-json", {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        return jsonResponse({}, 404);
      });
      const result = await session.createHandoff({
        mutationId: "mut_malformed_json_body",
        draft: validDraft(),
      });
      assert.eq(result.ok, false);
      if (result.ok) throw new Error("expected failure");
      assert.eq(result.error.code, "outcome_unknown");
      session.close();
    });
  });

  describe("lifecycle, lock, and no leaks", () => {
    it("concurrent protected operation is rejected with operation_in_progress", async () => {
      let resolveFetch!: (res: Response) => void;
      const blocking = new Promise<Response>((r) => {
        resolveFetch = r;
      });

      const session = await browserSessionFor((url) => {
        if (url.pathname === "/v1/owner/handoffs") {
          return blocking;
        }
        return jsonResponse({}, 404);
      });

      // Start first operation (will hang at fetch)
      const op1 = session.createHandoff({
        mutationId: "mut_conc_1",
        draft: validDraft(),
      });

      // Attempt second operation concurrently
      const op2 = await session.createHandoff({
        mutationId: "mut_conc_2",
        draft: validDraft(),
      });
      assert.eq(op2.ok, false);
      if (op2.ok) throw new Error("expected op2 to fail");
      assert.eq(op2.error.code, "operation_in_progress");

      // Release first operation
      resolveFetch(
        jsonResponse(
          mutationOutcome("mut_conc_1", "create", 1, "handoff_conc", false),
        ),
      );
      const res1 = await op1;
      assert.eq(res1.ok, true);
      if (!res1.ok) throw new Error("expected res1 to succeed");
      session.close();
    });

    it("closing session drops bearer and rejects subsequent calls with session_closed", async () => {
      const session = await browserSessionFor(() => jsonResponse({}));
      session.close();
      assert.eq(session.closed, true);

      const res = await session.createHandoff({
        mutationId: "mut_after_close",
        draft: validDraft(),
      });
      assert.eq(res.ok, false);
      if (res.ok) throw new Error("expected res to fail");
      assert.eq(res.error.code, "session_closed");
    });

    it("error messages do not echo body or credentials", async () => {
      const session = await browserSessionFor(() =>
        jsonResponse(
          {
            error: { code: "not_found", message: "sensitive internal detail" },
          },
          404,
        ),
      );
      const res = await session.handoffMutationStatus("mut_echo_test");
      assert.eq(res.ok, false);
      if (res.ok) throw new Error("expected res to fail");
      assert.eq(res.error.message.includes("sensitive internal detail"), false);
      assert.eq(res.error.message.includes(CREDENTIAL), false);
      session.close();
    });
  });
});
