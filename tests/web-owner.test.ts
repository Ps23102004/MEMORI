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
      assert.eq(headers.origin, undefined);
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
        assert.eq(headers.origin, undefined);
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
        assert.eq(headers.cookie, undefined);
        assert.eq(headers.origin, undefined);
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
        "tokenFile",
      ])
        assert.ok(
          !source.includes(forbidden),
          `unexpected browser owner capability: ${forbidden}`,
        );
      assert.ok(!source.includes("route: string"));
      assert.ok(
        source.includes('route: "/status" | "/v1/csrf" | "/v1/verify"'),
      );
    });
  },
  ["unit", "integration", "security"],
);
