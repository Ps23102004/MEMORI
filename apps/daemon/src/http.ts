import * as http from "node:http";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import type * as net from "node:net";
import { TextDecoder } from "node:util";
import { z } from "zod";
import { type Authority, AuthorityError } from "./authority.ts";
import { type Caller, loadCredentialTable } from "./auth.ts";
import type { OwnerMemoryRerankRequest } from "./owner-memory-rerank.ts";
import type {
  OwnerAssistantKnowledgeSimulationRequest,
  OwnerAssistantContextPreviewRequest,
  OwnerAssistantProfileCreateRequest,
  OwnerAssistantProfileMutationRequest,
} from "@memori/schema";
import {
  CONNECTION_TEST_MAX_TIMEOUT_MS,
  CONNECTION_TEST_MIN_TIMEOUT_MS,
} from "./assistant-connection.ts";
import {
  type AccessResult,
  type ContextPreviewResult,
  type HandoffResult,
  type ProposalResult,
  type SearchResult,
  type DaemonStatus,
  type VerifyReport,
  type Health,
  type LocalBrain,
} from "./response.ts";
import type {
  MemoryRecordV1,
  HandoffCapsuleV1,
  OwnerMemoryCreateRequest,
  OwnerMemoryMutationRequest,
  OwnerMemoryHistoryRequest,
  OwnerHandoffListRequest,
  OwnerHandoffHistoryRequest,
  OwnerHandoffCreateRequest,
  OwnerHandoffMutateRequest,
} from "@memori/schema";
import {
  validateOwnerHandoffListRequest,
  validateOwnerHandoffHistoryRequest,
  validateOwnerHandoffCreateRequest,
  validateOwnerHandoffMutateRequest,
  validateOwnerHandoffMutationResult,
  validateOwnerHandoffMutationStatusResult,
  validateOwnerHandoffApprovalPreviewResult,
  MAX_OWNER_HANDOFF_APPROVAL_PREVIEW_BYTES,
  type OwnerHandoffApprovalPreviewResult,
} from "@memori/schema";
import {
  MAX_PUBLIC_PORTABLE_SUMMARY_BYTES,
  PortableTransactionError,
  toPortablePlanSummary,
} from "./portable-transaction.ts";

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
const digestSchema = z.string().regex(/^[0-9a-f]{64}$/);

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

function isPortableFilename(value: string): boolean {
  if (
    value.length === 0 ||
    Buffer.byteLength(value, "utf8") > 255 ||
    value.includes("/") ||
    value.includes("\\") ||
    /[:<>"|?*\u0000-\u001f\u007f]/.test(value) ||
    hasUnpairedSurrogate(value) ||
    !value.endsWith(".mem")
  )
    return false;
  const stem = value.slice(0, -4);
  const deviceStem = stem.split(".")[0]?.toLowerCase() ?? "";
  return (
    stem.length > 0 &&
    !/[. ]$/.test(stem) &&
    !["con", "prn", "aux", "nul", "clock$"].includes(deviceStem) &&
    !/^(?:com|lpt)[1-9]$/.test(deviceStem)
  );
}

const portableFilenameSchema = z.string().refine(isPortableFilename);
const portableFileBody = z
  .object({ filename: portableFilenameSchema })
  .strict();
const portableCommitBody = z
  .object({
    filename: portableFilenameSchema,
    planHash: digestSchema,
    sourceHash: digestSchema,
    destinationHash: digestSchema,
    secretReviewApproved: z.literal(true),
  })
  .strict();
const portableStatusBody = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("import"), planHash: digestSchema }).strict(),
  z
    .object({
      operation: z.literal("export"),
      filename: portableFilenameSchema,
      planHash: digestSchema,
      outputHash: digestSchema,
    })
    .strict(),
]);

function isBackupFilename(value: string): boolean {
  if (
    value.length === 0 ||
    Buffer.byteLength(value, "utf8") > 255 ||
    value.includes("/") ||
    value.includes("\\") ||
    /[:<>"|?*\u0000-\u001f\u007f]/.test(value) ||
    hasUnpairedSurrogate(value) ||
    !value.endsWith(".mbak")
  )
    return false;
  const stem = value.slice(0, -5);
  const deviceStem = stem.split(".")[0]?.toLowerCase() ?? "";
  return (
    stem.length > 0 &&
    !/[. ]$/.test(stem) &&
    !["con", "prn", "aux", "nul", "clock$"].includes(deviceStem) &&
    !/^(?:com|lpt)[1-9]$/.test(deviceStem)
  );
}

function isRestoreDestinationName(value: string): boolean {
  if (
    value.length === 0 ||
    Buffer.byteLength(value, "utf8") > 255 ||
    value.includes("/") ||
    value.includes("\\") ||
    value === "." ||
    value === ".." ||
    /[:<>"|?*\u0000-\u001f\u007f]/.test(value) ||
    hasUnpairedSurrogate(value) ||
    /[. ]$/.test(value)
  )
    return false;
  const deviceStem = value.split(".")[0]?.toLowerCase() ?? "";
  return (
    !["con", "prn", "aux", "nul", "clock$"].includes(deviceStem) &&
    !/^(?:com|lpt)[1-9]$/.test(deviceStem)
  );
}

const backupFilenameSchema = z.string().refine(isBackupFilename);
const restoreDestinationNameSchema = z
  .string()
  .refine(isRestoreDestinationName);
const backupFileBody = z.object({ filename: backupFilenameSchema }).strict();
const backupRestorePreviewBody = z
  .object({
    filename: backupFilenameSchema,
    destinationName: restoreDestinationNameSchema,
  })
  .strict();
const backupRestoreCommitBody = z
  .object({
    filename: backupFilenameSchema,
    destinationName: restoreDestinationNameSchema,
    planHash: digestSchema,
    backupHash: digestSchema,
    destinationHash: digestSchema,
    plaintextReviewApproved: z.literal(true),
  })
  .strict();
const backupRestoreRecoveryBody = z
  .object({
    destinationName: restoreDestinationNameSchema,
    planHash: digestSchema,
    backupHash: digestSchema,
  })
  .strict();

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
const CSRF_COOKIE_PREFIX = "memoriCsrf_";

interface CsrfEntry {
  tokenDigest: Buffer;
  credentialDigest: Buffer;
  origin: string;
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

  issue(origin: string, credential: string): string {
    const now = Date.now();
    this.removeExpired(now);
    while (this.entries.length >= this.maxEntries) this.entries.shift();
    const token = crypto.randomBytes(32).toString("hex");
    this.entries.push({
      tokenDigest: crypto.createHash("sha256").update(token, "ascii").digest(),
      credentialDigest: crypto
        .createHash("sha256")
        .update(credential, "ascii")
        .digest(),
      origin,
      expiresAt: now + this.ttlMs,
    });
    return token;
  }

  consume(
    cookieToken: string | undefined,
    headerToken: string | undefined,
    origin: string,
    credential: string,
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
    const tokenDigest = crypto
      .createHash("sha256")
      .update(headerToken, "ascii")
      .digest();
    const credentialDigest = crypto
      .createHash("sha256")
      .update(credential, "ascii")
      .digest();
    let matched: CsrfEntry | undefined;
    for (let index = 0; index < this.entries.length; index++) {
      const entry = this.entries[index]!;
      const tokenEqual = crypto.timingSafeEqual(tokenDigest, entry.tokenDigest);
      const credentialEqual = crypto.timingSafeEqual(
        credentialDigest,
        entry.credentialDigest,
      );
      if (
        tokenEqual &&
        credentialEqual &&
        entry.origin === origin &&
        entry.expiresAt > now &&
        matched === undefined
      )
        matched = entry;
    }
    this.removeExpired(now);
    if (matched === undefined) return false;
    const matchedIndex = this.entries.indexOf(matched);
    if (matchedIndex < 0) return false;
    this.entries.splice(matchedIndex, 1);
    return true;
  }

  private removeExpired(now: number): void {
    for (let index = this.entries.length - 1; index >= 0; index--) {
      if (this.entries[index]!.expiresAt <= now) this.entries.splice(index, 1);
    }
  }
}

function csrfCookie(
  req: http.IncomingMessage,
  cookieName: string,
): string | undefined {
  const matches = rawHeaderValues(req, "cookie")
    .flatMap((raw) => raw.split(";"))
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${cookieName}=`));
  return matches.length === 1
    ? matches[0]!.slice(cookieName.length + 1)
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

const decisionBody = z
  .object({
    decision: z.enum(["approve", "edit_and_approve", "reject", "merge"]),
    decisionNote: z.string().min(1).max(4000).optional(),
    editedCandidate: z
      .object({
        canonicalText: z.string().min(1).max(32000),
        title: z.string().max(512).optional(),
        type: typeEnum.optional(),
        scope: scopeSchema.optional(),
        sensitivity: sensitivityEnum.optional(),
        tags: z.array(z.string().min(1).max(256)).max(128).optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine(
    (value) =>
      (value.decision === "edit_and_approve") ===
      (value.editedCandidate !== undefined),
    { message: "editedCandidate is required exactly for edit_and_approve" },
  );

const memorySearchScopeSchema = z
  .object({
    kind: z.enum([
      "global",
      "workspace",
      "project",
      "person",
      "organization",
      "topic",
    ]),
    id: resourceIdSchema.optional(),
  })
  .strict()
  .refine((value) => (value.kind === "global") === (value.id === undefined), {
    message: "global scope filters carry no id",
  });

const memorySearchBody = z
  .object({
    query: z.string().min(1).max(8000).optional(),
    type: typeEnum.optional(),
    status: statusEnum.optional(),
    sensitivity: sensitivityEnum.optional(),
    scope: memorySearchScopeSchema.optional(),
    tag: z.string().min(1).max(128).optional(),
    limit: z.number().int().min(1).max(128).optional(),
    cursor: resourceIdSchema.optional(),
  })
  .strict();

const memoryRerankBody = z
  .object({
    query: z.string().min(1).max(2048),
    candidateIds: z
      .array(resourceIdSchema)
      .min(1)
      .max(32)
      .refine((ids) => new Set(ids).size === ids.length)
      .optional(),
    model: z.enum(["gemma4:e4b-mlx", "gemma4:e2b-mlx"]).optional(),
  })
  .strict();

const memoryCreateSharingSchema = z
  .object({
    defaultDecision: z.enum(["deny", "allow"]),
    allowedAssistantIds: z.array(resourceIdSchema).max(1024),
    deniedAssistantIds: z.array(resourceIdSchema).max(1024),
    allowedPurposes: z.array(z.string().min(1).max(256)).max(1024),
    deniedPurposes: z.array(z.string().min(1).max(256)).max(1024),
    allowedProjectIds: z.array(resourceIdSchema).max(1024),
  })
  .strict();

const memoryCreateValiditySchema = z
  .object({
    validFrom: z.string().optional(),
    validTo: z.string().optional(),
    expiresAt: z.string().optional(),
    lastReviewedAt: z.string().optional(),
    reviewAfter: z.string().optional(),
  })
  .strict();

const memoryCreateBody = z
  .object({
    mutationId: resourceIdSchema,
    title: z.string().min(1).max(512),
    canonicalText: z.string().min(1).max(32000),
    type: typeEnum,
    scope: scopeSchema.optional(),
    tags: z.array(z.string().min(1).max(128)).max(128).optional(),
    sensitivity: sensitivityEnum.optional(),
    sensitivityReasons: z.array(z.string().min(1).max(512)).max(64).optional(),
    importance: z.number().min(0).max(1).optional(),
    confidence: z.number().min(0).max(1).optional(),
    validity: memoryCreateValiditySchema.optional(),
    sharing: memoryCreateSharingSchema.optional(),
    sourceNote: z.string().min(1).max(4000).optional(),
  })
  .strict();

const memoryUpdatePatchSchema = z
  .object({
    title: z.string().min(1).max(512).optional(),
    canonicalText: z.string().min(1).max(32000).optional(),
    type: typeEnum.optional(),
    scope: scopeSchema.optional(),
    tags: z.array(z.string().min(1).max(128)).max(128).optional(),
    sensitivity: sensitivityEnum.optional(),
    sensitivityReasons: z.array(z.string().min(1).max(512)).max(64).optional(),
    importance: z.number().min(0).max(1).optional(),
    confidence: z.number().min(0).max(1).optional(),
    validity: memoryCreateValiditySchema.optional(),
    sharing: memoryCreateSharingSchema.optional(),
  })
  .strict();

const memoryMutationBody = z.discriminatedUnion("operation", [
  z
    .object({
      operation: z.literal("update"),
      mutationId: resourceIdSchema,
      expectedVersion: z.number().int().positive(),
      patch: memoryUpdatePatchSchema,
      editNote: z.string().min(1).max(4000).optional(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("supersede"),
      mutationId: resourceIdSchema,
      expectedVersion: z.number().int().positive(),
      replacement: z
        .object({
          title: z.string().min(1).max(512),
          canonicalText: z.string().min(1).max(32000),
          type: typeEnum,
          scope: scopeSchema.optional(),
          tags: z.array(z.string().min(1).max(128)).max(128).optional(),
          sensitivity: sensitivityEnum.optional(),
          sensitivityReasons: z
            .array(z.string().min(1).max(512))
            .max(64)
            .optional(),
          importance: z.number().min(0).max(1).optional(),
          confidence: z.number().min(0).max(1).optional(),
          validity: memoryCreateValiditySchema.optional(),
          sharing: memoryCreateSharingSchema.optional(),
        })
        .strict(),
      supersedeNote: z.string().min(1).max(4000).optional(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("expire"),
      mutationId: resourceIdSchema,
      expectedVersion: z.number().int().positive(),
      expiresAt: z.string().optional(),
      expireNote: z.string().min(1).max(4000).optional(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("delete"),
      mutationId: resourceIdSchema,
      expectedVersion: z.number().int().positive().optional(),
      reason: z.string().min(1).max(8000),
    })
    .strict(),
]);

const assistantPolicyScopeSchema = z
  .object({
    kind: z.enum([
      "global",
      "workspace",
      "project",
      "person",
      "organization",
      "topic",
    ]),
    id: resourceIdSchema.optional(),
  })
  .strict();

const assistantCreateBody = z
  .object({
    mutationId: resourceIdSchema,
    assistantId: resourceIdSchema,
    displayName: z.string().min(1).max(256),
    enabled: z.boolean().optional(),
    sensitivityCeiling: sensitivityEnum.optional(),
    allowedScopes: z.array(assistantPolicyScopeSchema).max(256).optional(),
    allowedProjectIds: z.array(resourceIdSchema).max(256).optional(),
    defaultProjectId: resourceIdSchema.optional(),
    allowedMemoryTypes: z.array(typeEnum).max(12).optional(),
    allowedPurposes: z.array(z.string().min(1).max(256)).max(256).optional(),
    tokenBudget: z.number().int().min(1).max(20_000).optional(),
    maxItems: z.number().int().min(1).max(1000).optional(),
    requirePreview: z.boolean().optional(),
    expiresAt: z.string().min(1).max(32).optional(),
  })
  .strict();

const assistantPatchBody = z
  .object({
    displayName: z.string().min(1).max(256).optional(),
    enabled: z.boolean().optional(),
    sensitivityCeiling: sensitivityEnum.optional(),
    allowedScopes: z.array(assistantPolicyScopeSchema).max(256).optional(),
    allowedProjectIds: z.array(resourceIdSchema).max(256).optional(),
    defaultProjectId: resourceIdSchema.nullable().optional(),
    allowedMemoryTypes: z.array(typeEnum).max(12).optional(),
    allowedPurposes: z.array(z.string().min(1).max(256)).max(256).optional(),
    tokenBudget: z.number().int().min(1).max(20_000).optional(),
    maxItems: z.number().int().min(1).max(1000).optional(),
    requirePreview: z.boolean().optional(),
    expiresAt: z.string().min(1).max(32).nullable().optional(),
  })
  .strict();

const assistantMutationBody = z.discriminatedUnion("operation", [
  z
    .object({
      operation: z.literal("update"),
      mutationId: resourceIdSchema,
      expectedPolicyVersion: z.number().int().positive(),
      patch: assistantPatchBody,
    })
    .strict(),
  z
    .object({
      operation: z.literal("enable"),
      mutationId: resourceIdSchema,
      expectedPolicyVersion: z.number().int().positive(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("disable"),
      mutationId: resourceIdSchema,
      expectedPolicyVersion: z.number().int().positive(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("set_expiry"),
      mutationId: resourceIdSchema,
      expectedPolicyVersion: z.number().int().positive(),
      expiresAt: z.string().min(1).max(32).nullable(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("rotate_credential"),
      mutationId: resourceIdSchema,
      expectedPolicyVersion: z.number().int().positive(),
    })
    .strict(),
]);

const assistantSimulateBody = z
  .object({
    query: z.string().min(1).max(8000).optional(),
    purpose: z.string().min(1).max(256).optional(),
    projectId: resourceIdSchema.optional(),
    tokenBudget: z.number().int().min(1).max(20_000).optional(),
    includeActiveHandoff: z.boolean().optional(),
  })
  .strict();

function parseHistoryQuery(
  searchParams: URLSearchParams,
): { ok: true; value: OwnerMemoryHistoryRequest } | { ok: false } {
  const result: OwnerMemoryHistoryRequest = {};
  for (const [key] of searchParams.entries()) {
    if (key !== "limit" && key !== "cursor") return { ok: false };
  }
  const limitStr = searchParams.get("limit");
  if (limitStr !== null) {
    if (!/^[1-9][0-9]*$/.test(limitStr)) return { ok: false };
    const limit = Number.parseInt(limitStr, 10);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
      return { ok: false };
    result.limit = limit;
  }
  const cursorStr = searchParams.get("cursor");
  if (cursorStr !== null) {
    if (!/^[1-9][0-9]*$/.test(cursorStr)) return { ok: false };
    const cursor = Number.parseInt(cursorStr, 10);
    if (!Number.isSafeInteger(cursor) || cursor < 1) return { ok: false };
    result.cursor = cursor;
  }
  return { ok: true, value: result };
}

const OWNER_HANDOFF_QUERY_STATUSES = [
  "draft",
  "approved",
  "consumed",
  "superseded",
  "expired",
] as const;
const OWNER_HANDOFF_CURSOR_PARAM = /^[\x21-\x7e]{1,512}$/;

function handoffQueryStatus(
  value: string,
): (typeof OWNER_HANDOFF_QUERY_STATUSES)[number] | undefined {
  for (const status of OWNER_HANDOFF_QUERY_STATUSES)
    if (status === value) return status;
  return;
}

/** Canonical positive decimal value; no sign, prefix, or leading zero. */
function canonicalPositiveParam(value: string): number | undefined {
  if (!/^[1-9][0-9]*$/.test(value)) return;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

function parseHandoffListQuery(
  searchParams: URLSearchParams,
): { ok: true; value: OwnerHandoffListRequest } | { ok: false } {
  const result: OwnerHandoffListRequest = {};
  for (const [key, value] of searchParams.entries()) {
    if (Object.hasOwn(result, key)) return { ok: false };
    if (key === "query") {
      if (
        value.length === 0 ||
        value.includes("\0") ||
        Buffer.byteLength(value, "utf8") > 256
      )
        return { ok: false };
      result.query = value;
    } else if (key === "status") {
      const status = handoffQueryStatus(value);
      if (status === undefined) return { ok: false };
      result.status = status;
    } else if (key === "projectId") {
      if (!isSafeResourceId(value)) return { ok: false };
      result.projectId = value;
    } else if (key === "limit") {
      const limit = canonicalPositiveParam(value);
      if (limit === undefined || limit > 100) return { ok: false };
      result.limit = limit;
    } else if (key === "cursor") {
      if (!OWNER_HANDOFF_CURSOR_PARAM.test(value)) return { ok: false };
      result.cursor = value;
    } else {
      return { ok: false };
    }
  }
  try {
    validateOwnerHandoffListRequest(result);
  } catch {
    return { ok: false };
  }
  return { ok: true, value: result };
}

function parseHandoffHistoryQuery(
  searchParams: URLSearchParams,
): { ok: true; value: OwnerHandoffHistoryRequest } | { ok: false } {
  const result: OwnerHandoffHistoryRequest = {};
  for (const [key, value] of searchParams.entries()) {
    if (Object.hasOwn(result, key)) return { ok: false };
    if (key === "limit") {
      const limit = canonicalPositiveParam(value);
      if (limit === undefined || limit > 100) return { ok: false };
      result.limit = limit;
    } else if (key === "cursor") {
      if (!OWNER_HANDOFF_CURSOR_PARAM.test(value)) return { ok: false };
      result.cursor = value;
    } else {
      return { ok: false };
    }
  }
  try {
    validateOwnerHandoffHistoryRequest(result);
  } catch {
    return { ok: false };
  }
  return { ok: true, value: result };
}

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
    "cache-control": "no-store",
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
    if (parsed.hash !== "") return null;
    if (
      parsed.search !== "" &&
      parsed.pathname !== "/v1/owner/activity" &&
      parsed.pathname !== "/v1/owner/handoffs" &&
      ownerMemoryHistoryTarget(parsed.pathname) === undefined &&
      ownerHandoffHistoryTarget(parsed.pathname) === undefined
    )
      return null;
    return parsed;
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

function releaseDispatch(runtime: RequestRuntime): void {
  runtime.activeDispatches--;
  if (runtime.activeDispatches !== 0) return;
  const waiters = [...runtime.dispatchWaiters];
  runtime.dispatchWaiters.clear();
  for (const resolve of waiters) resolve();
}

function waitForDispatches(
  runtime: RequestRuntime,
  deadlineAt: number,
): Promise<void> {
  if (runtime.activeDispatches === 0 || Date.now() >= deadlineAt)
    return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      runtime.dispatchWaiters.delete(finish);
      resolve();
    };
    const timer = setTimeout(finish, Math.max(0, deadlineAt - Date.now()));
    timer.unref?.();
    runtime.dispatchWaiters.add(finish);
    if (runtime.activeDispatches === 0) finish();
  });
}

async function outcomeSensitiveDispatch<T>(
  runtime: RequestRuntime,
  deadlineAt: number,
  operation: () => Promise<T>,
): Promise<{ known: true; value: T } | { known: false }> {
  runtime.activeDispatches++;
  const tracked = Promise.resolve()
    .then(operation)
    .then(
      (value) => ({ settled: true as const, ok: true as const, value }),
      (error: unknown) => ({
        settled: true as const,
        ok: false as const,
        error,
      }),
    )
    .finally(() => releaseDispatch(runtime));
  const remaining = deadlineAt - Date.now();
  if (remaining <= 0) return { known: false };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<{ settled: false }>((resolve) => {
    timer = setTimeout(() => resolve({ settled: false }), remaining);
    timer.unref?.();
  });
  const result = await Promise.race([tracked, timeout]);
  if (timer !== undefined) clearTimeout(timer);
  if (!result.settled) return { known: false };
  if (!result.ok) throw result.error;
  return { known: true, value: result.value };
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
  portableInboxDirectory?: string;
  portableOutboxDirectory?: string;
  restoreParentDirectory?: string;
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
  daemonUrl: string;
  allowedOrigins: ReadonlySet<string>;
  maxRequestBodyBytes: number;
  maxResponseBytes: number;
  requestTimeoutMs: number;
  csrf: CsrfStore;
  csrfCookieName: string;
  csrfCookieMaxAgeSeconds: number;
  activeDispatches: number;
  dispatchWaiters: Set<() => void>;
  stopping: boolean;
  portableDirectories?: {
    inbox: PortableDirectoryBinding;
    outbox: PortableDirectoryBinding;
  };
  restoreParentDirectory?: RestoreParentBinding;
}

interface PortableDirectoryBinding {
  path: string;
  dev: number;
  ino: number;
}

interface RestoreParentBinding {
  path: string;
  dev: bigint;
  ino: bigint;
}

class BackupHttpError extends Error {
  readonly code: string;

  constructor(code: string) {
    super("backup request rejected");
    this.name = "BackupHttpError";
    this.code = code;
  }
}

function portableDirectoryFlags(): number {
  const noFollow = fs.constants.O_NOFOLLOW;
  const directory = fs.constants.O_DIRECTORY;
  if (
    typeof noFollow !== "number" ||
    noFollow === 0 ||
    typeof directory !== "number" ||
    directory === 0
  )
    throw new Error("secure directory descriptors are unavailable");
  return fs.constants.O_RDONLY | noFollow | directory;
}

function inspectPortableDirectory(value: string): PortableDirectoryBinding {
  const before = fs.lstatSync(value);
  if (before.isSymbolicLink() || !before.isDirectory())
    throw new Error("invalid directory");
  let descriptor: number | undefined;
  try {
    descriptor = fs.openSync(value, portableDirectoryFlags());
    const opened = fs.fstatSync(descriptor);
    const resolved = fs.realpathSync(value);
    const after = fs.lstatSync(resolved);
    const final = fs.realpathSync(value);
    const currentUid =
      typeof process.getuid === "function" ? process.getuid() : undefined;
    if (
      resolved !== value ||
      final !== resolved ||
      opened.isSymbolicLink() ||
      !opened.isDirectory() ||
      after.isSymbolicLink() ||
      !after.isDirectory() ||
      before.dev !== opened.dev ||
      before.ino !== opened.ino ||
      after.dev !== opened.dev ||
      after.ino !== opened.ino ||
      (process.platform !== "win32" &&
        ((before.mode & 0o7777) !== 0o700 ||
          (opened.mode & 0o7777) !== 0o700 ||
          (after.mode & 0o7777) !== 0o700)) ||
      (currentUid !== undefined &&
        (before.uid !== currentUid ||
          opened.uid !== currentUid ||
          after.uid !== currentUid))
    )
      throw new Error("invalid directory");
    fs.closeSync(descriptor);
    descriptor = undefined;
    return { path: resolved, dev: opened.dev, ino: opened.ino };
  } finally {
    if (descriptor !== undefined) {
      try {
        fs.closeSync(descriptor);
      } catch {
        // The caller converts every inspection failure to one fixed category.
      }
    }
  }
}

function inspectRestoreParentDirectory(value: string): RestoreParentBinding {
  const before = fs.lstatSync(value, { bigint: true });
  if (before.isSymbolicLink() || !before.isDirectory())
    throw new Error("invalid directory");
  let descriptor: number | undefined;
  try {
    descriptor = fs.openSync(value, portableDirectoryFlags());
    const opened = fs.fstatSync(descriptor, { bigint: true });
    const resolved = fs.realpathSync(value);
    const after = fs.lstatSync(resolved, { bigint: true });
    const final = fs.realpathSync(value);
    const currentUid =
      typeof process.getuid === "function"
        ? BigInt(process.getuid())
        : undefined;
    if (
      resolved !== value ||
      final !== resolved ||
      opened.isSymbolicLink() ||
      !opened.isDirectory() ||
      after.isSymbolicLink() ||
      !after.isDirectory() ||
      before.dev !== opened.dev ||
      before.ino !== opened.ino ||
      after.dev !== opened.dev ||
      after.ino !== opened.ino ||
      (process.platform !== "win32" &&
        ((before.mode & 0o7777n) !== 0o700n ||
          (opened.mode & 0o7777n) !== 0o700n ||
          (after.mode & 0o7777n) !== 0o700n)) ||
      (currentUid !== undefined &&
        (before.uid !== currentUid ||
          opened.uid !== currentUid ||
          after.uid !== currentUid))
    )
      throw new Error("invalid directory");
    fs.closeSync(descriptor);
    descriptor = undefined;
    return { path: resolved, dev: opened.dev, ino: opened.ino };
  } finally {
    if (descriptor !== undefined) {
      try {
        fs.closeSync(descriptor);
      } catch {
        // The caller converts every inspection failure to one fixed category.
      }
    }
  }
}

function relatedPath(left: string, right: string): boolean {
  const relative = path.relative(left, right);
  return (
    relative === "" ||
    (relative !== ".." && !relative.startsWith(`..${path.sep}`))
  );
}

function bindPortableDirectory(value: string): PortableDirectoryBinding {
  if (
    !path.isAbsolute(value) ||
    path.normalize(value) !== value ||
    value.length === 0 ||
    value.length > 4096 ||
    /[\u0000-\u001f\u007f]/.test(value) ||
    hasUnpairedSurrogate(value)
  )
    throw new Error("daemon configuration is invalid");
  try {
    return inspectPortableDirectory(value);
  } catch {
    throw new Error("daemon configuration is invalid");
  }
}

function bindRestoreParentDirectory(value: string): RestoreParentBinding {
  if (
    !path.isAbsolute(value) ||
    path.normalize(value) !== value ||
    value.length === 0 ||
    value.length > 4096 ||
    /[\u0000-\u001f\u007f]/.test(value) ||
    hasUnpairedSurrogate(value)
  )
    throw new Error("daemon configuration is invalid");
  try {
    return inspectRestoreParentDirectory(value);
  } catch {
    throw new Error("daemon configuration is invalid");
  }
}

function portableDirectoryBindings(
  vaultRoot: string,
  inboxValue: string | undefined,
  outboxValue: string | undefined,
): RequestRuntime["portableDirectories"] {
  if (inboxValue === undefined && outboxValue === undefined) return undefined;
  if (inboxValue === undefined || outboxValue === undefined)
    throw new Error("daemon configuration is invalid");
  const inbox = bindPortableDirectory(inboxValue);
  const outbox = bindPortableDirectory(outboxValue);
  let vault: string;
  let vaultStats: fs.Stats;
  try {
    vault = fs.realpathSync(vaultRoot);
    vaultStats = fs.lstatSync(vault);
    if (vaultStats.isSymbolicLink() || !vaultStats.isDirectory())
      throw new Error("invalid vault");
  } catch {
    throw new Error("daemon configuration is invalid");
  }
  if (
    (inbox.dev === outbox.dev && inbox.ino === outbox.ino) ||
    (inbox.dev === vaultStats.dev && inbox.ino === vaultStats.ino) ||
    (outbox.dev === vaultStats.dev && outbox.ino === vaultStats.ino) ||
    relatedPath(inbox.path, outbox.path) ||
    relatedPath(outbox.path, inbox.path) ||
    relatedPath(vault, inbox.path) ||
    relatedPath(inbox.path, vault) ||
    relatedPath(vault, outbox.path) ||
    relatedPath(outbox.path, vault)
  )
    throw new Error("daemon configuration is invalid");
  return { inbox, outbox };
}

function restoreParentBinding(
  vaultRoot: string,
  restoreParentValue: string | undefined,
  portableDirectories: RequestRuntime["portableDirectories"],
): RestoreParentBinding | undefined {
  if (restoreParentValue === undefined) return undefined;
  const restore = bindRestoreParentDirectory(restoreParentValue);
  let vault: string;
  let vaultStats: fs.BigIntStats;
  try {
    vault = fs.realpathSync(vaultRoot);
    vaultStats = fs.lstatSync(vault, { bigint: true });
    if (vaultStats.isSymbolicLink() || !vaultStats.isDirectory())
      throw new Error("invalid vault");
  } catch {
    throw new Error("daemon configuration is invalid");
  }
  if (
    (restore.dev === vaultStats.dev && restore.ino === vaultStats.ino) ||
    relatedPath(vault, restore.path) ||
    relatedPath(restore.path, vault)
  )
    throw new Error("daemon configuration is invalid");
  const portableBindings =
    portableDirectories === undefined
      ? []
      : [portableDirectories.inbox, portableDirectories.outbox];
  for (const portable of portableBindings) {
    let portableStats: fs.BigIntStats;
    try {
      portableStats = fs.lstatSync(portable.path, { bigint: true });
      if (portableStats.isSymbolicLink() || !portableStats.isDirectory())
        throw new Error("invalid portable root");
    } catch {
      throw new Error("daemon configuration is invalid");
    }
    if (
      (restore.dev === portableStats.dev &&
        restore.ino === portableStats.ino) ||
      relatedPath(restore.path, portable.path) ||
      relatedPath(portable.path, restore.path)
    )
      throw new Error("daemon configuration is invalid");
  }
  return restore;
}

function assertPortableDirectoryBinding(
  binding: PortableDirectoryBinding,
): string {
  try {
    const current = inspectPortableDirectory(binding.path);
    if (current.dev !== binding.dev || current.ino !== binding.ino)
      throw new Error("changed");
    return binding.path;
  } catch {
    throw new PortableTransactionError(
      "invalid_location",
      "portable location is invalid",
    );
  }
}

function assertRestoreParentBinding(binding: RestoreParentBinding): string {
  try {
    const current = inspectRestoreParentDirectory(binding.path);
    if (current.dev !== binding.dev || current.ino !== binding.ino)
      throw new Error("changed");
    return binding.path;
  } catch {
    throw new BackupHttpError("backup_invalid_request");
  }
}

function assertPublicBackupSummary(value: unknown): void {
  if (
    Buffer.byteLength(JSON.stringify(value), "utf8") >
    MAX_PUBLIC_PORTABLE_SUMMARY_BYTES
  )
    throw new BackupHttpError("backup_limit");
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
  const configuredPortableDirectories = portableDirectoryBindings(
    authority.root,
    opts.portableInboxDirectory,
    opts.portableOutboxDirectory,
  );
  const configuredRestoreParentDirectory = restoreParentBinding(
    authority.root,
    opts.restoreParentDirectory,
    configuredPortableDirectories,
  );
  const server = http.createServer();
  const sockets = new Set<net.Socket>();
  const runtime: RequestRuntime = {
    authority,
    tableFor: async () => authority.loadCredentials(),
    listenerPort: 0,
    daemonUrl: "",
    allowedOrigins: config.allowedOrigins,
    maxRequestBodyBytes: config.maxRequestBodyBytes,
    maxResponseBytes: config.maxResponseBytes,
    requestTimeoutMs: config.requestTimeoutMs,
    csrf: new CsrfStore(config.maxCsrfTokens, config.csrfTtlMs),
    csrfCookieName: `${CSRF_COOKIE_PREFIX}${crypto.randomBytes(16).toString("hex")}`,
    csrfCookieMaxAgeSeconds: Math.ceil(config.csrfTtlMs / 1000),
    activeDispatches: 0,
    dispatchWaiters: new Set(),
    stopping: false,
    ...(configuredPortableDirectories === undefined
      ? {}
      : { portableDirectories: configuredPortableDirectories }),
    ...(configuredRestoreParentDirectory === undefined
      ? {}
      : { restoreParentDirectory: configuredRestoreParentDirectory }),
  };

  server.requestTimeout = 0;
  server.headersTimeout = config.requestTimeoutMs;
  server.timeout = 0;
  // Owner sessions can sit idle while a person reads or works in another
  // route. Node's five-second default keep-alive timeout can then race the
  // next cross-origin preflight: the browser reuses the loopback socket just
  // as the server retires it, which leaves a legitimate request looking like
  // a CORS failure. Shutdown still closes idle sockets explicitly below.
  server.keepAliveTimeout = 0;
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
  runtime.daemonUrl = url;
  let stopPromise: Promise<void> | undefined;
  const stop = (): Promise<void> => {
    if (stopPromise !== undefined) return stopPromise;
    runtime.stopping = true;
    stopPromise = (async () => {
      const shutdownDeadline = Date.now() + config.shutdownGraceMs;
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
      await waitForDispatches(runtime, shutdownDeadline);
      const remaining = shutdownDeadline - Date.now();
      if (runtime.activeDispatches === 0 && remaining > 0)
        await markCleanShutdownWithin(authority, remaining);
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
    case "invalid_cursor":
      return { status: 400, code: "invalid_cursor" };
    case "audit_unavailable":
      return { status: 503, code: "audit_unavailable" };
    case "activity_unavailable":
      return { status: 503, code: "activity_unavailable" };
    case "not_authorized":
      return { status: 403, code: "not_authorized" };
    case "owner_required":
      return { status: 403, code: "owner_required" };
    case "not_found":
      return { status: 404, code: "not_found" };
    case "request_timeout":
      return { status: 408, code: "request_timeout" };
    case "conflict":
      return { status: 409, code: "conflict" };
    case "version_conflict":
      return { status: 409, code: "version_conflict" };
    case "sensitivity_downgrade":
      return { status: 400, code: "sensitivity_downgrade" };
    case "history_unavailable":
      return { status: 503, code: "history_unavailable" };
    case "propose_only_violation":
      return { status: 409, code: "propose_only_violation" };
    case "proposal_already_decided":
      return { status: 409, code: "proposal_already_decided" };
    case "proposal_target_unavailable":
      return { status: 409, code: "proposal_target_unavailable" };
    case "memory_unavailable":
      return { status: 503, code: "memory_unavailable" };
    case "upstream_timeout":
      return { status: 504, code: "upstream_timeout" };
    case "committed_bookkeeping_failed":
      return { status: 504, code: "outcome_unknown" };
    case "mutation_unavailable":
      return { status: 503, code: "mutation_unavailable" };
    case "backup_failed":
      return { status: 500, code: "backup_failed" };
    case "recovery_pending":
      return { status: 409, code: "portable_recovery_pending" };
    default:
      return { status: 500, code: "internal" };
  }
}

function requestFailure(error: unknown): { status: number; code: string } {
  if (error instanceof BackupHttpError) {
    if (error.code === "backup_limit")
      return { status: 413, code: "backup_limit" };
    if (error.code === "backup_unavailable")
      return { status: 503, code: "backup_unavailable" };
    return { status: 400, code: "backup_invalid_request" };
  }
  if (!(error instanceof PortableTransactionError))
    return authorityFailure(error);
  if (
    error.code === "invalid_input" ||
    error.code === "invalid_location" ||
    error.code === "invalid_source" ||
    error.code === "invalid_manifest" ||
    error.code === "invalid_record" ||
    error.code === "invalid_tombstones" ||
    error.code === "import_preview_failed"
  )
    return { status: 400, code: "portable_invalid_request" };
  if (
    error.code === "approval_required" ||
    error.code === "destination_exists" ||
    error.code === "location_changed" ||
    error.code === "not_committable" ||
    error.code === "stale_plan" ||
    error.code === "storage_changed" ||
    error.code === "vault_mismatch"
  )
    return { status: 409, code: "portable_conflict" };
  if (error.code === "recovery_pending" || error.code === "cleanup_pending")
    return { status: 409, code: "portable_recovery_pending" };
  if (
    error.code === "intent_too_large" ||
    error.code === "journal_full" ||
    error.code === "output_limit" ||
    error.code === "plan_too_large" ||
    error.code === "projection_limit" ||
    error.code === "record_limit" ||
    error.code === "stage_too_large" ||
    error.code === "tombstone_limit" ||
    error.code === "vault_too_large"
  )
    return { status: 413, code: "portable_limit" };
  if (error.code === "unsupported_platform")
    return { status: 503, code: "portable_unavailable" };
  return { status: 500, code: "portable_unavailable" };
}

function ownerRoute(pathname: string): boolean {
  return (
    pathname === "/status" ||
    pathname === "/v1/receipts" ||
    pathname === "/v1/owner/activity" ||
    ownerActivityDetailTarget(pathname) !== undefined ||
    pathname === "/v1/owner/proposals" ||
    ownerProposalDetailId(pathname) !== undefined ||
    ownerProposalDecisionTarget(pathname) !== undefined ||
    pathname === "/v1/owner/memories" ||
    pathname === "/v1/owner/memory-rerank" ||
    pathname === "/v1/owner/memory-map" ||
    pathname === "/v1/owner/memories/create" ||
    ownerMemoryHistoryTarget(pathname) !== undefined ||
    ownerMemoryMutationTarget(pathname) !== undefined ||
    ownerMemoryMutationStatusTarget(pathname) !== undefined ||
    ownerMemoryDetailId(pathname) !== undefined ||
    pathname === "/v1/owner/handoffs" ||
    ownerHandoffApprovalPreviewTarget(pathname) !== undefined ||
    ownerHandoffDetailId(pathname) !== undefined ||
    ownerHandoffHistoryTarget(pathname) !== undefined ||
    ownerHandoffVersionTarget(pathname) !== undefined ||
    ownerHandoffMutationTarget(pathname) !== undefined ||
    ownerHandoffMutationStatusTarget(pathname) !== undefined ||
    pathname === "/v1/owner/assistants" ||
    pathname === "/v1/owner/assistants/create" ||
    ownerAssistantSubTarget(pathname, "/mutation") !== undefined ||
    ownerAssistantSubTarget(pathname, "/config") !== undefined ||
    ownerAssistantSubTarget(pathname, "/connection-test") !== undefined ||
    ownerAssistantSubTarget(pathname, "/simulate") !== undefined ||
    ownerAssistantSubTarget(pathname, "/context-preview") !== undefined ||
    ownerAssistantMutationStatusId(pathname) !== undefined ||
    ownerAssistantDetailId(pathname) !== undefined ||
    pathname === "/v1/verify" ||
    pathname === "/v1/rebuild" ||
    pathname === "/v1/admin/policy" ||
    pathname === "/v1/admin/record" ||
    pathname === "/v1/admin/handoff" ||
    pathname === "/v1/admin/delete" ||
    pathname.startsWith("/v1/admin/backup/") ||
    pathname.startsWith("/v1/admin/restore/") ||
    pathname.startsWith("/v1/admin/portable/")
  );
}

function ownerActivityDetailTarget(
  pathname: string,
): { kind: string; id: string } | undefined {
  const match =
    /^\/v1\/owner\/activity\/(receipt|audit_event|operational_event|portable_export|portable_import|backup_artifact|isolated_restore|owner_memory_mutation|owner_assistant_mutation)\/([A-Za-z0-9_-]{1,128})$/.exec(
      pathname,
    );
  return match === null ? undefined : { kind: match[1]!, id: match[2]! };
}

/** Exact owner proposal decision route; no wildcard dispatch. */
function ownerProposalDecisionTarget(pathname: string): string | undefined {
  const prefix = "/v1/owner/proposals/";
  const suffix = "/decision";
  if (!pathname.startsWith(prefix) || !pathname.endsWith(suffix)) return;
  const proposalId = pathname.slice(
    prefix.length,
    pathname.length - suffix.length,
  );
  if (
    proposalId.length === 0 ||
    proposalId.includes("/") ||
    proposalId.includes("%") ||
    proposalId === "." ||
    proposalId === ".."
  )
    return;
  return proposalId;
}

/** Exact one-segment owner proposal detail route; no wildcard dispatch. */
function ownerProposalDetailId(pathname: string): string | undefined {
  const prefix = "/v1/owner/proposals/";
  if (!pathname.startsWith(prefix)) return;
  const proposalId = pathname.slice(prefix.length);
  if (
    proposalId.length === 0 ||
    proposalId.includes("/") ||
    proposalId.includes("%") ||
    proposalId === "." ||
    proposalId === ".."
  )
    return;
  return proposalId;
}

/** Exact one-segment owner memory detail route; no wildcard dispatch. */
function ownerMemoryDetailId(pathname: string): string | undefined {
  const prefix = "/v1/owner/memories/";
  if (!pathname.startsWith(prefix)) return;
  if (pathname === "/v1/owner/memories/create") return;
  if (pathname.endsWith("/history") || pathname.endsWith("/mutation")) return;
  const memoryId = pathname.slice(prefix.length);
  if (
    memoryId.length === 0 ||
    memoryId.includes("/") ||
    memoryId.includes("%") ||
    memoryId === "." ||
    memoryId === ".."
  )
    return;
  return memoryId;
}

/** Exact one-segment owner memory history route; no wildcard dispatch. */
function ownerMemoryHistoryTarget(pathname: string): string | undefined {
  const prefix = "/v1/owner/memories/";
  const suffix = "/history";
  if (!pathname.startsWith(prefix) || !pathname.endsWith(suffix)) return;
  const memoryId = pathname.slice(
    prefix.length,
    pathname.length - suffix.length,
  );
  if (
    memoryId.length === 0 ||
    memoryId.includes("/") ||
    memoryId.includes("%") ||
    memoryId === "." ||
    memoryId === ".."
  )
    return;
  return memoryId;
}

/** Exact one-segment owner memory mutation route; no wildcard dispatch. */
function ownerMemoryMutationTarget(pathname: string): string | undefined {
  const prefix = "/v1/owner/memories/";
  const suffix = "/mutation";
  if (!pathname.startsWith(prefix) || !pathname.endsWith(suffix)) return;
  const memoryId = pathname.slice(
    prefix.length,
    pathname.length - suffix.length,
  );
  if (
    memoryId.length === 0 ||
    memoryId.includes("/") ||
    memoryId.includes("%") ||
    memoryId === "." ||
    memoryId === ".."
  )
    return;
  return memoryId;
}

/** Exact one-segment owner memory mutation status route; no wildcard dispatch. */
function ownerMemoryMutationStatusTarget(pathname: string): string | undefined {
  const prefix = "/v1/owner/memory-mutations/";
  if (!pathname.startsWith(prefix)) return;
  const mutationId = pathname.slice(prefix.length);
  if (
    mutationId.length === 0 ||
    mutationId.includes("/") ||
    mutationId.includes("%") ||
    mutationId === "." ||
    mutationId === ".."
  )
    return;
  return mutationId;
}

/** One safe handoff route segment with no traversal or encoding. */
function handoffRouteSegment(value: string): string | undefined {
  return isSafeResourceId(value) ? value : undefined;
}

/** Exact owner handoff approval preview route; no wildcard dispatch. */
function ownerHandoffApprovalPreviewTarget(
  pathname: string,
): string | undefined {
  const prefix = "/v1/owner/handoffs/";
  const suffix = "/approval-preview";
  if (!pathname.startsWith(prefix) || !pathname.endsWith(suffix)) return;
  return handoffRouteSegment(
    pathname.slice(prefix.length, pathname.length - suffix.length),
  );
}

/** Exact one-segment owner handoff detail route; no wildcard dispatch. */
function ownerHandoffDetailId(pathname: string): string | undefined {
  const prefix = "/v1/owner/handoffs/";
  if (!pathname.startsWith(prefix)) return;
  if (
    pathname.endsWith("/history") ||
    pathname.endsWith("/mutations") ||
    pathname.endsWith("/approval-preview") ||
    pathname.includes("/versions/")
  )
    return;
  return handoffRouteSegment(pathname.slice(prefix.length));
}

/** Exact one-segment owner handoff history route; no wildcard dispatch. */
function ownerHandoffHistoryTarget(pathname: string): string | undefined {
  const prefix = "/v1/owner/handoffs/";
  const suffix = "/history";
  if (!pathname.startsWith(prefix) || !pathname.endsWith(suffix)) return;
  return handoffRouteSegment(
    pathname.slice(prefix.length, pathname.length - suffix.length),
  );
}

/** Exact owner handoff version route; canonical positive decimal version. */
function ownerHandoffVersionTarget(
  pathname: string,
): { id: string; version: number } | undefined {
  const prefix = "/v1/owner/handoffs/";
  const marker = "/versions/";
  const markerAt = pathname.indexOf(marker, prefix.length);
  if (markerAt === -1) return;
  const id = handoffRouteSegment(pathname.slice(prefix.length, markerAt));
  if (id === undefined) return;
  const version = canonicalPositiveParam(
    pathname.slice(markerAt + marker.length),
  );
  if (version === undefined) return;
  return { id, version };
}

/** Exact owner handoff mutations route; no wildcard dispatch. */
function ownerHandoffMutationTarget(pathname: string): string | undefined {
  const prefix = "/v1/owner/handoffs/";
  const suffix = "/mutations";
  if (!pathname.startsWith(prefix) || !pathname.endsWith(suffix)) return;
  return handoffRouteSegment(
    pathname.slice(prefix.length, pathname.length - suffix.length),
  );
}

/** Exact owner handoff mutation status route; no wildcard dispatch. */
function ownerHandoffMutationStatusTarget(
  pathname: string,
): string | undefined {
  const prefix = "/v1/owner/handoff-mutations/";
  if (!pathname.startsWith(prefix)) return;
  return handoffRouteSegment(pathname.slice(prefix.length));
}

/** One safe assistant route segment with no traversal or encoding. */
function assistantRouteSegment(value: string): string | undefined {
  if (
    value.length === 0 ||
    value.length > 64 ||
    value.includes("%") ||
    !/^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/.test(value)
  )
    return;
  return value;
}

function ownerAssistantSubTarget(
  pathname: string,
  suffix: string,
): string | undefined {
  const prefix = "/v1/owner/assistants/";
  if (!pathname.startsWith(prefix) || !pathname.endsWith(suffix)) return;
  return assistantRouteSegment(
    pathname.slice(prefix.length, pathname.length - suffix.length),
  );
}

/** Exact one-segment owner assistant detail route; no wildcard dispatch. */
function ownerAssistantDetailId(pathname: string): string | undefined {
  const prefix = "/v1/owner/assistants/";
  if (!pathname.startsWith(prefix)) return;
  if (pathname === "/v1/owner/assistants/create") return;
  if (
    pathname.endsWith("/mutation") ||
    pathname.endsWith("/config") ||
    pathname.endsWith("/connection-test") ||
    pathname.endsWith("/simulate")
  )
    return;
  return assistantRouteSegment(pathname.slice(prefix.length));
}

/** Exact owner assistant mutation status route; no wildcard dispatch. */
function ownerAssistantMutationStatusId(pathname: string): string | undefined {
  const prefix = "/v1/owner/assistant-mutations/";
  if (!pathname.startsWith(prefix)) return;
  return assistantRouteSegment(pathname.slice(prefix.length));
}

function sendPreflight(res: http.ServerResponse, origin: string): void {
  res.sendDate = false;
  res.writeHead(204, {
    ...corsHeaders(origin),
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "authorization, content-type, x-csrf-token",
    "access-control-max-age": "300",
    "cache-control": "no-store",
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
    const requestBodyCap =
      pathname.startsWith("/v1/admin/portable/") ||
      pathname.startsWith("/v1/admin/backup/") ||
      pathname.startsWith("/v1/admin/restore/") ||
      pathname === "/v1/owner/memories" ||
      pathname === "/v1/owner/memory-rerank" ||
      pathname.startsWith("/v1/owner/assistants")
        ? Math.min(runtime.maxRequestBodyBytes, 4 * 1024)
        : pathname === "/v1/owner/handoffs" ||
            ownerHandoffMutationTarget(pathname) !== undefined
          ? Math.min(runtime.maxRequestBodyBytes, 512 * 1024)
          : runtime.maxRequestBodyBytes;
    const read = await readBody(req, requestBodyCap, deadlineAt);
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
      releaseDispatch(runtime);
    }
  }

  if (method === "GET" && pathname === "/local-brain") {
    runtime.activeDispatches++;
    try {
      const localBrain: LocalBrain = await runtime.authority.localBrain();
      return send(res, 200, localBrain, responseConfig);
    } catch {
      return fail(res, 500, "internal", responseConfig);
    } finally {
      releaseDispatch(runtime);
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
  if (caller === null || token === undefined)
    return fail(res, 401, "unauthenticated", responseConfig);

  if (method === "GET" && pathname === "/v1/csrf") {
    if (origin === undefined || caller.role !== "owner")
      return fail(res, 403, "owner_required", responseConfig);
    if (Date.now() >= deadlineAt)
      return fail(res, 408, "request_timeout", responseConfig);
    const csrfToken = runtime.csrf.issue(origin, token);
    return send(res, 200, { csrfToken }, responseConfig, {
      "set-cookie": `${runtime.csrfCookieName}=${csrfToken}; Max-Age=${runtime.csrfCookieMaxAgeSeconds}; Path=/v1/; HttpOnly; SameSite=Strict`,
    });
  }

  if (MUTATING.has(method) && origin !== undefined) {
    if (caller.role !== "owner")
      return fail(res, 403, "owner_required", responseConfig);
    if (
      !runtime.csrf.consume(
        csrfCookie(req, runtime.csrfCookieName),
        csrfHeader(req),
        origin,
        token,
      )
    )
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
    if (pathname === "/v1/owner/activity" && method === "GET") {
      const values: Record<string, string> = {};
      for (const [key, value] of target.searchParams) {
        if (Object.hasOwn(values, key))
          return fail(res, 400, "invalid_request", responseConfig);
        values[key] = value;
      }
      const limit =
        values.limit === undefined ? undefined : Number(values.limit);
      const policyVersion =
        values.policyVersion === undefined
          ? undefined
          : Number(values.policyVersion);
      if (
        values.includeOperational !== undefined &&
        values.includeOperational !== "true" &&
        values.includeOperational !== "false"
      )
        return fail(res, 400, "invalid_request", responseConfig);
      const includeOperational =
        values.includeOperational === undefined
          ? undefined
          : values.includeOperational === "true";
      const operationalKind =
        values.kind !== undefined &&
        !["receipt", "audit_event"].includes(values.kind);
      return send(
        res,
        200,
        await (includeOperational === true || operationalKind
          ? runtime.authority.ownerOperationalActivityList(
              {
                ...values,
                ...(includeOperational === undefined
                  ? {}
                  : { includeOperational }),
                ...(limit === undefined ? {} : { limit }),
                ...(policyVersion === undefined ? {} : { policyVersion }),
              },
              runtime.restoreParentDirectory,
            )
          : runtime.authority.ownerActivityList({
              ...values,
              ...(includeOperational === undefined
                ? {}
                : { includeOperational }),
              ...(limit === undefined ? {} : { limit }),
              ...(policyVersion === undefined ? {} : { policyVersion }),
            })),
        {
          ...responseConfig,
          maxBytes: Math.min(responseConfig.maxBytes, 512 * 1024),
        },
      );
    }
    const activityTarget = ownerActivityDetailTarget(pathname);
    if (
      activityTarget !== undefined &&
      method === "GET" &&
      target.searchParams.size !== 0
    )
      return fail(res, 400, "invalid_request", responseConfig);
    if (
      activityTarget !== undefined &&
      method === "GET" &&
      ![
        "portable_export",
        "portable_import",
        "backup_artifact",
        "isolated_restore",
        "owner_memory_mutation",
        "owner_assistant_mutation",
        "operational_event",
      ].includes(activityTarget.kind)
    )
      return send(
        res,
        200,
        await runtime.authority.ownerActivityDetail(
          activityTarget.kind,
          activityTarget.id,
        ),
        {
          ...responseConfig,
          maxBytes: Math.min(responseConfig.maxBytes, 512 * 1024),
        },
      );
    if (activityTarget !== undefined && method === "GET") {
      return send(
        res,
        200,
        await runtime.authority.ownerOperationalActivityDetail(
          activityTarget.kind,
          activityTarget.id,
          runtime.restoreParentDirectory,
        ),
        {
          ...responseConfig,
          maxBytes: Math.min(responseConfig.maxBytes, 512 * 1024),
        },
      );
    }
    if (pathname === "/v1/owner/proposals" && method === "GET")
      return send(
        res,
        200,
        await runtime.authority.ownerProposalList(caller),
        responseConfig,
      );
    const proposalId = ownerProposalDetailId(pathname);
    if (proposalId !== undefined && method === "GET")
      return send(
        res,
        200,
        await runtime.authority.ownerProposalDetail(caller, proposalId),
        responseConfig,
      );
    const decisionProposalId = ownerProposalDecisionTarget(pathname);
    if (decisionProposalId !== undefined && method === "POST") {
      const parsed = decisionBody.safeParse(body);
      if (!parsed.success)
        return fail(res, 400, "invalid_request", responseConfig);
      const out = await runtime.authority.ownerDecideProposal(caller, {
        proposalId: decisionProposalId,
        decision: parsed.data.decision,
        ...(parsed.data.decisionNote === undefined
          ? {}
          : { decisionNote: parsed.data.decisionNote }),
        ...(parsed.data.editedCandidate === undefined
          ? {}
          : { editedCandidate: parsed.data.editedCandidate }),
      });
      return send(res, 200, out, responseConfig);
    }
    if (pathname === "/v1/owner/memories" && method === "POST") {
      const parsed = memorySearchBody.safeParse(body);
      if (!parsed.success)
        return fail(res, 400, "invalid_request", responseConfig);
      return send(
        res,
        200,
        await runtime.authority.ownerMemoryLibraryList(caller, parsed.data),
        responseConfig,
      );
    }
    if (pathname === "/v1/owner/memory-rerank" && method === "POST") {
      const parsed = memoryRerankBody.safeParse(body);
      if (!parsed.success)
        return fail(res, 400, "invalid_request", responseConfig);
      return send(
        res,
        200,
        await runtime.authority.ownerMemoryRerank(
          caller,
          parsed.data as OwnerMemoryRerankRequest,
        ),
        {
          ...responseConfig,
          maxBytes: Math.min(responseConfig.maxBytes, 128 * 1024),
        },
      );
    }
    if (pathname === "/v1/owner/memory-map" && method === "GET")
      return send(res, 200, await runtime.authority.ownerMemoryMap(caller), {
        ...responseConfig,
        maxBytes: Math.min(responseConfig.maxBytes, 512 * 1024),
      });
    if (pathname === "/v1/owner/memories/create" && method === "POST") {
      const parsed = memoryCreateBody.safeParse(body);
      if (!parsed.success)
        return fail(res, 400, "invalid_request", responseConfig);
      const dispatched = await outcomeSensitiveDispatch(
        runtime,
        deadlineAt,
        () =>
          runtime.authority.ownerCreateMemory(
            caller,
            parsed.data as OwnerMemoryCreateRequest,
          ),
      );
      if (!dispatched.known)
        return fail(res, 504, "outcome_unknown", responseConfig);
      return send(res, 200, dispatched.value, responseConfig);
    }
    const mutationTargetId = ownerMemoryMutationTarget(pathname);
    if (mutationTargetId !== undefined && method === "POST") {
      const parsed = memoryMutationBody.safeParse(body);
      if (!parsed.success)
        return fail(res, 400, "invalid_request", responseConfig);
      const dispatched = await outcomeSensitiveDispatch(
        runtime,
        deadlineAt,
        () =>
          runtime.authority.ownerMutateMemory(
            caller,
            mutationTargetId,
            parsed.data as OwnerMemoryMutationRequest,
          ),
      );
      if (!dispatched.known)
        return fail(res, 504, "outcome_unknown", responseConfig);
      return send(res, 200, dispatched.value, responseConfig);
    }
    const historyTargetId = ownerMemoryHistoryTarget(pathname);
    if (historyTargetId !== undefined && method === "GET") {
      const parsedQuery = parseHistoryQuery(target.searchParams);
      if (!parsedQuery.ok)
        return fail(res, 400, "invalid_request", responseConfig);
      return send(
        res,
        200,
        await runtime.authority.ownerMemoryHistory(
          caller,
          historyTargetId,
          parsedQuery.value,
        ),
        responseConfig,
      );
    }
    if (pathname === "/v1/owner/handoffs" && method === "GET") {
      const parsedQuery = parseHandoffListQuery(target.searchParams);
      if (!parsedQuery.ok)
        return fail(res, 400, "invalid_request", responseConfig);
      return send(
        res,
        200,
        await runtime.authority.ownerHandoffList(caller, parsedQuery.value),
        {
          ...responseConfig,
          maxBytes: Math.min(responseConfig.maxBytes, 512 * 1024),
        },
      );
    }
    const handoffHistoryId = ownerHandoffHistoryTarget(pathname);
    if (handoffHistoryId !== undefined && method === "GET") {
      const parsedQuery = parseHandoffHistoryQuery(target.searchParams);
      if (!parsedQuery.ok)
        return fail(res, 400, "invalid_request", responseConfig);
      return send(
        res,
        200,
        await runtime.authority.ownerHandoffHistory(
          caller,
          handoffHistoryId,
          parsedQuery.value,
        ),
        {
          ...responseConfig,
          maxBytes: Math.min(responseConfig.maxBytes, 512 * 1024),
        },
      );
    }
    const handoffVersion = ownerHandoffVersionTarget(pathname);
    if (handoffVersion !== undefined && method === "GET")
      return send(
        res,
        200,
        await runtime.authority.ownerHandoffVersion(
          caller,
          handoffVersion.id,
          handoffVersion.version,
        ),
        {
          ...responseConfig,
          maxBytes: Math.min(responseConfig.maxBytes, 512 * 1024),
        },
      );
    const handoffApprovalPreviewId =
      ownerHandoffApprovalPreviewTarget(pathname);
    if (handoffApprovalPreviewId !== undefined && method === "GET") {
      if (target.searchParams.size !== 0)
        return fail(res, 400, "invalid_request", responseConfig);
      const preview = await (
        runtime.authority as Authority & {
          ownerHandoffApprovalPreview: (
            caller: Caller,
            id: string,
          ) => Promise<OwnerHandoffApprovalPreviewResult>;
        }
      ).ownerHandoffApprovalPreview(caller, handoffApprovalPreviewId);
      try {
        validateOwnerHandoffApprovalPreviewResult(preview);
      } catch {
        return fail(res, 500, "internal", responseConfig);
      }
      return send(res, 200, preview, {
        ...responseConfig,
        maxBytes: Math.min(
          responseConfig.maxBytes,
          MAX_OWNER_HANDOFF_APPROVAL_PREVIEW_BYTES,
        ),
      });
    }
    const handoffDetailId = ownerHandoffDetailId(pathname);
    if (handoffDetailId !== undefined && method === "GET")
      return send(
        res,
        200,
        await runtime.authority.ownerHandoffDetail(caller, handoffDetailId),
        {
          ...responseConfig,
          maxBytes: Math.min(responseConfig.maxBytes, 512 * 1024),
        },
      );
    if (pathname === "/v1/owner/handoffs" && method === "POST") {
      if (target.searchParams.size !== 0)
        return fail(res, 400, "invalid_request", responseConfig);
      let createRequest: OwnerHandoffCreateRequest;
      try {
        createRequest = validateOwnerHandoffCreateRequest(body);
      } catch {
        return fail(res, 400, "invalid_request", responseConfig);
      }
      const dispatched = await outcomeSensitiveDispatch(
        runtime,
        deadlineAt,
        () => runtime.authority.ownerCreateHandoff(caller, createRequest),
      );
      if (!dispatched.known)
        return fail(res, 504, "outcome_unknown", responseConfig);
      try {
        validateOwnerHandoffMutationResult(dispatched.value);
      } catch {
        return fail(res, 504, "outcome_unknown", responseConfig);
      }
      return send(res, 200, dispatched.value, {
        ...responseConfig,
        maxBytes: Math.min(responseConfig.maxBytes, 512 * 1024),
      });
    }
    const handoffMutateId = ownerHandoffMutationTarget(pathname);
    if (handoffMutateId !== undefined && method === "POST") {
      if (target.searchParams.size !== 0)
        return fail(res, 400, "invalid_request", responseConfig);
      let mutateRequest: OwnerHandoffMutateRequest;
      try {
        mutateRequest = validateOwnerHandoffMutateRequest(body);
      } catch {
        return fail(res, 400, "invalid_request", responseConfig);
      }
      const dispatched = await outcomeSensitiveDispatch(
        runtime,
        deadlineAt,
        () =>
          runtime.authority.ownerMutateHandoff(
            caller,
            handoffMutateId,
            mutateRequest,
          ),
      );
      if (!dispatched.known)
        return fail(res, 504, "outcome_unknown", responseConfig);
      try {
        validateOwnerHandoffMutationResult(dispatched.value);
      } catch {
        return fail(res, 504, "outcome_unknown", responseConfig);
      }
      return send(res, 200, dispatched.value, {
        ...responseConfig,
        maxBytes: Math.min(responseConfig.maxBytes, 512 * 1024),
      });
    }
    const handoffMutationStatusId = ownerHandoffMutationStatusTarget(pathname);
    if (handoffMutationStatusId !== undefined && method === "GET") {
      if (target.searchParams.size !== 0)
        return fail(res, 400, "invalid_request", responseConfig);
      const status = await runtime.authority.ownerHandoffMutationStatus(
        caller,
        handoffMutationStatusId,
      );
      try {
        validateOwnerHandoffMutationStatusResult(status);
      } catch {
        return fail(res, 500, "internal", responseConfig);
      }
      return send(res, 200, status, {
        ...responseConfig,
        maxBytes: Math.min(responseConfig.maxBytes, 512 * 1024),
      });
    }
    const mutationStatusId = ownerMemoryMutationStatusTarget(pathname);
    if (mutationStatusId !== undefined && method === "GET") {
      return send(
        res,
        200,
        await runtime.authority.ownerMemoryMutationStatus(
          caller,
          mutationStatusId,
        ),
        responseConfig,
      );
    }
    if (pathname === "/v1/owner/assistants" && method === "GET")
      return send(
        res,
        200,
        await runtime.authority.ownerAssistantProfiles(caller),
        responseConfig,
      );
    if (pathname === "/v1/owner/assistants/create" && method === "POST") {
      const parsed = assistantCreateBody.safeParse(body);
      if (!parsed.success)
        return fail(res, 400, "invalid_request", responseConfig);
      const dispatched = await outcomeSensitiveDispatch(
        runtime,
        deadlineAt,
        () =>
          runtime.authority.ownerCreateAssistantProfile(
            caller,
            parsed.data as OwnerAssistantProfileCreateRequest,
          ),
      );
      if (!dispatched.known)
        return fail(res, 504, "outcome_unknown", responseConfig);
      return send(res, 200, dispatched.value, responseConfig);
    }
    const assistantMutationId = ownerAssistantSubTarget(pathname, "/mutation");
    if (assistantMutationId !== undefined && method === "POST") {
      const parsed = assistantMutationBody.safeParse(body);
      if (!parsed.success)
        return fail(res, 400, "invalid_request", responseConfig);
      const dispatched = await outcomeSensitiveDispatch(
        runtime,
        deadlineAt,
        () =>
          runtime.authority.ownerMutateAssistantProfile(
            caller,
            assistantMutationId,
            parsed.data as OwnerAssistantProfileMutationRequest,
          ),
      );
      if (!dispatched.known)
        return fail(res, 504, "outcome_unknown", responseConfig);
      return send(res, 200, dispatched.value, responseConfig);
    }
    const assistantStatusId = ownerAssistantMutationStatusId(pathname);
    if (assistantStatusId !== undefined && method === "GET")
      return send(
        res,
        200,
        await runtime.authority.ownerAssistantMutationStatus(
          caller,
          assistantStatusId,
        ),
        responseConfig,
      );
    const assistantDetailId = ownerAssistantDetailId(pathname);
    if (assistantDetailId !== undefined && method === "GET")
      return send(
        res,
        200,
        await runtime.authority.ownerAssistantProfileDetail(
          caller,
          assistantDetailId,
        ),
        responseConfig,
      );
    const assistantConfigId = ownerAssistantSubTarget(pathname, "/config");
    if (assistantConfigId !== undefined && method === "GET")
      return send(
        res,
        200,
        await runtime.authority.ownerAssistantConfig(
          caller,
          assistantConfigId,
          runtime.daemonUrl,
        ),
        responseConfig,
      );
    const assistantConnectionId = ownerAssistantSubTarget(
      pathname,
      "/connection-test",
    );
    if (assistantConnectionId !== undefined && method === "POST") {
      if (!emptyBody.safeParse(body).success)
        return fail(res, 400, "invalid_request", responseConfig);
      const remaining = deadlineAt - Date.now();
      const timeoutMs = Math.min(
        CONNECTION_TEST_MAX_TIMEOUT_MS,
        Math.max(CONNECTION_TEST_MIN_TIMEOUT_MS, remaining - 1_500),
      );
      return send(
        res,
        200,
        await runtime.authority.ownerTestAssistantConnection(
          caller,
          assistantConnectionId,
          {
            daemonUrl: runtime.daemonUrl,
            timeoutMs,
          },
        ),
        responseConfig,
      );
    }
    const assistantSimulateId = ownerAssistantSubTarget(pathname, "/simulate");
    if (assistantSimulateId !== undefined && method === "POST") {
      const parsed = assistantSimulateBody.safeParse(body);
      if (!parsed.success)
        return fail(res, 400, "invalid_request", responseConfig);
      return send(
        res,
        200,
        await runtime.authority.ownerSimulateAssistantKnowledge(
          caller,
          assistantSimulateId,
          parsed.data as OwnerAssistantKnowledgeSimulationRequest,
        ),
        responseConfig,
      );
    }
    const assistantContextPreviewId = ownerAssistantSubTarget(
      pathname,
      "/context-preview",
    );
    if (assistantContextPreviewId !== undefined && method === "POST") {
      const parsed = assistantSimulateBody.safeParse(body);
      if (!parsed.success)
        return fail(res, 400, "invalid_request", responseConfig);
      return send(
        res,
        200,
        await runtime.authority.ownerAssistantContextPreview(
          caller,
          assistantContextPreviewId,
          parsed.data as OwnerAssistantContextPreviewRequest,
        ),
        responseConfig,
      );
    }
    const memoryDetailId = ownerMemoryDetailId(pathname);
    if (memoryDetailId !== undefined && method === "GET")
      return send(
        res,
        200,
        await runtime.authority.ownerMemoryLibraryDetail(
          caller,
          memoryDetailId,
        ),
        responseConfig,
      );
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

    if (pathname === "/v1/admin/portable/export/preview" && method === "POST") {
      const parsed = portableFileBody.safeParse(body);
      if (!parsed.success)
        return fail(res, 400, "portable_invalid_request", responseConfig);
      const binding = runtime.portableDirectories?.outbox;
      if (binding === undefined)
        return fail(res, 503, "portable_unavailable", responseConfig);
      const directory = assertPortableDirectoryBinding(binding);
      const plan = await runtime.authority.previewPortableExport(
        caller,
        {
          directory,
          filename: parsed.data.filename,
        },
        binding,
      );
      const summary = toPortablePlanSummary(plan);
      if (
        Buffer.byteLength(JSON.stringify(summary), "utf8") >
        MAX_PUBLIC_PORTABLE_SUMMARY_BYTES
      )
        return fail(res, 413, "portable_limit", responseConfig);
      return send(res, 200, summary, responseConfig);
    }
    if (pathname === "/v1/admin/portable/export/commit" && method === "POST") {
      const parsed = portableCommitBody.safeParse(body);
      if (!parsed.success)
        return fail(res, 400, "portable_invalid_request", responseConfig);
      const binding = runtime.portableDirectories?.outbox;
      if (binding === undefined)
        return fail(res, 503, "portable_unavailable", responseConfig);
      const directory = assertPortableDirectoryBinding(binding);
      const dispatched = await outcomeSensitiveDispatch(
        runtime,
        deadlineAt,
        () =>
          runtime.authority.commitPortableExport(
            caller,
            {
              directory,
              ...parsed.data,
            },
            binding,
          ),
      );
      if (!dispatched.known)
        return fail(res, 504, "outcome_unknown", responseConfig);
      return send(res, 200, dispatched.value, responseConfig);
    }
    if (pathname === "/v1/admin/portable/import/preview" && method === "POST") {
      const parsed = portableFileBody.safeParse(body);
      if (!parsed.success)
        return fail(res, 400, "portable_invalid_request", responseConfig);
      const binding = runtime.portableDirectories?.inbox;
      if (binding === undefined)
        return fail(res, 503, "portable_unavailable", responseConfig);
      const directory = assertPortableDirectoryBinding(binding);
      const plan = await runtime.authority.previewPortableImport(
        caller,
        {
          directory,
          filename: parsed.data.filename,
        },
        binding,
      );
      const summary = toPortablePlanSummary(plan);
      if (
        Buffer.byteLength(JSON.stringify(summary), "utf8") >
        MAX_PUBLIC_PORTABLE_SUMMARY_BYTES
      )
        return fail(res, 413, "portable_limit", responseConfig);
      return send(res, 200, summary, responseConfig);
    }
    if (pathname === "/v1/admin/portable/import/commit" && method === "POST") {
      const parsed = portableCommitBody.safeParse(body);
      if (!parsed.success)
        return fail(res, 400, "portable_invalid_request", responseConfig);
      const binding = runtime.portableDirectories?.inbox;
      if (binding === undefined)
        return fail(res, 503, "portable_unavailable", responseConfig);
      const directory = assertPortableDirectoryBinding(binding);
      const dispatched = await outcomeSensitiveDispatch(
        runtime,
        deadlineAt,
        () =>
          runtime.authority.commitPortableImport(
            caller,
            {
              directory,
              ...parsed.data,
            },
            binding,
          ),
      );
      if (!dispatched.known)
        return fail(res, 504, "outcome_unknown", responseConfig);
      return send(res, 200, dispatched.value, responseConfig);
    }
    if (pathname === "/v1/admin/portable/recover" && method === "POST") {
      if (!emptyBody.safeParse(body).success)
        return fail(res, 400, "portable_invalid_request", responseConfig);
      const dispatched = await outcomeSensitiveDispatch(
        runtime,
        deadlineAt,
        () => runtime.authority.recoverPortableTransactions(caller),
      );
      if (!dispatched.known)
        return fail(res, 504, "outcome_unknown", responseConfig);
      return send(res, 200, dispatched.value, responseConfig);
    }
    if (pathname === "/v1/admin/portable/status" && method === "POST") {
      const parsed = portableStatusBody.safeParse(body);
      if (!parsed.success)
        return fail(res, 400, "portable_invalid_request", responseConfig);
      if (parsed.data.operation === "import")
        return send(
          res,
          200,
          runtime.authority.portableImportStatus(caller, parsed.data.planHash),
          responseConfig,
        );
      const binding = runtime.portableDirectories?.outbox;
      if (binding === undefined)
        return fail(res, 503, "portable_unavailable", responseConfig);
      const directory = assertPortableDirectoryBinding(binding);
      return send(
        res,
        200,
        runtime.authority.portableExportStatus(
          caller,
          {
            directory,
            filename: parsed.data.filename,
            planHash: parsed.data.planHash,
            outputHash: parsed.data.outputHash,
          },
          binding,
        ),
        responseConfig,
      );
    }

    if (pathname === "/v1/admin/backup/create" && method === "POST") {
      const parsed = backupFileBody.safeParse(body);
      if (!parsed.success)
        return fail(res, 400, "backup_invalid_request", responseConfig);
      const dispatched = await outcomeSensitiveDispatch(
        runtime,
        deadlineAt,
        () => runtime.authority.createBackup(caller, parsed.data.filename),
      );
      if (!dispatched.known)
        return fail(res, 504, "outcome_unknown", responseConfig);
      assertPublicBackupSummary(dispatched.value);
      return send(res, 200, dispatched.value, responseConfig);
    }
    if (pathname === "/v1/admin/backup/status" && method === "POST") {
      const parsed = backupFileBody.safeParse(body);
      if (!parsed.success)
        return fail(res, 400, "backup_invalid_request", responseConfig);
      const status = runtime.authority.backupStatus(
        caller,
        parsed.data.filename,
      );
      assertPublicBackupSummary(status);
      return send(res, 200, status, responseConfig);
    }
    if (pathname === "/v1/admin/restore/preview" && method === "POST") {
      const parsed = backupRestorePreviewBody.safeParse(body);
      if (!parsed.success)
        return fail(res, 400, "backup_invalid_request", responseConfig);
      const binding = runtime.restoreParentDirectory;
      if (binding === undefined)
        return fail(res, 503, "backup_unavailable", responseConfig);
      const destinationParent = assertRestoreParentBinding(binding);
      const preview = await runtime.authority.previewIsolatedRestore(
        caller,
        {
          backupFilename: parsed.data.filename,
          destinationParent,
          destinationName: parsed.data.destinationName,
        },
        binding,
      );
      assertPublicBackupSummary(preview);
      return send(res, 200, preview, responseConfig);
    }
    if (pathname === "/v1/admin/restore/commit" && method === "POST") {
      const parsed = backupRestoreCommitBody.safeParse(body);
      if (!parsed.success)
        return fail(res, 400, "backup_invalid_request", responseConfig);
      const binding = runtime.restoreParentDirectory;
      if (binding === undefined)
        return fail(res, 503, "backup_unavailable", responseConfig);
      const destinationParent = assertRestoreParentBinding(binding);
      const dispatched = await outcomeSensitiveDispatch(
        runtime,
        deadlineAt,
        () =>
          runtime.authority.commitIsolatedRestore(
            caller,
            {
              backupFilename: parsed.data.filename,
              destinationParent,
              destinationName: parsed.data.destinationName,
              planHash: parsed.data.planHash,
              backupHash: parsed.data.backupHash,
              destinationHash: parsed.data.destinationHash,
              plaintextReviewApproved: true,
            },
            binding,
          ),
      );
      if (!dispatched.known)
        return fail(res, 504, "outcome_unknown", responseConfig);
      assertPublicBackupSummary(dispatched.value);
      return send(res, 200, dispatched.value, responseConfig);
    }
    if (pathname === "/v1/admin/restore/recover" && method === "POST") {
      const parsed = backupRestoreRecoveryBody.safeParse(body);
      if (!parsed.success)
        return fail(res, 400, "backup_invalid_request", responseConfig);
      const binding = runtime.restoreParentDirectory;
      if (binding === undefined)
        return fail(res, 503, "backup_unavailable", responseConfig);
      const destinationParent = assertRestoreParentBinding(binding);
      const dispatched = await outcomeSensitiveDispatch(
        runtime,
        deadlineAt,
        () =>
          runtime.authority.recoverIsolatedRestoreDestination(
            caller,
            {
              destinationParent,
              destinationName: parsed.data.destinationName,
              planHash: parsed.data.planHash,
              backupHash: parsed.data.backupHash,
            },
            binding,
          ),
      );
      if (!dispatched.known)
        return fail(res, 504, "outcome_unknown", responseConfig);
      assertPublicBackupSummary(dispatched.value);
      return send(res, 200, dispatched.value, responseConfig);
    }
    if (pathname === "/v1/admin/restore/status" && method === "POST") {
      const parsed = backupRestoreRecoveryBody.safeParse(body);
      if (!parsed.success)
        return fail(res, 400, "backup_invalid_request", responseConfig);
      const binding = runtime.restoreParentDirectory;
      if (binding === undefined)
        return fail(res, 503, "backup_unavailable", responseConfig);
      const destinationParent = assertRestoreParentBinding(binding);
      const status = runtime.authority.isolatedRestoreStatus(
        caller,
        {
          destinationParent,
          destinationName: parsed.data.destinationName,
          planHash: parsed.data.planHash,
          backupHash: parsed.data.backupHash,
        },
        binding,
      );
      assertPublicBackupSummary(status);
      return send(res, 200, status, responseConfig);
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
      const deletion = await runtime.authority.deleteMemory(
        parsed.data.memoryId,
        parsed.data.reason,
      );
      return send(res, 200, deletion, responseConfig);
    }
    return fail(res, 404, "not_found", responseConfig);
  } catch (error) {
    const mapped = requestFailure(error);
    return fail(res, mapped.status, mapped.code, responseConfig);
  } finally {
    releaseDispatch(runtime);
  }
}
