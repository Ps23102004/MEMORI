/**
 * Browser-only owner session transport.
 *
 * The bearer exists only in one private session instance. This module has no
 * Node dependency, persistence hook, arbitrary-route escape hatch, or retry
 * path. Health remains a separate credential-free boundary.
 */

import { normalizeBrowserLoopbackBaseUrl } from "./browser.ts";

export const DEFAULT_BROWSER_OWNER_TIMEOUT_MS = 10_000;
export const DEFAULT_BROWSER_OWNER_IDLE_TIMEOUT_MS = 15 * 60_000;
export const MAX_BROWSER_OWNER_CREDENTIAL_BYTES = 1_024;

const STATUS_RESPONSE_BYTES = 64 * 1024;
const CSRF_RESPONSE_BYTES = 4 * 1024;
const VERIFY_RESPONSE_BYTES = 256 * 1024;

export interface BrowserOwnerStatus {
  vault: { id: string; indexRevision: number; available: boolean };
  counts: {
    records: number;
    policies: number;
    handoffs: number;
    tombstones: number;
    proposals: number;
    receipts: number;
  };
  provider: { id: string; ok: boolean };
  loopback: true;
}

export interface BrowserOwnerVerifyReport {
  ok: boolean;
  floors: {
    sensitive_leak: number;
    tombstoned_retrieval: number;
    token_budget_violations: number;
    path_traversal_accepted: number;
  };
  notes: string[];
}

export type BrowserOwnerErrorCode =
  | "invalid_base_url"
  | "unsafe_page_context"
  | "cross_site_base_url"
  | "service_worker_controlled"
  | "invalid_credential"
  | "invalid_options"
  | "timeout"
  | "aborted"
  | "session_closed"
  | "operation_in_progress"
  | "unreachable_or_origin_not_configured"
  | "authentication_rejected"
  | "request_rejected"
  | "http_error"
  | "response_too_large"
  | "malformed_response"
  | "outcome_unknown";

export interface BrowserOwnerError {
  code: BrowserOwnerErrorCode;
  /** Stable sanitized copy: never a URL, bearer, CSRF value, or remote body. */
  message: string;
}

export type BrowserOwnerResult<T> =
  { ok: true; value: T } | { ok: false; error: BrowserOwnerError };

export interface BrowserOwnerRequestOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface OpenBrowserOwnerSessionOptions {
  /** The caller must pass the current page's immutable location.origin. */
  pageOrigin: string;
  /** Refuse admission while an older service worker controls the page. */
  serviceWorkerControlled: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
  idleTimeoutMs?: number;
  /** Adapter seam for isolated tests. Production callers omit this. */
  fetchImpl?: typeof fetch;
}

export interface BrowserOwnerSession {
  readonly baseUrl: string;
  readonly closed: boolean;
  status(
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerStatus>>;
  /** Read-like POST used to prove the protected CSRF transport. */
  verify(
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerVerifyReport>>;
  /** Observe automatic idle/authentication locks without receiving authority. */
  onClose(listener: () => void): () => void;
  /** Drops the bearer reference and aborts in-flight work; it does not rotate it. */
  close(): void;
}

const ERROR_MESSAGES: Record<BrowserOwnerErrorCode, string> = {
  invalid_base_url: "The daemon address is not an exact loopback HTTP URL.",
  unsafe_page_context:
    "Owner access requires this page to use an exact loopback HTTP origin.",
  cross_site_base_url:
    "Owner access requires the page and daemon to use the same loopback hostname.",
  service_worker_controlled:
    "Owner access is blocked because a service worker controls this page. Close this tab and use a clean local web origin.",
  invalid_credential: "The owner credential format is invalid.",
  invalid_options: "The owner session settings are invalid.",
  timeout: "The owner request timed out.",
  aborted: "The owner request was cancelled.",
  session_closed: "The owner session is locked.",
  operation_in_progress:
    "Another protected owner request is already in progress.",
  unreachable_or_origin_not_configured:
    "No owner response was available; the daemon may be unreachable, this exact web origin may not be configured, or the request may have been refused before a response was exposed.",
  authentication_rejected: "The owner credential was not accepted.",
  request_rejected: "The daemon rejected the owner request.",
  http_error: "The daemon could not complete the owner request.",
  response_too_large: "The owner response exceeded the safe size limit.",
  malformed_response: "The daemon returned an invalid owner response.",
  outcome_unknown:
    "The protected request was sent, but its outcome could not be confirmed. It was not retried.",
};

function failure<T>(code: BrowserOwnerErrorCode): BrowserOwnerResult<T> {
  return { ok: false, error: { code, message: ERROR_MESSAGES[code] } };
}

function positiveSafeInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function exactRecord(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> | undefined {
  if (!isRecord(value)) return;
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (
    actual.length !== expected.length ||
    actual.some((key, index) => key !== expected[index])
  )
    return;
  return value;
}

function boundedString(value: unknown, maximum: number): string | undefined {
  return typeof value === "string" &&
    value.length > 0 &&
    value.length <= maximum
    ? value
    : undefined;
}

function nonnegativeInteger(value: unknown): number | undefined {
  return Number.isSafeInteger(value) && (value as number) >= 0
    ? (value as number)
    : undefined;
}

function parsePageOrigin(origin: string): { host: string } | undefined {
  if (typeof origin !== "string" || origin.trim() !== origin) return;
  const exact = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):([0-9]{1,5})$/.exec(
    origin,
  );
  if (exact === null) return;
  const host = exact[1];
  const portText = exact[2];
  if (host === undefined || portText === undefined) return;
  const port = Number(portText);
  if (
    !Number.isSafeInteger(port) ||
    port < 1 ||
    port > 65_535 ||
    String(port) !== portText
  )
    return;
  try {
    if (new URL(origin).origin !== origin) return;
  } catch {
    return;
  }
  return { host };
}

function hostFromBase(base: string): string | undefined {
  return /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):[0-9]{1,5}$/.exec(
    base,
  )?.[1];
}

function validCredential(credential: string): boolean {
  return (
    typeof credential === "string" &&
    credential.length >= 32 &&
    credential.length <= MAX_BROWSER_OWNER_CREDENTIAL_BYTES &&
    /^[\x21-\x7e]+$/.test(credential)
  );
}

function parseStatus(value: unknown): BrowserOwnerStatus | undefined {
  const row = exactRecord(value, ["vault", "counts", "provider", "loopback"]);
  if (row === undefined || row.loopback !== true) return;
  const vault = exactRecord(row.vault, ["id", "indexRevision", "available"]);
  const counts = exactRecord(row.counts, [
    "records",
    "policies",
    "handoffs",
    "tombstones",
    "proposals",
    "receipts",
  ]);
  const provider = exactRecord(row.provider, ["id", "ok"]);
  if (
    vault === undefined ||
    counts === undefined ||
    provider === undefined ||
    boundedString(vault.id, 128) === undefined ||
    nonnegativeInteger(vault.indexRevision) === undefined ||
    typeof vault.available !== "boolean" ||
    boundedString(provider.id, 128) === undefined ||
    typeof provider.ok !== "boolean"
  )
    return;
  const normalizedCounts = {
    records: nonnegativeInteger(counts.records),
    policies: nonnegativeInteger(counts.policies),
    handoffs: nonnegativeInteger(counts.handoffs),
    tombstones: nonnegativeInteger(counts.tombstones),
    proposals: nonnegativeInteger(counts.proposals),
    receipts: nonnegativeInteger(counts.receipts),
  };
  if (Object.values(normalizedCounts).some((count) => count === undefined))
    return;
  return {
    vault: {
      id: vault.id as string,
      indexRevision: vault.indexRevision as number,
      available: vault.available,
    },
    counts: normalizedCounts as BrowserOwnerStatus["counts"],
    provider: { id: provider.id as string, ok: provider.ok },
    loopback: true,
  };
}

function parseVerify(value: unknown): BrowserOwnerVerifyReport | undefined {
  const row = exactRecord(value, ["ok", "floors", "notes"]);
  const floors = exactRecord(row?.floors, [
    "sensitive_leak",
    "tombstoned_retrieval",
    "token_budget_violations",
    "path_traversal_accepted",
  ]);
  if (
    row === undefined ||
    floors === undefined ||
    typeof row.ok !== "boolean" ||
    !Array.isArray(row.notes) ||
    row.notes.length > 128 ||
    row.notes.some((note) => typeof note !== "string" || note.length > 4_000)
  )
    return;
  const normalizedFloors = {
    sensitive_leak: nonnegativeInteger(floors.sensitive_leak),
    tombstoned_retrieval: nonnegativeInteger(floors.tombstoned_retrieval),
    token_budget_violations: nonnegativeInteger(floors.token_budget_violations),
    path_traversal_accepted: nonnegativeInteger(floors.path_traversal_accepted),
  };
  if (Object.values(normalizedFloors).some((count) => count === undefined))
    return;
  return {
    ok: row.ok,
    floors: normalizedFloors as BrowserOwnerVerifyReport["floors"],
    notes: [...row.notes] as string[],
  };
}

function parseCsrf(value: unknown): string | undefined {
  const row = exactRecord(value, ["csrfToken"]);
  return row !== undefined &&
    typeof row.csrfToken === "string" &&
    /^[0-9a-f]{64}$/.test(row.csrfToken)
    ? row.csrfToken
    : undefined;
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
  if (length !== undefined && length > maximum) {
    await response.body?.cancel().catch(() => undefined);
    return "too_large";
  }
  const reader = response.body?.getReader();
  if (reader === undefined)
    return length === undefined || length === 0 ? new Uint8Array() : "invalid";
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
  if (length !== undefined && length !== total) return "invalid";
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

function decodeJson(body: Uint8Array): unknown | undefined {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(body);
    return JSON.parse(text) as unknown;
  } catch {
    return;
  }
}

function exactErrorCode(value: unknown): string | undefined {
  const envelope = exactRecord(value, ["error"]);
  const detail = exactRecord(envelope?.error, ["code", "message"]);
  if (
    detail === undefined ||
    boundedString(detail.code, 128) === undefined ||
    boundedString(detail.message, 256) === undefined
  )
    return;
  return detail.code as string;
}

type ResponseParser<T> = (value: unknown) => T | undefined;
type AbortKind = "timeout" | "caller" | "session";

class BrowserOwnerSessionImpl implements BrowserOwnerSession {
  readonly baseUrl: string;
  #token: string | undefined;
  readonly #fetchImpl: typeof fetch;
  readonly #defaultTimeoutMs: number;
  readonly #idleTimeoutMs: number;
  readonly #lifetime = new AbortController();
  #idleTimer: ReturnType<typeof globalThis.setTimeout> | undefined;
  #operationActive = false;
  readonly #closeListeners = new Set<() => void>();

  constructor(
    baseUrl: string,
    credential: string,
    options: OpenBrowserOwnerSessionOptions,
  ) {
    this.baseUrl = baseUrl;
    this.#token = credential;
    this.#fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.#defaultTimeoutMs =
      options.timeoutMs ?? DEFAULT_BROWSER_OWNER_TIMEOUT_MS;
    this.#idleTimeoutMs =
      options.idleTimeoutMs ?? DEFAULT_BROWSER_OWNER_IDLE_TIMEOUT_MS;
  }

  get closed(): boolean {
    return this.#token === undefined;
  }

  close(): void {
    if (this.#token === undefined) return;
    this.#token = undefined;
    if (this.#idleTimer !== undefined) globalThis.clearTimeout(this.#idleTimer);
    this.#idleTimer = undefined;
    this.#lifetime.abort();
    for (const listener of this.#closeListeners) {
      try {
        listener();
      } catch {
        // A presentation listener cannot prevent authority from being dropped.
      }
    }
    this.#closeListeners.clear();
  }

  onClose(listener: () => void): () => void {
    if (this.closed) {
      listener();
      return () => undefined;
    }
    this.#closeListeners.add(listener);
    return () => this.#closeListeners.delete(listener);
  }

  async status(
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerStatus>> {
    const result = await this.#request(
      "GET",
      "/status",
      undefined,
      STATUS_RESPONSE_BYTES,
      parseStatus,
      options,
      false,
    );
    if (result.ok) this.#touch();
    return result;
  }

  async verify(
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerVerifyReport>> {
    if (this.closed) return failure("session_closed");
    if (this.#operationActive) return failure("operation_in_progress");
    this.#operationActive = true;
    try {
      const csrf = await this.#request(
        "GET",
        "/v1/csrf",
        undefined,
        CSRF_RESPONSE_BYTES,
        parseCsrf,
        options,
        false,
      );
      if (!csrf.ok) return csrf;
      const result = await this.#request(
        "POST",
        "/v1/verify",
        {},
        VERIFY_RESPONSE_BYTES,
        parseVerify,
        options,
        true,
        csrf.value,
      );
      if (result.ok) this.#touch();
      return result;
    } finally {
      this.#operationActive = false;
    }
  }

  #touch(): void {
    if (this.closed) return;
    if (this.#idleTimer !== undefined) globalThis.clearTimeout(this.#idleTimer);
    this.#idleTimer = globalThis.setTimeout(
      () => this.close(),
      this.#idleTimeoutMs,
    );
    (this.#idleTimer as unknown as { unref?: () => void }).unref?.();
  }

  async #request<T>(
    method: "GET" | "POST",
    route: "/status" | "/v1/csrf" | "/v1/verify",
    body: unknown,
    maximumResponseBytes: number,
    parser: ResponseParser<T>,
    options: BrowserOwnerRequestOptions,
    outcomeSensitive: boolean,
    csrfToken?: string,
  ): Promise<BrowserOwnerResult<T>> {
    const token = this.#token;
    if (token === undefined) return failure("session_closed");
    const timeoutMs = options.timeoutMs ?? this.#defaultTimeoutMs;
    if (!positiveSafeInteger(timeoutMs)) return failure("invalid_options");
    if (options.signal?.aborted) return failure("aborted");
    if (this.#lifetime.signal.aborted) return failure("session_closed");

    let serializedBody: string | undefined;
    if (body !== undefined) {
      try {
        serializedBody = JSON.stringify(body);
      } catch {
        return failure("invalid_options");
      }
      if (serializedBody === undefined || serializedBody.length > 1_048_576)
        return failure("invalid_options");
    }

    const controller = new AbortController();
    let abortKind: AbortKind | undefined;
    const abort = (kind: AbortKind): void => {
      if (abortKind !== undefined) return;
      abortKind = kind;
      controller.abort();
    };
    const callerAbort = () => abort("caller");
    const sessionAbort = () => abort("session");
    options.signal?.addEventListener("abort", callerAbort, { once: true });
    this.#lifetime.signal.addEventListener("abort", sessionAbort, {
      once: true,
    });
    const timer = globalThis.setTimeout(() => abort("timeout"), timeoutMs);
    let dispatched = false;

    try {
      const headers: Record<string, string> = {
        accept: "application/json",
        authorization: `Bearer ${token}`,
      };
      if (method === "POST") headers["content-type"] = "application/json";
      if (csrfToken !== undefined) headers["x-csrf-token"] = csrfToken;

      let response: Response;
      try {
        dispatched = true;
        const requestInit = {
          method,
          credentials: "include",
          mode: "cors",
          redirect: "error",
          cache: "no-store",
          referrerPolicy: "no-referrer",
          headers,
          ...(serializedBody === undefined ? {} : { body: serializedBody }),
          signal: controller.signal,
        } as RequestInit & {
          cache: "no-store";
          mode: "cors";
          referrerPolicy: "no-referrer";
        };
        response = await this.#fetchImpl.call(
          globalThis,
          `${this.baseUrl}${route}`,
          requestInit,
        );
      } catch {
        if (outcomeSensitive && dispatched) return failure("outcome_unknown");
        if (abortKind === "timeout") return failure("timeout");
        if (abortKind === "caller") return failure("aborted");
        if (abortKind === "session") return failure("session_closed");
        return failure("unreachable_or_origin_not_configured");
      }

      const expectedUrl = `${this.baseUrl}${route}`;
      if (
        response.redirected ||
        response.type === "opaque" ||
        response.type === "opaqueredirect" ||
        (response.status >= 300 && response.status < 400) ||
        (response.url !== "" && response.url !== expectedUrl)
      ) {
        await response.body?.cancel().catch(() => undefined);
        return outcomeSensitive
          ? failure("outcome_unknown")
          : failure("unreachable_or_origin_not_configured");
      }

      if (response.status === 401) {
        await response.body?.cancel().catch(() => undefined);
        this.close();
        return failure("authentication_rejected");
      }

      const bytes = await readBoundedBody(response, maximumResponseBytes);
      if (outcomeSensitive && abortKind !== undefined)
        return failure("outcome_unknown");
      if (abortKind === "timeout") return failure("timeout");
      if (abortKind === "caller") return failure("aborted");
      if (abortKind === "session") return failure("session_closed");
      if (bytes === "too_large")
        return outcomeSensitive
          ? failure("outcome_unknown")
          : failure("response_too_large");
      if (bytes === "invalid")
        return outcomeSensitive
          ? failure("outcome_unknown")
          : failure("malformed_response");
      const decoded = decodeJson(bytes);

      if (!response.ok) {
        const remoteCode = exactErrorCode(decoded);
        const hardLock =
          response.status === 401 ||
          (response.status === 403 && remoteCode === "owner_required");
        if (hardLock) {
          this.close();
          return failure("authentication_rejected");
        }
        const knownRejection = [400, 403, 404, 408, 413].includes(
          response.status,
        );
        if (remoteCode === undefined)
          return outcomeSensitive
            ? failure("outcome_unknown")
            : failure("malformed_response");
        if (
          outcomeSensitive &&
          (!knownRejection || remoteCode === "outcome_unknown")
        )
          return failure("outcome_unknown");
        return failure(knownRejection ? "request_rejected" : "http_error");
      }

      const value = decoded === undefined ? undefined : parser(decoded);
      if (value === undefined)
        return outcomeSensitive
          ? failure("outcome_unknown")
          : failure("malformed_response");
      return { ok: true, value };
    } finally {
      globalThis.clearTimeout(timer);
      options.signal?.removeEventListener("abort", callerAbort);
      this.#lifetime.signal.removeEventListener("abort", sessionAbort);
    }
  }
}

export async function openBrowserOwnerSession(
  baseUrl: string,
  credential: string,
  options: OpenBrowserOwnerSessionOptions,
): Promise<
  BrowserOwnerResult<{
    session: BrowserOwnerSession;
    status: BrowserOwnerStatus;
  }>
> {
  if (
    !isRecord(options) ||
    typeof options.serviceWorkerControlled !== "boolean" ||
    (options.fetchImpl !== undefined && typeof options.fetchImpl !== "function")
  )
    return failure("invalid_options");
  const base = normalizeBrowserLoopbackBaseUrl(baseUrl);
  if (base === undefined) return failure("invalid_base_url");
  const page = parsePageOrigin(options.pageOrigin);
  if (page === undefined) return failure("unsafe_page_context");
  if (hostFromBase(base) !== page.host) return failure("cross_site_base_url");
  if (options.serviceWorkerControlled)
    return failure("service_worker_controlled");
  if (!validCredential(credential)) return failure("invalid_credential");
  const timeoutMs = options.timeoutMs ?? DEFAULT_BROWSER_OWNER_TIMEOUT_MS;
  const idleTimeoutMs =
    options.idleTimeoutMs ?? DEFAULT_BROWSER_OWNER_IDLE_TIMEOUT_MS;
  if (!positiveSafeInteger(timeoutMs) || !positiveSafeInteger(idleTimeoutMs))
    return failure("invalid_options");
  if (options.signal?.aborted) return failure("aborted");

  const session = new BrowserOwnerSessionImpl(base, credential, options);
  const status = await session.status({
    ...(options.signal === undefined ? {} : { signal: options.signal }),
    timeoutMs,
  });
  if (!status.ok) {
    session.close();
    return status;
  }
  return { ok: true, value: { session, status: status.value } };
}
