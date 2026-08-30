// Optional local-inference abstraction (spec §14). P0 provides only "none".
// Never auto-downloads a model; degrades to deterministic mode.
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
