import * as fs from "node:fs";
import { TextDecoder } from "node:util";
import type { AccessReceiptV1 } from "@memori/schema";
import {
  type ContextPreviewRequest,
  type ContextPreviewResult,
  type CreatePolicyInput,
  type DaemonClient,
  type DaemonStatus,
  type HandoffRequest,
  type HandoffResult,
  type Health,
  type ProposalResult,
  type ProposeRequest,
  type RequestOptions,
  type SearchRequest,
  type SearchResult,
  type VerifyReport,
} from "./contract.ts";

/** Exact hostnames accepted after Node URL parsing. */
export const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

/** Default response-body cap. */
export const DEFAULT_MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

/** Credential files are deliberately tiny; this bounds reads during races. */
export const MAX_TOKEN_FILE_BYTES = 8 * 1024;

export type ClientErrorCode =
  | "invalid_base_url"
  | "non_loopback_base"
  | "invalid_client_options"
  | "missing_token_file"
  | "token_file_unreadable"
  | "token_file_symlink"
  | "token_file_not_regular"
  | "token_file_too_large"
  | "token_file_insecure_mode"
  | "short_token"
  | "invalid_token"
  | "redirect_rejected"
  | "http_error"
  | "malformed_utf8"
  | "malformed_json"
  | "invalid_response"
  | "response_too_large"
  | "timeout"
  | "aborted";

/** A typed, sanitized client error. Messages contain no remote or local data. */
export class MemoriClientError extends Error {
  readonly code: ClientErrorCode;

  constructor(code: ClientErrorCode, message: string) {
    super(`client[${code}]: ${message}`);
    this.name = "MemoriClientError";
    this.code = code;
  }
}

function fail(code: ClientErrorCode, message: string): never {
  throw new MemoriClientError(code, message);
}

/**
 * Parse and validate an exact loopback base. A root trailing slash is allowed;
 * credentials, paths, query/hash data, alternate IP spellings, and suffix
 * tricks are not.
 */
function normalizeLoopbackBaseUrl(baseUrl: string): string {
  if (typeof baseUrl !== "string" || baseUrl.trim() !== baseUrl)
    return fail("invalid_base_url", "daemon base URL is invalid");

  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    return fail("invalid_base_url", "daemon base URL is invalid");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
    return fail("invalid_base_url", "daemon base URL must use HTTP(S)");

  // Node 22 preserves brackets in URL.hostname for IPv6 literals.
  const normalizedHost = parsed.hostname === "[::1]" ? "::1" : parsed.hostname;
  if (!LOOPBACK_HOSTS.has(normalizedHost))
    return fail(
      "non_loopback_base",
      "daemon base URL must use an exact loopback host",
    );

  if (
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.pathname !== "/" ||
    parsed.search !== "" ||
    parsed.hash !== ""
  )
    return fail("invalid_base_url", "daemon base URL shape is not allowed");

  // Reject surprising normalized spellings such as decimal/hex IPv4. Only the
  // three documented textual host forms are accepted.
  const exactShape =
    /^(https?):\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::([0-9]{1,5}))?\/?$/i.exec(
      baseUrl,
    );
  if (exactShape === null)
    return fail("invalid_base_url", "daemon base URL shape is not allowed");
  if (exactShape[2] !== undefined) {
    const port = Number(exactShape[2]);
    if (!Number.isInteger(port) || port < 1 || port > 65535)
      return fail("invalid_base_url", "daemon base URL port is invalid");
  }
  return parsed.origin;
}

export function assertLoopbackBaseUrl(baseUrl: string): void {
  void normalizeLoopbackBaseUrl(baseUrl);
}

function validatePositiveInteger(
  value: number,
  field: "timeout" | "response cap",
): number {
  if (!Number.isSafeInteger(value) || value <= 0)
    return fail(
      "invalid_client_options",
      `${field} must be a positive integer`,
    );
  return value;
}

function validateTokenText(token: string): string {
  if (token.length < 16) return fail("short_token", "credential is too short");
  // Bearer credentials must be printable ASCII with no whitespace/control data.
  if (!/^[!-~]+$/.test(token))
    return fail("invalid_token", "credential contains invalid characters");
  return token;
}

function readTokenFile(tokenFile: string): string {
  if (typeof tokenFile !== "string" || tokenFile.length === 0)
    return fail("missing_token_file", "credential file setting is required");

  let initial: fs.Stats;
  try {
    initial = fs.lstatSync(tokenFile);
  } catch {
    return fail("token_file_unreadable", "credential file is unavailable");
  }
  if (initial.isSymbolicLink())
    return fail("token_file_symlink", "credential file must not be a symlink");
  if (!initial.isFile())
    return fail("token_file_not_regular", "credential file must be regular");
  if (initial.size > MAX_TOKEN_FILE_BYTES)
    return fail(
      "token_file_too_large",
      "credential file exceeds the size limit",
    );

  let fd: number;
  try {
    fd = fs.openSync(
      tokenFile,
      fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0),
    );
  } catch {
    return fail("token_file_unreadable", "credential file is unavailable");
  }

  try {
    let opened: fs.Stats;
    try {
      opened = fs.fstatSync(fd);
    } catch {
      return fail("token_file_unreadable", "credential file is unavailable");
    }
    if (
      !opened.isFile() ||
      opened.dev !== initial.dev ||
      opened.ino !== initial.ino
    )
      return fail(
        "token_file_not_regular",
        "credential file changed during validation",
      );
    if (opened.size > MAX_TOKEN_FILE_BYTES)
      return fail(
        "token_file_too_large",
        "credential file exceeds the size limit",
      );
    if (process.platform !== "win32") {
      const mode = opened.mode & 0o777;
      if ((mode & 0o077) !== 0 || (mode & 0o400) === 0)
        return fail(
          "token_file_insecure_mode",
          "credential file permissions are insecure",
        );
    }

    const chunks: Buffer[] = [];
    let total = 0;
    try {
      for (;;) {
        const chunk = Buffer.allocUnsafe(1024);
        const read = fs.readSync(fd, chunk, 0, chunk.length, null);
        if (read === 0) break;
        total += read;
        if (total > MAX_TOKEN_FILE_BYTES)
          return fail(
            "token_file_too_large",
            "credential file exceeds the size limit",
          );
        chunks.push(chunk.subarray(0, read));
      }
    } catch (error) {
      if (error instanceof MemoriClientError) throw error;
      return fail("token_file_unreadable", "credential file cannot be read");
    }

    let token: string;
    try {
      token = new TextDecoder("utf-8", { fatal: true }).decode(
        Buffer.concat(chunks),
      );
    } catch {
      return fail("invalid_token", "credential encoding is invalid");
    }
    return validateTokenText(token);
  } finally {
    try {
      fs.closeSync(fd);
    } catch {
      // Never leak a raw close error or local path through the public surface.
    }
  }
}

interface CommonClientOptions {
  baseUrl: string;
  /** Per-request timeout in ms (default 10_000). */
  timeoutMs?: number;
  /** Abort all current/future requests for this client lifetime. */
  signal?: AbortSignal;
  /** Response-body cap in bytes. */
  maxResponseBytes?: number;
}

/** Production construction: credentials are loaded only from a secure file. */
export interface ClientOptions extends CommonClientOptions {
  tokenFile: string;
  testOnlyToken?: never;
}

/** Explicitly test-only construction for isolated loopback harnesses. */
export interface TestClientOptions extends CommonClientOptions {
  testOnlyToken: string;
  tokenFile?: never;
}

type ExpectedEnvelope = "record" | "array";
type AbortKind = "aborted" | "timeout";

function abortKindFor(signal: AbortSignal): AbortKind {
  const reason = signal.reason;
  return reason instanceof Error && reason.name === "TimeoutError"
    ? "timeout"
    : "aborted";
}

function failAbort(kind: AbortKind): never {
  return kind === "timeout"
    ? fail("timeout", "daemon request timed out")
    : fail("aborted", "daemon request was aborted");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

async function cancelBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Best-effort connection release; preserve the sanitized primary error.
  }
}

/** Loopback-only HTTP client. Identity comes solely from its loaded bearer. */
export class LoopbackDaemonClient implements DaemonClient {
  readonly base: string;
  readonly loopback = true;
  private readonly token: string;
  private readonly timeoutMs: number;
  private readonly maxResponseBytes: number;
  private readonly lifetimeSignal?: AbortSignal;

  constructor(opts: ClientOptions | TestClientOptions) {
    this.base = normalizeLoopbackBaseUrl(opts.baseUrl);
    this.timeoutMs = validatePositiveInteger(
      opts.timeoutMs ?? 10_000,
      "timeout",
    );
    this.maxResponseBytes = validatePositiveInteger(
      opts.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES,
      "response cap",
    );
    this.lifetimeSignal = opts.signal;

    const hasFile =
      "tokenFile" in opts &&
      typeof opts.tokenFile === "string" &&
      opts.tokenFile.length > 0;
    const hasTestToken =
      "testOnlyToken" in opts && typeof opts.testOnlyToken === "string";
    if (hasFile && hasTestToken)
      fail("invalid_client_options", "choose exactly one credential source");
    this.token = hasTestToken
      ? validateTokenText(opts.testOnlyToken)
      : readTokenFile(hasFile ? opts.tokenFile : "");
  }

  private async request<T>(
    method: "GET" | "POST" | "PUT",
    route: string,
    body: unknown,
    options: RequestOptions | undefined,
    expected: ExpectedEnvelope = "record",
  ): Promise<T> {
    const timeoutMs = validatePositiveInteger(
      options?.timeoutMs ?? this.timeoutMs,
      "timeout",
    );
    const callerSignal = options?.signal;
    if (callerSignal?.aborted) return failAbort(abortKindFor(callerSignal));
    if (this.lifetimeSignal?.aborted)
      return failAbort(abortKindFor(this.lifetimeSignal));

    const controller = new AbortController();
    let abortKind: AbortKind | undefined;
    const abort = (kind: AbortKind): void => {
      if (abortKind !== undefined) return;
      abortKind = kind;
      controller.abort();
    };
    const callerAbort = (): void => {
      if (callerSignal !== undefined) abort(abortKindFor(callerSignal));
    };
    const lifetimeAbort = (): void => {
      if (this.lifetimeSignal !== undefined)
        abort(abortKindFor(this.lifetimeSignal));
    };
    callerSignal?.addEventListener("abort", callerAbort, { once: true });
    this.lifetimeSignal?.addEventListener("abort", lifetimeAbort, {
      once: true,
    });
    if (callerSignal?.aborted) abort(abortKindFor(callerSignal));
    if (this.lifetimeSignal?.aborted) abort(abortKindFor(this.lifetimeSignal));
    const timer = setTimeout(() => abort("timeout"), timeoutMs);
    timer.unref?.();

    try {
      const response = await fetch(new URL(route, this.base), {
        method,
        // Never allow fetch to move credentials or private request bodies
        // away from the authority validated by the constructor.
        redirect: "manual",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${this.token}`,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
      return await this.readJson<T>(response, expected);
    } catch (error) {
      if (abortKind === "timeout")
        return fail("timeout", "daemon request timed out");
      if (abortKind === "aborted")
        return fail("aborted", "daemon request was aborted");
      if (error instanceof MemoriClientError) throw error;
      if (error instanceof Error && error.name === "TimeoutError")
        return fail("timeout", "daemon request timed out");
      if (error instanceof Error && error.name === "AbortError")
        return fail("aborted", "daemon request was aborted");
      return fail("http_error", "daemon request failed");
    } finally {
      clearTimeout(timer);
      callerSignal?.removeEventListener("abort", callerAbort);
      this.lifetimeSignal?.removeEventListener("abort", lifetimeAbort);
    }
  }

  private async readJson<T>(
    response: Response,
    expected: ExpectedEnvelope,
  ): Promise<T> {
    // Reject redirects before consulting Location or decoding any body. This
    // keeps both redirect metadata and server-controlled content inert.
    if (response.status >= 300 && response.status < 400) {
      await cancelBody(response);
      return fail("redirect_rejected", "daemon redirects are not allowed");
    }

    const lengthHeader = response.headers.get("content-length");
    if (lengthHeader !== null) {
      if (!/^\d+$/.test(lengthHeader))
        return fail("invalid_response", "daemon response metadata is invalid");
      const declaredLength = Number(lengthHeader);
      if (
        !Number.isSafeInteger(declaredLength) ||
        declaredLength > this.maxResponseBytes
      ) {
        await cancelBody(response);
        return fail(
          "response_too_large",
          "daemon response exceeds the byte limit",
        );
      }
    }

    const decoder = new TextDecoder("utf-8", { fatal: true });
    let text = "";
    if (response.body !== null) {
      const reader = response.body.getReader();
      let size = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value === undefined) continue;
          size += value.byteLength;
          if (size > this.maxResponseBytes) {
            try {
              await reader.cancel();
            } catch {
              /* best effort */
            }
            return fail(
              "response_too_large",
              "daemon response exceeds the byte limit",
            );
          }
          try {
            text += decoder.decode(value, { stream: true });
          } catch {
            try {
              await reader.cancel();
            } catch {
              /* best effort */
            }
            return fail(
              "malformed_utf8",
              "daemon response encoding is invalid",
            );
          }
        }
        try {
          text += decoder.decode();
        } catch {
          return fail("malformed_utf8", "daemon response encoding is invalid");
        }
      } finally {
        reader.releaseLock();
      }
    }

    let payload: unknown;
    try {
      payload = JSON.parse(text);
    } catch {
      return fail("malformed_json", "daemon response is not valid JSON");
    }

    if (!response.ok) {
      if (!isRecord(payload) || !isRecord(payload.error))
        return fail("invalid_response", "daemon error envelope is invalid");
      return fail("http_error", "daemon rejected the request");
    }
    if (expected === "array") {
      if (!Array.isArray(payload))
        return fail("invalid_response", "daemon success envelope is invalid");
    } else if (!isRecord(payload)) {
      return fail("invalid_response", "daemon success envelope is invalid");
    }
    return payload as T;
  }

  health(options?: RequestOptions): Promise<Health> {
    return this.request<Health>("GET", "/health", undefined, options);
  }

  search(
    req: SearchRequest = {},
    options?: RequestOptions,
  ): Promise<SearchResult> {
    return this.request<SearchResult>("POST", "/v1/search", req, options);
  }

  contextPreview(
    req: ContextPreviewRequest = {},
    options?: RequestOptions,
  ): Promise<ContextPreviewResult> {
    return this.request<ContextPreviewResult>(
      "POST",
      "/v1/preview",
      req,
      options,
    );
  }

  proposeMemory(
    req: ProposeRequest,
    options?: RequestOptions,
  ): Promise<ProposalResult> {
    return this.request<ProposalResult>("POST", "/v1/propose", req, options);
  }

  readHandoff(
    req: HandoffRequest = {},
    options?: RequestOptions,
  ): Promise<HandoffResult> {
    return this.request<HandoffResult>(
      "POST",
      "/v1/handoff/read",
      req,
      options,
    );
  }

  ownerStatus(options?: RequestOptions): Promise<DaemonStatus> {
    return this.request<DaemonStatus>("GET", "/status", undefined, options);
  }

  ownerVerify(options?: RequestOptions): Promise<VerifyReport> {
    return this.request<VerifyReport>("POST", "/v1/verify", {}, options);
  }

  ownerRebuild(
    options?: RequestOptions,
  ): Promise<{ indexRevision: number; entries: number }> {
    return this.request("POST", "/v1/rebuild", {}, options);
  }

  ownerReceipts(options?: RequestOptions): Promise<AccessReceiptV1[]> {
    return this.request<AccessReceiptV1[]>(
      "GET",
      "/v1/receipts",
      undefined,
      options,
      "array",
    );
  }

  ownerCreateAssistantProfile(
    input: CreatePolicyInput,
    options?: RequestOptions,
  ): Promise<{ assistantId: string; tokenPath: string }> {
    return this.request("POST", "/v1/admin/policy", input, options);
  }
}
