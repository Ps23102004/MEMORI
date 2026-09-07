import { assert, describe, it } from "@memori/testkit";
import {
  fetchBrowserHealth,
  fetchBrowserLocalBrain,
  normalizeBrowserLoopbackBaseUrl,
  type BrowserHealth,
  type BrowserHealthErrorCode,
  type BrowserHealthResult,
  type BrowserLocalBrainResult,
} from "@memori/api-client/browser";
import { classifyHealthRecord } from "../apps/web/src/health-state.ts";

function errorCode(result: BrowserHealthResult): BrowserHealthErrorCode {
  if (result.ok) throw new Error("expected a browser health failure");
  return result.error.code;
}

function localBrainErrorCode(
  result: BrowserLocalBrainResult,
): BrowserHealthErrorCode {
  if (result.ok) throw new Error("expected a local brain failure");
  return result.error.code;
}

function jsonResponse(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

const AVAILABLE = {
  ok: true,
  provider: "local-provider",
  vaultState: "available",
  version: "0.0.0",
  loopback: true,
} as const;

const LOCAL_BRAIN = {
  ok: true,
  provider: "ollama",
  activeModel: "gemma4:e4b-mlx",
  models: [
    {
      id: "gemma4:e4b-mlx",
      tag: "gemma4:e4b-mlx",
      kind: "generation",
    },
  ],
  loopback: true,
} as const;

describe(
  "web health client: exact credential-free browser boundary",
  () => {
    it("accepts only exact explicit-port HTTP loopback roots", async () => {
      assert.eq(
        normalizeBrowserLoopbackBaseUrl("http://127.0.0.1:8787"),
        "http://127.0.0.1:8787",
      );
      assert.eq(
        normalizeBrowserLoopbackBaseUrl("http://localhost:8787/"),
        "http://localhost:8787",
      );
      assert.eq(
        normalizeBrowserLoopbackBaseUrl("http://[::1]:8787"),
        "http://[::1]:8787",
      );

      const rejected = [
        "https://localhost:8787",
        "http://localhost",
        "http://127.0.0.1",
        "http://[::1]",
        "http://localhost.attacker.invalid:8787",
        "http://127.0.0.1.attacker.invalid:8787",
        "http://user:secret@localhost:8787",
        "http://localhost:8787/path",
        "http://localhost:8787/?secret=true",
        "http://localhost:8787/#secret",
        "http://0.0.0.0:8787",
        "http://2130706433:8787",
        "http://localhost:0",
        "http://localhost:65536",
        "http://localhost:08787",
        " http://localhost:8787",
      ];
      let called = false;
      for (const base of rejected) {
        const result = await fetchBrowserHealth(base, {
          fetchImpl: async () => {
            called = true;
            return jsonResponse(AVAILABLE);
          },
        });
        assert.eq(errorCode(result), "invalid_base_url");
        if (!result.ok)
          assert.ok(
            !result.error.message.includes(base),
            "error echoed unsafe URL",
          );
      }
      assert.eq(called, false, "invalid destinations must fail before fetch");
    });

    it("sends a bodyless GET with omitted credentials and no authority headers", async () => {
      let capturedUrl = "";
      let capturedInit: RequestInit | undefined;
      const result = await fetchBrowserHealth("http://localhost:8787", {
        fetchImpl: async (input, init) => {
          capturedUrl = String(input);
          capturedInit = init;
          return jsonResponse(AVAILABLE);
        },
      });
      assert.eq(result, { ok: true, health: AVAILABLE });
      assert.eq(capturedUrl, "http://localhost:8787/health");
      assert.eq(capturedInit?.method, "GET");
      assert.eq(capturedInit?.credentials, "omit");
      assert.eq(capturedInit?.redirect, "error");
      assert.eq(capturedInit?.body, undefined);
      assert.eq(capturedInit?.headers, undefined);
      const serialized = JSON.stringify(capturedInit);
      for (const forbidden of ["authorization", "bearer", "cookie", "csrf"])
        assert.ok(!serialized.toLowerCase().includes(forbidden));
    });

    it("reads only the exact credential-free local brain inventory", async () => {
      let capturedUrl = "";
      let capturedInit: RequestInit | undefined;
      const result = await fetchBrowserLocalBrain("http://localhost:8787", {
        fetchImpl: async (input, init) => {
          capturedUrl = String(input);
          capturedInit = init;
          return jsonResponse(LOCAL_BRAIN);
        },
      });
      assert.eq(result, { ok: true, localBrain: LOCAL_BRAIN });
      assert.eq(capturedUrl, "http://localhost:8787/local-brain");
      assert.eq(capturedInit?.method, "GET");
      assert.eq(capturedInit?.credentials, "omit");
      assert.eq(capturedInit?.redirect, "error");
      assert.eq(capturedInit?.body, undefined);
      assert.eq(capturedInit?.headers, undefined);
      const serialized = JSON.stringify(capturedInit);
      for (const forbidden of ["authorization", "bearer", "cookie", "csrf"])
        assert.ok(!serialized.toLowerCase().includes(forbidden));
    });

    it("refuses expanded or malformed local brain records", async () => {
      const invalidRecords: unknown[] = [
        { ...LOCAL_BRAIN, vaultId: "must-not-be-public" },
        { ...LOCAL_BRAIN, models: [{ ...LOCAL_BRAIN.models[0], extra: true }] },
        {
          ...LOCAL_BRAIN,
          models: [
            {
              ...LOCAL_BRAIN.models[0],
              id: "gemma4:e4b-mlx:latest",
              tag: "gemma4:e4b-mlx:latest",
            },
          ],
        },
        { ...LOCAL_BRAIN, models: [{ ...LOCAL_BRAIN.models[0], kind: "embedding" }] },
        { ...LOCAL_BRAIN, models: new Array(9).fill(LOCAL_BRAIN.models[0]) },
        { ...LOCAL_BRAIN, provider: 1 },
        { ...LOCAL_BRAIN, activeModel: "gemma4:e2b-mlx" },
        { ...LOCAL_BRAIN, loopback: false },
      ];
      for (const record of invalidRecords) {
        const result = await fetchBrowserLocalBrain("http://localhost:8787", {
          fetchImpl: async () => jsonResponse(record),
        });
        assert.eq(localBrainErrorCode(result), "malformed_response");
      }
    });

    it("rejects redirect-shaped responses", async () => {
      const redirected = jsonResponse(AVAILABLE);
      Object.defineProperty(redirected, "redirected", { value: true });
      const result = await fetchBrowserHealth("http://localhost:8787", {
        fetchImpl: async () => redirected,
      });
      assert.eq(errorCode(result), "redirect_rejected");
    });

    it("rejects an oversized declared content length before reading", async () => {
      const result = await fetchBrowserHealth("http://localhost:8787", {
        maxResponseBytes: 64,
        fetchImpl: async () =>
          new Response("{}", {
            status: 200,
            headers: { "content-length": "65" },
          }),
      });
      assert.eq(errorCode(result), "response_too_large");
    });

    it("enforces the byte cap while streaming an undeclared body", async () => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(40));
          controller.enqueue(new Uint8Array(40));
          controller.close();
        },
      });
      const result = await fetchBrowserHealth("http://localhost:8787", {
        maxResponseBytes: 64,
        fetchImpl: async () => new Response(body, { status: 200 }),
      });
      assert.eq(errorCode(result), "response_too_large");
    });

    it("rejects malformed UTF-8 and JSON without exposing response content", async () => {
      const utf8 = await fetchBrowserHealth("http://localhost:8787", {
        fetchImpl: async () =>
          new Response(new Uint8Array([0xc3, 0x28]), { status: 200 }),
      });
      assert.eq(errorCode(utf8), "malformed_response");

      const secret = "remote-secret-that-must-not-echo";
      const json = await fetchBrowserHealth("http://localhost:8787", {
        fetchImpl: async () => new Response(`{${secret}`, { status: 200 }),
      });
      assert.eq(errorCode(json), "malformed_response");
      if (!json.ok) assert.ok(!json.error.message.includes(secret));
    });

    it("requires the exact health record with no missing or extra fields", async () => {
      const invalidRecords: unknown[] = [
        { ...AVAILABLE, extra: true },
        {
          ok: true,
          provider: "local-provider",
          vaultState: "available",
          loopback: true,
        },
        { ...AVAILABLE, ok: "true" },
        { ...AVAILABLE, provider: 1 },
        { ...AVAILABLE, vaultState: "starting" },
        { ...AVAILABLE, loopback: false },
        [],
        null,
      ];
      for (const record of invalidRecords) {
        const result = await fetchBrowserHealth("http://localhost:8787", {
          fetchImpl: async () => jsonResponse(record),
        });
        assert.eq(errorCode(result), "malformed_response");
      }
    });

    it("returns a stable timeout result", async () => {
      const neverUntilAbort: typeof fetch = async (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => reject(new Error("aborted by bounded timeout")),
            { once: true },
          );
        });
      const result = await fetchBrowserHealth("http://localhost:8787", {
        timeoutMs: 5,
        fetchImpl: neverUntilAbort,
      });
      assert.eq(errorCode(result), "timeout");
    });

    it("keeps the timeout active while a response body is streaming", async () => {
      let streamController:
        ReadableStreamDefaultController<Uint8Array> | undefined;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          streamController = controller;
        },
        cancel() {
          streamController = undefined;
        },
      });
      const result = await fetchBrowserHealth("http://localhost:8787", {
        timeoutMs: 5,
        fetchImpl: async (_input, init) => {
          init?.signal?.addEventListener(
            "abort",
            () => streamController?.error(new Error("bounded stream abort")),
            { once: true },
          );
          return new Response(body, { status: 200 });
        },
      });
      assert.eq(errorCode(result), "timeout");
    });

    it("honors caller cancellation without relabeling it as a timeout", async () => {
      const caller = new AbortController();
      const neverUntilAbort: typeof fetch = async (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => reject(new Error("aborted by caller")),
            { once: true },
          );
        });
      const pending = fetchBrowserHealth("http://localhost:8787", {
        timeoutMs: 2_000,
        signal: caller.signal,
        fetchImpl: neverUntilAbort,
      });
      caller.abort();
      assert.eq(errorCode(await pending), "aborted");
    });

    it("returns every exact boolean/vault combination for truthful UI classification", async () => {
      const available = await fetchBrowserHealth("http://127.0.0.1:8787", {
        fetchImpl: async () => jsonResponse(AVAILABLE),
      });
      assert.eq(available, { ok: true, health: AVAILABLE });
      assert.eq(classifyHealthRecord(AVAILABLE), "available");

      const cases: Array<{
        record: BrowserHealth;
        expectedState: ReturnType<typeof classifyHealthRecord>;
      }> = [
        {
          record: { ...AVAILABLE, vaultState: "unavailable" },
          expectedState: "vault-unavailable",
        },
        {
          record: { ...AVAILABLE, ok: false },
          expectedState: "degraded",
        },
        {
          record: { ...AVAILABLE, ok: false, vaultState: "unavailable" },
          expectedState: "vault-unavailable",
        },
      ];
      for (const { record, expectedState } of cases) {
        const result = await fetchBrowserHealth("http://[::1]:8787", {
          fetchImpl: async () => jsonResponse(record),
        });
        assert.eq(result, { ok: true, health: record });
        assert.eq(classifyHealthRecord(record), expectedState);
      }
    });

    it("uses the honest combined result for opaque fetch failures", async () => {
      const result = await fetchBrowserHealth("http://localhost:8787", {
        fetchImpl: async () => {
          throw new TypeError("network or CORS detail must stay private");
        },
      });
      assert.eq(errorCode(result), "unreachable_or_origin_not_configured");
      if (!result.ok) {
        assert.ok(result.error.message.includes("may be unreachable"));
        assert.ok(result.error.message.includes("exact web origin"));
        assert.ok(!result.error.message.includes("CORS detail"));
      }
    });
  },
  ["unit", "integration", "security"],
);
