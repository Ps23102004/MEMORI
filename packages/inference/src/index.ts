// Optional local-inference abstraction (spec §14). P0 provides only "none".
// Never auto-downloads a model; degrades to deterministic mode.
import {
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_OLLAMA_MODEL,
  OllamaProvider,
} from "./ollama.ts";

export interface LocalModelInfo {
  id: string;
  tag: string;
  kind: "generation" | "embedding";
  dimensions?: number;
}
export interface ProviderHealth {
  ok: boolean;
  provider: string;
  error?: string;
}
export interface LocalInferenceProvider {
  id: string;
  listModels(): Promise<LocalModelInfo[]>;
  health(): Promise<ProviderHealth>;
  generateStructured<T>(request: unknown): Promise<T>;
  embed?(texts: string[], model: string): Promise<number[][]>;
}

// The always-available provider: no model, deterministic mode.
export class NoneProvider implements LocalInferenceProvider {
  readonly id = "none";
  async listModels() {
    return [];
  }
  async health() {
    return { ok: true, provider: "none" } as ProviderHealth;
  }
  async generateStructured<T>(): Promise<T> {
    throw new Error("no local model configured; deterministic mode");
  }
}
export const noneProvider = new NoneProvider();

export type LocalInferenceMode = "off" | "rerank";

export interface LocalInferenceConfig {
  mode: LocalInferenceMode;
  provider: LocalInferenceProvider;
  timeoutMs: number;
}

/** Read the local brain switches without starting a model or making a request. */
export function localInferenceConfig(
  env: Record<string, string | undefined> = process.env,
): LocalInferenceConfig {
  const rawMode = env.MEMORI_LOCAL_INFERENCE ?? "rerank";
  if (rawMode !== "off" && rawMode !== "rerank")
    throw new Error("MEMORI_LOCAL_INFERENCE must be off or rerank");
  const timeoutRaw = env.MEMORI_LOCAL_RERANK_TIMEOUT_MS ?? "10000";
  if (!/^\d+$/.test(timeoutRaw))
    throw new Error("MEMORI_LOCAL_RERANK_TIMEOUT_MS is invalid");
  const timeoutMs = Number(timeoutRaw);
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000)
    throw new Error("MEMORI_LOCAL_RERANK_TIMEOUT_MS is invalid");
  if (rawMode === "off")
    return { mode: "off", provider: noneProvider, timeoutMs };

  const model = env.MEMORI_LOCAL_MODEL ?? DEFAULT_OLLAMA_MODEL;
  const baseUrl = env.MEMORI_LOCAL_INFERENCE_URL ?? DEFAULT_OLLAMA_BASE_URL;
  return {
    mode: "rerank",
    provider: new OllamaProvider({
      model,
      baseUrl,
      fallbackModel:
        model === DEFAULT_OLLAMA_MODEL ? "gemma4:e2b-mlx" : undefined,
      timeoutMs,
    }),
    timeoutMs,
  };
}

export * from "./ollama.ts";
