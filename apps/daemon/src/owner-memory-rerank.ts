import type { MemoryRecordV1, RelevanceResult } from "@memori/schema";
import {
  ranking,
  type SearchRequest as RetrievalSearchRequest,
} from "@memori/retrieval";
import {
  OllamaInferenceError,
  type LocalInferenceProvider,
  type ProviderHealth,
} from "@memori/inference";

export const OWNER_MEMORY_RERANK_MAX_CANDIDATES = 32;
export const OWNER_MEMORY_RERANK_INPUT_BYTES = 96 * 1024;
const QUERY_MAX_BYTES = 2 * 1024;
const EXCERPT_MAX_CHARS = 256;
const RATIONALE_CODES = new Set([
  "semantic_match",
  "context_match",
  "weak_match",
  "no_match",
]);
const LOCAL_GEMMA_MODELS = new Set(["gemma4:e4b-mlx", "gemma4:e2b-mlx"]);

export interface OwnerMemoryRerankRequest {
  query: string;
  candidateIds?: string[];
  /** A user-selected, installed local model for this one owner request. */
  model?: "gemma4:e4b-mlx" | "gemma4:e2b-mlx";
}

export interface OwnerMemoryRerankItem {
  id: string;
  score: number;
  deterministicScore: number;
  relevance?: number;
  rationaleCode?: string;
}

export type OwnerMemoryRerankFallbackReason =
  | "provider_disabled"
  | "provider_unavailable"
  | "model_unavailable"
  | "provider_error"
  | "malformed_output"
  | "input_limit_exceeded";

export interface OwnerMemoryRerankResult {
  kind: "owner_memory_rerank";
  schema: "memori-owner-memory-rerank/1";
  vaultId: string;
  vaultRevision: string;
  query: string;
  items: OwnerMemoryRerankItem[];
  diagnostic: {
    applied: boolean;
    provider: string;
    model?: string;
    candidateCount: number;
    fallbackReason?: OwnerMemoryRerankFallbackReason;
    durationMs: number;
  };
}

function byteLength(value: string): number {
  return Buffer.byteLength(value, "utf8");
}

function hasUnpairedSurrogate(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    const unit = value.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      index++;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) return true;
  }
  return false;
}

/** Direct callers are validated too; HTTP validation is not an authority boundary. */
export function validateOwnerMemoryRerankRequest(
  value: unknown,
): OwnerMemoryRerankRequest {
  if (!value || typeof value !== "object")
    throw new Error("memory rerank request is invalid");
  const row = value as Record<string, unknown>;
  if (
    Object.keys(row).some(
      (key) => key !== "query" && key !== "candidateIds" && key !== "model",
    )
  )
    throw new Error("memory rerank request is invalid");
  if (
    typeof row.query !== "string" ||
    row.query.length === 0 ||
    byteLength(row.query) > QUERY_MAX_BYTES ||
    row.query.includes("\0") ||
    hasUnpairedSurrogate(row.query)
  )
    throw new Error("memory rerank request is invalid");
  if (row.candidateIds !== undefined) {
    if (
      !Array.isArray(row.candidateIds) ||
      row.candidateIds.length === 0 ||
      row.candidateIds.length > OWNER_MEMORY_RERANK_MAX_CANDIDATES
    )
      throw new Error("memory rerank request is invalid");
    const ids = row.candidateIds;
    if (
      ids.some(
        (id) =>
          typeof id !== "string" ||
          !/^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/.test(id) ||
          byteLength(id) > 128,
      ) ||
      new Set(ids).size !== ids.length
    )
      throw new Error("memory rerank request is invalid");
  }
  if (
    row.model !== undefined &&
    (typeof row.model !== "string" || !LOCAL_GEMMA_MODELS.has(row.model))
  )
    throw new Error("memory rerank request is invalid");
  return {
    query: row.query,
    ...(row.candidateIds === undefined
      ? {}
      : { candidateIds: row.candidateIds as string[] }),
    ...(row.model === undefined
      ? {}
      : { model: row.model as OwnerMemoryRerankRequest["model"] }),
  };
}

function safeExcerpt(record: MemoryRecordV1): string {
  // The local model needs a small semantic hint. Keep this bounded and omit
  // provenance, paths, credentials, hashes, and all sharing/policy material.
  return record.canonicalText.slice(0, EXCERPT_MAX_CHARS);
}

function deterministicResults(
  records: MemoryRecordV1[],
  query: string,
): RelevanceResult[] {
  const request: RetrievalSearchRequest = {
    query,
    nowIso: new Date().toISOString(),
  };
  return ranking(records, request).sort((left, right) => {
    if (right.score !== left.score) return right.score - left.score;
    return left.memory.id.localeCompare(right.memory.id);
  });
}

function modelName(provider: LocalInferenceProvider): string | undefined {
  const model = (provider as LocalInferenceProvider & { model?: unknown })
    .model;
  return typeof model === "string" ? model : undefined;
}

function fallbackItems(results: RelevanceResult[]): OwnerMemoryRerankItem[] {
  return results.map((result) => ({
    id: result.memory.id,
    score: result.score,
    deterministicScore: result.score,
  }));
}

function candidatePrompt(query: string, results: RelevanceResult[]): string {
  const candidates = results.map((result) => ({
    id: result.memory.id,
    title: result.memory.title,
    type: result.memory.type,
    tags: result.memory.tags.slice(0, 12),
    excerpt: safeExcerpt(result.memory),
  }));
  return JSON.stringify({ query, candidates });
}

function validateModelOutput(
  value: unknown,
  candidateIds: ReadonlySet<string>,
): Map<string, { relevance: number; rationaleCode?: string }> {
  if (!value || typeof value !== "object") throw new Error("malformed output");
  const row = value as Record<string, unknown>;
  if (
    Object.keys(row).some((key) => key !== "items") ||
    !Array.isArray(row.items)
  )
    throw new Error("malformed output");
  const seen = new Set<string>();
  const parsed = new Map<
    string,
    { relevance: number; rationaleCode?: string }
  >();
  for (const item of row.items) {
    if (!item || typeof item !== "object") throw new Error("malformed output");
    const entry = item as Record<string, unknown>;
    const keys = Object.keys(entry);
    if (
      !keys.includes("id") ||
      !keys.includes("relevance") ||
      keys.some((key) => !["id", "relevance", "rationaleCode"].includes(key)) ||
      typeof entry.id !== "string" ||
      !candidateIds.has(entry.id) ||
      seen.has(entry.id) ||
      typeof entry.relevance !== "number" ||
      !Number.isFinite(entry.relevance) ||
      entry.relevance < 0 ||
      entry.relevance > 1
    )
      throw new Error("malformed output");
    if (
      entry.rationaleCode !== undefined &&
      (typeof entry.rationaleCode !== "string" ||
        entry.rationaleCode.length > 32 ||
        !RATIONALE_CODES.has(entry.rationaleCode))
    )
      throw new Error("malformed output");
    seen.add(entry.id);
    parsed.set(entry.id, {
      relevance: entry.relevance,
      ...(entry.rationaleCode === undefined
        ? {}
        : { rationaleCode: entry.rationaleCode }),
    });
  }
  return parsed;
}

function mergeResults(
  results: RelevanceResult[],
  semantic: Map<string, { relevance: number; rationaleCode?: string }>,
): OwnerMemoryRerankItem[] {
  return results
    .map((result) => {
      const match = semantic.get(result.memory.id);
      const score =
        match === undefined
          ? result.score
          : result.score * 0.65 + match.relevance * 0.35;
      return {
        id: result.memory.id,
        score,
        deterministicScore: result.score,
        ...(match === undefined
          ? {}
          : {
              relevance: match.relevance,
              ...(match.rationaleCode === undefined
                ? {}
                : { rationaleCode: match.rationaleCode }),
            }),
      };
    })
    .sort((left, right) => {
      if (right.score !== left.score) return right.score - left.score;
      if (right.deterministicScore !== left.deterministicScore)
        return right.deterministicScore - left.deterministicScore;
      return left.id.localeCompare(right.id);
    });
}

export async function rerankOwnerMemoryRecords(options: {
  vaultId: string;
  vaultRevision: string;
  records: MemoryRecordV1[];
  request: OwnerMemoryRerankRequest;
  provider: LocalInferenceProvider;
  providerHealth: ProviderHealth;
  timeoutMs: number;
}): Promise<OwnerMemoryRerankResult> {
  const started = Date.now();
  const request = validateOwnerMemoryRerankRequest(options.request);
  const requestedIds =
    request.candidateIds === undefined
      ? undefined
      : new Set(request.candidateIds);
  const selected = options.records.filter(
    (record) => requestedIds === undefined || requestedIds.has(record.id),
  );
  const results = deterministicResults(selected, request.query).slice(
    0,
    OWNER_MEMORY_RERANK_MAX_CANDIDATES,
  );
  const effectiveRequestedModel = request.model ?? modelName(options.provider);
  const diagnosticBase = {
    provider: options.provider.id,
    ...(effectiveRequestedModel === undefined
      ? {}
      : { model: effectiveRequestedModel }),
    candidateCount: results.length,
  };
  const fallback = (
    reason: OwnerMemoryRerankFallbackReason,
  ): OwnerMemoryRerankResult => ({
    kind: "owner_memory_rerank",
    schema: "memori-owner-memory-rerank/1",
    vaultId: options.vaultId,
    vaultRevision: options.vaultRevision,
    query: request.query,
    items: fallbackItems(results),
    diagnostic: {
      ...diagnosticBase,
      applied: false,
      fallbackReason: reason,
      durationMs: Date.now() - started,
    },
  });
  if (options.provider.id === "none") return fallback("provider_disabled");
  if (!options.providerHealth.ok) return fallback("provider_unavailable");
  const prompt = candidatePrompt(request.query, results);
  if (byteLength(prompt) > OWNER_MEMORY_RERANK_INPUT_BYTES)
    return fallback("input_limit_exceeded");
  try {
    const modelOutput = await options.provider.generateStructured<unknown>({
      system:
        "Rank memory candidates for the owner. Return JSON only. IDs must be copied exactly from candidates. Never invent IDs. relevance is 0 to 1.",
      prompt,
      schema: {
        type: "object",
        additionalProperties: false,
        properties: {
          items: {
            type: "array",
            maxItems: OWNER_MEMORY_RERANK_MAX_CANDIDATES,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["id", "relevance"],
              properties: {
                id: { type: "string" },
                relevance: { type: "number", minimum: 0, maximum: 1 },
                rationaleCode: { type: "string", enum: [...RATIONALE_CODES] },
              },
            },
          },
        },
        required: ["items"],
      },
      timeoutMs: options.timeoutMs,
      temperature: 0,
      ...(request.model === undefined ? {} : { model: request.model }),
    });
    const semantic = validateModelOutput(
      modelOutput,
      new Set(results.map((result) => result.memory.id)),
    );
    if (semantic.size === 0) return fallback("malformed_output");
    return {
      kind: "owner_memory_rerank",
      schema: "memori-owner-memory-rerank/1",
      vaultId: options.vaultId,
      vaultRevision: options.vaultRevision,
      query: request.query,
      items: mergeResults(results, semantic),
      diagnostic: {
        ...diagnosticBase,
        applied: true,
        durationMs: Date.now() - started,
      },
    };
  } catch (error) {
    const reason: OwnerMemoryRerankFallbackReason =
      error instanceof OllamaInferenceError && error.code === "model_unavailable"
        ? "model_unavailable"
        : error instanceof Error && error.message === "malformed output"
          ? "malformed_output"
          : "provider_error";
    return fallback(reason);
  }
}
