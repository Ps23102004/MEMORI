import * as http from "node:http";
import * as crypto from "node:crypto";
import type * as net from "node:net";
import { TextDecoder } from "node:util";
import { z } from "zod";
import { type Authority, AuthorityError } from "./authority.ts";
import { type Caller, loadCredentialTable } from "./auth.ts";
import {
  type AccessResult,
  type ContextPreviewResult,
  type HandoffResult,
  type ProposalResult,
  type SearchResult,
  type DaemonStatus,
  type VerifyReport,
  type Health,
} from "./response.ts";
import type { MemoryRecordV1, HandoffCapsuleV1 } from "@memori/schema";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "localhost"]);
const MAX_RESOURCE_ID_LENGTH = 128;
const RESERVED_RESOURCE_IDS = new Set([
  "con",
  "prn",
  "aux",
  "nul",
  "clock$",
  "com1",
  "com2",
  "com3",
  "com4",
  "com5",
  "com6",
  "com7",
  "com8",
  "com9",
  "lpt1",
  "lpt2",
  "lpt3",
  "lpt4",
  "lpt5",
  "lpt6",
  "lpt7",
  "lpt8",
  "lpt9",
]);

/** Safe cross-platform identifier for filesystem-backed records and references. */
function isSafeResourceId(value: string): boolean {
  if (value.length === 0 || value.length > MAX_RESOURCE_ID_LENGTH) return false;
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/.test(value)) return false;
  const lower = value.toLowerCase();
  if (RESERVED_RESOURCE_IDS.has(lower)) return false;
  return (
    !lower.startsWith("tmp") &&
    !lower.startsWith("temp") &&
    !lower.endsWith("tmp") &&
    !lower.endsWith("temp")
  );
}

const resourceIdSchema = z.string().refine(isSafeResourceId);

/** Exact bind-host validation; ports belong in the separate port option. */
export function isLoopbackHost(host: string | undefined): boolean {
  return host !== undefined && LOOPBACK_HOSTS.has(host);
}

function parsePort(text: string | undefined): number | undefined | null {
  if (text === undefined) return undefined;
  if (!/^[0-9]{1,5}$/.test(text)) return null;
  const port = Number(text);
  return port >= 1 && port <= 65535 ? port : null;
}

function parseHostHeader(
  value: string,
): { host: string; port?: number } | null {
  if (value.trim() !== value || value.includes(",") || value.includes("@"))
    return null;
  const ipv4 = /^(127\.0\.0\.1|localhost)(?::([0-9]{1,5}))?$/.exec(value);
  if (ipv4 !== null) {
    const port = parsePort(ipv4[2]);
    if (port === null) return null;
    return port === undefined ? { host: ipv4[1]! } : { host: ipv4[1]!, port };
  }
  const ipv6 = /^\[::1\](?::([0-9]{1,5}))?$/.exec(value);
  if (ipv6 === null) return null;
  const port = parsePort(ipv6[1]);
  if (port === null) return null;
  return port === undefined ? { host: "::1" } : { host: "::1", port };
}

function parseLocalOrigin(origin: string): string | null {
  if (origin.trim() !== origin) return null;
  const match =
    /^(https?):\/\/(127\.0\.0\.1|localhost|\[::1\])(?::([0-9]{1,5}))?$/.exec(
      origin,
    );
  if (match === null || parsePort(match[3]) === null) return null;
  try {
    const parsed = new URL(origin);
    if (
      parsed.username !== "" ||
      parsed.password !== "" ||
      parsed.pathname !== "/" ||
      parsed.search !== "" ||
      parsed.hash !== "" ||
      parsed.origin !== origin
    )
      return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/** Validate one explicit local browser origin. Missing origins are not origins. */
export function isLoopbackOrigin(origin: string | undefined): boolean {
  return origin !== undefined && parseLocalOrigin(origin) !== null;
}

function bearerToken(authHeader: string | undefined): string | undefined {
  if (authHeader === undefined) return undefined;
  return /^Bearer ([!-~]+)$/i.exec(authHeader)?.[1];
}

// ---- per-server bounded CSRF state -------------------------------------------
const CSRF_COOKIE = "memoriCsrf";

interface CsrfEntry {
  digest: Buffer;
  expiresAt: number;
}

class CsrfStore {
  private readonly entries: CsrfEntry[] = [];
  private readonly maxEntries: number;
  private readonly ttlMs: number;

  constructor(maxEntries: number, ttlMs: number) {
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
  }

  issue(): string {
    const now = Date.now();
    this.removeExpired(now);
    while (this.entries.length >= this.maxEntries) this.entries.shift();
    const token = crypto.randomBytes(32).toString("hex");
    this.entries.push({
      digest: crypto.createHash("sha256").update(token, "ascii").digest(),
      expiresAt: now + this.ttlMs,
    });
    return token;
  }

  consume(
    cookieToken: string | undefined,
    headerToken: string | undefined,
  ): boolean {
    if (
      cookieToken === undefined ||
      headerToken === undefined ||
      !/^[0-9a-f]{64}$/.test(cookieToken) ||
      !/^[0-9a-f]{64}$/.test(headerToken)
    )
      return false;
    const cookieBytes = Buffer.from(cookieToken, "ascii");
    const headerBytes = Buffer.from(headerToken, "ascii");
    if (
      cookieBytes.length !== 64 ||
      headerBytes.length !== 64 ||
      !crypto.timingSafeEqual(cookieBytes, headerBytes)
    )
      return false;

    const now = Date.now();
    const digest = crypto
      .createHash("sha256")
      .update(headerToken, "ascii")
      .digest();
    let matched = -1;
    for (let index = 0; index < this.entries.length; index++) {
      const entry = this.entries[index]!;
      const equal = crypto.timingSafeEqual(digest, entry.digest);
      if (equal && entry.expiresAt > now && matched === -1) matched = index;
    }
    this.removeExpired(now);
    if (matched < 0) return false;
    // removeExpired can shift indices only for expired entries before match;
    // find the digest once more without early return, then consume it.
    let consumeIndex = -1;
    for (let index = 0; index < this.entries.length; index++) {
      if (crypto.timingSafeEqual(digest, this.entries[index]!.digest))
        consumeIndex = index;
    }
    if (consumeIndex < 0) return false;
    this.entries.splice(consumeIndex, 1);
    return true;
  }

  private removeExpired(now: number): void {
    for (let index = this.entries.length - 1; index >= 0; index--) {
      if (this.entries[index]!.expiresAt <= now) this.entries.splice(index, 1);
    }
  }
}

function csrfCookie(req: http.IncomingMessage): string | undefined {
  const raw = req.headers.cookie;
  if (raw === undefined) return undefined;
  const matches = raw
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${CSRF_COOKIE}=`));
  return matches.length === 1
    ? matches[0]!.slice(CSRF_COOKIE.length + 1)
    : undefined;
}

function csrfHeader(req: http.IncomingMessage): string | undefined {
  const raw = req.headers["x-csrf-token"];
  return typeof raw === "string" ? raw : undefined;
}

// ---- strict runtime schemas (unknown-field rejection) ------------------------
// Every public request schema is `.strict()`: an identity-override field such as
// role/assistantId/token/policyId/owner/nowIso is REJECTED (400), not stripped.
const typeEnum = z.enum([
  "identity",
  "preference",
  "boundary",
  "project",
  "decision",
  "procedure",
  "commitment",
  "relationship",
  "correction",
  "temporary",
  "handoff",
  "reference",
]);
const statusEnum = z.enum([
  "proposed",
  "active",
  "disputed",
  "superseded",
  "expired",
  "deleted",
]);
const sensitivityEnum = z.enum([
  "normal",
  "personal",
  "private",
  "highly_sensitive",
]);
const verificationEnum = z.enum([
  "user_confirmed",
  "assistant_proposed",
  "imported",
  "inferred",
]);
const scopeSchema = z
  .object({
    kind: z.enum([
      "global",
      "workspace",
      "project",
      "person",
      "organization",
      "topic",
    ]),
    id: z.string().max(256).optional(),
    label: z.string().max(256).optional(),
  })
  .strict();

const recordScopeSchema = z.union([
  z
    .object({
      kind: z.literal("global"),
      label: z.string().min(1).max(256).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.enum(["workspace", "project", "person", "organization", "topic"]),
      id: resourceIdSchema,
      label: z.string().min(1).max(256).optional(),
    })
    .strict(),
]);

const searchBody = z
  .object({
    query: z.string().max(8000).optional(),
    purpose: z.string().max(256).optional(),
    projectId: z.string().max(256).optional(),
    maxItems: z.number().int().positive().max(1000).optional(),
    tokenBudget: z.number().int().positive().max(20000).optional(),
  })
  .strict();

const previewBody = z
  .object({
    purpose: z.string().max(256).optional(),
    query: z.string().max(8000).optional(),
    projectId: z.string().max(256).optional(),
    tokenBudget: z.number().int().positive().max(20000).optional(),
    includeActiveHandoff: z.boolean().optional(),
  })
  .strict();

const handoffReadBody = z
  .object({
    handoffId: resourceIdSchema.optional(),
    projectId: z.string().max(256).optional(),
  })
  .strict();

const proposeBody = z
  .object({
    operation: z
      .enum(["create", "update", "supersede", "expire", "delete_request"])
      .optional(),
    targetMemoryId: resourceIdSchema.optional(),
    canonicalText: z.string().min(1).max(32000),
    title: z.string().max(512).optional(),
    type: typeEnum.optional(),
    scope: scopeSchema.optional(),
    sensitivity: sensitivityEnum.optional(),
    rationale: z.string().max(4000).optional(),
    confidence: z.number().min(0).max(1).optional(),
    sourceExcerpt: z.string().max(8000).optional(),
    sessionId: z.string().max(256).optional(),
  })
  .strict();

const assistantIdSchema = z
  .string()
  .min(1)
  .max(64)
  .refine((value) => {
    if (!/^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/.test(value))
      return false;
    const lower = value.toLowerCase();
    if (
      lower === "owner" ||
      [
        "con",
        "prn",
        "aux",
        "nul",
        "clock$",
        "root",
        "admin",
        "administrator",
        "system",
      ].includes(lower)
    )
      return false;
    if (/^(?:com|lpt)[1-9]$/.test(lower)) return false;
    return (
      !lower.startsWith("tmp") &&
      !lower.startsWith("temp") &&
      !lower.endsWith("tmp") &&
      !lower.endsWith("temp")
    );
  });

const createPolicyBody = z
  .object({
    assistantId: assistantIdSchema,
    displayName: z.string().min(1).max(256),
    sensitivityCeiling: sensitivityEnum,
    allowedScopes: z
      .array(
        z
          .object({
            kind: scopeSchema.shape.kind,
            id: resourceIdSchema.optional(),
          })
          .strict(),
      )
      .max(256)
      .optional(),
    allowedMemoryTypes: z.array(typeEnum).max(256).optional(),
    allowedPurposes: z.array(z.string().min(1).max(256)).max(256).optional(),
    defaultProjectId: resourceIdSchema.optional(),
    tokenBudget: z.number().int().positive().max(20000).optional(),
    maxItems: z.number().int().positive().max(1000).optional(),
    requirePreview: z.boolean().optional(),
    enabled: z.boolean().optional(),
  })
  .strict();

const provenanceSchema = z
  .object({
    sourceType: z.enum(["manual", "assistant", "import", "file", "migration"]),
    observedAt: z.string(),
    assistantId: z.string().max(256).optional(),
    sessionId: z.string().max(256).optional(),
    conversationId: z.string().max(256).optional(),
    sourcePath: z.string().max(4096).optional(),
    sourceExcerpt: z.string().max(8000).optional(),
    sourceHash: z.string().max(128).optional(),
  })
  .strict();

const createRecordBody = z
  .object({
    id: resourceIdSchema,
    vaultId: z.string().min(1).max(128),
    title: z.string().min(1).max(512),
    canonicalText: z.string().min(1).max(32000),
    type: typeEnum,
    status: statusEnum,
    scope: recordScopeSchema,
    tags: z.array(z.string().max(128)).max(256),
    sensitivity: sensitivityEnum,
    sensitivityReasons: z.array(z.string().max(256)).max(64),
    importance: z.number().min(0).max(1),
    confidence: z.number().min(0).max(1),
    verification: verificationEnum,
    provenance: z.array(provenanceSchema).max(256),
    validity: z
      .object({
        validFrom: z.string().optional(),
        validTo: z.string().optional(),
        expiresAt: z.string().optional(),
        lastReviewedAt: z.string().optional(),
        reviewAfter: z.string().optional(),
      })
      .partial()
      .strict(),
    sharing: z
      .object({
        defaultDecision: z.enum(["deny", "allow"]),
        allowedAssistantIds: z.array(resourceIdSchema).max(1024),
        deniedAssistantIds: z.array(resourceIdSchema).max(1024),
        allowedPurposes: z.array(z.string().min(1).max(256)).max(1024),
        deniedPurposes: z.array(z.string().min(1).max(256)).max(1024),
        allowedProjectIds: z.array(resourceIdSchema).max(1024),
      })
      .strict(),
    relations: z
      .object({
        supersedes: z.array(resourceIdSchema).max(4096),
        supersededBy: z.array(resourceIdSchema).max(4096),
        contradicts: z.array(resourceIdSchema).max(4096),
        duplicates: z.array(resourceIdSchema).max(4096),
        derivedFrom: z.array(resourceIdSchema).max(4096),
        related: z.array(resourceIdSchema).max(4096),
      })
      .strict(),
    version: z.number().int().min(1),
    createdAt: z.string(),
    updatedAt: z.string(),
    createdBy: z.enum(["user", "assistant_proposal", "import", "migration"]),
    contentHash: z.string().max(128).optional(),
    schemaVersion: z.literal(1).optional(),
  })
  .strict();

const handoffBody = z
  .object({
    schemaVersion: z.literal(1),
    id: resourceIdSchema,
    version: z.number().int().min(1),
    projectId: z.string().max(256),
    title: z.string().min(1).max(512),
    sourceAssistantId: z.string().max(128).optional(),
    targetAssistantId: z.string().max(128).optional(),
    goal: z.string().max(8000),
    currentState: z.string().max(16000),
    completed: z.array(z.string()).max(512),
    decisions: z
      .array(
        z
          .object({
            decision: z.string(),
            rationale: z.string().optional(),
            memoryIds: z.array(resourceIdSchema).max(4096),
          })
          .strict(),
      )
      .max(512),
    openTasks: z
      .array(
        z
          .object({
            text: z.string(),
            status: z.enum(["todo", "doing", "blocked"]),
            owner: z.string().optional(),
          })
          .strict(),
      )
      .max(512),
    blockers: z.array(z.string()).max(512),
    constraints: z.array(z.string()).max(512),
    failedApproaches: z.array(z.string()).max(512),
    relevantFiles: z
      .array(
        z
          .object({
            path: z.string().max(4096),
            note: z.string().optional(),
            contentIncluded: z.literal(false),
          })
          .strict(),
      )
      .max(512),
    nextRecommendedAction: z.string().max(4000),
    memoryIds: z.array(resourceIdSchema).max(4096),
    tokenBudget: z.number().int().positive().max(20000),
    status: z.enum(["draft", "approved", "consumed", "superseded", "expired"]),
    expiresAt: z.string().optional(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strict();

const deleteBody = z
  .object({
    memoryId: resourceIdSchema,
    reason: z.string().min(1).max(2000),
  })
  .strict();

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const emptyBody = z.object({}).strict();
const DEFAULT_MAX_BODY_BYTES = 1024 * 1024;
const DEFAULT_MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const DEFAULT_REQUEST_TIMEOUT_MS = 5_000;
const DEFAULT_SHUTDOWN_GRACE_MS = 250;
const DEFAULT_CSRF_TTL_MS = 5 * 60_000;
const DEFAULT_MAX_CSRF_TOKENS = 128;
const MIN_RESPONSE_BYTES = 128;
const MAX_CONFIGURED_BYTES = 64 * 1024 * 1024;
const MAX_TIMEOUT_MS = 120_000;
const FIXED_INTERNAL_BODY = Buffer.from(
  JSON.stringify({ error: { code: "internal", message: "request rejected" } }),
);

interface ResponseConfig {
  maxBytes: number;
  origin?: string;
}

function corsHeaders(origin: string | undefined): Record<string, string> {
  return origin === undefined
    ? {}
    : {
        "access-control-allow-origin": origin,
        "access-control-allow-credentials": "true",
        vary: "Origin",
      };
}

function writeBytes(
  res: http.ServerResponse,
  status: number,
  data: Buffer,
  config: ResponseConfig,
  extraHeaders: Record<string, string> = {},
): void {
  res.sendDate = false;
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": String(data.length),
    "x-content-type-options": "nosniff",
    ...corsHeaders(config.origin),
    ...extraHeaders,
  });
  res.end(data);
}

function send(
  res: http.ServerResponse,
  status: number,
  body: unknown,
  config: ResponseConfig,
  extraHeaders: Record<string, string> = {},
): void {
  let data: Buffer;
  try {
    const serialized = JSON.stringify(body);
    if (serialized === undefined) throw new Error("not serializable");
    data = Buffer.from(serialized);
  } catch {
    return writeBytes(res, 500, FIXED_INTERNAL_BODY, config);
  }
  if (data.length > config.maxBytes)
    return writeBytes(res, 500, FIXED_INTERNAL_BODY, config);
  writeBytes(res, status, data, config, extraHeaders);
}

function fail(
  res: http.ServerResponse,
  status: number,
  code: string,
  config: ResponseConfig,
): void {
  send(res, status, { error: { code, message: "request rejected" } }, config);
}

function failAndClose(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  status: number,
  code: string,
  config: ResponseConfig,
): void {
  res.once("finish", () => req.socket.destroy());
  send(res, status, { error: { code, message: "request rejected" } }, config, {
    connection: "close",
  });
}

function rawHeaderValues(req: http.IncomingMessage, name: string): string[] {
  const values: string[] = [];
  for (let index = 0; index < req.rawHeaders.length; index += 2) {
    if (req.rawHeaders[index]?.toLowerCase() === name)
      values.push(req.rawHeaders[index + 1] ?? "");
  }
  return values;
}

function hasValidHost(
  req: http.IncomingMessage,
  listenerPort: number,
): boolean {
  const values = rawHeaderValues(req, "host");
  if (values.length !== 1) return false;
  const parsed = parseHostHeader(values[0]!);
  return (
    parsed !== null &&
    (parsed.port === undefined || parsed.port === listenerPort)
  );
}

function configuredOrigin(
  req: http.IncomingMessage,
  allowedOrigins: ReadonlySet<string>,
): { ok: true; origin?: string } | { ok: false } {
  const values = rawHeaderValues(req, "origin");
  if (values.length === 0) return { ok: true };
  if (values.length !== 1) return { ok: false };
  const origin = parseLocalOrigin(values[0]!);
  return origin !== null && allowedOrigins.has(origin)
    ? { ok: true, origin }
    : { ok: false };
}

function parseRequestTarget(raw: string | undefined): URL | null {
  if (
    raw === undefined ||
    !raw.startsWith("/") ||
    raw.startsWith("//") ||
    raw.includes("#")
  )
    return null;
  try {
    const parsed = new URL(raw, "http://127.0.0.1");
    return parsed.search === "" && parsed.hash === "" ? parsed : null;
  } catch {
    return null;
  }
}

type BodyReadResult =
  | { ok: true; value: unknown }
  | { ok: false; reason: "malformed" | "too_large" | "timeout" };

function contentLength(req: http.IncomingMessage): number | null | "malformed" {
  const values = rawHeaderValues(req, "content-length");
  if (values.length === 0) return null;
  if (values.length !== 1 || !/^[0-9]+$/.test(values[0]!)) return "malformed";
  const value = Number(values[0]);
  return Number.isSafeInteger(value) ? value : "malformed";
}

function readBody(
  req: http.IncomingMessage,
  maxBytes: number,
  deadlineAt: number,
): Promise<BodyReadResult> {
  const declared = contentLength(req);
  if (declared === "malformed")
    return Promise.resolve({ ok: false, reason: "malformed" });
  if (declared !== null && declared > maxBytes)
    return Promise.resolve({ ok: false, reason: "too_large" });
  const remaining = deadlineAt - Date.now();
  if (remaining <= 0) return Promise.resolve({ ok: false, reason: "timeout" });

  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    let timer: NodeJS.Timeout;
    const cleanup = (): void => {
      clearTimeout(timer);
      req.removeListener("data", onData);
      req.removeListener("end", onEnd);
      req.removeListener("error", onError);
      req.removeListener("aborted", onAborted);
    };
    const finish = (result: BodyReadResult, drain: boolean): void => {
      if (settled) return;
      settled = true;
      cleanup();
      if (drain) req.resume();
      resolve(result);
    };
    const onData = (chunk: Buffer): void => {
      size += chunk.length;
      if (size > maxBytes)
        return finish({ ok: false, reason: "too_large" }, true);
      chunks.push(chunk);
    };
    const onEnd = (): void => {
      let text: string;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(
          Buffer.concat(chunks),
        );
      } catch {
        return finish({ ok: false, reason: "malformed" }, false);
      }
      if (text.length === 0) return finish({ ok: true, value: {} }, false);
      try {
        return finish({ ok: true, value: JSON.parse(text) }, false);
      } catch {
        return finish({ ok: false, reason: "malformed" }, false);
      }
    };
    const onError = (): void =>
      finish({ ok: false, reason: "malformed" }, false);
    const onAborted = (): void =>
      finish({ ok: false, reason: "malformed" }, false);
    timer = setTimeout(
      () => finish({ ok: false, reason: "timeout" }, true),
      remaining,
    );
    timer.unref?.();
    req.on("data", onData);
    req.on("end", onEnd);
    req.on("error", onError);
    req.on("aborted", onAborted);
  });
}

async function beforeDeadline<T>(
  promise: Promise<T>,
  deadlineAt: number,
): Promise<
  { ok: true; value: T } | { ok: false; reason: "timeout" | "error" }
> {
  const remaining = deadlineAt - Date.now();
  if (remaining <= 0) return { ok: false, reason: "timeout" };
  return new Promise((resolve) => {
    let settled = false;
    const finish = (
      result:
        { ok: true; value: T } | { ok: false; reason: "timeout" | "error" },
    ): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(
      () => finish({ ok: false, reason: "timeout" }),
      remaining,
    );
    timer.unref?.();
    promise.then(
      (value) => finish({ ok: true, value }),
      () => finish({ ok: false, reason: "error" }),
    );
  });
}

export interface DaemonServer {
  server: http.Server;
  authority: Authority;
  url: string;
  host: string;
  port: number;
  stop: () => Promise<void>;
}

export interface CreateDaemonOptions {
  host?: string; // loopback only: 127.0.0.1 | ::1 | localhost
  port?: number; // 0 => OS-assigned loopback port
  allowedOrigins?: string[];
  maxRequestBodyBytes?: number;
  maxResponseBytes?: number;
  requestTimeoutMs?: number;
  shutdownGraceMs?: number;
  csrfTtlMs?: number;
  maxCsrfTokens?: number;
}

interface NormalizedOptions {
  host: string;
  port: number;
  allowedOrigins: Set<string>;
  maxRequestBodyBytes: number;
  maxResponseBytes: number;
  requestTimeoutMs: number;
  shutdownGraceMs: number;
  csrfTtlMs: number;
  maxCsrfTokens: number;
}

interface RequestRuntime {
  authority: Authority;
  tableFor: () => Promise<ReturnType<typeof loadCredentialTable>>;
  listenerPort: number;
  allowedOrigins: ReadonlySet<string>;
  maxRequestBodyBytes: number;
  maxResponseBytes: number;
  requestTimeoutMs: number;
  csrf: CsrfStore;
  activeDispatches: number;
  stopping: boolean;
}

function boundedInteger(
  value: number,
  minimum: number,
  maximum: number,
): number | null {
  return Number.isSafeInteger(value) && value >= minimum && value <= maximum
    ? value
    : null;
}

function normalizeOptions(opts: CreateDaemonOptions): NormalizedOptions {
  const host = opts.host ?? "127.0.0.1";
  const port = boundedInteger(opts.port ?? 0, 0, 65535);
  const maxRequestBodyBytes = boundedInteger(
    opts.maxRequestBodyBytes ?? DEFAULT_MAX_BODY_BYTES,
    1,
    MAX_CONFIGURED_BYTES,
  );
  const maxResponseBytes = boundedInteger(
    opts.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES,
    MIN_RESPONSE_BYTES,
    MAX_CONFIGURED_BYTES,
  );
  const requestTimeoutMs = boundedInteger(
    opts.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
    10,
    MAX_TIMEOUT_MS,
  );
  const shutdownGraceMs = boundedInteger(
    opts.shutdownGraceMs ?? DEFAULT_SHUTDOWN_GRACE_MS,
    10,
    30_000,
  );
  const csrfTtlMs = boundedInteger(
    opts.csrfTtlMs ?? DEFAULT_CSRF_TTL_MS,
    100,
    3_600_000,
  );
  const maxCsrfTokens = boundedInteger(
    opts.maxCsrfTokens ?? DEFAULT_MAX_CSRF_TOKENS,
    1,
    4096,
  );
  if (
    !isLoopbackHost(host) ||
    port === null ||
    maxRequestBodyBytes === null ||
    maxResponseBytes === null ||
    requestTimeoutMs === null ||
    shutdownGraceMs === null ||
    csrfTtlMs === null ||
    maxCsrfTokens === null
  )
    throw new Error("daemon configuration is invalid");

  const origins = opts.allowedOrigins ?? [];
  if (!Array.isArray(origins) || origins.length > 32)
    throw new Error("daemon configuration is invalid");
  const allowedOrigins = new Set<string>();
  for (const candidate of origins) {
    const origin =
      typeof candidate === "string" ? parseLocalOrigin(candidate) : null;
    if (origin === null) throw new Error("daemon configuration is invalid");
    allowedOrigins.add(origin);
  }
  return {
    host,
    port,
    allowedOrigins,
    maxRequestBodyBytes,
    maxResponseBytes,
    requestTimeoutMs,
    shutdownGraceMs,
    csrfTtlMs,
    maxCsrfTokens,
  };
}

async function markCleanShutdown(authority: Authority): Promise<void> {
  try {
    authority.manifest.lastCleanShutdown = new Date().toISOString();
    const { atomicWrite } = await import("@memori/vault");
    const { existsSync } = await import("node:fs");
    const { join } = await import("node:path");
    const manifestPath = join(authority.root, "manifest.json");
    if (existsSync(manifestPath))
      await atomicWrite(
        manifestPath,
        JSON.stringify(authority.manifest, null, 2),
      );
  } catch {
    // The port is already released; the marker is explicitly best effort.
  }
}

async function markCleanShutdownWithin(
  authority: Authority,
  timeoutMs: number,
): Promise<void> {
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    void markCleanShutdown(authority).then(finish, finish);
  });
}

export async function createDaemonServer(
  authority: Authority,
  opts: CreateDaemonOptions = {},
): Promise<DaemonServer> {
  const config = normalizeOptions(opts);
  const server = http.createServer();
  const sockets = new Set<net.Socket>();
  const runtime: RequestRuntime = {
    authority,
    tableFor: async () => authority.loadCredentials(),
    listenerPort: 0,
    allowedOrigins: config.allowedOrigins,
    maxRequestBodyBytes: config.maxRequestBodyBytes,
    maxResponseBytes: config.maxResponseBytes,
    requestTimeoutMs: config.requestTimeoutMs,
    csrf: new CsrfStore(config.maxCsrfTokens, config.csrfTtlMs),
    activeDispatches: 0,
    stopping: false,
  };

  server.requestTimeout = 0;
  server.headersTimeout = config.requestTimeoutMs;
  server.timeout = 0;
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  server.on("clientError", (_error, socket) => {
    if (socket.writable)
      socket.end(
        "HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
      );
  });

  server.on("request", (req, res) => {
    handleRequest(runtime, res, req).catch(() => {
      try {
        if (!res.headersSent)
          writeBytes(res, 500, FIXED_INTERNAL_BODY, {
            maxBytes: config.maxResponseBytes,
          });
        else req.socket.destroy();
      } catch {
        req.socket.destroy();
      }
    });
  });

  const port = await new Promise<number>((resolve, reject) => {
    const failed = (): void => reject(new Error("daemon listener failed"));
    server.once("error", failed);
    server.listen(config.port, config.host, () => {
      server.off("error", failed);
      const addr = server.address();
      resolve(typeof addr === "object" && addr !== null ? addr.port : 0);
    });
  });
  runtime.listenerPort = port;
  const urlHost = config.host === "::1" ? "[::1]" : config.host;
  const url = `http://${urlHost}:${port}`;
  let stopPromise: Promise<void> | undefined;
  const stop = (): Promise<void> => {
    if (stopPromise !== undefined) return stopPromise;
    runtime.stopping = true;
    stopPromise = (async () => {
      const closed = new Promise<void>((resolve) => {
        if (!server.listening) return resolve();
        server.close(() => resolve());
      });
      server.closeIdleConnections();
      const force = setTimeout(() => {
        for (const socket of sockets) socket.destroy();
        server.closeAllConnections();
      }, config.shutdownGraceMs);
      force.unref?.();
      await closed;
      clearTimeout(force);
      if (runtime.activeDispatches === 0)
        await markCleanShutdownWithin(authority, config.shutdownGraceMs);
    })();
    return stopPromise;
  };
  return {
    server,
    authority,
    url,
    host: config.host,
    port,
    stop,
  };
}

function authorityFailure(error: unknown): { status: number; code: string } {
  if (!(error instanceof AuthorityError))
    return { status: 500, code: "internal" };
  switch (error.code) {
    case "invalid_request":
      return { status: 400, code: "invalid_request" };
    case "owner_required":
      return { status: 403, code: "owner_required" };
    case "not_found":
      return { status: 404, code: "not_found" };
    case "request_timeout":
      return { status: 408, code: "request_timeout" };
    case "conflict":
      return { status: 409, code: "conflict" };
    case "propose_only_violation":
      return { status: 409, code: "propose_only_violation" };
    case "upstream_timeout":
      return { status: 504, code: "upstream_timeout" };
    default:
      return { status: 500, code: "internal" };
  }
}

function ownerRoute(pathname: string): boolean {
  return (
    pathname === "/status" ||
    pathname === "/v1/receipts" ||
    pathname === "/v1/verify" ||
    pathname === "/v1/rebuild" ||
    pathname === "/v1/admin/policy" ||
    pathname === "/v1/admin/record" ||
    pathname === "/v1/admin/handoff" ||
    pathname === "/v1/admin/delete"
  );
}

function sendPreflight(res: http.ServerResponse, origin: string): void {
  res.sendDate = false;
  res.writeHead(204, {
    ...corsHeaders(origin),
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "authorization, content-type, x-csrf-token",
    "access-control-max-age": "300",
    "content-length": "0",
    "x-content-type-options": "nosniff",
  });
  res.end();
}

function validPreflight(req: http.IncomingMessage): boolean {
  const method = req.headers["access-control-request-method"];
  if (method !== "GET" && method !== "POST") return false;
  const rawHeaders = req.headers["access-control-request-headers"];
  if (rawHeaders === undefined) return true;
  if (Array.isArray(rawHeaders)) return false;
  const allowed = new Set(["authorization", "content-type", "x-csrf-token"]);
  return rawHeaders.split(",").every((header) => {
    const normalized = header.trim().toLowerCase();
    return normalized !== "" && allowed.has(normalized);
  });
}

async function handleRequest(
  runtime: RequestRuntime,
  res: http.ServerResponse,
  req: http.IncomingMessage,
): Promise<void> {
  const deadlineAt = Date.now() + runtime.requestTimeoutMs;
  let responseConfig: ResponseConfig = { maxBytes: runtime.maxResponseBytes };
  if (runtime.stopping)
    return failAndClose(req, res, 500, "internal", responseConfig);

  if (!hasValidHost(req, runtime.listenerPort))
    return failAndClose(req, res, 403, "loopback_only", responseConfig);

  const originResult = configuredOrigin(req, runtime.allowedOrigins);
  if (!originResult.ok)
    return failAndClose(req, res, 403, "csrf_rejected", responseConfig);
  const origin = originResult.origin;
  responseConfig =
    origin === undefined
      ? responseConfig
      : { maxBytes: runtime.maxResponseBytes, origin };

  const target = parseRequestTarget(req.url);
  if (target === null)
    return failAndClose(req, res, 400, "invalid_request", responseConfig);
  const pathname = target.pathname;
  const method = req.method ?? "GET";
  const declared = contentLength(req);

  if (method === "OPTIONS") {
    if (
      declared === "malformed" ||
      (typeof declared === "number" && declared > 0) ||
      req.headers["transfer-encoding"] !== undefined
    )
      return failAndClose(req, res, 400, "invalid_request", responseConfig);
    if (origin === undefined || !validPreflight(req))
      return fail(res, 403, "csrf_rejected", responseConfig);
    return sendPreflight(res, origin);
  }

  if (
    !MUTATING.has(method) &&
    (declared === "malformed" ||
      (typeof declared === "number" && declared > 0) ||
      req.headers["transfer-encoding"] !== undefined)
  )
    return failAndClose(req, res, 400, "invalid_request", responseConfig);

  let body: unknown;
  if (MUTATING.has(method)) {
    const read = await readBody(req, runtime.maxRequestBodyBytes, deadlineAt);
    if (!read.ok) {
      if (read.reason === "too_large")
        return failAndClose(req, res, 413, "payload_too_large", responseConfig);
      if (read.reason === "timeout")
        return failAndClose(req, res, 408, "request_timeout", responseConfig);
      return failAndClose(req, res, 400, "malformed_json", responseConfig);
    }
    body = read.value;
  }

  if (method === "GET" && pathname === "/health") {
    runtime.activeDispatches++;
    try {
      const status: DaemonStatus = runtime.authority.status();
      const health: Health = {
        ok: true,
        provider: status.provider.id,
        vaultState: status.vault.available ? "available" : "unavailable",
        version: "0.0.0",
        loopback: true,
      };
      return send(res, 200, health, responseConfig);
    } catch {
      return fail(res, 500, "internal", responseConfig);
    } finally {
      runtime.activeDispatches--;
    }
  }

  const tableResult = await beforeDeadline(runtime.tableFor(), deadlineAt);
  if (!tableResult.ok) {
    return tableResult.reason === "timeout"
      ? fail(res, 408, "request_timeout", responseConfig)
      : fail(res, 500, "internal", responseConfig);
  }
  const authValues = rawHeaderValues(req, "authorization");
  const token =
    authValues.length === 1 ? bearerToken(authValues[0]) : undefined;
  const caller: Caller | null = tableResult.value.resolve(token);
  if (caller === null) return fail(res, 401, "unauthenticated", responseConfig);

  if (method === "GET" && pathname === "/v1/csrf") {
    if (origin === undefined || caller.role !== "owner")
      return fail(res, 403, "owner_required", responseConfig);
    if (Date.now() >= deadlineAt)
      return fail(res, 408, "request_timeout", responseConfig);
    const csrfToken = runtime.csrf.issue();
    return send(res, 200, { csrfToken }, responseConfig, {
      "set-cookie": `${CSRF_COOKIE}=${csrfToken}; Path=/; SameSite=Strict`,
    });
  }

  if (MUTATING.has(method) && origin !== undefined) {
    if (caller.role !== "owner")
      return fail(res, 403, "owner_required", responseConfig);
    if (!runtime.csrf.consume(csrfCookie(req), csrfHeader(req)))
      return fail(res, 403, "csrf_rejected", responseConfig);
  }

  if (ownerRoute(pathname) && caller.role !== "owner")
    return fail(res, 403, "owner_required", responseConfig);
  if (Date.now() >= deadlineAt)
    return fail(res, 408, "request_timeout", responseConfig);

  runtime.activeDispatches++;
  try {
    if (pathname === "/status" && method === "GET")
      return send(res, 200, runtime.authority.status(), responseConfig);
    if (pathname === "/v1/receipts" && method === "GET")
      return send(res, 200, await runtime.authority.receipts(), responseConfig);
    if (pathname === "/v1/verify" && method === "POST") {
      if (!emptyBody.safeParse(body).success)
        return fail(res, 400, "invalid_request", responseConfig);
      return send(res, 200, await runtime.authority.verify(), responseConfig);
    }
    if (pathname === "/v1/rebuild" && method === "POST") {
      if (!emptyBody.safeParse(body).success)
        return fail(res, 400, "invalid_request", responseConfig);
      return send(res, 200, await runtime.authority.rebuild(), responseConfig);
    }

    if (pathname === "/v1/search" && method === "POST") {
      const parsed = searchBody.safeParse(body);
      if (!parsed.success)
        return fail(res, 400, "invalid_request", responseConfig);
      const out: SearchResult = await runtime.authority.search(
        caller,
        parsed.data,
      );
      return send(res, 200, out, responseConfig);
    }
    if (pathname === "/v1/preview" && method === "POST") {
      const parsed = previewBody.safeParse(body);
      if (!parsed.success)
        return fail(res, 400, "invalid_request", responseConfig);
      const out: ContextPreviewResult = await runtime.authority.preview(
        caller,
        parsed.data,
      );
      return send(res, 200, out, responseConfig);
    }
    if (pathname === "/v1/handoff/read" && method === "POST") {
      const parsed = handoffReadBody.safeParse(body);
      if (!parsed.success)
        return fail(res, 400, "invalid_request", responseConfig);
      const out: HandoffResult = await runtime.authority.readHandoff(
        caller,
        parsed.data,
      );
      return send(res, 200, out, responseConfig);
    }
    if (pathname === "/v1/propose" && method === "POST") {
      const parsed = proposeBody.safeParse(body);
      if (!parsed.success)
        return fail(res, 400, "invalid_request", responseConfig);
      const out: ProposalResult = await runtime.authority.propose(
        caller,
        parsed.data,
      );
      return send(res, 200, out, responseConfig);
    }
    if (pathname === "/v1/admin/policy" && method === "POST") {
      const parsed = createPolicyBody.safeParse(body);
      if (!parsed.success)
        return fail(res, 400, "invalid_request", responseConfig);
      const created = await runtime.authority.createPolicy(parsed.data);
      return send(
        res,
        201,
        {
          assistantId: created.assistantId,
          tokenPath: created.tokenPath,
        },
        responseConfig,
      );
    }
    if (pathname === "/v1/admin/record" && method === "POST") {
      const parsed = createRecordBody.safeParse(body);
      if (!parsed.success)
        return fail(res, 400, "invalid_request", responseConfig);
      const { contentHash: _untrustedHash, ...recordFields } = parsed.data;
      void _untrustedHash;
      const record: MemoryRecordV1 = {
        ...recordFields,
        schemaVersion: 1,
        // The owner-supplied hash is never authoritative. Authority performs
        // strict validation with this valid placeholder, then recomputes the
        // canonical complete-record hash before any persistence mutation.
        contentHash: "0".repeat(64),
      };
      return send(
        res,
        201,
        await runtime.authority.createDurableRecord(record),
        responseConfig,
      );
    }
    if (pathname === "/v1/admin/handoff" && method === "POST") {
      const parsed = handoffBody.safeParse(body);
      if (!parsed.success)
        return fail(res, 400, "invalid_request", responseConfig);
      const handoff: Omit<HandoffCapsuleV1, "contentHash"> = parsed.data;
      return send(
        res,
        201,
        await runtime.authority.createHandoff(handoff),
        responseConfig,
      );
    }
    if (pathname === "/v1/admin/delete" && method === "POST") {
      const parsed = deleteBody.safeParse(body);
      if (!parsed.success)
        return fail(res, 400, "invalid_request", responseConfig);
      await runtime.authority.deleteMemory(
        parsed.data.memoryId,
        parsed.data.reason,
      );
      return send(
        res,
        200,
        { ok: true, memoryId: parsed.data.memoryId },
        responseConfig,
      );
    }
    return fail(res, 404, "not_found", responseConfig);
  } catch (error) {
    const mapped = authorityFailure(error);
    return fail(res, mapped.status, mapped.code, responseConfig);
  } finally {
    runtime.activeDispatches--;
  }
}
