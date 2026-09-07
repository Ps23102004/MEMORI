// Bounded, privacy-preserving loopback Ollama inference provider.
// Strict loopback HTTP only (127.0.0.1/localhost); never calls pull/download.

import type {
  LocalInferenceProvider,
  LocalModelInfo,
  ProviderHealth,
} from "./index.ts";

export type OllamaErrorCode =
  | "invalid_endpoint"
  | "service_unavailable"
  | "model_unavailable"
  | "timeout"
  | "queue_saturated"
  | "input_limit_exceeded"
  | "output_limit_exceeded"
  | "malformed_output"
  | "aborted";

export class OllamaInferenceError extends Error {
  readonly code: OllamaErrorCode;

  constructor(code: OllamaErrorCode, message: string) {
    super(message);
    this.name = "OllamaInferenceError";
    this.code = code;
  }
}

export interface OllamaProviderOptions {
  baseUrl?: string;
  model?: string;
  fallbackModel?: string;
  timeoutMs?: number;
  maxConcurrent?: number;
  maxInputChars?: number;
  maxOutputBytes?: number;
}

export const DEFAULT_OLLAMA_BASE_URL = "http://127.0.0.1:11434";
export const DEFAULT_OLLAMA_MODEL = "gemma4:e4b-mlx";
export const DEFAULT_TIMEOUT_MS = 10_000;
export const DEFAULT_MAX_CONCURRENT = 2;
export const DEFAULT_MAX_INPUT_CHARS = 32_768;
export const DEFAULT_MAX_OUTPUT_BYTES = 512 * 1024; // 512 KB
export const OLLAMA_GEMMA_MODELS = [
  "gemma4:e4b-mlx",
  "gemma4:e2b-mlx",
] as const;

const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "localhost", "[::1]"]);

function boundedPositive(
  value: number,
  min: number,
  max: number,
  field: string,
): number {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new OllamaInferenceError(
      "invalid_endpoint",
      `${field} is out of bounds`,
    );
  }
  return value;
}

/**
 * Validate and normalize a loopback HTTP endpoint.
 * Rejects non-http schemes, non-loopback hosts, query parameters, credentials, and paths.
 */
export function assertLoopbackEndpoint(endpoint: string): string {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new OllamaInferenceError(
      "invalid_endpoint",
      "Ollama endpoint must be a valid URL",
    );
  }

  if (url.protocol !== "http:") {
    throw new OllamaInferenceError(
      "invalid_endpoint",
      "Ollama endpoint must use http protocol",
    );
  }

  const hostname = url.hostname.toLowerCase();
  if (!LOOPBACK_HOSTNAMES.has(hostname)) {
    throw new OllamaInferenceError(
      "invalid_endpoint",
      "Ollama endpoint must use loopback host (127.0.0.1 or localhost)",
    );
  }

  if (url.username || url.password) {
    throw new OllamaInferenceError(
      "invalid_endpoint",
      "Ollama endpoint must not contain user credentials",
    );
  }

  if (url.search || url.hash) {
    throw new OllamaInferenceError(
      "invalid_endpoint",
      "Ollama endpoint must not contain query or hash components",
    );
  }

  if (url.pathname !== "/" && url.pathname !== "") {
    throw new OllamaInferenceError(
      "invalid_endpoint",
      "Ollama endpoint must not contain path components",
    );
  }

  const port = url.port ? Number(url.port) : 11434;
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new OllamaInferenceError(
      "invalid_endpoint",
      "Ollama endpoint port is invalid",
    );
  }

  // Resolve every accepted spelling to the numeric IPv4 loopback literal for
  // the actual request. This keeps a local-only guarantee from depending on
  // mutable hosts/DNS resolution for localhost or an IPv6 loopback spelling.
  return `http://127.0.0.1:${port}`;
}

export interface StructuredInferenceRequest {
  prompt?: string;
  system?: string;
  messages?: Array<{ role: "system" | "user" | "assistant"; content: string }>;
  schema?: Record<string, unknown>;
  model?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  temperature?: number;
}

interface OllamaTagModel {
  name: string;
  model: string;
  modified_at?: string;
  size?: number;
  digest?: string;
  details?: Record<string, unknown>;
}

interface OllamaTagsResponse {
  models?: OllamaTagModel[];
}

function modelMatches(tag: string, target: string): boolean {
  if (tag === target) return true;
  if (tag.startsWith(target + ":")) return true;
  if (target.endsWith(":latest") && tag === target.slice(0, -7)) return true;
  return false;
}

function validateModelName(value: string, field: string): string {
  const normalized = value.trim();
  if (
    !OLLAMA_GEMMA_MODELS.includes(
      normalized as (typeof OLLAMA_GEMMA_MODELS)[number],
    )
  ) {
    throw new OllamaInferenceError(
      "model_unavailable",
      `${field} must be one of the installed Gemma 4 models`,
    );
  }
  return normalized;
}

function stripMarkdownJsonBlocks(raw: string): string {
  const trimmed = raw.trim();
  const codeBlockMatch = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  if (codeBlockMatch?.[1] !== undefined) {
    return codeBlockMatch[1].trim();
  }
  return trimmed;
}

export class OllamaProvider implements LocalInferenceProvider {
  readonly id = "ollama";
  readonly baseUrl: string;
  readonly model: string;
  readonly fallbackModel?: string;
  readonly timeoutMs: number;
  readonly maxConcurrent: number;
  readonly maxInputChars: number;
  readonly maxOutputBytes: number;

  private activeRequests = 0;

  constructor(options: OllamaProviderOptions = {}) {
    this.baseUrl = assertLoopbackEndpoint(
      options.baseUrl ?? DEFAULT_OLLAMA_BASE_URL,
    );
    this.model = validateModelName(
      options.model ?? DEFAULT_OLLAMA_MODEL,
      "model",
    );
    this.fallbackModel =
      options.fallbackModel === undefined
        ? undefined
        : validateModelName(options.fallbackModel, "fallbackModel");
    this.timeoutMs = boundedPositive(
      options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      1,
      120_000,
      "timeoutMs",
    );
    this.maxConcurrent = boundedPositive(
      options.maxConcurrent ?? DEFAULT_MAX_CONCURRENT,
      1,
      8,
      "maxConcurrent",
    );
    this.maxInputChars = boundedPositive(
      options.maxInputChars ?? DEFAULT_MAX_INPUT_CHARS,
      256,
      262_144,
      "maxInputChars",
    );
    this.maxOutputBytes = boundedPositive(
      options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES,
      1_024,
      4 * 1024 * 1024,
      "maxOutputBytes",
    );
  }

  async listModels(): Promise<LocalModelInfo[]> {
    const data = await this.fetchTags();
    const models = (data.models ?? []).filter((m) =>
      OLLAMA_GEMMA_MODELS.some(
        (allowed) =>
          modelMatches(m.name, allowed) || modelMatches(m.model, allowed),
      ),
    );
    return models.map((m) => ({
      id: m.name,
      tag: m.name,
      kind: "generation" as const,
    }));
  }

  async health(): Promise<ProviderHealth> {
    let data: OllamaTagsResponse;
    try {
      data = await this.fetchTags();
    } catch (error) {
      const msg =
        error instanceof OllamaInferenceError
          ? error.code
          : "service_unavailable";
      return {
        ok: false,
        provider: this.id,
        error: msg,
      };
    }

    const available = data.models ?? [];
    const hasPrimary = available.some(
      (m) =>
        modelMatches(m.name, this.model) || modelMatches(m.model, this.model),
    );

    if (hasPrimary) {
      return { ok: true, provider: this.id };
    }

    if (this.fallbackModel) {
      const hasFallback = available.some(
        (m) =>
          modelMatches(m.name, this.fallbackModel!) ||
          modelMatches(m.model, this.fallbackModel!),
      );
      if (hasFallback) {
        return { ok: true, provider: this.id };
      }
    }

    return {
      ok: false,
      provider: this.id,
      error: `model_unavailable: ${this.model}`,
    };
  }

  async generateStructured<T>(request: unknown): Promise<T> {
    if (this.activeRequests >= this.maxConcurrent) {
      throw new OllamaInferenceError(
        "queue_saturated",
        "Inference queue saturated: maximum concurrent requests reached",
      );
    }

    this.activeRequests++;
    try {
      return await this.performGenerateStructured<T>(request);
    } finally {
      this.activeRequests--;
    }
  }

  private async performGenerateStructured<T>(request: unknown): Promise<T> {
    const req = this.validateRequest(request);
    const callTimeout = req.timeoutMs ?? this.timeoutMs;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new Error("Inference timeout"));
    }, callTimeout);

    let abortListener: (() => void) | undefined;
    if (req.signal) {
      if (req.signal.aborted) {
        clearTimeout(timer);
        throw new OllamaInferenceError("aborted", "Request already aborted");
      }
      abortListener = () => {
        controller.abort(new Error("Caller aborted"));
      };
      req.signal.addEventListener("abort", abortListener, { once: true });
    }

    try {
      // The same deadline covers model discovery and generation. Model lookup
      // must not silently consume a second, independent timeout budget.
      const effectiveModel = await this.resolveEffectiveModel(
        req.model,
        controller.signal,
      );
      if (req.messages && req.messages.length > 0) {
        return await this.callChat<T>(
          effectiveModel,
          req.messages,
          req.schema,
          req.temperature,
          controller.signal,
        );
      } else if (req.prompt) {
        return await this.callGenerate<T>(
          effectiveModel,
          req.prompt,
          req.system,
          req.schema,
          req.temperature,
          controller.signal,
        );
      } else {
        throw new OllamaInferenceError(
          "input_limit_exceeded",
          "Neither prompt nor messages provided",
        );
      }
    } catch (error) {
      if (controller.signal.aborted) {
        if (req.signal?.aborted) {
          throw new OllamaInferenceError(
            "aborted",
            "Inference aborted by caller",
          );
        }
        throw new OllamaInferenceError(
          "timeout",
          `Inference timed out after ${callTimeout}ms`,
        );
      }
      if (error instanceof OllamaInferenceError) {
        throw error;
      }
      throw new OllamaInferenceError(
        "service_unavailable",
        error instanceof Error
          ? error.message
          : "Inference service unreachable",
      );
    } finally {
      clearTimeout(timer);
      if (req.signal && abortListener) {
        req.signal.removeEventListener("abort", abortListener);
      }
    }
  }

  private validateRequest(request: unknown): StructuredInferenceRequest {
    if (!request || typeof request !== "object") {
      throw new OllamaInferenceError(
        "malformed_output",
        "Request must be a non-null object",
      );
    }
    const r = request as Record<string, unknown>;

    let charCount = 0;
    if (typeof r.prompt === "string") {
      charCount += r.prompt.length;
    } else if (r.prompt !== undefined) {
      throw new OllamaInferenceError(
        "input_limit_exceeded",
        "prompt must be a string",
      );
    }
    if (typeof r.system === "string") {
      charCount += r.system.length;
    } else if (r.system !== undefined) {
      throw new OllamaInferenceError(
        "input_limit_exceeded",
        "system must be a string",
      );
    }
    if (Array.isArray(r.messages)) {
      if (r.messages.length === 0 || r.messages.length > 64) {
        throw new OllamaInferenceError(
          "input_limit_exceeded",
          "message count is out of bounds",
        );
      }
      for (const message of r.messages) {
        if (!message || typeof message !== "object") {
          throw new OllamaInferenceError(
            "input_limit_exceeded",
            "message is invalid",
          );
        }
        const m = message as Record<string, unknown>;
        if (
          m.role !== "system" &&
          m.role !== "user" &&
          m.role !== "assistant"
        ) {
          throw new OllamaInferenceError(
            "input_limit_exceeded",
            "message role is invalid",
          );
        }
        if (typeof m.content !== "string") {
          throw new OllamaInferenceError(
            "input_limit_exceeded",
            "message content is invalid",
          );
        }
        charCount += m.content.length;
      }
    } else if (r.messages !== undefined) {
      throw new OllamaInferenceError(
        "input_limit_exceeded",
        "messages must be an array",
      );
    }

    if (charCount === 0 || charCount > this.maxInputChars) {
      throw new OllamaInferenceError(
        "input_limit_exceeded",
        charCount === 0
          ? "prompt or messages are required"
          : `Input length (${charCount} chars) exceeds maximum allowed (${this.maxInputChars} chars)`,
      );
    }

    return {
      prompt: typeof r.prompt === "string" ? r.prompt : undefined,
      system: typeof r.system === "string" ? r.system : undefined,
      messages: Array.isArray(r.messages)
        ? (r.messages as Array<{
            role: "system" | "user" | "assistant";
            content: string;
          }>)
        : undefined,
      schema:
        r.schema && typeof r.schema === "object"
          ? (r.schema as Record<string, unknown>)
          : undefined,
      model: typeof r.model === "string" ? r.model : undefined,
      signal: r.signal instanceof AbortSignal ? r.signal : undefined,
      timeoutMs:
        typeof r.timeoutMs === "number" &&
        Number.isSafeInteger(r.timeoutMs) &&
        r.timeoutMs > 0
          ? Math.min(r.timeoutMs, 120_000)
          : undefined,
      temperature:
        typeof r.temperature === "number" && Number.isFinite(r.temperature)
          ? Math.min(2, Math.max(0, r.temperature))
          : 0,
    };
  }

  private async resolveEffectiveModel(
    requestedModel?: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const targetModel = requestedModel ?? this.model;
    const data = await this.fetchTags(signal);
    const available = data.models ?? [];

    const hasTarget = available.some(
      (m) =>
        modelMatches(m.name, targetModel) || modelMatches(m.model, targetModel),
    );
    if (hasTarget) {
      return targetModel;
    }

    // Only fallback if not a specific requested model and fallbackModel is explicitly configured
    if (!requestedModel && this.fallbackModel) {
      const hasFallback = available.some(
        (m) =>
          modelMatches(m.name, this.fallbackModel!) ||
          modelMatches(m.model, this.fallbackModel!),
      );
      if (hasFallback) {
        return this.fallbackModel;
      }
    }

    throw new OllamaInferenceError(
      "model_unavailable",
      `Model '${targetModel}' is not available locally in Ollama`,
    );
  }

  private async fetchTags(signal?: AbortSignal): Promise<OllamaTagsResponse> {
    const controller = signal === undefined ? new AbortController() : undefined;
    const timer =
      controller === undefined
        ? undefined
        : setTimeout(() => controller.abort(), 4000);
    try {
      const res = await fetch(`${this.baseUrl}/api/tags`, {
        method: "GET",
        redirect: "manual",
        headers: { Accept: "application/json" },
        signal: signal ?? controller!.signal,
      });
      if (res.status >= 300 && res.status < 400)
        throw new OllamaInferenceError(
          "service_unavailable",
          "Ollama redirect rejected",
        );
      if (!res.ok) {
        throw new OllamaInferenceError(
          "service_unavailable",
          `Ollama returned HTTP ${res.status}`,
        );
      }
      return (await res.json()) as OllamaTagsResponse;
    } catch (error) {
      if (error instanceof OllamaInferenceError) throw error;
      throw new OllamaInferenceError(
        "service_unavailable",
        "Unable to connect to loopback Ollama service",
      );
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  private async callChat<T>(
    model: string,
    messages: Array<{ role: string; content: string }>,
    schema?: Record<string, unknown>,
    temperature = 0,
    signal?: AbortSignal,
  ): Promise<T> {
    const body: Record<string, unknown> = {
      model,
      messages,
      stream: false,
      format: schema ?? "json",
      options: {
        temperature,
      },
    };

    const text = await this.postJsonBounded(
      `${this.baseUrl}/api/chat`,
      body,
      signal,
    );
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(text);
    } catch {
      throw new OllamaInferenceError(
        "malformed_output",
        "Ollama response container was not valid JSON",
      );
    }

    const content = (parsedJson as { message?: { content?: unknown } })?.message
      ?.content;
    if (typeof content !== "string") {
      throw new OllamaInferenceError(
        "malformed_output",
        "Ollama chat response did not contain string message content",
      );
    }

    return this.parseStructuredOutput<T>(content);
  }

  private async callGenerate<T>(
    model: string,
    prompt: string,
    system?: string,
    schema?: Record<string, unknown>,
    temperature = 0,
    signal?: AbortSignal,
  ): Promise<T> {
    const body: Record<string, unknown> = {
      model,
      prompt,
      stream: false,
      format: schema ?? "json",
      options: {
        temperature,
      },
    };
    if (system) {
      body.system = system;
    }

    const text = await this.postJsonBounded(
      `${this.baseUrl}/api/generate`,
      body,
      signal,
    );
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(text);
    } catch {
      throw new OllamaInferenceError(
        "malformed_output",
        "Ollama response container was not valid JSON",
      );
    }

    const content = (parsedJson as { response?: unknown })?.response;
    if (typeof content !== "string") {
      throw new OllamaInferenceError(
        "malformed_output",
        "Ollama generate response did not contain string response",
      );
    }

    return this.parseStructuredOutput<T>(content);
  }

  private async postJsonBounded(
    url: string,
    body: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<string> {
    const bodyStr = JSON.stringify(body);
    const res = await fetch(url, {
      method: "POST",
      redirect: "manual",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: bodyStr,
      signal,
    });

    if (res.status >= 300 && res.status < 400)
      throw new OllamaInferenceError(
        "service_unavailable",
        "Ollama redirect rejected",
      );

    if (!res.ok) {
      throw new OllamaInferenceError(
        "service_unavailable",
        `Ollama returned HTTP ${res.status}`,
      );
    }

    const contentLengthHeader = res.headers.get("content-length");
    if (contentLengthHeader) {
      const declaredBytes = Number(contentLengthHeader);
      if (
        !Number.isSafeInteger(declaredBytes) ||
        declaredBytes < 0 ||
        declaredBytes > this.maxOutputBytes
      ) {
        throw new OllamaInferenceError(
          "output_limit_exceeded",
          `Response Content-Length (${declaredBytes}) exceeds maxOutputBytes (${this.maxOutputBytes})`,
        );
      }
    }

    // Read body while tracking total bytes to bound response size
    const reader = res.body?.getReader();
    if (!reader) {
      const text = await res.text();
      if (Buffer.byteLength(text, "utf8") > this.maxOutputBytes) {
        throw new OllamaInferenceError(
          "output_limit_exceeded",
          `Response payload exceeds maxOutputBytes (${this.maxOutputBytes})`,
        );
      }
      return text;
    }

    const chunks: Uint8Array[] = [];
    let receivedBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          receivedBytes += value.byteLength;
          if (receivedBytes > this.maxOutputBytes) {
            throw new OllamaInferenceError(
              "output_limit_exceeded",
              `Response stream exceeded maxOutputBytes (${this.maxOutputBytes})`,
            );
          }
          chunks.push(value);
        }
      }
    } finally {
      reader.releaseLock();
    }

    const totalBuffer = Buffer.concat(chunks);
    return totalBuffer.toString("utf8");
  }

  private parseStructuredOutput<T>(rawContent: string): T {
    const cleaned = stripMarkdownJsonBlocks(rawContent);
    try {
      return JSON.parse(cleaned) as T;
    } catch {
      throw new OllamaInferenceError(
        "malformed_output",
        "Model output failed strict JSON parsing",
      );
    }
  }
}
