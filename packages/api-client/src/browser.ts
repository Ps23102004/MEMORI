/**
 * Credential-free browser client for the daemon's public health boundary.
 *
 * This entrypoint deliberately has no dependency on the Node client or schema
 * package. It must remain safe to bundle into an untrusted browser origin.
 */

export const DEFAULT_BROWSER_HEALTH_TIMEOUT_MS = 5_000;
export const DEFAULT_BROWSER_HEALTH_MAX_RESPONSE_BYTES = 16 * 1024;

export interface BrowserHealth {
  ok: boolean;
  provider: string;
  vaultState: "available" | "unavailable";
  version: string;
  loopback: true;
}

export type BrowserHealthErrorCode =
  | "invalid_base_url"
  | "invalid_options"
  | "timeout"
  | "aborted"
  | "unreachable_or_origin_not_configured"
  | "redirect_rejected"
  | "http_error"
  | "response_too_large"
  | "malformed_response";

export interface BrowserHealthError {
  code: BrowserHealthErrorCode;
  /** Stable, sanitized copy. Never contains a URL or response content. */
  message: string;
}

export type BrowserHealthResult =
  | { ok: true; health: BrowserHealth }
  | { ok: false; error: BrowserHealthError };

export interface BrowserHealthOptions {
  timeoutMs?: number;
  maxResponseBytes?: number;
  signal?: AbortSignal;
  /** Adapter seam for tests or embedded browser runtimes. */
  fetchImpl?: typeof fetch;
}

const ERROR_MESSAGES: Record<BrowserHealthErrorCode, string> = {
  invalid_base_url: "The daemon address is not an exact loopback HTTP URL.",
  invalid_options: "The health request settings are invalid.",
  timeout: "The health request timed out.",
  aborted: "The health request was cancelled.",
  unreachable_or_origin_not_configured:
    "No health response was available; the daemon may be unreachable or this exact web origin may not be configured.",
  redirect_rejected:
    "A redirect-shaped health response was refused without following it.",
  http_error: "The health endpoint rejected the request.",
  response_too_large: "The health response exceeded the safe size limit.",
  malformed_response: "The health endpoint returned an invalid response.",
};

function failure(code: BrowserHealthErrorCode): BrowserHealthResult {
  return { ok: false, error: { code, message: ERROR_MESSAGES[code] } };
}

function positiveSafeInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

/**
 * Accept only the three documented textual loopback forms, with an explicit
 * port and an optional root slash. URL normalization is not allowed to turn a
 * surprising spelling into an accepted destination.
 */
export function normalizeBrowserLoopbackBaseUrl(
  baseUrl: string,
): string | undefined {
  if (typeof baseUrl !== "string" || baseUrl.trim() !== baseUrl) return;

  const exact =
    /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):([0-9]{1,5})\/?$/.exec(baseUrl);
  if (exact === null) return;

  const host = exact[1];
  const portText = exact[2];
  if (host === undefined || portText === undefined) return;
  const port = Number(portText);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) return;
  if (String(port) !== portText) return;

  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    return;
  }
  if (
    parsed.protocol !== "http:" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.pathname !== "/" ||
    parsed.search !== "" ||
    parsed.hash !== ""
  )
    return;

  return `http://${host}:${port}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseHealth(value: unknown): BrowserHealth | undefined {
  if (!isRecord(value)) return;
  const keys = Object.keys(value).sort();
  const expected = ["loopback", "ok", "provider", "vaultState", "version"];
  if (
    keys.length !== expected.length ||
    keys.some((key, index) => key !== expected[index])
  )
    return;
  if (
    typeof value.ok !== "boolean" ||
    typeof value.provider !== "string" ||
    (value.vaultState !== "available" && value.vaultState !== "unavailable") ||
    typeof value.version !== "string" ||
    value.loopback !== true
  )
    return;
  return {
    ok: value.ok,
    provider: value.provider,
    vaultState: value.vaultState,
    version: value.version,
    loopback: true,
  };
}

function declaredLength(response: Response): number | undefined | "invalid" {
  const raw = response.headers.get("content-length");
  if (raw === null) return;
  if (!/^(?:0|[1-9][0-9]*)$/.test(raw)) return "invalid";
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) ? parsed : "invalid";
}

async function readBoundedBody(
  response: Response,
  maximum: number,
): Promise<Uint8Array | "too_large" | "invalid"> {
  const length = declaredLength(response);
  if (length === "invalid") return "invalid";
  if (length !== undefined && length > maximum) return "too_large";

  const reader = response.body?.getReader();
  if (reader === undefined) return new Uint8Array();

  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      if (!(part.value instanceof Uint8Array)) return "invalid";
      total += part.value.byteLength;
      if (total > maximum) {
        await reader.cancel().catch(() => undefined);
        return "too_large";
      }
      chunks.push(part.value);
    }
  } catch {
    return "invalid";
  } finally {
    reader.releaseLock();
  }

  if (length !== undefined && total !== length) return "invalid";
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** Perform one credential-free GET /health request. */
export async function fetchBrowserHealth(
  baseUrl: string,
  options: BrowserHealthOptions = {},
): Promise<BrowserHealthResult> {
  const base = normalizeBrowserLoopbackBaseUrl(baseUrl);
  if (base === undefined) return failure("invalid_base_url");

  const timeoutMs = options.timeoutMs ?? DEFAULT_BROWSER_HEALTH_TIMEOUT_MS;
  const maximum =
    options.maxResponseBytes ?? DEFAULT_BROWSER_HEALTH_MAX_RESPONSE_BYTES;
  if (!positiveSafeInteger(timeoutMs) || !positiveSafeInteger(maximum))
    return failure("invalid_options");
  if (options.signal?.aborted) return failure("aborted");

  const controller = new AbortController();
  let timedOut = false;
  const onCallerAbort = () => controller.abort();
  options.signal?.addEventListener("abort", onCallerAbort, { once: true });
  const timer = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const healthUrl = `${base}/health`;
  try {
    let response: Response;
    try {
      response = await (options.fetchImpl ?? globalThis.fetch)(healthUrl, {
        method: "GET",
        credentials: "omit",
        redirect: "error",
        signal: controller.signal,
      });
    } catch {
      if (timedOut) return failure("timeout");
      if (options.signal?.aborted) return failure("aborted");
      return failure("unreachable_or_origin_not_configured");
    }

    if (response.redirected || response.type === "opaqueredirect")
      return failure("redirect_rejected");
    if (response.url !== "" && response.url !== healthUrl)
      return failure("redirect_rejected");
    if (!response.ok) return failure("http_error");

    const body = await readBoundedBody(response, maximum);
    if (timedOut) return failure("timeout");
    if (options.signal?.aborted) return failure("aborted");
    if (body === "too_large") return failure("response_too_large");
    if (body === "invalid") return failure("malformed_response");

    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(body);
    } catch {
      return failure("malformed_response");
    }

    let decoded: unknown;
    try {
      decoded = JSON.parse(text) as unknown;
    } catch {
      return failure("malformed_response");
    }
    const health = parseHealth(decoded);
    return health === undefined
      ? failure("malformed_response")
      : { ok: true, health };
  } finally {
    globalThis.clearTimeout(timer);
    options.signal?.removeEventListener("abort", onCallerAbort);
  }
}
