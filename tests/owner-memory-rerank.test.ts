import { assert, describe, it } from "@memori/testkit";
import {
  OllamaInferenceError,
  type LocalInferenceProvider,
  type ProviderHealth,
} from "@memori/inference";
import {
  rerankOwnerMemoryRecords,
  validateOwnerMemoryRerankRequest,
} from "@memori/daemon";
import { makeMemory } from "./helpers.ts";

function provider(output: unknown, id = "ollama"): LocalInferenceProvider {
  return {
    id,
    async listModels() {
      return [];
    },
    async health(): Promise<ProviderHealth> {
      return { ok: id !== "none", provider: id };
    },
    async generateStructured<T>() {
      return output as T;
    },
  };
}

const base = {
  vaultId: "vault_test",
  vaultRevision: "3",
  timeoutMs: 1000,
  providerHealth: { ok: true, provider: "ollama" },
};

describe("owner local memory rerank", () => {
  it("keeps a deterministic result when local inference is disabled", async () => {
    const records = [
      makeMemory({ title: "Travel preferences", canonicalText: "travel" }),
      makeMemory({ title: "Code preferences", canonicalText: "coding" }),
    ];
    const result = await rerankOwnerMemoryRecords({
      ...base,
      records,
      request: { query: "preferences" },
      provider: provider({}, "none"),
      providerHealth: { ok: true, provider: "none" },
    });
    assert.eq(result.diagnostic.applied, false);
    assert.eq(result.diagnostic.fallbackReason, "provider_disabled");
    assert.eq(
      result.items.map((item) => item.id),
      records.map((record) => record.id),
    );
  });

  it("merges only candidate-subset model scores and preserves stable ties", async () => {
    const records = [
      makeMemory({ title: "Travel preferences", canonicalText: "travel" }),
      makeMemory({ title: "Code preferences", canonicalText: "coding" }),
    ];
    const result = await rerankOwnerMemoryRecords({
      ...base,
      records,
      request: { query: "preferences" },
      provider: provider({
        items: [
          { id: records[1]!.id, relevance: 1, rationaleCode: "semantic_match" },
        ],
      }),
    });
    assert.eq(result.diagnostic.applied, true);
    assert.eq(result.items[0]?.id, records[1]!.id);
    assert.eq(result.items[0]?.relevance, 1);
    assert.eq(result.items[1]?.id, records[0]!.id);
  });

  it("fails closed to deterministic ordering for malformed or unknown model IDs", async () => {
    const records = [
      makeMemory({ title: "Travel preferences" }),
      makeMemory({ title: "Code preferences" }),
    ];
    for (const output of [
      { items: [{ id: "escape", relevance: 1 }] },
      {
        items: [
          { id: records[0]!.id, relevance: 0.5 },
          { id: records[0]!.id, relevance: 0.4 },
        ],
      },
    ]) {
      const result = await rerankOwnerMemoryRecords({
        ...base,
        records,
        request: { query: "preferences" },
        provider: provider(output),
      });
      assert.eq(result.diagnostic.applied, false);
      assert.eq(result.diagnostic.fallbackReason, "malformed_output");
      assert.eq(
        result.items.map((item) => item.id),
        records.map((record) => record.id),
      );
    }
  });

  it("passes an approved per-owner model choice to the local provider", async () => {
    const records = [makeMemory({ title: "Travel preferences" })];
    let received: unknown;
    const selectedProvider: LocalInferenceProvider = {
      id: "ollama",
      async listModels() {
        return [];
      },
      async health() {
        return { ok: true, provider: "ollama" };
      },
      async generateStructured<T>(request: unknown): Promise<T> {
        received = request;
        return {
          items: [{ id: records[0]!.id, relevance: 1 }],
        } as T;
      },
    };
    const result = await rerankOwnerMemoryRecords({
      ...base,
      records,
      request: { query: "preferences", model: "gemma4:e2b-mlx" },
      provider: selectedProvider,
    });
    assert.eq(result.diagnostic.applied, true);
    assert.eq(result.diagnostic.model, "gemma4:e2b-mlx");
    assert.eq(
      (received as { model?: unknown }).model,
      "gemma4:e2b-mlx",
    );
  });

  it("reports an unavailable explicit model without expanding a provider error", async () => {
    const records = [makeMemory({ title: "Travel preferences" })];
    const unavailableProvider: LocalInferenceProvider = {
      id: "ollama",
      async listModels() {
        return [];
      },
      async health() {
        return { ok: true, provider: "ollama" };
      },
      async generateStructured<T>(): Promise<T> {
        throw new OllamaInferenceError("model_unavailable", "not installed");
      },
    };
    const result = await rerankOwnerMemoryRecords({
      ...base,
      records,
      request: { query: "preferences", model: "gemma4:e2b-mlx" },
      provider: unavailableProvider,
    });
    assert.eq(result.diagnostic.applied, false);
    assert.eq(result.diagnostic.fallbackReason, "model_unavailable");
  });

  it("rejects malformed caller options before any provider call", () => {
    assert.throws(() => {
      validateOwnerMemoryRerankRequest({
        query: "x",
        candidateIds: ["mem_a", "mem_a"],
      });
    });
    assert.throws(() => {
      validateOwnerMemoryRerankRequest({ query: "" });
    });
    assert.throws(() => {
      validateOwnerMemoryRerankRequest({
        query: "x",
        model: "gemma4:e2b-mlx:latest",
      });
    });
    assert.throws(() => {
      validateOwnerMemoryRerankRequest({ query: "x", extra: true });
    });
    assert.eq(
      validateOwnerMemoryRerankRequest({
        query: "x",
        model: "gemma4:e2b-mlx",
      }).model,
      "gemma4:e2b-mlx",
    );
  });
});
