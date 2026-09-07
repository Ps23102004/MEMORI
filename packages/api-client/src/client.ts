import * as fs from "node:fs";
import { TextDecoder } from "node:util";
import {
  validateMemoryProposal,
  validateMemoryRecord,
  validateOwnerMemoryCreateRequest,
  validateOwnerMemoryMutationRequest,
  validateOwnerMemoryMutationResult,
  validateOwnerMemoryMutationStatusResult,
  validateOwnerMemoryHistoryRequest,
  validateOwnerMemoryHistoryResult,
  validateOwnerAssistantProfileCreateRequest,
  validateOwnerAssistantProfileMutationRequest,
  validateOwnerAssistantProfileMutationResult,
  validateOwnerAssistantProfileMutationStatusResult,
  validateOwnerAssistantProfileListResult,
  validateOwnerAssistantProfileDetailResult,
  validateOwnerAssistantConfigResult,
  validateOwnerAssistantConnectionTestResult,
  validateOwnerAssistantKnowledgeSimulationRequest,
  validateOwnerAssistantKnowledgeSimulationResult,
  validateOwnerAssistantContextPreviewRequest,
  validateOwnerAssistantContextPreviewResult,
  validateOwnerActivityListResult,
  validateOwnerActivityDetailResult,
  validateOwnerOperationalActivityListResult,
  validateOwnerOperationalActivityDetailResult,
  validateOwnerActivityFilters,
  validateOwnerHandoffListRequest,
  validateOwnerHandoffListResult,
  validateOwnerHandoffDetailResult,
  validateOwnerHandoffHistoryRequest,
  validateOwnerHandoffHistoryResult,
  validateOwnerHandoffVersionResult,
  validateOwnerHandoffCreateRequest,
  validateOwnerHandoffMutateRequest,
  validateOwnerHandoffMutationResult,
  validateOwnerHandoffMutationStatusResult,
  validateOwnerHandoffApprovalPreviewResult,
  verifyMemoryRecordHash,
  MAX_MEMORY_RECORD_BYTES,
  type AccessReceiptV1,
  type MemoryProposalV1,
  type MemoryRecordV1,
  type OwnerMemoryCreateRequest,
  type OwnerMemoryMutationRequest,
  type OwnerMemoryMutationResult,
  type OwnerMemoryMutationStatusResult,
  type OwnerAssistantProfileListResult,
  type OwnerAssistantProfileDetailResult,
  type OwnerAssistantProfileCreateRequest,
  type OwnerAssistantProfileMutationRequest,
  type OwnerAssistantProfileMutationResult,
  type OwnerAssistantProfileMutationStatusResult,
  type OwnerAssistantConfigResult,
  type OwnerAssistantConnectionTestResult,
  type OwnerAssistantKnowledgeSimulationRequest,
  type OwnerAssistantKnowledgeSimulationResult,
  type OwnerAssistantContextPreviewRequest,
  type OwnerAssistantContextPreviewResult,
  type OwnerMemoryHistoryRequest,
  type OwnerMemoryHistoryResult,
  type OwnerMemoryHistorySummary,
  type OwnerMemoryMutationOperation,
  type OwnerMemoryMutationStatusValue,
  type OwnerActivityFilters,
  type OwnerActivityV2Kind,
  type OwnerActivityV1Filters,
  type OwnerOperationalActivityFilters,
  type OwnerActivityDetailKind,
  type OwnerOperationalActivityDetailKind,
  type OwnerActivityListResult,
  type OwnerActivityDetailResult,
  type OwnerOperationalActivityListResult,
  type OwnerOperationalActivityDetailResult,
  type OwnerHandoffListRequest,
  type OwnerHandoffListResult,
  type OwnerHandoffDetailResult,
  type OwnerHandoffHistoryRequest,
  type OwnerHandoffHistoryResult,
  type OwnerHandoffVersionResult,
  type OwnerHandoffCreateRequest,
  type OwnerHandoffMutateRequest,
  type OwnerHandoffMutationResult,
  type OwnerHandoffMutationStatusResult,
  type OwnerHandoffOperation,
  type OwnerHandoffDraft,
  type OwnerHandoffApprovalPreviewReason,
  type OwnerHandoffApprovalPreviewPolicy,
  type OwnerHandoffApprovalPreviewReferenceCounts,
  type OwnerHandoffApprovalPreviewResult,
} from "@memori/schema";
import {
  type BackupFileRequest,
  type BackupPublicationResult,
  type BackupStatusResult,
  type ContextPreviewRequest,
  type ContextPreviewResult,
  type DaemonClient,
  type DaemonStatus,
  type HandoffRequest,
  type HandoffResult,
  type Health,
  type IsolatedRestoreCommitRequest,
  type IsolatedRestoreOutcomeRequest,
  type IsolatedRestoreOutcomeResult,
  type IsolatedRestorePlanSummary,
  type IsolatedRestorePreviewRequest,
  type IsolatedRestoreResultMetadata,
  type OwnerReviewDaemonClient,
  type OwnerProposalDecisionApplied,
  type OwnerProposalDecisionKind,
  type OwnerProposalDecisionRequest,
  type OwnerProposalDecisionResult,
  type OwnerProposalDetailResult,
  type OwnerProposalListResult,
  type OwnerMemorySearchRequest,
  type OwnerMemoryListResult,
  type OwnerMemoryDetailResult,
  type OwnerMemorySummary,
  type OwnerMemoryMapResult,
  type MemoryClusterAggregate,
  type OwnerRerankDiagnostic,
  type OwnerMemoryRerankRequest,
  type OwnerMemoryRerankResult,
  type OwnerMemoryRerankItem,
  type ProposalResult,
  type ProposeRequest,
  type PortableActionSummary,
  type PortableCommitRequest,
  type PortableExportResult,
  type PortableFileRequest,
  type PortableImportResult,
  type PortableOutcomeStatus,
  type PortablePlanSummary,
  type PortableRecoveryResult,
  type PortableStatusRequest,
  type RequestOptions,
  type SearchRequest,
  type SearchResult,
  type VerifyReport,
} from "./contract.ts";

/** Exact hostnames accepted after Node URL parsing. */
export const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

/** Default response-body cap. */
export const DEFAULT_MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
export const OWNER_PROPOSAL_LIST_RESPONSE_BYTES = 512 * 1024;
export const OWNER_PROPOSAL_DETAIL_RESPONSE_BYTES = 512 * 1024;
export const OWNER_PROPOSAL_DECISION_RESPONSE_BYTES = 64 * 1024;
export const OWNER_MEMORY_LIST_RESPONSE_BYTES = 512 * 1024;
export const OWNER_MEMORY_DETAIL_RESPONSE_BYTES =
  MAX_MEMORY_RECORD_BYTES + 4 * 1024;
export const OWNER_MEMORY_MUTATION_RESPONSE_BYTES = 64 * 1024;
export const OWNER_MEMORY_MUTATION_STATUS_RESPONSE_BYTES = 64 * 1024;
export const OWNER_MEMORY_HISTORY_RESPONSE_BYTES = 256 * 1024;
export const OWNER_ASSISTANT_LIST_RESPONSE_BYTES = 512 * 1024;
export const OWNER_ASSISTANT_DETAIL_RESPONSE_BYTES = 256 * 1024;
export const OWNER_ASSISTANT_MUTATION_RESPONSE_BYTES = 64 * 1024;
export const OWNER_ASSISTANT_STATUS_RESPONSE_BYTES = 64 * 1024;
export const OWNER_ASSISTANT_CONFIG_RESPONSE_BYTES = 64 * 1024;
export const OWNER_ASSISTANT_CONNECTION_RESPONSE_BYTES = 64 * 1024;
export const OWNER_ASSISTANT_SIMULATION_RESPONSE_BYTES = 512 * 1024;
export const OWNER_HANDOFF_LIST_RESPONSE_BYTES = 512 * 1024;
export const OWNER_HANDOFF_DETAIL_RESPONSE_BYTES = 512 * 1024;
export const OWNER_HANDOFF_HISTORY_RESPONSE_BYTES = 512 * 1024;
export const OWNER_HANDOFF_VERSION_RESPONSE_BYTES = 512 * 1024;
export const OWNER_HANDOFF_MUTATION_RESPONSE_BYTES = 512 * 1024;
export const OWNER_HANDOFF_MUTATION_STATUS_RESPONSE_BYTES = 512 * 1024;
export const OWNER_HANDOFF_APPROVAL_PREVIEW_RESPONSE_BYTES = 16 * 1024;

export type {
  OwnerHandoffCreateRequest,
  OwnerHandoffMutateRequest,
  OwnerHandoffMutationResult,
  OwnerHandoffMutationStatusResult,
  OwnerHandoffOperation,
  OwnerHandoffDraft,
  OwnerHandoffApprovalPreviewReason,
  OwnerHandoffApprovalPreviewPolicy,
  OwnerHandoffApprovalPreviewReferenceCounts,
  OwnerHandoffApprovalPreviewResult,
};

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
  | "aborted"
  | "outcome_unknown";

/** A typed, sanitized client error. Messages contain no remote or local data. */
export class MemoriClientError extends Error {
  readonly code: ClientErrorCode;

  constructor(code: ClientErrorCode, message: string) {
    super(`client[${code}]: ${message}`);
    this.name = "MemoriClientError";
    this.code = code;
  }
}

class ExplicitDaemonRejection extends MemoriClientError {
  readonly outcomeUnknown: boolean;

  constructor(outcomeUnknown: boolean) {
    super("http_error", "daemon rejected the request");
    this.outcomeUnknown = outcomeUnknown;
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

/** The daemon must not silently broaden, narrow, or rewrite an Activity query. */
function sameActivityFilters(
  requested: OwnerActivityFilters,
  normalized: OwnerActivityFilters,
): boolean {
  const requestedEntries = Object.entries(requested).filter(
    ([, value]) => value !== undefined,
  );
  const normalizedEntries = Object.entries(normalized);
  return (
    requestedEntries.length === normalizedEntries.length &&
    requestedEntries.every(
      ([key, value]) =>
        Object.hasOwn(normalized, key) &&
        normalized[key as keyof OwnerActivityFilters] === value,
    )
  );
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

function exactRecord(
  value: unknown,
  required: readonly string[],
  optional: readonly string[] = [],
): Record<string, unknown> {
  if (!isRecord(value)) fail("invalid_response", "daemon response is invalid");
  const allowed = new Set([...required, ...optional]);
  if (
    Object.keys(value).some((key) => !allowed.has(key)) ||
    required.some((key) => !Object.hasOwn(value, key))
  )
    fail("invalid_response", "daemon response is invalid");
  return value;
}

function responseString(value: unknown, maximum = 512): string {
  if (typeof value !== "string" || value.length === 0 || value.length > maximum)
    fail("invalid_response", "daemon response is invalid");
  return value;
}

function responseDigest(value: unknown): string {
  const result = responseString(value, 64);
  if (!/^[0-9a-f]{64}$/.test(result))
    fail("invalid_response", "daemon response is invalid");
  return result;
}

function responseInteger(value: unknown, maximum = 10_000): number {
  if (
    !Number.isSafeInteger(value) ||
    (value as number) < 0 ||
    (value as number) > maximum
  )
    fail("invalid_response", "daemon response is invalid");
  return value as number;
}

function hasUnpairedSurrogate(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    const unit = value.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      index++;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return true;
    }
  }
  return false;
}

function responseBoundedUtf8(
  value: unknown,
  maximum: number,
  allowEmpty = false,
): string {
  if (
    typeof value !== "string" ||
    (!allowEmpty && value.length === 0) ||
    value.includes("\0") ||
    hasUnpairedSurrogate(value) ||
    Buffer.byteLength(value, "utf8") > maximum
  )
    fail("invalid_response", "daemon response is invalid");
  return value;
}

function responseOwnerId(value: unknown, maximum = 128): string {
  const id = responseBoundedUtf8(value, maximum);
  const lower = id.toLowerCase();
  if (
    !/^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/.test(id) ||
    PORTABLE_RESERVED_IDS.has(lower) ||
    /^(?:com|lpt)[1-9]$/.test(lower) ||
    lower.startsWith("tmp") ||
    lower.startsWith("temp") ||
    lower.endsWith("tmp") ||
    lower.endsWith("temp")
  )
    fail("invalid_response", "daemon response is invalid");
  return id;
}

function responseProposalAssistantId(value: unknown): string {
  return value === "owner" ? value : responseOwnerId(value, 64);
}

function responseCanonicalIso(value: unknown): string {
  const iso = responseBoundedUtf8(value, 32);
  const milliseconds = Date.parse(iso);
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(iso) ||
    !Number.isFinite(milliseconds) ||
    new Date(milliseconds).toISOString() !== iso
  )
    fail("invalid_response", "daemon response is invalid");
  return iso;
}

function responseUnit(value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > 1
  )
    fail("invalid_response", "daemon response is invalid");
  return value;
}

function responseOwnerScope(value: unknown): {
  kind:
    "global" | "workspace" | "project" | "person" | "organization" | "topic";
  id?: string;
} {
  const scope = exactRecord(value, ["kind"], ["id"]);
  if (
    scope.kind !== "global" &&
    scope.kind !== "workspace" &&
    scope.kind !== "project" &&
    scope.kind !== "person" &&
    scope.kind !== "organization" &&
    scope.kind !== "topic"
  )
    fail("invalid_response", "daemon response is invalid");
  const hasId = Object.hasOwn(scope, "id");
  if ((scope.kind === "global" && hasId) || (scope.kind !== "global" && !hasId))
    fail("invalid_response", "daemon response is invalid");
  return {
    kind: scope.kind,
    ...(hasId ? { id: responseOwnerId(scope.id) } : {}),
  };
}

function ownerProposalSummary(
  value: unknown,
): OwnerProposalListResult["proposals"][number] {
  const row = exactRecord(
    value,
    [
      "id",
      "operation",
      "candidate",
      "confidence",
      "source",
      "duplicateCandidateCount",
      "conflictCandidateCount",
      "sensitivityFlagCount",
      "status",
    ],
    ["targetMemoryId", "decidedAt"],
  );
  if (
    row.operation !== "create" &&
    row.operation !== "update" &&
    row.operation !== "supersede" &&
    row.operation !== "expire" &&
    row.operation !== "delete_request"
  )
    fail("invalid_response", "daemon response is invalid");
  const hasTarget = Object.hasOwn(row, "targetMemoryId");
  if (
    (row.operation === "create" && hasTarget) ||
    (row.operation !== "create" && !hasTarget)
  )
    fail("invalid_response", "daemon response is invalid");
  const candidate = exactRecord(
    row.candidate,
    [],
    ["type", "scope", "sensitivity"],
  );
  if (
    Object.hasOwn(candidate, "type") &&
    candidate.type !== "identity" &&
    candidate.type !== "preference" &&
    candidate.type !== "boundary" &&
    candidate.type !== "project" &&
    candidate.type !== "decision" &&
    candidate.type !== "procedure" &&
    candidate.type !== "commitment" &&
    candidate.type !== "relationship" &&
    candidate.type !== "correction" &&
    candidate.type !== "temporary" &&
    candidate.type !== "handoff" &&
    candidate.type !== "reference"
  )
    fail("invalid_response", "daemon response is invalid");
  if (
    Object.hasOwn(candidate, "sensitivity") &&
    candidate.sensitivity !== "normal" &&
    candidate.sensitivity !== "personal" &&
    candidate.sensitivity !== "private" &&
    candidate.sensitivity !== "highly_sensitive"
  )
    fail("invalid_response", "daemon response is invalid");
  const source = exactRecord(row.source, ["assistantId", "createdAt"]);
  if (
    row.status !== "pending" &&
    row.status !== "approved" &&
    row.status !== "edited_and_approved" &&
    row.status !== "rejected" &&
    row.status !== "merged"
  )
    fail("invalid_response", "daemon response is invalid");
  const hasDecisionAt = Object.hasOwn(row, "decidedAt");
  if (
    (row.status === "pending" && hasDecisionAt) ||
    (row.status !== "pending" && !hasDecisionAt)
  )
    fail("invalid_response", "daemon response is invalid");
  return {
    id: responseOwnerId(row.id),
    operation: row.operation,
    ...(hasTarget
      ? { targetMemoryId: responseOwnerId(row.targetMemoryId) }
      : {}),
    candidate: {
      ...(Object.hasOwn(candidate, "type")
        ? {
            type: candidate.type as OwnerProposalListResult["proposals"][number]["candidate"]["type"],
          }
        : {}),
      ...(Object.hasOwn(candidate, "scope")
        ? { scope: responseOwnerScope(candidate.scope) }
        : {}),
      ...(Object.hasOwn(candidate, "sensitivity")
        ? {
            sensitivity:
              candidate.sensitivity as OwnerProposalListResult["proposals"][number]["candidate"]["sensitivity"],
          }
        : {}),
    },
    confidence: responseUnit(row.confidence),
    source: {
      assistantId: responseProposalAssistantId(source.assistantId),
      createdAt: responseCanonicalIso(source.createdAt),
    },
    duplicateCandidateCount: responseInteger(row.duplicateCandidateCount, 256),
    conflictCandidateCount: responseInteger(row.conflictCandidateCount, 256),
    sensitivityFlagCount: responseInteger(row.sensitivityFlagCount, 64),
    status: row.status,
    ...(hasDecisionAt
      ? { decidedAt: responseCanonicalIso(row.decidedAt) }
      : {}),
  };
}

function ownerProposalList(value: unknown): OwnerProposalListResult {
  const row = exactRecord(value, [
    "kind",
    "schema",
    "vaultId",
    "vaultRevision",
    "total",
    "truncated",
    "contentIncluded",
    "proposals",
  ]);
  if (
    row.kind !== "owner_proposal_list" ||
    row.schema !== "memori-owner-proposals/1" ||
    row.contentIncluded !== false ||
    typeof row.truncated !== "boolean" ||
    !Array.isArray(row.proposals) ||
    row.proposals.length > 128
  )
    fail("invalid_response", "daemon response is invalid");
  const total = responseInteger(row.total, 1_024);
  if (
    row.proposals.length !== Math.min(total, 128) ||
    row.truncated !== total > row.proposals.length
  )
    fail("invalid_response", "daemon response is invalid");
  const proposals = row.proposals.map(ownerProposalSummary);
  if (
    new Set(proposals.map((proposal) => proposal.id)).size !== proposals.length
  )
    fail("invalid_response", "daemon response is invalid");
  const result: OwnerProposalListResult = {
    kind: "owner_proposal_list",
    schema: "memori-owner-proposals/1",
    vaultId: responseOwnerId(row.vaultId),
    vaultRevision: responseBoundedUtf8(row.vaultRevision, 10),
    total,
    truncated: row.truncated,
    contentIncluded: false,
    proposals,
  };
  if (
    !/^(?:0|[1-9]\d{0,9})$/.test(result.vaultRevision) ||
    Number(result.vaultRevision) > 2_147_483_647
  )
    fail("invalid_response", "daemon response is invalid");
  if (
    Buffer.byteLength(JSON.stringify(result), "utf8") >
    OWNER_PROPOSAL_LIST_RESPONSE_BYTES
  )
    fail("invalid_response", "daemon response is invalid");
  return result;
}

function ownerProposal(value: unknown): MemoryProposalV1 {
  try {
    validateMemoryProposal(value);
  } catch {
    return fail("invalid_response", "daemon response is invalid");
  }
  return value;
}

function ownerProposalRelatedIds(proposal: MemoryProposalV1): string[] {
  return [
    ...(proposal.targetMemoryId === undefined ? [] : [proposal.targetMemoryId]),
    ...proposal.duplicateCandidateIds,
    ...proposal.conflictCandidateIds,
  ].filter((id, index, all) => all.indexOf(id) === index);
}

function ownerProposalMemorySummary(
  value: unknown,
): OwnerProposalDetailResult["relatedMemorySummaries"][number] {
  const row = exactRecord(value, [
    "id",
    "title",
    "type",
    "status",
    "scope",
    "sensitivity",
    "confidence",
    "version",
    "updatedAt",
    "contentIncluded",
  ]);
  if (
    row.type !== "identity" &&
    row.type !== "preference" &&
    row.type !== "boundary" &&
    row.type !== "project" &&
    row.type !== "decision" &&
    row.type !== "procedure" &&
    row.type !== "commitment" &&
    row.type !== "relationship" &&
    row.type !== "correction" &&
    row.type !== "temporary" &&
    row.type !== "handoff" &&
    row.type !== "reference"
  )
    fail("invalid_response", "daemon response is invalid");
  if (
    row.status !== "proposed" &&
    row.status !== "active" &&
    row.status !== "disputed" &&
    row.status !== "superseded" &&
    row.status !== "expired" &&
    row.status !== "deleted"
  )
    fail("invalid_response", "daemon response is invalid");
  if (
    (row.sensitivity !== "normal" &&
      row.sensitivity !== "personal" &&
      row.sensitivity !== "private" &&
      row.sensitivity !== "highly_sensitive") ||
    row.contentIncluded !== false
  )
    fail("invalid_response", "daemon response is invalid");
  const version = responseInteger(row.version, 2_147_483_647);
  if (version < 1) fail("invalid_response", "daemon response is invalid");
  return {
    id: responseOwnerId(row.id),
    title: responseBoundedUtf8(row.title, 512),
    type: row.type,
    status: row.status,
    scope: responseOwnerScope(row.scope),
    sensitivity: row.sensitivity,
    confidence: responseUnit(row.confidence),
    version,
    updatedAt: responseCanonicalIso(row.updatedAt),
    contentIncluded: false,
  };
}

function ownerProposalDetail(value: unknown): OwnerProposalDetailResult {
  const row = exactRecord(value, [
    "kind",
    "schema",
    "vaultId",
    "vaultRevision",
    "proposal",
    "relatedMemoryTotal",
    "relatedMemoryTruncated",
    "relatedMemorySummaries",
    "missingMemoryIds",
    "contentIncluded",
  ]);
  if (
    row.kind !== "owner_proposal_detail" ||
    row.schema !== "memori-owner-proposal-detail/1" ||
    row.contentIncluded !== true ||
    typeof row.relatedMemoryTruncated !== "boolean" ||
    !Array.isArray(row.relatedMemorySummaries) ||
    !Array.isArray(row.missingMemoryIds) ||
    row.relatedMemorySummaries.length > 64 ||
    row.missingMemoryIds.length > 64
  )
    fail("invalid_response", "daemon response is invalid");
  const proposal = ownerProposal(row.proposal);
  const relatedMemoryTotal = responseInteger(row.relatedMemoryTotal, 513);
  const relatedMemorySummaries = row.relatedMemorySummaries.map(
    ownerProposalMemorySummary,
  );
  const missingMemoryIds = row.missingMemoryIds.map((id) =>
    responseOwnerId(id),
  );
  const listedIds = [
    ...relatedMemorySummaries.map((summary) => summary.id),
    ...missingMemoryIds,
  ];
  const expectedRelatedIds = ownerProposalRelatedIds(proposal);
  const reviewedRelatedIds = expectedRelatedIds.slice(0, 64);
  if (
    new Set(listedIds).size !== listedIds.length ||
    relatedMemoryTotal !== expectedRelatedIds.length ||
    listedIds.length !== Math.min(relatedMemoryTotal, 64) ||
    listedIds.some((id) => !reviewedRelatedIds.includes(id)) ||
    reviewedRelatedIds.some((id) => !listedIds.includes(id)) ||
    row.relatedMemoryTruncated !== relatedMemoryTotal > listedIds.length
  )
    fail("invalid_response", "daemon response is invalid");
  const result: OwnerProposalDetailResult = {
    kind: "owner_proposal_detail",
    schema: "memori-owner-proposal-detail/1",
    vaultId: responseOwnerId(row.vaultId),
    vaultRevision: responseBoundedUtf8(row.vaultRevision, 10),
    proposal,
    relatedMemoryTotal,
    relatedMemoryTruncated: row.relatedMemoryTruncated,
    relatedMemorySummaries,
    missingMemoryIds,
    contentIncluded: true,
  };
  if (
    !/^(?:0|[1-9]\d{0,9})$/.test(result.vaultRevision) ||
    Number(result.vaultRevision) > 2_147_483_647 ||
    Buffer.byteLength(JSON.stringify(result), "utf8") >
      OWNER_PROPOSAL_DETAIL_RESPONSE_BYTES
  )
    fail("invalid_response", "daemon response is invalid");
  return result;
}

function ownerProposalDecisionApplied(
  value: unknown,
): OwnerProposalDecisionApplied {
  const raw = exactRecord(
    value,
    ["duplicateIds"],
    ["memoryId", "version", "contentHash", "deleted"],
  );
  if (!Array.isArray(raw.duplicateIds) || raw.duplicateIds.length > 256)
    fail("invalid_response", "daemon response is invalid");
  const duplicateIds = raw.duplicateIds.map((id) => responseOwnerId(id));
  const applied: OwnerProposalDecisionApplied = { duplicateIds };
  if (raw.memoryId !== undefined)
    applied.memoryId = responseOwnerId(raw.memoryId);
  if (raw.version !== undefined) {
    const version = responseInteger(raw.version, 2_147_483_647);
    if (version < 1) fail("invalid_response", "daemon response is invalid");
    applied.version = version;
  }
  if (raw.contentHash !== undefined)
    applied.contentHash = responseDigest(raw.contentHash);
  if (raw.deleted !== undefined) {
    if (typeof raw.deleted !== "boolean")
      fail("invalid_response", "daemon response is invalid");
    applied.deleted = raw.deleted;
  }
  return applied;
}

function ownerProposalDecision(
  proposalId: string,
  value: unknown,
): OwnerProposalDecisionResult {
  const row = exactRecord(value, [
    "kind",
    "schema",
    "vaultId",
    "vaultRevision",
    "proposalId",
    "operation",
    "proposalStatus",
    "decision",
    "decidedAt",
    "replay",
    "applied",
  ]);
  if (
    row.kind !== "owner_proposal_decision" ||
    row.schema !== "memori-owner-proposal-decision/1" ||
    typeof row.replay !== "boolean"
  )
    fail("invalid_response", "daemon response is invalid");
  if (
    (row.operation !== "create" &&
      row.operation !== "update" &&
      row.operation !== "supersede" &&
      row.operation !== "expire" &&
      row.operation !== "delete_request") ||
    (row.proposalStatus !== "pending" &&
      row.proposalStatus !== "approved" &&
      row.proposalStatus !== "edited_and_approved" &&
      row.proposalStatus !== "rejected" &&
      row.proposalStatus !== "merged") ||
    (row.decision !== "approve" &&
      row.decision !== "edit_and_approve" &&
      row.decision !== "reject" &&
      row.decision !== "merge")
  )
    fail("invalid_response", "daemon response is invalid");
  if (
    (row.decision === "approve" && row.proposalStatus !== "approved") ||
    (row.decision === "edit_and_approve" &&
      row.proposalStatus !== "edited_and_approved") ||
    (row.decision === "reject" && row.proposalStatus !== "rejected") ||
    (row.decision === "merge" && row.proposalStatus !== "merged")
  )
    fail("invalid_response", "daemon response is invalid");
  const result: OwnerProposalDecisionResult = {
    kind: "owner_proposal_decision",
    schema: "memori-owner-proposal-decision/1",
    vaultId: responseOwnerId(row.vaultId),
    vaultRevision: responseBoundedUtf8(row.vaultRevision, 10),
    proposalId: responseOwnerId(row.proposalId),
    operation: row.operation,
    proposalStatus: row.proposalStatus,
    decision: row.decision,
    decidedAt: responseCanonicalIso(row.decidedAt),
    replay: row.replay,
    applied: ownerProposalDecisionApplied(row.applied),
  };
  if (result.proposalId !== proposalId)
    fail("invalid_response", "daemon response is invalid");
  if (
    !/^(?:0|[1-9]\d{0,9})$/.test(result.vaultRevision) ||
    Number(result.vaultRevision) > 2_147_483_647
  )
    fail("invalid_response", "daemon response is invalid");
  if (
    Buffer.byteLength(JSON.stringify(result), "utf8") >
    OWNER_PROPOSAL_DECISION_RESPONSE_BYTES
  )
    fail("invalid_response", "daemon response is invalid");
  return result;
}

const OWNER_MEMORY_TYPES: ReadonlySet<string> = new Set([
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
const OWNER_MEMORY_STATUSES: ReadonlySet<string> = new Set([
  "proposed",
  "active",
  "disputed",
  "superseded",
  "expired",
  "deleted",
]);
const OWNER_MEMORY_SENSITIVITIES: ReadonlySet<string> = new Set([
  "normal",
  "personal",
  "private",
  "highly_sensitive",
]);
const OWNER_MEMORY_VERIFICATIONS: ReadonlySet<string> = new Set([
  "user_confirmed",
  "assistant_proposed",
  "imported",
  "inferred",
]);
const OWNER_MEMORY_SCOPE_KINDS: ReadonlySet<string> = new Set([
  "global",
  "workspace",
  "project",
  "person",
  "organization",
  "topic",
]);
/** Mirrors the daemon's bounded content-free list projection tag sample. */
const OWNER_MEMORY_LIST_TAG_ITEMS = 8;
const OWNER_MEMORY_QUERY_BYTES = 8_000;

function ownerMemorySummary(value: unknown): OwnerMemorySummary {
  const row = exactRecord(value, [
    "id",
    "title",
    "type",
    "status",
    "scope",
    "sensitivity",
    "verification",
    "tags",
    "tagsTruncated",
    "version",
    "updatedAt",
    "contentIncluded",
  ]);
  if (
    typeof row.type !== "string" ||
    typeof row.status !== "string" ||
    typeof row.sensitivity !== "string" ||
    typeof row.verification !== "string" ||
    !OWNER_MEMORY_TYPES.has(row.type) ||
    !OWNER_MEMORY_STATUSES.has(row.status) ||
    !OWNER_MEMORY_SENSITIVITIES.has(row.sensitivity) ||
    !OWNER_MEMORY_VERIFICATIONS.has(row.verification) ||
    row.contentIncluded !== false ||
    typeof row.tagsTruncated !== "boolean" ||
    !Array.isArray(row.tags) ||
    row.tags.length > OWNER_MEMORY_LIST_TAG_ITEMS
  )
    fail("invalid_response", "daemon response is invalid");
  const tags = row.tags.map((tag) => responseBoundedUtf8(tag, 128));
  if (new Set(tags).size !== tags.length)
    fail("invalid_response", "daemon response is invalid");
  const version = responseInteger(row.version, 2_147_483_647);
  if (version < 1) fail("invalid_response", "daemon response is invalid");
  return {
    id: responseOwnerId(row.id),
    title: responseBoundedUtf8(row.title, 512),
    type: row.type as OwnerMemorySummary["type"],
    status: row.status as OwnerMemorySummary["status"],
    scope: responseOwnerScope(row.scope),
    sensitivity: row.sensitivity as OwnerMemorySummary["sensitivity"],
    verification: row.verification as OwnerMemorySummary["verification"],
    tags,
    tagsTruncated: row.tagsTruncated,
    version,
    updatedAt: responseCanonicalIso(row.updatedAt),
    contentIncluded: false,
  };
}

function ownerMemoryVaultRevision(value: unknown): string {
  const revision = responseBoundedUtf8(value, 10);
  if (
    !/^(?:0|[1-9]\d{0,9})$/.test(revision) ||
    Number(revision) > 2_147_483_647
  )
    fail("invalid_response", "daemon response is invalid");
  return revision;
}

function ownerMemoryList(
  requested: { limit: number; cursor?: string },
  value: unknown,
): OwnerMemoryListResult {
  const row = exactRecord(
    value,
    [
      "kind",
      "schema",
      "vaultId",
      "vaultRevision",
      "total",
      "truncated",
      "contentIncluded",
      "memories",
    ],
    ["nextCursor"],
  );
  if (
    row.kind !== "owner_memory_list" ||
    row.schema !== "memori-owner-memories/1" ||
    row.contentIncluded !== false ||
    typeof row.truncated !== "boolean" ||
    !Array.isArray(row.memories) ||
    row.memories.length > 128
  )
    fail("invalid_response", "daemon response is invalid");
  const total = responseInteger(row.total, 10_000);
  const memories = row.memories.map(ownerMemorySummary);
  for (let index = 1; index < memories.length; index++) {
    const previous = memories[index - 1]!.id;
    const current = memories[index]!.id;
    if (!(previous < current))
      fail("invalid_response", "daemon response is invalid");
  }
  if (new Set(memories.map((memory) => memory.id)).size !== memories.length)
    fail("invalid_response", "daemon response is invalid");
  const hasNextCursor = Object.hasOwn(row, "nextCursor");
  if (hasNextCursor !== row.truncated)
    fail("invalid_response", "daemon response is invalid");
  if (hasNextCursor) {
    const nextCursor = responseOwnerId(row.nextCursor);
    const last = memories[memories.length - 1];
    if (last === undefined || nextCursor !== last.id)
      fail("invalid_response", "daemon response is invalid");
  }
  if (memories.length > Math.min(requested.limit, 128))
    fail("invalid_response", "daemon response is invalid");
  if (requested.cursor === undefined) {
    if (
      memories.length !== Math.min(total, requested.limit) ||
      row.truncated !== total > memories.length
    )
      fail("invalid_response", "daemon response is invalid");
  }
  const result: OwnerMemoryListResult = {
    kind: "owner_memory_list",
    schema: "memori-owner-memories/1",
    vaultId: responseOwnerId(row.vaultId),
    vaultRevision: ownerMemoryVaultRevision(row.vaultRevision),
    total,
    truncated: row.truncated,
    ...(hasNextCursor ? { nextCursor: responseOwnerId(row.nextCursor) } : {}),
    contentIncluded: false,
    memories,
  };
  if (
    Buffer.byteLength(JSON.stringify(result), "utf8") >
    OWNER_MEMORY_LIST_RESPONSE_BYTES
  )
    fail("invalid_response", "daemon response is invalid");
  return result;
}

function ownerMemoryDetailRecord(value: unknown): MemoryRecordV1 {
  try {
    validateMemoryRecord(value);
    verifyMemoryRecordHash(value);
  } catch {
    return fail("invalid_response", "daemon response is invalid");
  }
  return value;
}

function ownerMemoryDetail(
  memoryId: string,
  value: unknown,
): OwnerMemoryDetailResult {
  const row = exactRecord(value, [
    "kind",
    "schema",
    "vaultId",
    "vaultRevision",
    "memory",
    "contentIncluded",
  ]);
  if (
    row.kind !== "owner_memory_detail" ||
    row.schema !== "memori-owner-memory-detail/1" ||
    row.contentIncluded !== true
  )
    fail("invalid_response", "daemon response is invalid");
  const vaultId = responseOwnerId(row.vaultId);
  const memory = ownerMemoryDetailRecord(row.memory);
  if (memory.id !== memoryId || memory.vaultId !== vaultId)
    fail("invalid_response", "daemon response is invalid");
  const result: OwnerMemoryDetailResult = {
    kind: "owner_memory_detail",
    schema: "memori-owner-memory-detail/1",
    vaultId,
    vaultRevision: ownerMemoryVaultRevision(row.vaultRevision),
    memory,
    contentIncluded: true,
  };
  if (
    Buffer.byteLength(JSON.stringify(result), "utf8") >
    OWNER_MEMORY_DETAIL_RESPONSE_BYTES
  )
    fail("invalid_response", "daemon response is invalid");
  return result;
}

export const OWNER_MEMORY_MAP_RESPONSE_BYTES = 512 * 1024;
export const OWNER_MEMORY_RERANK_RESPONSE_BYTES = 128 * 1024;

function ownerMemoryMapCounts(
  value: unknown,
  maximum: number,
): Record<string, number> {
  if (!isRecord(value) || Object.keys(value).length > 64)
    fail("invalid_response", "daemon response is invalid");
  const out: Record<string, number> = {};
  for (const [key, count] of Object.entries(value)) {
    if (key.length === 0 || key.length > 128)
      fail("invalid_response", "daemon response is invalid");
    out[key] = responseInteger(count, maximum);
  }
  return out;
}

export function validateOwnerMemoryMapResult(
  value: unknown,
): OwnerMemoryMapResult {
  const row = exactRecord(value, [
    "kind",
    "schema",
    "schemaVersion",
    "vaultId",
    "vaultRevision",
    "total",
    "counts",
    "clusters",
  ]);
  if (
    row.kind !== "owner_memory_map" ||
    row.schema !== "memori-owner-memory-map/1" ||
    row.schemaVersion !== 1
  ) {
    fail("invalid_response", "daemon response is invalid");
  }
  const vaultId = responseOwnerId(row.vaultId);
  const vaultRevision = ownerMemoryVaultRevision(row.vaultRevision);
  const total = responseInteger(row.total, 10_000_000);

  if (!isRecord(row.counts))
    fail("invalid_response", "daemon response is invalid");
  const countsObj = exactRecord(row.counts, [
    "byType",
    "byScope",
    "bySensitivity",
    "byStatus",
  ]);
  const byType = ownerMemoryMapCounts(countsObj.byType, total);
  const byScope = ownerMemoryMapCounts(countsObj.byScope, total);
  const bySensitivity = ownerMemoryMapCounts(countsObj.bySensitivity, total);
  const byStatus = ownerMemoryMapCounts(countsObj.byStatus, total);
  const sum = (counts: Record<string, number>): number =>
    Object.values(counts).reduce((value, count) => value + count, 0);
  if (
    sum(byType) !== total ||
    sum(byScope) !== total ||
    sum(bySensitivity) !== total ||
    sum(byStatus) !== total
  )
    fail("invalid_response", "daemon response is invalid");

  if (!isRecord(row.clusters))
    fail("invalid_response", "daemon response is invalid");
  if (Object.keys(row.clusters).length > 64)
    fail("invalid_response", "daemon response is invalid");
  const clusters: Record<string, MemoryClusterAggregate> = {};
  for (const [clusterKey, clusterVal] of Object.entries(row.clusters)) {
    if (
      typeof clusterKey !== "string" ||
      clusterKey.length === 0 ||
      clusterKey.length > 128
    ) {
      fail("invalid_response", "daemon response is invalid");
    }
    const c = exactRecord(clusterVal, [
      "clusterId",
      "label",
      "count",
      "typeCounts",
      "scopeCounts",
      "sensitivityCounts",
      "statusCounts",
      "recency",
      "importance",
    ]);
    if (
      typeof c.clusterId !== "string" ||
      c.clusterId !== clusterKey ||
      !/^type-[a-f0-9]{16}$/.test(c.clusterId) ||
      typeof c.label !== "string" ||
      c.label.length === 0 ||
      Buffer.byteLength(c.label, "utf8") > 128 ||
      typeof c.count !== "number" ||
      !Number.isSafeInteger(c.count) ||
      c.count < 0 ||
      c.count > total ||
      !isRecord(c.typeCounts) ||
      !isRecord(c.scopeCounts) ||
      !isRecord(c.sensitivityCounts) ||
      !isRecord(c.statusCounts) ||
      !isRecord(c.recency) ||
      !isRecord(c.importance)
    ) {
      fail("invalid_response", "daemon response is invalid");
    }
    const rec = exactRecord(c.recency, [
      "newestCreatedAt",
      "oldestCreatedAt",
      "newestUpdatedAt",
      "oldestUpdatedAt",
    ]);
    for (const stamp of [
      rec.newestCreatedAt,
      rec.oldestCreatedAt,
      rec.newestUpdatedAt,
      rec.oldestUpdatedAt,
    ]) {
      if (stamp !== null) responseCanonicalIso(stamp);
    }
    const typeCounts = ownerMemoryMapCounts(c.typeCounts, c.count);
    const scopeCounts = ownerMemoryMapCounts(c.scopeCounts, c.count);
    const sensitivityCounts = ownerMemoryMapCounts(
      c.sensitivityCounts,
      c.count,
    );
    const statusCounts = ownerMemoryMapCounts(c.statusCounts, c.count);
    if (
      sum(typeCounts) !== c.count ||
      sum(scopeCounts) !== c.count ||
      sum(sensitivityCounts) !== c.count ||
      sum(statusCounts) !== c.count
    )
      fail("invalid_response", "daemon response is invalid");
    const imp = exactRecord(c.importance, ["min", "max", "avg"]);
    if (
      typeof imp.min !== "number" ||
      typeof imp.max !== "number" ||
      typeof imp.avg !== "number" ||
      !Number.isFinite(imp.min) ||
      !Number.isFinite(imp.max) ||
      !Number.isFinite(imp.avg) ||
      imp.min < 0 ||
      imp.max > 1 ||
      imp.min > imp.avg ||
      imp.avg > imp.max
    ) {
      fail("invalid_response", "daemon response is invalid");
    }
    const forbidden = [
      "canonicalText",
      "title",
      "id",
      "provenance",
      "records",
      "sourcePath",
      "secrets",
    ];
    for (const f of forbidden) {
      if (Object.hasOwn(c, f)) {
        fail(
          "invalid_response",
          "daemon response contains forbidden record details",
        );
      }
    }
    clusters[clusterKey] = {
      clusterId: c.clusterId,
      label: c.label,
      count: c.count,
      typeCounts,
      scopeCounts,
      sensitivityCounts,
      statusCounts,
      recency: {
        newestCreatedAt: rec.newestCreatedAt as string | null,
        oldestCreatedAt: rec.oldestCreatedAt as string | null,
        newestUpdatedAt: rec.newestUpdatedAt as string | null,
        oldestUpdatedAt: rec.oldestUpdatedAt as string | null,
      },
      importance: {
        min: imp.min,
        max: imp.max,
        avg: imp.avg,
      },
    };
  }

  const result: OwnerMemoryMapResult = {
    kind: "owner_memory_map",
    schema: "memori-owner-memory-map/1",
    schemaVersion: 1,
    vaultId,
    vaultRevision,
    total,
    counts: {
      byType,
      byScope,
      bySensitivity,
      byStatus,
    },
    clusters,
  };

  if (
    Buffer.byteLength(JSON.stringify(result), "utf8") >
    OWNER_MEMORY_MAP_RESPONSE_BYTES
  ) {
    fail("invalid_response", "daemon response is invalid");
  }
  return result;
}

function ownerMemoryRerankItem(value: unknown): OwnerMemoryRerankItem {
  const row = exactRecord(
    value,
    ["id", "score", "deterministicScore"],
    ["relevance", "rationaleCode"],
  );
  const item: OwnerMemoryRerankItem = {
    id: responseOwnerId(row.id),
    score: responseUnit(row.score),
    deterministicScore: responseUnit(row.deterministicScore),
  };
  if (Object.hasOwn(row, "relevance"))
    item.relevance = responseUnit(row.relevance);
  if (Object.hasOwn(row, "rationaleCode")) {
    const code = responseString(row.rationaleCode, 32);
    if (
      !["semantic_match", "context_match", "weak_match", "no_match"].includes(
        code,
      )
    )
      fail("invalid_response", "daemon response is invalid");
    item.rationaleCode = code;
  }
  return item;
}

export function validateOwnerMemoryRerankResult(
  value: unknown,
): OwnerMemoryRerankResult {
  const row = exactRecord(value, [
    "kind",
    "schema",
    "vaultId",
    "vaultRevision",
    "query",
    "items",
    "diagnostic",
  ]);
  if (
    row.kind !== "owner_memory_rerank" ||
    row.schema !== "memori-owner-memory-rerank/1" ||
    !Array.isArray(row.items) ||
    row.items.length > 32
  )
    fail("invalid_response", "daemon response is invalid");
  const items = row.items.map(ownerMemoryRerankItem);
  if (new Set(items.map((item) => item.id)).size !== items.length)
    fail("invalid_response", "daemon response is invalid");
  const diagnostic = exactRecord(
    row.diagnostic,
    ["applied", "provider", "candidateCount", "durationMs"],
    ["model", "fallbackReason"],
  );
  if (typeof diagnostic.applied !== "boolean")
    fail("invalid_response", "daemon response is invalid");
  const fallbackReasons = [
    "provider_disabled",
    "provider_unavailable",
    "model_unavailable",
    "provider_error",
    "malformed_output",
    "input_limit_exceeded",
  ];
  const resultDiagnostic: OwnerMemoryRerankResult["diagnostic"] = {
    applied: diagnostic.applied,
    provider: responseString(diagnostic.provider, 64),
    candidateCount: responseInteger(diagnostic.candidateCount, 32),
    durationMs: responseInteger(diagnostic.durationMs, 120_000),
  };
  if (Object.hasOwn(diagnostic, "model"))
    resultDiagnostic.model = responseString(diagnostic.model, 128);
  if (Object.hasOwn(diagnostic, "fallbackReason")) {
    if (
      typeof diagnostic.fallbackReason !== "string" ||
      !fallbackReasons.includes(diagnostic.fallbackReason)
    )
      fail("invalid_response", "daemon response is invalid");
    resultDiagnostic.fallbackReason =
      diagnostic.fallbackReason as OwnerMemoryRerankResult["diagnostic"]["fallbackReason"];
  }
  if (
    resultDiagnostic.applied ===
    (resultDiagnostic.fallbackReason !== undefined)
  )
    fail("invalid_response", "daemon response is invalid");
  const result: OwnerMemoryRerankResult = {
    kind: "owner_memory_rerank",
    schema: "memori-owner-memory-rerank/1",
    vaultId: responseOwnerId(row.vaultId),
    vaultRevision: responseBoundedUtf8(row.vaultRevision, 32),
    query: responseBoundedUtf8(row.query, 2048),
    items,
    diagnostic: resultDiagnostic,
  };
  if (resultDiagnostic.candidateCount !== items.length)
    fail("invalid_response", "daemon response is invalid");
  if (
    Buffer.byteLength(JSON.stringify(result), "utf8") >
    OWNER_MEMORY_RERANK_RESPONSE_BYTES
  )
    fail("invalid_response", "daemon response is invalid");
  return result;
}

function ownerMemoryIdForRequest(value: string): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 128 ||
    !/^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/.test(value)
  )
    return fail("invalid_client_options", "memory identifier is invalid");
  const lower = value.toLowerCase();
  if (
    PORTABLE_RESERVED_IDS.has(lower) ||
    /^(?:com|lpt)[1-9]$/.test(lower) ||
    lower.startsWith("tmp") ||
    lower.startsWith("temp") ||
    lower.endsWith("tmp") ||
    lower.endsWith("temp")
  )
    return fail("invalid_client_options", "memory identifier is invalid");
  return value;
}

/** Validates the bounded search request locally and pins one explicit limit. */
function ownerMemorySearchWireRequest(
  request: OwnerMemorySearchRequest | undefined,
): {
  body: Record<string, unknown>;
  limit: number;
  cursor: string | undefined;
} {
  const allowed = new Set([
    "query",
    "type",
    "status",
    "sensitivity",
    "scope",
    "tag",
    "limit",
    "cursor",
  ]);
  if (
    request !== undefined &&
    (typeof request !== "object" ||
      Array.isArray(request) ||
      Object.keys(request).some((key) => !allowed.has(key)))
  )
    return fail("invalid_client_options", "memory search request is invalid");
  const req = request ?? {};
  if (
    req.query !== undefined &&
    (typeof req.query !== "string" ||
      req.query.length === 0 ||
      req.query.length > OWNER_MEMORY_QUERY_BYTES ||
      req.query.includes("\0") ||
      hasUnpairedSurrogate(req.query))
  )
    return fail("invalid_client_options", "memory search request is invalid");
  if (req.type !== undefined && !OWNER_MEMORY_TYPES.has(req.type))
    return fail("invalid_client_options", "memory search request is invalid");
  if (req.status !== undefined && !OWNER_MEMORY_STATUSES.has(req.status))
    return fail("invalid_client_options", "memory search request is invalid");
  if (
    req.sensitivity !== undefined &&
    !OWNER_MEMORY_SENSITIVITIES.has(req.sensitivity)
  )
    return fail("invalid_client_options", "memory search request is invalid");
  if (req.scope !== undefined) {
    const scope = req.scope as { kind?: unknown; id?: unknown };
    if (
      typeof scope !== "object" ||
      scope === null ||
      Array.isArray(scope) ||
      Object.keys(scope).some((key) => key !== "kind" && key !== "id") ||
      typeof scope.kind !== "string" ||
      !OWNER_MEMORY_SCOPE_KINDS.has(scope.kind) ||
      (scope.kind === "global") !== (scope.id === undefined) ||
      (scope.id !== undefined && typeof scope.id !== "string")
    )
      return fail("invalid_client_options", "memory search request is invalid");
    if (scope.id !== undefined) ownerMemoryIdForRequest(scope.id as string);
  }
  if (
    req.tag !== undefined &&
    (typeof req.tag !== "string" ||
      req.tag.length === 0 ||
      req.tag.length > 128 ||
      req.tag.includes("\0") ||
      hasUnpairedSurrogate(req.tag))
  )
    return fail("invalid_client_options", "memory search request is invalid");
  const limit =
    req.limit === undefined
      ? 50
      : Number.isSafeInteger(req.limit) && req.limit >= 1 && req.limit <= 128
        ? req.limit
        : fail("invalid_client_options", "memory search request is invalid");
  if (req.cursor !== undefined) ownerMemoryIdForRequest(req.cursor);
  return {
    body: {
      ...(req.query === undefined ? {} : { query: req.query }),
      ...(req.type === undefined ? {} : { type: req.type }),
      ...(req.status === undefined ? {} : { status: req.status }),
      ...(req.sensitivity === undefined
        ? {}
        : { sensitivity: req.sensitivity }),
      ...(req.scope === undefined ? {} : { scope: req.scope }),
      ...(req.tag === undefined ? {} : { tag: req.tag }),
      ...(req.cursor === undefined ? {} : { cursor: req.cursor }),
      limit,
    },
    limit,
    cursor: req.cursor,
  };
}

function ownerAssistantIdForRequest(value: string): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 64 ||
    !/^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/.test(value) ||
    PORTABLE_RESERVED_IDS.has(value.toLowerCase())
  )
    return fail("invalid_client_options", "assistant identifier is invalid");
  return value;
}

function ownerAssistantMutationPayload(
  expectedMutationId: string,
  expectedAssistantId: string,
  expectedOperation: OwnerAssistantProfileMutationResult["operation"],
  payload: unknown,
): OwnerAssistantProfileMutationResult {
  try {
    validateOwnerAssistantProfileMutationResult(payload);
  } catch {
    return fail("invalid_response", "assistant mutation response is invalid");
  }
  if (payload.mutationId !== expectedMutationId)
    return fail("invalid_response", "mutation identifier mismatch");
  if (payload.assistantId !== expectedAssistantId)
    return fail("invalid_response", "assistant identity mismatch");
  if (payload.operation !== expectedOperation)
    return fail("invalid_response", "mutation operation mismatch");
  return payload;
}

function ownerMemoryMutationResult(
  expectedMutationId: string,
  payload: unknown,
): OwnerMemoryMutationResult {
  try {
    validateOwnerMemoryMutationResult(payload);
  } catch {
    return fail("invalid_response", "memory mutation response is invalid");
  }
  if (payload.mutationId !== expectedMutationId) {
    return fail("invalid_response", "mutation identifier mismatch");
  }
  return payload;
}

function ownerMemoryMutationStatusResult(
  expectedMutationId: string,
  payload: unknown,
): OwnerMemoryMutationStatusResult {
  try {
    validateOwnerMemoryMutationStatusResult(payload);
  } catch {
    return fail("invalid_response", "mutation status response is invalid");
  }
  if (payload.mutationId !== expectedMutationId) {
    return fail("invalid_response", "mutation identifier mismatch");
  }
  return payload;
}

function ownerMemoryHistoryResult(
  expectedMemoryId: string,
  payload: unknown,
): OwnerMemoryHistoryResult {
  try {
    validateOwnerMemoryHistoryResult(payload);
  } catch {
    return fail("invalid_response", "memory history response is invalid");
  }
  if (payload.memoryId !== expectedMemoryId) {
    return fail("invalid_response", "memory identifier mismatch");
  }
  return payload;
}

// ---- Owner handoff reads (C1B) ---------------------------------------------
// GET-only projections over the frozen OwnerHandoff wire contract. Requests
// are normalized and validated locally before any fetch; responses are
// re-validated by the schema validators plus request-identity and page
// boundary checks the wire cannot express on its own.

function ownerHandoffIdForRequest(value: string): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 128 ||
    !/^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/.test(value)
  )
    return fail("invalid_client_options", "handoff identifier is invalid");
  const lower = value.toLowerCase();
  if (
    PORTABLE_RESERVED_IDS.has(lower) ||
    /^(?:com|lpt)[1-9]$/.test(lower) ||
    lower.startsWith("tmp") ||
    lower.startsWith("temp") ||
    lower.endsWith("tmp") ||
    lower.endsWith("temp")
  )
    return fail("invalid_client_options", "handoff identifier is invalid");
  return value;
}

/**
 * Validates the bounded list request locally and pins one explicit page size,
 * mirroring the memory search wire request. Returns the serialized query.
 */
function ownerHandoffListWireRequest(
  request: OwnerHandoffListRequest | undefined,
): { limit: number; cursor?: string; query: string } {
  const normalized = request === undefined ? {} : request;
  try {
    validateOwnerHandoffListRequest(normalized);
  } catch {
    return fail("invalid_client_options", "handoff list request is invalid");
  }
  const params = new URLSearchParams();
  if (normalized.query !== undefined) params.set("query", normalized.query);
  if (normalized.status !== undefined) params.set("status", normalized.status);
  if (normalized.projectId !== undefined)
    params.set("projectId", normalized.projectId);
  const limit = normalized.limit ?? 50;
  params.set("limit", String(limit));
  if (normalized.cursor !== undefined) params.set("cursor", normalized.cursor);
  return {
    limit,
    ...(normalized.cursor === undefined ? {} : { cursor: normalized.cursor }),
    query: params.toString(),
  };
}

function ownerHandoffHistoryWireRequest(
  request: OwnerHandoffHistoryRequest | undefined,
): { limit: number; cursor?: string; query: string } {
  const normalized = request === undefined ? {} : request;
  try {
    validateOwnerHandoffHistoryRequest(normalized);
  } catch {
    return fail("invalid_client_options", "handoff history request is invalid");
  }
  const params = new URLSearchParams();
  const limit = normalized.limit ?? 50;
  params.set("limit", String(limit));
  if (normalized.cursor !== undefined) params.set("cursor", normalized.cursor);
  return {
    limit,
    ...(normalized.cursor === undefined ? {} : { cursor: normalized.cursor }),
    query: params.toString(),
  };
}

function ownerHandoffListResult(
  requested: { limit: number },
  payload: unknown,
): OwnerHandoffListResult {
  try {
    validateOwnerHandoffListResult(payload);
  } catch {
    return fail("invalid_response", "handoff list response is invalid");
  }
  if (payload.handoffs.length > requested.limit)
    return fail("invalid_response", "handoff list response is invalid");
  return payload;
}

function ownerHandoffDetailResult(
  expectedHandoffId: string,
  payload: unknown,
): OwnerHandoffDetailResult {
  try {
    validateOwnerHandoffDetailResult(payload);
  } catch {
    return fail("invalid_response", "handoff detail response is invalid");
  }
  if (payload.handoff.id !== expectedHandoffId)
    return fail("invalid_response", "handoff detail response is invalid");
  return payload;
}

function ownerHandoffHistoryResult(
  expectedHandoffId: string,
  requested: { limit: number; cursor?: string },
  payload: unknown,
): OwnerHandoffHistoryResult {
  try {
    validateOwnerHandoffHistoryResult(payload);
  } catch {
    return fail("invalid_response", "handoff history response is invalid");
  }
  if (
    payload.handoffId !== expectedHandoffId ||
    payload.versions.length > requested.limit ||
    // The initial (cursor-free) page must start at the current version.
    (requested.cursor === undefined &&
      payload.versions[0]?.version !== payload.currentVersion)
  )
    return fail("invalid_response", "handoff history response is invalid");
  return payload;
}

function ownerHandoffVersionResult(
  expectedHandoffId: string,
  expectedVersion: number,
  payload: unknown,
): OwnerHandoffVersionResult {
  try {
    validateOwnerHandoffVersionResult(payload);
  } catch {
    return fail("invalid_response", "handoff version response is invalid");
  }
  if (
    payload.handoffId !== expectedHandoffId ||
    payload.version !== expectedVersion
  )
    return fail("invalid_response", "handoff version response is invalid");
  return payload;
}

function ownerHandoffApprovalPreviewResult(
  expectedHandoffId: string,
  payload: unknown,
): OwnerHandoffApprovalPreviewResult {
  try {
    validateOwnerHandoffApprovalPreviewResult(payload);
  } catch {
    return fail(
      "invalid_response",
      "handoff approval preview response is invalid",
    );
  }
  const result = payload as OwnerHandoffApprovalPreviewResult;
  if (result.handoffId !== expectedHandoffId)
    return fail(
      "invalid_response",
      "handoff approval preview response is invalid",
    );
  return result;
}

function ownerHandoffMutationIdForRequest(value: string): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 128 ||
    !/^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/.test(value)
  )
    return fail("invalid_client_options", "mutation identifier is invalid");
  const lower = value.toLowerCase();
  if (
    PORTABLE_RESERVED_IDS.has(lower) ||
    /^(?:com|lpt)[1-9]$/.test(lower) ||
    lower.startsWith("tmp") ||
    lower.startsWith("temp") ||
    lower.endsWith("tmp") ||
    lower.endsWith("temp")
  )
    return fail("invalid_client_options", "mutation identifier is invalid");
  return value;
}

function ownerHandoffMutationPayload(
  expectedMutationId: string,
  expectedOperation: OwnerHandoffOperation,
  expectedHandoffId: string | undefined,
  expectedNextVersion: number | undefined,
  payload: unknown,
): OwnerHandoffMutationResult {
  try {
    validateOwnerHandoffMutationResult(payload);
  } catch {
    return fail("invalid_response", "handoff mutation response is invalid");
  }
  const result = payload as OwnerHandoffMutationResult;
  if (result.mutationId !== expectedMutationId) {
    return fail("invalid_response", "mutation identifier mismatch");
  }
  if (result.operation !== expectedOperation) {
    return fail("invalid_response", "mutation operation mismatch");
  }
  if (
    expectedHandoffId !== undefined &&
    result.handoffId !== expectedHandoffId
  ) {
    return fail("invalid_response", "handoff identifier mismatch");
  }
  if (
    expectedOperation === "create" &&
    !result.replay &&
    result.version !== 1
  ) {
    return fail("invalid_response", "handoff initial version mismatch");
  }
  if (
    expectedOperation !== "create" &&
    !result.replay &&
    expectedNextVersion !== undefined &&
    result.version !== expectedNextVersion
  ) {
    return fail("invalid_response", "handoff expected next version mismatch");
  }
  return result;
}

function ownerHandoffMutationStatusResult(
  expectedMutationId: string,
  payload: unknown,
): OwnerHandoffMutationStatusResult {
  try {
    validateOwnerHandoffMutationStatusResult(payload);
  } catch {
    return fail("invalid_response", "handoff mutation status is invalid");
  }
  const result = payload as OwnerHandoffMutationStatusResult;
  if (result.mutationId !== expectedMutationId) {
    return fail("invalid_response", "mutation identifier mismatch");
  }
  return result;
}

function ownerProposalIdForRequest(value: string): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 128 ||
    !/^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/.test(value)
  )
    return fail("invalid_client_options", "proposal identifier is invalid");
  const lower = value.toLowerCase();
  if (
    PORTABLE_RESERVED_IDS.has(lower) ||
    /^(?:com|lpt)[1-9]$/.test(lower) ||
    lower.startsWith("tmp") ||
    lower.startsWith("temp") ||
    lower.endsWith("tmp") ||
    lower.endsWith("temp")
  )
    return fail("invalid_client_options", "proposal identifier is invalid");
  return value;
}

const PORTABLE_RESERVED_IDS = new Set([
  "con",
  "prn",
  "aux",
  "nul",
  "clock$",
  "owner",
  "root",
  "admin",
  "administrator",
  "system",
]);

function responsePortableId(value: unknown): string {
  const id = responseString(value, 128);
  const lower = id.toLowerCase();
  if (
    !/^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/.test(id) ||
    PORTABLE_RESERVED_IDS.has(lower) ||
    /^(?:com|lpt)[1-9]$/.test(lower) ||
    lower.startsWith("tmp") ||
    lower.startsWith("temp") ||
    lower.endsWith("tmp") ||
    lower.endsWith("temp")
  )
    fail("invalid_response", "daemon response is invalid");
  return id;
}

function responsePortableConflict(value: unknown): string {
  const conflict = responseString(value, 256);
  if (
    conflict === "action_limit" ||
    conflict === "stage_limit" ||
    conflict === "projection_limit" ||
    conflict === "output_limit"
  )
    return conflict;
  const separator = conflict.indexOf(":");
  if (separator < 1) fail("invalid_response", "daemon response is invalid");
  const kind = conflict.slice(0, separator);
  if (
    kind !== "tombstone_id" &&
    kind !== "non_active" &&
    kind !== "equal_version" &&
    kind !== "sensitivity"
  )
    fail("invalid_response", "daemon response is invalid");
  responsePortableId(conflict.slice(separator + 1));
  return conflict;
}

function portableAction(value: unknown): PortableActionSummary {
  const base = exactRecord(
    value,
    ["kind", "id"],
    ["targetId", "preHash", "postHash", "preVersion", "postVersion"],
  );
  const kind = base.kind;
  const id = responsePortableId(base.id);
  if (kind === "add") {
    exactRecord(value, ["kind", "id", "postHash", "postVersion"]);
    const postVersion = responseInteger(
      base.postVersion,
      Number.MAX_SAFE_INTEGER,
    );
    if (postVersion < 1) fail("invalid_response", "daemon response is invalid");
    return {
      kind,
      id,
      postHash: responseDigest(base.postHash),
      postVersion,
    };
  }
  if (kind === "update") {
    exactRecord(value, [
      "kind",
      "id",
      "preHash",
      "postHash",
      "preVersion",
      "postVersion",
    ]);
    const preVersion = responseInteger(
      base.preVersion,
      Number.MAX_SAFE_INTEGER,
    );
    const postVersion = responseInteger(
      base.postVersion,
      Number.MAX_SAFE_INTEGER,
    );
    if (preVersion < 1 || postVersion <= preVersion)
      fail("invalid_response", "daemon response is invalid");
    return {
      kind,
      id,
      preHash: responseDigest(base.preHash),
      postHash: responseDigest(base.postHash),
      preVersion,
      postVersion,
    };
  }
  if (kind === "delete") {
    exactRecord(value, ["kind", "id", "preHash", "preVersion"]);
    const preVersion = responseInteger(
      base.preVersion,
      Number.MAX_SAFE_INTEGER,
    );
    if (preVersion < 1) fail("invalid_response", "daemon response is invalid");
    return {
      kind,
      id,
      preHash: responseDigest(base.preHash),
      preVersion,
    };
  }
  if (kind === "tombstone_add") {
    exactRecord(value, ["kind", "id", "targetId", "postHash"]);
    return {
      kind,
      id,
      targetId: responsePortableId(base.targetId),
      postHash: responseDigest(base.postHash),
    };
  }
  return fail("invalid_response", "daemon response is invalid");
}

function portablePlanSummary(
  value: unknown,
  expectedOperation: "export" | "import",
): PortablePlanSummary {
  const row = exactRecord(value, [
    "schema",
    "operation",
    "vaultId",
    "preparedAt",
    "sourceHash",
    "destinationHash",
    "actionDigest",
    "outputHash",
    "counts",
    "actions",
    "conflicts",
    "committable",
    "secretReviewRequired",
    "planHash",
    "reviewContentIncluded",
  ]);
  if (
    row.schema !== "memori-portable-plan/1" ||
    row.operation !== expectedOperation ||
    row.secretReviewRequired !== true ||
    row.reviewContentIncluded !== false ||
    typeof row.committable !== "boolean"
  )
    fail("invalid_response", "daemon response is invalid");
  const counts = exactRecord(row.counts, [
    "records",
    "tombstones",
    "actions",
    "conflicts",
  ]);
  if (!Array.isArray(row.actions) || row.actions.length > 512)
    fail("invalid_response", "daemon response is invalid");
  if (!Array.isArray(row.conflicts) || row.conflicts.length > 16)
    fail("invalid_response", "daemon response is invalid");
  const conflicts = row.conflicts.map(responsePortableConflict);
  const actions = row.actions.map(portableAction);
  const preparedAt = responseString(row.preparedAt, 32);
  const preparedMilliseconds = Date.parse(preparedAt);
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(preparedAt) ||
    !Number.isFinite(preparedMilliseconds) ||
    new Date(preparedMilliseconds).toISOString() !== preparedAt
  )
    fail("invalid_response", "daemon response is invalid");
  const actionCount = responseInteger(counts.actions, 20_000);
  const conflictCount = responseInteger(counts.conflicts, 20_003);
  if (
    actions.length !== Math.min(actionCount, 512) ||
    (conflictCount === 0 && conflicts.length !== 0) ||
    (conflictCount > 0 &&
      (conflicts.length === 0 ||
        conflicts.length > Math.min(conflictCount, 16))) ||
    (row.committable && (actionCount > 512 || conflictCount !== 0))
  )
    fail("invalid_response", "daemon response is invalid");
  const normalized: PortablePlanSummary = {
    schema: "memori-portable-plan/1",
    operation: expectedOperation,
    vaultId: responsePortableId(row.vaultId),
    preparedAt,
    sourceHash: responseDigest(row.sourceHash),
    destinationHash: responseDigest(row.destinationHash),
    actionDigest: responseDigest(row.actionDigest),
    outputHash: responseDigest(row.outputHash),
    counts: {
      records: responseInteger(counts.records),
      tombstones: responseInteger(counts.tombstones),
      actions: actionCount,
      conflicts: conflictCount,
    },
    actions,
    conflicts,
    committable: row.committable,
    secretReviewRequired: true,
    planHash: responseDigest(row.planHash),
    reviewContentIncluded: false,
  };
  let serialized: string;
  try {
    serialized = JSON.stringify(normalized);
  } catch {
    return fail("invalid_response", "daemon response is invalid");
  }
  if (Buffer.byteLength(serialized, "utf8") > 512 * 1024)
    return fail("invalid_response", "daemon response is invalid");
  return normalized;
}

function portableExportResult(value: unknown): PortableExportResult {
  const row = exactRecord(value, [
    "outputHash",
    "recordCount",
    "tombstoneCount",
  ]);
  return {
    outputHash: responseDigest(row.outputHash),
    recordCount: responseInteger(row.recordCount),
    tombstoneCount: responseInteger(row.tombstoneCount),
  };
}

function portableImportResult(value: unknown): PortableImportResult {
  const row = exactRecord(value, [
    "transactionId",
    "actionsApplied",
    "recordsAdded",
    "recordsUpdated",
    "recordsDeleted",
    "tombstonesAdded",
    "indexRevision",
    "cleanupPending",
  ]);
  if (
    !/^ptx_[0-9a-f]{32}$/.test(responseString(row.transactionId, 36)) ||
    typeof row.cleanupPending !== "boolean"
  )
    fail("invalid_response", "daemon response is invalid");
  const actionsApplied = responseInteger(row.actionsApplied, 512);
  const recordsAdded = responseInteger(row.recordsAdded, 512);
  const recordsUpdated = responseInteger(row.recordsUpdated, 512);
  const recordsDeleted = responseInteger(row.recordsDeleted, 512);
  const tombstonesAdded = responseInteger(row.tombstonesAdded, 512);
  if (
    actionsApplied !==
    recordsAdded + recordsUpdated + recordsDeleted + tombstonesAdded
  )
    fail("invalid_response", "daemon response is invalid");
  return {
    transactionId: row.transactionId as string,
    actionsApplied,
    recordsAdded,
    recordsUpdated,
    recordsDeleted,
    tombstonesAdded,
    indexRevision: responseInteger(row.indexRevision, Number.MAX_SAFE_INTEGER),
    cleanupPending: row.cleanupPending,
  };
}

function portableRecoveryResult(value: unknown): PortableRecoveryResult {
  const row = exactRecord(
    value,
    ["recovered", "committed", "cleanupPending"],
    ["transactionId"],
  );
  if (
    typeof row.recovered !== "boolean" ||
    typeof row.committed !== "boolean" ||
    typeof row.cleanupPending !== "boolean"
  )
    fail("invalid_response", "daemon response is invalid");
  let transactionId: string | undefined;
  if (Object.hasOwn(row, "transactionId")) {
    transactionId = responseString(row.transactionId, 36);
    if (!/^ptx_[0-9a-f]{32}$/.test(transactionId))
      fail("invalid_response", "daemon response is invalid");
  }
  if (
    (row.recovered && (!row.committed || transactionId === undefined)) ||
    (!row.recovered && transactionId !== undefined)
  )
    fail("invalid_response", "daemon response is invalid");
  return {
    recovered: row.recovered,
    committed: row.committed,
    cleanupPending: row.cleanupPending,
    ...(transactionId === undefined ? {} : { transactionId }),
  };
}

function portableOutcomeStatus(value: unknown): PortableOutcomeStatus {
  const row = exactRecord(value, ["status"]);
  if (
    row.status !== "unknown" &&
    row.status !== "pending" &&
    row.status !== "committed" &&
    row.status !== "cleanup_pending"
  )
    fail("invalid_response", "daemon response is invalid");
  return { status: row.status };
}

function responseBackupFilename(value: unknown): string {
  const filename = responseString(value, 255);
  if (
    Buffer.byteLength(filename, "utf8") > 255 ||
    !filename.endsWith(".mbak") ||
    filename === ".mbak" ||
    filename.includes("/") ||
    filename.includes("\\") ||
    /[\x00-\x1f\x7f:<>"|?*]/.test(filename) ||
    /[. ]\.mbak$/.test(filename) ||
    /[\ud800-\udfff]/u.test(filename)
  )
    fail("invalid_response", "daemon response is invalid");
  const stem = filename.slice(0, -5);
  const deviceStem = stem.split(".")[0]?.toLowerCase() ?? "";
  if (
    stem === "." ||
    stem === ".." ||
    ["con", "prn", "aux", "nul", "clock$"].includes(deviceStem) ||
    /^(?:com|lpt)[1-9]$/.test(deviceStem)
  )
    fail("invalid_response", "daemon response is invalid");
  return filename;
}

function backupPublication(value: unknown): BackupPublicationResult {
  const row = exactRecord(value, [
    "filename",
    "vaultId",
    "sourceRevision",
    "byteLength",
    "fileHash",
  ]);
  const byteLength = responseInteger(row.byteLength, 64 * 1024 * 1024);
  if (byteLength < 1) fail("invalid_response", "daemon response is invalid");
  return {
    filename: responseBackupFilename(row.filename),
    vaultId: responsePortableId(row.vaultId),
    sourceRevision: responseInteger(
      row.sourceRevision,
      Number.MAX_SAFE_INTEGER,
    ),
    byteLength,
    fileHash: responseDigest(row.fileHash),
  };
}

function backupStatus(value: unknown): BackupStatusResult {
  const row = exactRecord(value, ["status"], ["publication"]);
  if (row.status === "unknown") {
    exactRecord(value, ["status"]);
    return { status: "unknown" };
  }
  if (row.status !== "published")
    fail("invalid_response", "daemon response is invalid");
  exactRecord(value, ["status", "publication"]);
  return {
    status: "published",
    publication: backupPublication(row.publication),
  };
}

function restoreCounts(value: unknown): {
  records: number;
  policies: number;
  tombstones: number;
} {
  const row = exactRecord(value, ["records", "policies", "tombstones"]);
  return {
    records: responseInteger(row.records),
    policies: responseInteger(row.policies, 1024),
    tombstones: responseInteger(row.tombstones),
  };
}

function isolatedRestorePlan(value: unknown): IsolatedRestorePlanSummary {
  const row = exactRecord(value, [
    "schema",
    "operation",
    "vaultId",
    "sourceRevision",
    "backupByteLength",
    "backupHash",
    "destinationHash",
    "planHash",
    "counts",
    "encryption",
    "contentIncluded",
    "overwrite",
    "committable",
  ]);
  if (
    row.schema !== "memori-backup-restore-plan/1" ||
    row.operation !== "restore" ||
    row.encryption !== "plaintext" ||
    row.contentIncluded !== false ||
    row.overwrite !== false ||
    row.committable !== true
  )
    fail("invalid_response", "daemon response is invalid");
  const backupByteLength = responseInteger(
    row.backupByteLength,
    64 * 1024 * 1024,
  );
  if (backupByteLength < 1)
    fail("invalid_response", "daemon response is invalid");
  return {
    schema: "memori-backup-restore-plan/1",
    operation: "restore",
    vaultId: responsePortableId(row.vaultId),
    sourceRevision: responseInteger(
      row.sourceRevision,
      Number.MAX_SAFE_INTEGER,
    ),
    backupByteLength,
    backupHash: responseDigest(row.backupHash),
    destinationHash: responseDigest(row.destinationHash),
    planHash: responseDigest(row.planHash),
    counts: restoreCounts(row.counts),
    encryption: "plaintext",
    contentIncluded: false,
    overwrite: false,
    committable: true,
  };
}

function isolatedRestoreMetadata(
  value: unknown,
): IsolatedRestoreResultMetadata {
  const row = exactRecord(value, [
    "vaultId",
    "sourceRevision",
    "backupByteLength",
    "backupHash",
    "recordCount",
    "policyCount",
    "tombstoneCount",
  ]);
  const backupByteLength = responseInteger(
    row.backupByteLength,
    64 * 1024 * 1024,
  );
  if (backupByteLength < 1)
    fail("invalid_response", "daemon response is invalid");
  return {
    vaultId: responsePortableId(row.vaultId),
    sourceRevision: responseInteger(
      row.sourceRevision,
      Number.MAX_SAFE_INTEGER,
    ),
    backupByteLength,
    backupHash: responseDigest(row.backupHash),
    recordCount: responseInteger(row.recordCount),
    policyCount: responseInteger(row.policyCount, 1024),
    tombstoneCount: responseInteger(row.tombstoneCount),
  };
}

function isolatedRestoreOutcome(value: unknown): IsolatedRestoreOutcomeResult {
  const row = exactRecord(value, ["status"], ["result"]);
  if (
    row.status === "unknown" ||
    row.status === "pending" ||
    row.status === "unavailable"
  ) {
    exactRecord(value, ["status"]);
    return { status: row.status };
  }
  if (row.status !== "committed" && row.status !== "cleanup_pending")
    fail("invalid_response", "daemon response is invalid");
  exactRecord(value, ["status", "result"]);
  return { status: row.status, result: isolatedRestoreMetadata(row.result) };
}

async function cancelBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Best-effort connection release; preserve the sanitized primary error.
  }
}

/** Loopback-only HTTP client. Identity comes solely from its loaded bearer. */
export class LoopbackDaemonClient implements OwnerReviewDaemonClient {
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
    outcomeSensitive = false,
    maximumResponseBytes = this.maxResponseBytes,
  ): Promise<T> {
    const timeoutMs = validatePositiveInteger(
      options?.timeoutMs ?? this.timeoutMs,
      "timeout",
    );
    const callerSignal = options?.signal;
    if (callerSignal?.aborted) return failAbort(abortKindFor(callerSignal));
    if (this.lifetimeSignal?.aborted)
      return failAbort(abortKindFor(this.lifetimeSignal));

    let serializedBody: string | undefined;
    if (body !== undefined) {
      try {
        serializedBody = JSON.stringify(body);
      } catch {
        return fail("invalid_client_options", "daemon request is invalid");
      }
      if (serializedBody === undefined)
        return fail("invalid_client_options", "daemon request is invalid");
    }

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
    let dispatched = false;

    try {
      dispatched = true;
      const response = await fetch(new URL(route, this.base), {
        method,
        // Never allow fetch to move credentials or private request bodies
        // away from the authority validated by the constructor.
        redirect: "manual",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${this.token}`,
        },
        body: serializedBody,
        signal: controller.signal,
      });
      return await this.readJson<T>(response, expected, maximumResponseBytes);
    } catch (error) {
      if (error instanceof ExplicitDaemonRejection) {
        if (outcomeSensitive && error.outcomeUnknown)
          return fail("outcome_unknown", "daemon mutation outcome is unknown");
        throw error;
      }
      if (outcomeSensitive && dispatched)
        return fail("outcome_unknown", "daemon mutation outcome is unknown");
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
    maximumResponseBytes: number,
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
        declaredLength > maximumResponseBytes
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
          if (size > maximumResponseBytes) {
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
      if (!isRecord(payload))
        return fail("invalid_response", "daemon error envelope is invalid");
      const envelope = exactRecord(payload, ["error"]);
      const detail = exactRecord(envelope.error, ["code", "message"]);
      const code = responseString(detail.code, 128);
      responseString(detail.message, 256);
      throw new ExplicitDaemonRejection(code === "outcome_unknown");
    }
    if (expected === "array") {
      if (!Array.isArray(payload))
        return fail("invalid_response", "daemon success envelope is invalid");
    } else if (!isRecord(payload)) {
      return fail("invalid_response", "daemon success envelope is invalid");
    }
    return payload as T;
  }

  private async portableMutation<T>(
    route: string,
    body: unknown,
    options: RequestOptions | undefined,
    validate: (value: unknown) => T,
  ): Promise<T> {
    const payload = await this.request<unknown>(
      "POST",
      route,
      body,
      options,
      "record",
      true,
    );
    try {
      return validate(payload);
    } catch (error) {
      if (
        error instanceof MemoriClientError &&
        error.code === "invalid_response"
      )
        return fail("outcome_unknown", "daemon mutation outcome is unknown");
      throw error;
    }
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

  ownerActivityList(): Promise<OwnerActivityListResult>;
  ownerActivityList(
    filters?: OwnerActivityV1Filters,
    options?: RequestOptions,
  ): Promise<OwnerActivityListResult>;
  ownerActivityList(
    filters: OwnerOperationalActivityFilters,
    options?: RequestOptions,
  ): Promise<OwnerOperationalActivityListResult>;
  ownerActivityList(
    filters: OwnerActivityFilters,
    options?: RequestOptions,
  ): Promise<OwnerActivityListResult | OwnerOperationalActivityListResult>;
  ownerActivityList(
    filters: OwnerActivityFilters | undefined,
    options?: RequestOptions,
  ): Promise<OwnerActivityListResult | OwnerOperationalActivityListResult>;
  async ownerActivityList(
    filters: OwnerActivityFilters = {},
    options?: RequestOptions,
  ): Promise<OwnerActivityListResult | OwnerOperationalActivityListResult> {
    try {
      validateOwnerActivityFilters(filters);
    } catch {
      throw new MemoriClientError(
        "invalid_client_options",
        "activity request is invalid",
      );
    }
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(filters))
      if (value !== undefined) query.set(key, String(value));
    const result = await this.request<unknown>(
      "GET",
      `/v1/owner/activity${query.size === 0 ? "" : `?${query}`}`,
      undefined,
      options,
      "record",
      false,
      Math.min(this.maxResponseBytes, 512 * 1024),
    );
    try {
      if (
        filters.includeOperational === true ||
        (filters.kind !== undefined &&
          !["receipt", "audit_event"].includes(filters.kind))
      )
        validateOwnerOperationalActivityListResult(result);
      else validateOwnerActivityListResult(result);
      if (!sameActivityFilters(filters, result.normalizedFilters))
        throw new Error("invalid activity filters");
    } catch {
      throw new MemoriClientError(
        "invalid_response",
        "daemon response is invalid",
      );
    }
    return result as
      OwnerActivityListResult | OwnerOperationalActivityListResult;
  }

  ownerActivityDetail(
    kind: OwnerActivityDetailKind,
    id: string,
    options?: RequestOptions,
  ): Promise<OwnerActivityDetailResult>;
  ownerActivityDetail(
    kind: OwnerOperationalActivityDetailKind,
    id: string,
    options?: RequestOptions,
  ): Promise<OwnerOperationalActivityDetailResult>;
  ownerActivityDetail(
    kind: OwnerActivityV2Kind,
    id: string,
    options?: RequestOptions,
  ): Promise<OwnerActivityDetailResult | OwnerOperationalActivityDetailResult>;
  ownerActivityDetail(
    kind: OwnerActivityDetailKind | OwnerOperationalActivityDetailKind,
    id: string,
    options?: RequestOptions,
  ): Promise<OwnerActivityDetailResult | OwnerOperationalActivityDetailResult> {
    if (
      ![
        "receipt",
        "audit_event",
        "portable_export",
        "portable_import",
        "backup_artifact",
        "isolated_restore",
        "owner_memory_mutation",
        "owner_assistant_mutation",
        "operational_event",
      ].includes(kind) ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(id)
    )
      return Promise.reject(
        new MemoriClientError(
          "invalid_client_options",
          "activity request is invalid",
        ),
      );
    return this.request<unknown>(
      "GET",
      `/v1/owner/activity/${kind}/${id}`,
      undefined,
      options,
      "record",
      false,
      Math.min(this.maxResponseBytes, 512 * 1024),
    ).then((result) => {
      try {
        if (["receipt", "audit_event"].includes(kind))
          validateOwnerActivityDetailResult(result);
        else validateOwnerOperationalActivityDetailResult(result);
      } catch {
        throw new MemoriClientError(
          "invalid_response",
          "daemon response is invalid",
        );
      }
      if (result.activity.kind !== kind || result.activity.id !== id)
        throw new MemoriClientError(
          "invalid_response",
          "daemon response is invalid",
        );
      return result as
        OwnerActivityDetailResult | OwnerOperationalActivityDetailResult;
    });
  }

  async ownerProposalList(
    options?: RequestOptions,
  ): Promise<OwnerProposalListResult> {
    const payload = await this.request<unknown>(
      "GET",
      "/v1/owner/proposals",
      undefined,
      options,
      "record",
      false,
      Math.min(this.maxResponseBytes, OWNER_PROPOSAL_LIST_RESPONSE_BYTES),
    );
    return ownerProposalList(payload);
  }

  async ownerProposalDetail(
    proposalId: string,
    options?: RequestOptions,
  ): Promise<OwnerProposalDetailResult> {
    const id = ownerProposalIdForRequest(proposalId);
    const payload = await this.request<unknown>(
      "GET",
      `/v1/owner/proposals/${id}`,
      undefined,
      options,
      "record",
      false,
      Math.min(this.maxResponseBytes, OWNER_PROPOSAL_DETAIL_RESPONSE_BYTES),
    );
    const detail = ownerProposalDetail(payload);
    if (detail.proposal.id !== id)
      return fail("invalid_response", "daemon response is invalid");
    return detail;
  }

  async ownerDecideProposal(
    request: OwnerProposalDecisionRequest,
    options?: RequestOptions,
  ): Promise<OwnerProposalDecisionResult> {
    const id = ownerProposalIdForRequest(request.proposalId);
    const payload = await this.request<unknown>(
      "POST",
      `/v1/owner/proposals/${id}/decision`,
      {
        decision: request.decision,
        ...(request.decisionNote === undefined
          ? {}
          : { decisionNote: request.decisionNote }),
        ...(request.editedCandidate === undefined
          ? {}
          : { editedCandidate: request.editedCandidate }),
      },
      options,
      "record",
      true,
      Math.min(this.maxResponseBytes, OWNER_PROPOSAL_DECISION_RESPONSE_BYTES),
    );
    return ownerProposalDecision(id, payload);
  }

  async ownerMemoryLibraryList(
    request?: OwnerMemorySearchRequest,
    options?: RequestOptions,
  ): Promise<OwnerMemoryListResult> {
    const wire = ownerMemorySearchWireRequest(request);
    const payload = await this.request<unknown>(
      "POST",
      "/v1/owner/memories",
      wire.body,
      options,
      "record",
      false,
      Math.min(this.maxResponseBytes, OWNER_MEMORY_LIST_RESPONSE_BYTES),
    );
    return ownerMemoryList(
      {
        limit: wire.limit,
        ...(wire.cursor === undefined ? {} : { cursor: wire.cursor }),
      },
      payload,
    );
  }

  async ownerMemoryMap(
    options?: RequestOptions,
  ): Promise<OwnerMemoryMapResult> {
    const payload = await this.request<unknown>(
      "GET",
      "/v1/owner/memory-map",
      undefined,
      options,
      "record",
      false,
      Math.min(this.maxResponseBytes, OWNER_MEMORY_MAP_RESPONSE_BYTES),
    );
    try {
      return validateOwnerMemoryMapResult(payload);
    } catch {
      return fail("invalid_response", "owner memory map is invalid");
    }
  }

  async ownerMemoryRerank(
    request: OwnerMemoryRerankRequest,
    options?: RequestOptions,
  ): Promise<OwnerMemoryRerankResult> {
    const payload = await this.request<unknown>(
      "POST",
      "/v1/owner/memory-rerank",
      request,
      options,
      "record",
      false,
      Math.min(this.maxResponseBytes, OWNER_MEMORY_RERANK_RESPONSE_BYTES),
    );
    return validateOwnerMemoryRerankResult(payload);
  }

  async ownerMemoryLibraryDetail(
    memoryId: string,
    options?: RequestOptions,
  ): Promise<OwnerMemoryDetailResult> {
    const id = ownerMemoryIdForRequest(memoryId);
    const payload = await this.request<unknown>(
      "GET",
      `/v1/owner/memories/${encodeURIComponent(id)}`,
      undefined,
      options,
      "record",
      false,
      Math.min(this.maxResponseBytes, OWNER_MEMORY_DETAIL_RESPONSE_BYTES),
    );
    return ownerMemoryDetail(id, payload);
  }

  async ownerCreateMemory(
    request: OwnerMemoryCreateRequest,
    options?: RequestOptions,
  ): Promise<OwnerMemoryMutationResult> {
    try {
      validateOwnerMemoryCreateRequest(request);
    } catch {
      return fail("invalid_client_options", "memory create request is invalid");
    }
    const payload = await this.request<unknown>(
      "POST",
      "/v1/owner/memories/create",
      request,
      options,
      "record",
      false,
      Math.min(this.maxResponseBytes, OWNER_MEMORY_MUTATION_RESPONSE_BYTES),
    );
    return ownerMemoryMutationResult(request.mutationId, payload);
  }

  async ownerMutateMemory(
    memoryId: string,
    mutation: OwnerMemoryMutationRequest,
    options?: RequestOptions,
  ): Promise<OwnerMemoryMutationResult> {
    const id = ownerMemoryIdForRequest(memoryId);
    try {
      validateOwnerMemoryMutationRequest(mutation);
    } catch {
      return fail(
        "invalid_client_options",
        "memory mutation request is invalid",
      );
    }
    const payload = await this.request<unknown>(
      "POST",
      `/v1/owner/memories/${encodeURIComponent(id)}/mutation`,
      mutation,
      options,
      "record",
      false,
      Math.min(this.maxResponseBytes, OWNER_MEMORY_MUTATION_RESPONSE_BYTES),
    );
    return ownerMemoryMutationResult(mutation.mutationId, payload);
  }

  async ownerMemoryHistory(
    memoryId: string,
    request?: OwnerMemoryHistoryRequest,
    options?: RequestOptions,
  ): Promise<OwnerMemoryHistoryResult> {
    const id = ownerMemoryIdForRequest(memoryId);
    try {
      validateOwnerMemoryHistoryRequest(request);
    } catch {
      return fail(
        "invalid_client_options",
        "memory history request is invalid",
      );
    }
    const params = new URLSearchParams();
    if (request?.limit !== undefined)
      params.set("limit", String(request.limit));
    if (request?.cursor !== undefined)
      params.set("cursor", String(request.cursor));
    const query = params.toString();
    const queryStr = query ? `?${query}` : "";
    const payload = await this.request<unknown>(
      "GET",
      `/v1/owner/memories/${encodeURIComponent(id)}/history${queryStr}`,
      undefined,
      options,
      "record",
      false,
      Math.min(this.maxResponseBytes, OWNER_MEMORY_HISTORY_RESPONSE_BYTES),
    );
    return ownerMemoryHistoryResult(id, payload);
  }

  async ownerMemoryMutationStatus(
    mutationId: string,
    options?: RequestOptions,
  ): Promise<OwnerMemoryMutationStatusResult> {
    const id = ownerMemoryIdForRequest(mutationId);
    const payload = await this.request<unknown>(
      "GET",
      `/v1/owner/memory-mutations/${encodeURIComponent(id)}`,
      undefined,
      options,
      "record",
      false,
      Math.min(
        this.maxResponseBytes,
        OWNER_MEMORY_MUTATION_STATUS_RESPONSE_BYTES,
      ),
    );
    return ownerMemoryMutationStatusResult(id, payload);
  }

  async ownerAssistantProfiles(
    options?: RequestOptions,
  ): Promise<OwnerAssistantProfileListResult> {
    const payload = await this.request<unknown>(
      "GET",
      "/v1/owner/assistants",
      undefined,
      options,
      "record",
      false,
      Math.min(this.maxResponseBytes, OWNER_ASSISTANT_LIST_RESPONSE_BYTES),
    );
    try {
      validateOwnerAssistantProfileListResult(payload);
    } catch {
      return fail("invalid_response", "assistant profile list is invalid");
    }
    return payload;
  }

  async ownerAssistantProfile(
    assistantId: string,
    options?: RequestOptions,
  ): Promise<OwnerAssistantProfileDetailResult> {
    const id = ownerAssistantIdForRequest(assistantId);
    const payload = await this.request<unknown>(
      "GET",
      `/v1/owner/assistants/${encodeURIComponent(id)}`,
      undefined,
      options,
      "record",
      false,
      Math.min(this.maxResponseBytes, OWNER_ASSISTANT_DETAIL_RESPONSE_BYTES),
    );
    try {
      validateOwnerAssistantProfileDetailResult(payload);
    } catch {
      return fail("invalid_response", "assistant profile detail is invalid");
    }
    if (payload.assistantId !== id)
      return fail("invalid_response", "assistant identity mismatch");
    return payload;
  }

  async ownerCreateAssistantProfile(
    request: OwnerAssistantProfileCreateRequest,
    options?: RequestOptions,
  ): Promise<OwnerAssistantProfileMutationResult> {
    try {
      validateOwnerAssistantProfileCreateRequest(request);
    } catch {
      return fail(
        "invalid_client_options",
        "assistant profile create request is invalid",
      );
    }
    const payload = await this.request<unknown>(
      "POST",
      "/v1/owner/assistants/create",
      request,
      options,
      "record",
      false,
      Math.min(this.maxResponseBytes, OWNER_ASSISTANT_MUTATION_RESPONSE_BYTES),
    );
    return ownerAssistantMutationPayload(
      request.mutationId,
      request.assistantId,
      "create",
      payload,
    );
  }

  async ownerMutateAssistantProfile(
    assistantId: string,
    mutation: OwnerAssistantProfileMutationRequest,
    options?: RequestOptions,
  ): Promise<OwnerAssistantProfileMutationResult> {
    const id = ownerAssistantIdForRequest(assistantId);
    try {
      validateOwnerAssistantProfileMutationRequest(mutation);
    } catch {
      return fail(
        "invalid_client_options",
        "assistant profile mutation request is invalid",
      );
    }
    const payload = await this.request<unknown>(
      "POST",
      `/v1/owner/assistants/${encodeURIComponent(id)}/mutation`,
      mutation,
      options,
      "record",
      false,
      Math.min(this.maxResponseBytes, OWNER_ASSISTANT_MUTATION_RESPONSE_BYTES),
    );
    return ownerAssistantMutationPayload(
      mutation.mutationId,
      id,
      mutation.operation,
      payload,
    );
  }

  async ownerAssistantMutationStatus(
    mutationId: string,
    options?: RequestOptions,
  ): Promise<OwnerAssistantProfileMutationStatusResult> {
    const id = ownerAssistantIdForRequest(mutationId);
    const payload = await this.request<unknown>(
      "GET",
      `/v1/owner/assistant-mutations/${encodeURIComponent(id)}`,
      undefined,
      options,
      "record",
      false,
      Math.min(this.maxResponseBytes, OWNER_ASSISTANT_STATUS_RESPONSE_BYTES),
    );
    try {
      validateOwnerAssistantProfileMutationStatusResult(payload);
    } catch {
      return fail("invalid_response", "assistant mutation status is invalid");
    }
    if (payload.mutationId !== id)
      return fail("invalid_response", "mutation identifier mismatch");
    return payload;
  }

  async ownerAssistantConfig(
    assistantId: string,
    options?: RequestOptions,
  ): Promise<OwnerAssistantConfigResult> {
    const id = ownerAssistantIdForRequest(assistantId);
    const payload = await this.request<unknown>(
      "GET",
      `/v1/owner/assistants/${encodeURIComponent(id)}/config`,
      undefined,
      options,
      "record",
      false,
      Math.min(this.maxResponseBytes, OWNER_ASSISTANT_CONFIG_RESPONSE_BYTES),
    );
    try {
      validateOwnerAssistantConfigResult(payload);
    } catch {
      return fail("invalid_response", "assistant configuration is invalid");
    }
    if (payload.assistantId !== id)
      return fail("invalid_response", "assistant identity mismatch");
    return payload;
  }

  async ownerTestAssistantConnection(
    assistantId: string,
    options?: RequestOptions,
  ): Promise<OwnerAssistantConnectionTestResult> {
    const id = ownerAssistantIdForRequest(assistantId);
    const payload = await this.request<unknown>(
      "POST",
      `/v1/owner/assistants/${encodeURIComponent(id)}/connection-test`,
      {},
      options,
      "record",
      false,
      Math.min(
        this.maxResponseBytes,
        OWNER_ASSISTANT_CONNECTION_RESPONSE_BYTES,
      ),
    );
    try {
      validateOwnerAssistantConnectionTestResult(payload);
    } catch {
      return fail("invalid_response", "connection test result is invalid");
    }
    if (payload.assistantId !== id)
      return fail("invalid_response", "assistant identity mismatch");
    return payload;
  }

  async ownerSimulateAssistantKnowledge(
    assistantId: string,
    request: OwnerAssistantKnowledgeSimulationRequest,
    options?: RequestOptions,
  ): Promise<OwnerAssistantKnowledgeSimulationResult> {
    const id = ownerAssistantIdForRequest(assistantId);
    try {
      validateOwnerAssistantKnowledgeSimulationRequest(request);
    } catch {
      return fail(
        "invalid_client_options",
        "knowledge simulation request is invalid",
      );
    }
    const payload = await this.request<unknown>(
      "POST",
      `/v1/owner/assistants/${encodeURIComponent(id)}/simulate`,
      request,
      options,
      "record",
      false,
      Math.min(
        this.maxResponseBytes,
        OWNER_ASSISTANT_SIMULATION_RESPONSE_BYTES,
      ),
    );
    try {
      validateOwnerAssistantKnowledgeSimulationResult(payload);
    } catch {
      return fail("invalid_response", "knowledge simulation result is invalid");
    }
    if (payload.assistantId !== id)
      return fail("invalid_response", "assistant identity mismatch");
    return payload;
  }

  async ownerAssistantContextPreview(
    assistantId: string,
    request: OwnerAssistantContextPreviewRequest,
    options?: RequestOptions,
  ): Promise<OwnerAssistantContextPreviewResult> {
    const id = ownerAssistantIdForRequest(assistantId);
    try {
      validateOwnerAssistantContextPreviewRequest(request);
    } catch {
      return fail(
        "invalid_client_options",
        "context preview request is invalid",
      );
    }
    const payload = await this.request<unknown>(
      "POST",
      `/v1/owner/assistants/${encodeURIComponent(id)}/context-preview`,
      request,
      options,
      "record",
      false,
      Math.min(
        this.maxResponseBytes,
        OWNER_ASSISTANT_SIMULATION_RESPONSE_BYTES,
      ),
    );
    try {
      validateOwnerAssistantContextPreviewResult(payload);
    } catch {
      return fail("invalid_response", "context preview result is invalid");
    }
    if (payload.assistantId !== id)
      return fail("invalid_response", "assistant identity mismatch");
    return payload;
  }

  ownerCreateBackup(
    input: BackupFileRequest,
    options?: RequestOptions,
  ): Promise<BackupPublicationResult> {
    return this.portableMutation(
      "/v1/admin/backup/create",
      input,
      options,
      backupPublication,
    );
  }

  async ownerBackupStatus(
    input: BackupFileRequest,
    options?: RequestOptions,
  ): Promise<BackupStatusResult> {
    const payload = await this.request<unknown>(
      "POST",
      "/v1/admin/backup/status",
      input,
      options,
    );
    return backupStatus(payload);
  }

  async ownerPreviewIsolatedRestore(
    input: IsolatedRestorePreviewRequest,
    options?: RequestOptions,
  ): Promise<IsolatedRestorePlanSummary> {
    const payload = await this.request<unknown>(
      "POST",
      "/v1/admin/restore/preview",
      input,
      options,
    );
    return isolatedRestorePlan(payload);
  }

  ownerCommitIsolatedRestore(
    input: IsolatedRestoreCommitRequest,
    options?: RequestOptions,
  ): Promise<IsolatedRestoreOutcomeResult> {
    return this.portableMutation(
      "/v1/admin/restore/commit",
      input,
      options,
      isolatedRestoreOutcome,
    );
  }

  ownerRecoverIsolatedRestore(
    input: IsolatedRestoreOutcomeRequest,
    options?: RequestOptions,
  ): Promise<IsolatedRestoreOutcomeResult> {
    return this.portableMutation(
      "/v1/admin/restore/recover",
      input,
      options,
      isolatedRestoreOutcome,
    );
  }

  async ownerIsolatedRestoreStatus(
    input: IsolatedRestoreOutcomeRequest,
    options?: RequestOptions,
  ): Promise<IsolatedRestoreOutcomeResult> {
    const payload = await this.request<unknown>(
      "POST",
      "/v1/admin/restore/status",
      input,
      options,
    );
    return isolatedRestoreOutcome(payload);
  }

  async ownerPreviewPortableExport(
    input: PortableFileRequest,
    options?: RequestOptions,
  ): Promise<PortablePlanSummary> {
    const payload = await this.request<unknown>(
      "POST",
      "/v1/admin/portable/export/preview",
      input,
      options,
    );
    return portablePlanSummary(payload, "export");
  }

  ownerCommitPortableExport(
    input: PortableCommitRequest,
    options?: RequestOptions,
  ): Promise<PortableExportResult> {
    return this.portableMutation(
      "/v1/admin/portable/export/commit",
      input,
      options,
      portableExportResult,
    );
  }

  async ownerPreviewPortableImport(
    input: PortableFileRequest,
    options?: RequestOptions,
  ): Promise<PortablePlanSummary> {
    const payload = await this.request<unknown>(
      "POST",
      "/v1/admin/portable/import/preview",
      input,
      options,
    );
    return portablePlanSummary(payload, "import");
  }

  ownerCommitPortableImport(
    input: PortableCommitRequest,
    options?: RequestOptions,
  ): Promise<PortableImportResult> {
    return this.portableMutation(
      "/v1/admin/portable/import/commit",
      input,
      options,
      portableImportResult,
    );
  }

  ownerRecoverPortableTransactions(
    options?: RequestOptions,
  ): Promise<PortableRecoveryResult> {
    return this.portableMutation(
      "/v1/admin/portable/recover",
      {},
      options,
      portableRecoveryResult,
    );
  }

  async ownerPortableStatus(
    input: PortableStatusRequest,
    options?: RequestOptions,
  ): Promise<PortableOutcomeStatus> {
    const payload = await this.request<unknown>(
      "POST",
      "/v1/admin/portable/status",
      input,
      options,
    );
    return portableOutcomeStatus(payload);
  }

  /** Owner-only bounded handoff list; summaries never carry capsule content. */
  async listHandoffs(
    input: OwnerHandoffListRequest = {},
    options?: RequestOptions,
  ): Promise<OwnerHandoffListResult> {
    const wire = ownerHandoffListWireRequest(input);
    const payload = await this.request<unknown>(
      "GET",
      `/v1/owner/handoffs${wire.query ? `?${wire.query}` : ""}`,
      undefined,
      options,
      "record",
      false,
      Math.min(this.maxResponseBytes, OWNER_HANDOFF_LIST_RESPONSE_BYTES),
    );
    return ownerHandoffListResult(wire, payload);
  }

  /** Owner-only disclosure of the current validated handoff capsule. */
  async handoffDetail(
    handoffId: string,
    options?: RequestOptions,
  ): Promise<OwnerHandoffDetailResult> {
    const id = ownerHandoffIdForRequest(handoffId);
    const payload = await this.request<unknown>(
      "GET",
      `/v1/owner/handoffs/${encodeURIComponent(id)}`,
      undefined,
      options,
      "record",
      false,
      Math.min(this.maxResponseBytes, OWNER_HANDOFF_DETAIL_RESPONSE_BYTES),
    );
    return ownerHandoffDetailResult(id, payload);
  }

  /** Owner-only content-free handoff version history, newest first. */
  async handoffHistory(
    handoffId: string,
    input: OwnerHandoffHistoryRequest = {},
    options?: RequestOptions,
  ): Promise<OwnerHandoffHistoryResult> {
    const id = ownerHandoffIdForRequest(handoffId);
    const wire = ownerHandoffHistoryWireRequest(input);
    const payload = await this.request<unknown>(
      "GET",
      `/v1/owner/handoffs/${encodeURIComponent(id)}/history?${wire.query}`,
      undefined,
      options,
      "record",
      false,
      Math.min(this.maxResponseBytes, OWNER_HANDOFF_HISTORY_RESPONSE_BYTES),
    );
    return ownerHandoffHistoryResult(id, wire, payload);
  }

  /** Owner-only disclosure of one retained handoff version capsule. */
  async handoffVersion(
    handoffId: string,
    version: number,
    options?: RequestOptions,
  ): Promise<OwnerHandoffVersionResult> {
    const id = ownerHandoffIdForRequest(handoffId);
    if (
      typeof version !== "number" ||
      !Number.isSafeInteger(version) ||
      version < 1
    )
      return fail("invalid_client_options", "handoff version is invalid");
    const payload = await this.request<unknown>(
      "GET",
      `/v1/owner/handoffs/${encodeURIComponent(id)}/versions/${version}`,
      undefined,
      options,
      "record",
      false,
      Math.min(this.maxResponseBytes, OWNER_HANDOFF_VERSION_RESPONSE_BYTES),
    );
    return ownerHandoffVersionResult(id, version, payload);
  }

  /** Owner-only preview of handoff approval eligibility and reference counts. */
  async handoffApprovalPreview(
    handoffId: string,
    options?: RequestOptions,
  ): Promise<OwnerHandoffApprovalPreviewResult> {
    const id = ownerHandoffIdForRequest(handoffId);
    const payload = await this.request<unknown>(
      "GET",
      `/v1/owner/handoffs/${encodeURIComponent(id)}/approval-preview`,
      undefined,
      options,
      "record",
      false,
      Math.min(
        this.maxResponseBytes,
        OWNER_HANDOFF_APPROVAL_PREVIEW_RESPONSE_BYTES,
      ),
    );
    return ownerHandoffApprovalPreviewResult(id, payload);
  }

  ownerHandoffApprovalPreview(
    handoffId: string,
    options?: RequestOptions,
  ): Promise<OwnerHandoffApprovalPreviewResult> {
    return this.handoffApprovalPreview(handoffId, options);
  }

  /** Owner-only creation of a new draft handoff capsule under deterministic identity. */
  async createHandoff(
    request: OwnerHandoffCreateRequest,
    options?: RequestOptions,
  ): Promise<OwnerHandoffMutationResult> {
    try {
      validateOwnerHandoffCreateRequest(request);
    } catch {
      return fail(
        "invalid_client_options",
        "handoff create request is invalid",
      );
    }
    const payload = await this.request<unknown>(
      "POST",
      "/v1/owner/handoffs",
      request,
      options,
      "record",
      true,
      Math.min(this.maxResponseBytes, OWNER_HANDOFF_MUTATION_RESPONSE_BYTES),
    );
    try {
      return ownerHandoffMutationPayload(
        request.mutationId,
        "create",
        undefined,
        undefined,
        payload,
      );
    } catch (error) {
      if (
        error instanceof MemoriClientError &&
        error.code === "invalid_response"
      ) {
        return fail("outcome_unknown", "daemon mutation outcome is unknown");
      }
      throw error;
    }
  }

  ownerCreateHandoff(
    request: OwnerHandoffCreateRequest,
    options?: RequestOptions,
  ): Promise<OwnerHandoffMutationResult> {
    return this.createHandoff(request, options);
  }

  /** Owner-only revision or approval of an existing handoff capsule with dual version/hash guards. */
  async mutateHandoff(
    handoffId: string,
    request: OwnerHandoffMutateRequest,
    options?: RequestOptions,
  ): Promise<OwnerHandoffMutationResult> {
    const id = ownerHandoffIdForRequest(handoffId);
    try {
      validateOwnerHandoffMutateRequest(request);
    } catch {
      return fail(
        "invalid_client_options",
        "handoff mutation request is invalid",
      );
    }
    if (request.expectedVersion >= Number.MAX_SAFE_INTEGER) {
      return fail(
        "invalid_client_options",
        "handoff mutation request is invalid",
      );
    }
    const expectedNextVersion = request.expectedVersion + 1;
    const payload = await this.request<unknown>(
      "POST",
      `/v1/owner/handoffs/${encodeURIComponent(id)}/mutations`,
      request,
      options,
      "record",
      true,
      Math.min(this.maxResponseBytes, OWNER_HANDOFF_MUTATION_RESPONSE_BYTES),
    );
    try {
      return ownerHandoffMutationPayload(
        request.mutationId,
        request.operation,
        id,
        expectedNextVersion,
        payload,
      );
    } catch (error) {
      if (
        error instanceof MemoriClientError &&
        error.code === "invalid_response"
      ) {
        return fail("outcome_unknown", "daemon mutation outcome is unknown");
      }
      throw error;
    }
  }

  ownerMutateHandoff(
    handoffId: string,
    request: OwnerHandoffMutateRequest,
    options?: RequestOptions,
  ): Promise<OwnerHandoffMutationResult> {
    return this.mutateHandoff(handoffId, request, options);
  }

  /** Owner-only query for historical committed handoff mutation outcome. */
  async handoffMutationStatus(
    mutationId: string,
    options?: RequestOptions,
  ): Promise<OwnerHandoffMutationStatusResult> {
    const id = ownerHandoffMutationIdForRequest(mutationId);
    const payload = await this.request<unknown>(
      "GET",
      `/v1/owner/handoff-mutations/${encodeURIComponent(id)}`,
      undefined,
      options,
      "record",
      false,
      Math.min(
        this.maxResponseBytes,
        OWNER_HANDOFF_MUTATION_STATUS_RESPONSE_BYTES,
      ),
    );
    return ownerHandoffMutationStatusResult(id, payload);
  }

  ownerHandoffMutationStatus(
    mutationId: string,
    options?: RequestOptions,
  ): Promise<OwnerHandoffMutationStatusResult> {
    return this.handoffMutationStatus(mutationId, options);
  }
}
