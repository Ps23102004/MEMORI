import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { assert, describe, it } from "@memori/testkit";
import {
  OllamaInferenceError,
  OllamaProvider,
  assertLoopbackEndpoint,
  localInferenceConfig,
} from "@memori/inference";

interface FakeOllama {
  baseUrl: string;
  paths: string[];
  close(): Promise<void>;
}

async function fakeOllama(
  handler: (path: string) => {
    status?: number;
    body?: unknown;
    delayMs?: number;
  },
): Promise<FakeOllama> {
  const paths: string[] = [];
  const server = http.createServer((req, res) => {
    const path = req.url ?? "/";
    paths.push(path);
    const out = handler(path);
    const send = (): void => {
      const body = JSON.stringify(out.body ?? {});
      res.writeHead(out.status ?? 200, {
        "content-type": "application/json",
        "content-length": Buffer.byteLength(body),
      });
      res.end(body);
    };
    if (out.delayMs === undefined) send();
    else setTimeout(send, out.delayMs);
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
    paths,
    async close(): Promise<void> {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function codeOf(error: unknown): string | undefined {
  return error instanceof OllamaInferenceError ? error.code : undefined;
}

describe("local Gemma inference guardrails", () => {
  it("accepts only explicit loopback HTTP endpoints and Gemma models", () => {
    assert.eq(
      assertLoopbackEndpoint("http://localhost:11434"),
      "http://127.0.0.1:11434",
    );
    assert.eq(
      assertLoopbackEndpoint("http://[::1]:11434"),
      "http://127.0.0.1:11434",
    );
    assert.throws(() => {
      assertLoopbackEndpoint("https://127.0.0.1:11434");
    });
    assert.throws(() => {
      assertLoopbackEndpoint("http://10.0.0.4:11434");
    });
    assert.throws(() => {
      new OllamaProvider({ model: "llama3" });
    });
  });

  it("reads rerank configuration without downloading or starting a model", () => {
    const config = localInferenceConfig({
      MEMORI_LOCAL_INFERENCE: "rerank",
      MEMORI_LOCAL_MODEL: "gemma4:e2b-mlx",
      MEMORI_LOCAL_INFERENCE_URL: "http://127.0.0.1:11434",
      MEMORI_LOCAL_RERANK_TIMEOUT_MS: "2500",
    });
    assert.eq(config.mode, "rerank");
    assert.eq(config.provider.id, "ollama");
    assert.eq(config.timeoutMs, 2500);
    assert.eq(
      localInferenceConfig({ MEMORI_LOCAL_INFERENCE: "off" }).provider.id,
      "none",
    );
  });

  it("uses tags and chat only, rejects malformed output, and never calls pull", async () => {
    const server = await fakeOllama((path) =>
      path === "/api/tags"
        ? {
            body: {
              models: [{ name: "gemma4:e4b-mlx", model: "gemma4:e4b-mlx" }],
            },
          }
        : { body: { message: { content: "not json" } } },
    );
    try {
      const provider = new OllamaProvider({ baseUrl: server.baseUrl });
      let failure: unknown;
      try {
        await provider.generateStructured({
          messages: [{ role: "user", content: "classify this" }],
        });
      } catch (error) {
        failure = error;
      }
      assert.eq(codeOf(failure), "malformed_output", "malformed output code");
      assert.ok(server.paths.includes("/api/tags"), "tags path");
      assert.ok(server.paths.includes("/api/chat"), "chat path");
      assert.ok(!server.paths.includes("/api/pull"), "pull path");
    } finally {
      await server.close();
    }
  });

  it("bounds timeout and concurrent work", async () => {
    const server = await fakeOllama((path) =>
      path === "/api/tags"
        ? { body: { models: [{ name: "gemma4:e4b-mlx" }] } }
        : { delayMs: 80, body: { message: { content: '{"ok":true}' } } },
    );
    try {
      const provider = new OllamaProvider({
        baseUrl: server.baseUrl,
        timeoutMs: 25,
        maxConcurrent: 1,
      });
      const first = provider.generateStructured({ prompt: "one" });
      await assert.rejects(
        () => provider.generateStructured({ prompt: "two" }),
        "queue_saturated",
      );
      await assert.rejects(async () => {
        await first;
      }, "timeout");
      assert.eq(codeOf(new OllamaInferenceError("timeout", "x")), "timeout");
    } finally {
      await server.close();
    }
  });

  it("uses one deadline for model discovery and generation", async () => {
    const server = await fakeOllama((path) =>
      path === "/api/tags"
        ? {
            delayMs: 80,
            body: { models: [{ name: "gemma4:e4b-mlx" }] },
          }
        : { body: { message: { content: '{"ok":true}' } } },
    );
    try {
      const provider = new OllamaProvider({
        baseUrl: server.baseUrl,
        timeoutMs: 25,
      });
      await assert.rejects(
        () => provider.generateStructured({ prompt: "one" }),
        "timeout",
      );
      assert.eq(server.paths, ["/api/tags"]);
    } finally {
      await server.close();
    }
  });
});
