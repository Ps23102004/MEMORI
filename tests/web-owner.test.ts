import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { assert, describe, it } from "@memori/testkit";
import {
  openBrowserOwnerSession,
  type BrowserOwnerErrorCode,
  type BrowserOwnerResult,
  type BrowserOwnerSession,
  type BrowserOwnerStatus,
} from "@memori/api-client/browser-owner";

const TEST_OWNER_CREDENTIAL = "a".repeat(64);
const CSRF_TOKEN = "c".repeat(64);
const repositoryRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

const STATUS: BrowserOwnerStatus = {
  vault: { id: "vault_local", indexRevision: 7, available: true },
  counts: {
    records: 4,
    policies: 2,
    handoffs: 1,
    tombstones: 0,
    proposals: 3,
    receipts: 5,
  },
  provider: { id: "none", ok: true },
  loopback: true,
};

const VERIFY = {
  ok: true,
  floors: {
    sensitive_leak: 0,
    tombstoned_retrieval: 0,
    token_budget_violations: 0,
    path_traversal_accepted: 0,
  },
  notes: [],
} as const;

const PROPOSAL = {
  schemaVersion: 1,
  id: "prop_browser_owner",
  operation: "create",
  candidate: {
    canonicalText: "browser owner proposal content",
    title: "Browser proposal",
    type: "preference",
    scope: { kind: "global", label: "Global owner scope" },
    sensitivity: "private",
    tags: ["review"],
  },
  rationale: "browser owner rationale",
  confidence: 0.5,
  source: {
    assistantId: "assistant_browser",
    createdAt: "2026-01-01T00:00:00.000Z",
  },
  duplicateCandidateIds: [],
  conflictCandidateIds: [],
  sensitivityFlags: [],
  status: "pending",
} as const;

const PROPOSAL_LIST = {
  kind: "owner_proposal_list",
  schema: "memori-owner-proposals/1",
  vaultId: "vault_browser",
  vaultRevision: "7",
  total: 1,
  truncated: false,
  contentIncluded: false,
  proposals: [
    {
      id: PROPOSAL.id,
      operation: "create",
      candidate: {
        type: "preference",
        scope: { kind: "global" },
        sensitivity: "private",
      },
      confidence: 0.5,
      source: {
        assistantId: "assistant_browser",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
      duplicateCandidateCount: 0,
      conflictCandidateCount: 0,
      sensitivityFlagCount: 0,
      status: "pending",
    },
  ],
} as const;

const PROPOSAL_DETAIL = {
  kind: "owner_proposal_detail",
  schema: "memori-owner-proposal-detail/1",
  vaultId: "vault_browser",
  vaultRevision: "7",
  proposal: PROPOSAL,
  relatedMemoryTotal: 0,
  relatedMemoryTruncated: false,
  relatedMemorySummaries: [],
  missingMemoryIds: [],
  contentIncluded: true,
} as const;

/** Every field is individually valid; only escaped JSON aggregation overflows. */
function aggregateOverflowProposal() {
  const escaped = "\u0001".repeat(124);
  return {
    ...PROPOSAL,
    candidate: {
      ...PROPOSAL.candidate,
      tags: Array.from(
        { length: 256 },
        (_, index) => `${escaped}${String(index).padStart(3, "0")}`,
      ),
    },
    duplicateCandidateIds: Array.from(
      { length: 256 },
      (_, index) =>
        `mem_dup_${String(index).padStart(3, "0")}_${"x".repeat(116)}`,
    ),
    conflictCandidateIds: Array.from(
      { length: 256 },
      (_, index) =>
        `mem_conflict_${String(index).padStart(3, "0")}_${"y".repeat(111)}`,
    ),
    sensitivityFlags: Array.from(
      { length: 64 },
      (_, index) => `${"\u0002".repeat(253)}${String(index).padStart(3, "0")}`,
    ),
  };
}

function aggregateOverflowDetail() {
  return { ...PROPOSAL_DETAIL, proposal: aggregateOverflowProposal() };
}

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function errorCode<T>(result: BrowserOwnerResult<T>): BrowserOwnerErrorCode {
  if (result.ok) throw new Error("expected owner browser failure");
  return result.error.code;
}

function requestProperty(
  init: RequestInit | undefined,
  property: "cache" | "mode" | "referrerPolicy",
): unknown {
  return (init as unknown as Record<string, unknown> | undefined)?.[property];
}

async function openWith(
  fetchImpl: typeof fetch,
  options: {
    baseUrl?: string;
    pageOrigin?: string;
    credential?: string;
    idleTimeoutMs?: number;
  } = {},
) {
  return openBrowserOwnerSession(
    options.baseUrl ?? "http://127.0.0.1:8787",
    options.credential ?? TEST_OWNER_CREDENTIAL,
    {
      pageOrigin: options.pageOrigin ?? "http://127.0.0.1:4173",
      serviceWorkerControlled: false,
      fetchImpl,
      ...(options.idleTimeoutMs === undefined
        ? {}
        : { idleTimeoutMs: options.idleTimeoutMs }),
    },
  );
}

async function openedSession(
  fetchImpl: typeof fetch,
): Promise<BrowserOwnerSession> {
  const opened = await openWith(fetchImpl);
  if (!opened.ok) throw new Error(`owner session failed: ${opened.error.code}`);
  return opened.value.session;
}

describe(
  "web owner session: memory-only authority and CSRF transport",
  () => {
    it("admits only matching exact HTTP loopback page and daemon hosts", async () => {
      for (const [baseUrl, pageOrigin] of [
        ["http://127.0.0.1:8787", "http://127.0.0.1:4173"],
        ["http://localhost:8787", "http://localhost:4173"],
        ["http://[::1]:8787", "http://[::1]:4173"],
      ]) {
        const opened = await openWith(async () => jsonResponse(STATUS), {
          baseUrl,
          pageOrigin,
        });
        assert.eq(opened.ok, true);
        if (opened.ok) opened.value.session.close();
      }

      let calls = 0;
      const neverFetch: typeof fetch = async () => {
        calls++;
        return jsonResponse(STATUS);
      };
      const rejected: Array<{
        baseUrl: string;
        pageOrigin: string;
        code: BrowserOwnerErrorCode;
      }> = [
        {
          baseUrl: "http://localhost:8787",
          pageOrigin: "http://127.0.0.1:4173",
          code: "cross_site_base_url",
        },
        {
          baseUrl: "http://127.0.0.1:8787",
          pageOrigin: "http://localhost:4173",
          code: "cross_site_base_url",
        },
        {
          baseUrl: "http://127.0.0.1:8787",
          pageOrigin: "https://127.0.0.1:4173",
          code: "unsafe_page_context",
        },
        {
          baseUrl: "http://127.0.0.1:8787",
          pageOrigin: "null",
          code: "unsafe_page_context",
        },
        {
          baseUrl: "http://127.0.0.1:8787",
          pageOrigin: "http://127.0.0.1",
          code: "unsafe_page_context",
        },
        {
          baseUrl: "http://127.0.0.1:08787",
          pageOrigin: "http://127.0.0.1:4173",
          code: "invalid_base_url",
        },
        {
          baseUrl: "http://127.0.0.1:8787/path",
          pageOrigin: "http://127.0.0.1:4173",
          code: "invalid_base_url",
        },
      ];
      for (const testCase of rejected) {
        const result = await openWith(neverFetch, testCase);
        assert.eq(errorCode(result), testCase.code);
        if (!result.ok) {
          assert.ok(!result.error.message.includes(testCase.baseUrl));
          assert.ok(!result.error.message.includes(TEST_OWNER_CREDENTIAL));
        }
      }
      assert.eq(calls, 0);
    });

    it("refuses controlled service workers and invalid credentials before fetch", async () => {
      let called = false;
      const fetchImpl: typeof fetch = async () => {
        called = true;
        return jsonResponse(STATUS);
      };
      const controlled = await openBrowserOwnerSession(
        "http://127.0.0.1:8787",
        TEST_OWNER_CREDENTIAL,
        {
          pageOrigin: "http://127.0.0.1:4173",
          serviceWorkerControlled: true,
          fetchImpl,
        },
      );
      assert.eq(errorCode(controlled), "service_worker_controlled");

      for (const credential of [
        "a".repeat(31),
        "a".repeat(1_025),
        ` ${"a".repeat(32)}`,
        `${"a".repeat(32)}\n`,
        "é".repeat(32),
      ]) {
        const result = await openWith(fetchImpl, { credential });
        assert.eq(errorCode(result), "invalid_credential");
        if (!result.ok) assert.ok(!result.error.message.includes(credential));
      }
      assert.eq(called, false);
    });

    it("authenticates with one exact credentialed no-store GET and exposes no bearer field", async () => {
      let capturedUrl = "";
      let capturedInit: RequestInit | undefined;
      let capturedReceiver: unknown;
      const fetchImpl: typeof fetch = async function (
        this: typeof globalThis,
        input,
        init,
      ) {
        capturedReceiver = this;
        capturedUrl = String(input);
        capturedInit = init;
        return jsonResponse(STATUS);
      };
      const opened = await openWith(fetchImpl);
      assert.eq(opened.ok, true);
      if (!opened.ok) return;
      assert.ok(capturedReceiver === globalThis);
      assert.eq(capturedUrl, "http://127.0.0.1:8787/status");
      assert.eq(capturedInit?.method, "GET");
      assert.eq(capturedInit?.credentials, "include");
      assert.eq(capturedInit?.redirect, "error");
      assert.eq(requestProperty(capturedInit, "mode"), "cors");
      assert.eq(requestProperty(capturedInit, "cache"), "no-store");
      assert.eq(requestProperty(capturedInit, "referrerPolicy"), "no-referrer");
      assert.eq(capturedInit?.body, undefined);
      const headers = capturedInit?.headers as Record<string, string>;
      assert.eq(headers.accept, "application/json");
      assert.eq(headers.authorization, `Bearer ${TEST_OWNER_CREDENTIAL}`);
      assert.eq(
        headers.origin,
        "http://127.0.0.1:4173",
        "the session sends the exact page origin for the CSRF ceremony",
      );
      assert.eq(headers.cookie, undefined);
      assert.eq(headers["content-type"], undefined);
      assert.eq(headers["x-csrf-token"], undefined);
      assert.ok(
        !JSON.stringify(opened.value.session).includes(TEST_OWNER_CREDENTIAL),
      );
      assert.eq(opened.value.status, STATUS);
      opened.value.session.close();
    });

    it("hard-locks rejected credentials and keeps server details sanitized", async () => {
      const remoteSecret = "remote-secret-never-echoed";
      const result = await openWith(async () =>
        jsonResponse(
          { error: { code: "unauthenticated", message: remoteSecret } },
          401,
        ),
      );
      assert.eq(errorCode(result), "authentication_rejected");
      if (!result.ok) {
        assert.ok(!result.error.message.includes(remoteSecret));
        assert.ok(!result.error.message.includes(TEST_OWNER_CREDENTIAL));
      }
    });

    it("keeps redirect, CORS, and network rejection inside one opaque class", async () => {
      const redirect = await openWith(
        async () =>
          new Response("redirect body secret", {
            status: 302,
            headers: { location: "http://attacker.invalid/secret" },
          }),
      );
      assert.eq(errorCode(redirect), "unreachable_or_origin_not_configured");
      const network = await openWith(async () => {
        throw new TypeError("private browser rejection detail");
      });
      assert.eq(errorCode(network), "unreachable_or_origin_not_configured");
      for (const result of [redirect, network]) {
        if (!result.ok) {
          assert.ok(!result.error.message.includes("attacker"));
          assert.ok(!result.error.message.includes("private"));
        }
      }
    });

    it("requires exact bounded status records and fatal UTF-8", async () => {
      for (const payload of [
        { ...STATUS, extra: true },
        { ...STATUS, loopback: false },
        { ...STATUS, counts: { ...STATUS.counts, records: -1 } },
        { ...STATUS, vault: { ...STATUS.vault, indexRevision: 1.5 } },
        { ...STATUS, provider: { ...STATUS.provider, ok: "true" } },
      ]) {
        const result = await openWith(async () => jsonResponse(payload));
        assert.eq(errorCode(result), "malformed_response");
      }
      const utf8 = await openWith(
        async () => new Response(new Uint8Array([0xc3, 0x28]), { status: 200 }),
      );
      assert.eq(errorCode(utf8), "malformed_response");
      const oversized = await openWith(
        async () =>
          new Response("{}", {
            status: 200,
            headers: { "content-length": String(64 * 1024 + 1) },
          }),
      );
      assert.eq(errorCode(oversized), "response_too_large");
    });

    it("uses only exact bounded GET proposal inbox routes and locks rejected owner access", async () => {
      const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
      const session = await openedSession(async (input, init) => {
        const url = String(input);
        calls.push({ url, init });
        if (url.endsWith("/status")) return jsonResponse(STATUS);
        if (url.endsWith("/v1/owner/proposals"))
          return jsonResponse(PROPOSAL_LIST);
        if (url.endsWith(`/v1/owner/proposals/${PROPOSAL.id}`))
          return jsonResponse(PROPOSAL_DETAIL);
        return jsonResponse(
          { error: { code: "not_found", message: "request rejected" } },
          404,
        );
      });
      const list = await session.proposalList();
      const detail = await session.proposalDetail(PROPOSAL.id);
      assert.eq(list.ok, true);
      assert.eq(detail.ok, true);
      if (list.ok) assert.eq(list.value, PROPOSAL_LIST);
      if (detail.ok) assert.eq(detail.value, PROPOSAL_DETAIL);
      assert.eq(
        calls.map((call) => call.url),
        [
          "http://127.0.0.1:8787/status",
          "http://127.0.0.1:8787/v1/owner/proposals",
          `http://127.0.0.1:8787/v1/owner/proposals/${PROPOSAL.id}`,
        ],
      );
      for (const call of calls.slice(1)) {
        assert.eq(call.init?.method, "GET");
        assert.eq(call.init?.body, undefined);
        assert.eq(requestProperty(call.init, "cache"), "no-store");
        const headers = call.init?.headers as Record<string, string>;
        assert.eq(headers.authorization, `Bearer ${TEST_OWNER_CREDENTIAL}`);
        assert.eq(headers["content-type"], undefined);
        assert.eq(headers["x-csrf-token"], undefined);
      }
      assert.eq(
        errorCode(await session.proposalDetail("../bad")),
        "invalid_options",
      );
      assert.eq(calls.length, 3, "invalid ids never create a route request");
      session.close();

      const malformed = await openedSession(async (input) => {
        if (String(input).endsWith("/status")) return jsonResponse(STATUS);
        return jsonResponse({ ...PROPOSAL_LIST, contentIncluded: true });
      });
      assert.eq(
        errorCode(await malformed.proposalList()),
        "malformed_response",
      );
      malformed.close();

      const oversized = await openedSession(async (input) => {
        if (String(input).endsWith("/status")) return jsonResponse(STATUS);
        return new Response("{}", {
          status: 200,
          headers: {
            "content-length": String(512 * 1024 + 1),
          },
        });
      });
      assert.eq(
        errorCode(await oversized.proposalList()),
        "response_too_large",
      );
      oversized.close();

      let malformedDetailCalls = 0;
      const malformedDetail = await openedSession(async (input) => {
        if (String(input).endsWith("/status")) return jsonResponse(STATUS);
        malformedDetailCalls++;
        return jsonResponse({
          ...PROPOSAL_DETAIL,
          proposal: {
            ...PROPOSAL,
            candidate: {
              ...PROPOSAL.candidate,
              scope: { kind: "global", id: "global_scope_is_invalid" },
            },
          },
        });
      });
      const malformedDetailResult = await malformedDetail.proposalDetail(
        PROPOSAL.id,
      );
      assert.eq(errorCode(malformedDetailResult), "malformed_response");
      if (!malformedDetailResult.ok)
        assert.ok(
          !malformedDetailResult.error.message.includes(
            "global_scope_is_invalid",
          ),
        );
      assert.eq(
        malformedDetailCalls,
        1,
        "malformed detail responses are not retried",
      );
      malformedDetail.close();

      let aggregateCalls = 0;
      const aggregateDetail = aggregateOverflowDetail();
      assert.ok(
        new TextEncoder().encode(JSON.stringify(aggregateDetail.proposal))
          .byteLength >
          256 * 1024,
      );
      assert.ok(
        new TextEncoder().encode(JSON.stringify(aggregateDetail)).byteLength <
          512 * 1024,
      );
      const aggregateOverflow = await openedSession(async (input) => {
        if (String(input).endsWith("/status")) return jsonResponse(STATUS);
        aggregateCalls++;
        return jsonResponse(aggregateDetail);
      });
      assert.eq(
        errorCode(await aggregateOverflow.proposalDetail(PROPOSAL.id)),
        "malformed_response",
      );
      assert.eq(
        aggregateCalls,
        1,
        "under-endpoint-cap detail responses are not retried",
      );
      aggregateOverflow.close();

      let forbiddenListCalls = 0;
      const forbiddenListScope = await openedSession(async (input) => {
        if (String(input).endsWith("/status")) return jsonResponse(STATUS);
        forbiddenListCalls++;
        return jsonResponse({
          ...PROPOSAL_LIST,
          proposals: [
            {
              ...PROPOSAL_LIST.proposals[0],
              candidate: {
                ...PROPOSAL_LIST.proposals[0].candidate,
                scope: { kind: "global", label: "must not be projected" },
              },
            },
          ],
        });
      });
      assert.eq(
        errorCode(await forbiddenListScope.proposalList()),
        "malformed_response",
      );
      assert.eq(forbiddenListCalls, 1, "forbidden list scopes are not retried");
      forbiddenListScope.close();

      const oversizedDetail = await openedSession(async (input) => {
        if (String(input).endsWith("/status")) return jsonResponse(STATUS);
        return new Response("{}", {
          status: 200,
          headers: { "content-length": String(512 * 1024 + 1) },
        });
      });
      assert.eq(
        errorCode(await oversizedDetail.proposalDetail(PROPOSAL.id)),
        "response_too_large",
      );
      oversizedDetail.close();

      let lockedCalls = 0;
      const locked = await openedSession(async (input) => {
        lockedCalls++;
        if (String(input).endsWith("/status")) return jsonResponse(STATUS);
        return jsonResponse(
          {
            error: {
              code: "owner_required",
              message: "remote proposal secret must not escape",
            },
          },
          403,
        );
      });
      const rejected = await locked.proposalList();
      assert.eq(errorCode(rejected), "authentication_rejected");
      if (!rejected.ok)
        assert.ok(!rejected.error.message.includes("remote proposal secret"));
      assert.eq(locked.closed, true);
      assert.eq(errorCode(await locked.proposalList()), "session_closed");
      assert.eq(lockedCalls, 2, "the hard lock prevents credential reuse");
    });

    it("gets one fresh CSRF value immediately before each exact verify POST", async () => {
      const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
      let csrfIssue = 0;
      const session = await openedSession(async (input, init) => {
        const url = String(input);
        calls.push({ url, init });
        if (url.endsWith("/status")) return jsonResponse(STATUS);
        if (url.endsWith("/v1/csrf")) {
          csrfIssue++;
          return jsonResponse({ csrfToken: String(csrfIssue).repeat(64) });
        }
        return jsonResponse(VERIFY);
      });
      assert.eq((await session.verify()).ok, true);
      assert.eq((await session.verify()).ok, true);
      assert.eq(calls.length, 5);
      for (const index of [1, 3]) {
        const issue = calls[index]!;
        assert.ok(issue.url.endsWith("/v1/csrf"));
        assert.eq(issue.init?.method, "GET");
        assert.eq(issue.init?.credentials, "include");
        assert.eq(issue.init?.body, undefined);
        const headers = issue.init?.headers as Record<string, string>;
        assert.eq(headers.authorization, `Bearer ${TEST_OWNER_CREDENTIAL}`);
        assert.eq(headers.cookie, undefined);
        assert.eq(headers.origin, "http://127.0.0.1:4173");
        assert.eq(headers["x-csrf-token"], undefined);
      }
      for (const [index, token] of [
        [2, "1".repeat(64)],
        [4, "2".repeat(64)],
      ] as const) {
        const verify = calls[index]!;
        assert.ok(verify.url.endsWith("/v1/verify"));
        assert.eq(verify.init?.method, "POST");
        assert.eq(verify.init?.credentials, "include");
        assert.eq(verify.init?.redirect, "error");
        assert.eq(requestProperty(verify.init, "cache"), "no-store");
        assert.eq(verify.init?.body, "{}");
        const headers = verify.init?.headers as Record<string, string>;
        assert.eq(headers.authorization, `Bearer ${TEST_OWNER_CREDENTIAL}`);
        assert.eq(headers["content-type"], "application/json");
        assert.eq(headers["x-csrf-token"], token);
        assert.eq(headers.origin, "http://127.0.0.1:4173");
        assert.eq(
          headers.cookie,
          undefined,
          "fake fetch responses set no cookies, so the jar stays empty",
        );
      }
      session.close();
    });

    it("rejects malformed CSRF without POST and refuses a concurrent ceremony", async () => {
      let calls = 0;
      const malformedSession = await openedSession(async (input) => {
        calls++;
        return String(input).endsWith("/status")
          ? jsonResponse(STATUS)
          : jsonResponse({ csrfToken: "not-a-token" });
      });
      assert.eq(
        errorCode(await malformedSession.verify()),
        "malformed_response",
      );
      assert.eq(calls, 2);
      malformedSession.close();

      let releaseCsrf: ((response: Response) => void) | undefined;
      const waitingCsrf = new Promise<Response>((resolve) => {
        releaseCsrf = resolve;
      });
      let verifyPosts = 0;
      const session = await openedSession(async (input) => {
        const url = String(input);
        if (url.endsWith("/status")) return jsonResponse(STATUS);
        if (url.endsWith("/v1/csrf")) return waitingCsrf;
        verifyPosts++;
        return jsonResponse(VERIFY);
      });
      const first = session.verify();
      assert.eq(errorCode(await session.verify()), "operation_in_progress");
      releaseCsrf?.(jsonResponse({ csrfToken: CSRF_TOKEN }));
      assert.eq((await first).ok, true);
      assert.eq(verifyPosts, 1);
      session.close();
    });

    it("never retries an ambiguous dispatched POST", async () => {
      let csrfCalls = 0;
      let postCalls = 0;
      const session = await openedSession(async (input) => {
        const url = String(input);
        if (url.endsWith("/status")) return jsonResponse(STATUS);
        if (url.endsWith("/v1/csrf")) {
          csrfCalls++;
          return jsonResponse({ csrfToken: CSRF_TOKEN });
        }
        postCalls++;
        throw new TypeError("opaque post-dispatch failure with secret detail");
      });
      const result = await session.verify();
      assert.eq(errorCode(result), "outcome_unknown");
      assert.eq(csrfCalls, 1);
      assert.eq(postCalls, 1);
      if (!result.ok) assert.ok(!result.error.message.includes("secret"));
      session.close();
    });

    it("hard-locks on owner rejection and treats CSRF rejection as known", async () => {
      let mode: "csrf-rejected" | "owner-rejected" = "csrf-rejected";
      const session = await openedSession(async (input) => {
        const url = String(input);
        if (url.endsWith("/status")) return jsonResponse(STATUS);
        if (url.endsWith("/v1/csrf"))
          return jsonResponse({ csrfToken: CSRF_TOKEN });
        return mode === "csrf-rejected"
          ? jsonResponse(
              { error: { code: "csrf_rejected", message: "request rejected" } },
              403,
            )
          : jsonResponse(
              {
                error: { code: "owner_required", message: "request rejected" },
              },
              403,
            );
      });
      assert.eq(errorCode(await session.verify()), "request_rejected");
      assert.eq(session.closed, false);
      mode = "owner-rejected";
      assert.eq(errorCode(await session.verify()), "authentication_rejected");
      assert.eq(session.closed, true);
    });

    it("locks explicitly and on idle without any persistence or late reuse", async () => {
      let calls = 0;
      const session = await openedSession(async () => {
        calls++;
        return jsonResponse(STATUS);
      });
      let explicitCloseEvents = 0;
      session.onClose(() => explicitCloseEvents++);
      session.close();
      assert.eq(explicitCloseEvents, 1);
      assert.eq(errorCode(await session.status()), "session_closed");
      assert.eq(calls, 1);

      const idle = await openWith(
        async () => {
          calls++;
          return jsonResponse(STATUS);
        },
        { idleTimeoutMs: 5 },
      );
      assert.eq(idle.ok, true);
      if (!idle.ok) return;
      let idleCloseEvents = 0;
      idle.value.session.onClose(() => idleCloseEvents++);
      await new Promise((resolve) => setTimeout(resolve, 15));
      assert.eq(idle.value.session.closed, true);
      assert.eq(idleCloseEvents, 1);
      assert.eq(errorCode(await idle.value.session.status()), "session_closed");
    });

    it("keeps the browser owner entry Node-free, persistence-free, and narrow", () => {
      const source = readFileSync(
        join(repositoryRoot, "packages/api-client/src/browser-owner.ts"),
        "utf8",
      );
      for (const forbidden of [
        'from "node:',
        "node:fs",
        "readFileSync",
        "readFile(",
        "Buffer",
        "localStorage",
        "sessionStorage",
        "indexedDB",
        "caches.",
        "history.",
        "postMessage",
        "BroadcastChannel",
        "clipboard",
        "document.cookie",
        "console.",
      ])
        assert.ok(
          !source.includes(forbidden),
          `unexpected browser owner capability: ${forbidden}`,
        );
      assert.ok(!source.includes("route: string"));
      assert.ok(source.includes('"/v1/owner/proposals"'));
      assert.ok(source.includes("`/v1/owner/proposals/${string}`"));
      assert.ok(source.includes('"/v1/owner/memories"'));
      assert.ok(source.includes("`/v1/owner/memories/${string}`"));
      // The owner config surface names the managed credential file as an
      // explicit wire field; it must never read or write the file itself.
      assert.ok(source.includes("tokenFile: string"));
      assert.ok(source.includes('"/v1/owner/assistants"'));
      assert.ok(source.includes("`/v1/owner/assistants/${string}`"));
      assert.ok(source.includes('"/v1/owner/assistants/create"'));
      assert.ok(source.includes("`/v1/owner/assistant-mutations/${string}`"));
    });

    it("runs the browser memory list and detail transport with CSRF and schema validation", async () => {
      let csrfCalls = 0;
      let memoryListCalls = 0;
      let memoryDetailCalls = 0;

      const MEMORY_SUMMARY = {
        id: "mem_browser_test",
        title: "Test Memory",
        type: "preference",
        status: "active",
        scope: { kind: "global" },
        sensitivity: "normal",
        verification: "user_confirmed",
        tags: ["test"],
        tagsTruncated: false,
        version: 1,
        updatedAt: "2026-01-01T00:00:00.000Z",
        contentIncluded: false,
      };

      const MEMORY_LIST = {
        kind: "owner_memory_list",
        schema: "memori-owner-memories/1",
        vaultId: "vault_browser",
        vaultRevision: "7",
        total: 1,
        truncated: false,
        contentIncluded: false,
        memories: [MEMORY_SUMMARY],
      };

      const MEMORY_DETAIL = {
        kind: "owner_memory_detail",
        schema: "memori-owner-memory-detail/1",
        vaultId: "vault_browser",
        vaultRevision: "7",
        memory: {
          id: "mem_browser_test",
          vaultId: "vault_browser",
          title: "Test Memory",
          canonicalText: "Browser authenticated memory text",
          type: "preference",
          status: "active",
          scope: { kind: "global" },
          sensitivity: "normal",
          verification: "user_confirmed",
          contentHash: "a".repeat(64),
          tags: ["test"],
          version: 1,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
        contentIncluded: true,
      };

      const session = await openedSession(async (input, init) => {
        const url = String(input);
        if (url.endsWith("/status")) return jsonResponse(STATUS);
        if (url.endsWith("/csrf")) {
          csrfCalls++;
          return jsonResponse({ csrfToken: CSRF_TOKEN });
        }
        if (url.endsWith("/v1/owner/memories") && init?.method === "POST") {
          memoryListCalls++;
          const headers = init.headers as Record<string, string>;
          assert.eq(headers["x-csrf-token"], CSRF_TOKEN);
          assert.eq(
            String(init.body),
            JSON.stringify({
              limit: 10,
              query: "Test",
              type: "preference",
              status: "active",
              sensitivity: "normal",
            }),
          );
          return jsonResponse(MEMORY_LIST);
        }
        if (
          url.includes("/v1/owner/memories/mem_browser_test") &&
          init?.method === "GET"
        ) {
          memoryDetailCalls++;
          return jsonResponse(MEMORY_DETAIL);
        }
        throw new Error(`unexpected fetch: ${url}`);
      });

      const listRes = await session.memoryList({
        limit: 10,
        query: "Test",
        type: "preference",
        status: "active",
        sensitivity: "normal",
      });
      assert.ok(listRes.ok);
      if (!listRes.ok) throw new Error("memoryList failed");
      assert.eq(listRes.value.total, 1);
      assert.eq(listRes.value.memories[0]?.id, "mem_browser_test");
      assert.eq(csrfCalls, 1);
      assert.eq(memoryListCalls, 1);

      const detailRes = await session.memoryDetail("mem_browser_test");
      assert.ok(detailRes.ok);
      if (!detailRes.ok) throw new Error("memoryDetail failed");
      assert.eq(
        detailRes.value.memory.canonicalText,
        "Browser authenticated memory text",
      );
      assert.eq(memoryDetailCalls, 1);

      session.close();
    });
  },
  ["unit", "integration", "security"],
);
