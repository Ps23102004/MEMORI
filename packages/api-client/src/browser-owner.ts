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
const OWNER_PROPOSAL_DECISION_RESPONSE_BYTES = 64 * 1024;
const OWNER_PROPOSAL_LIST_RESPONSE_BYTES = 512 * 1024;
const OWNER_PROPOSAL_DETAIL_RESPONSE_BYTES = 512 * 1024;
const MAX_OWNER_PROPOSAL_SERIALIZED_BYTES = 256 * 1024;
const OWNER_MEMORY_LIST_RESPONSE_BYTES = 512 * 1024;
const OWNER_MEMORY_DETAIL_RESPONSE_BYTES = 512 * 1024;
const OWNER_MEMORY_MUTATION_RESPONSE_BYTES = 64 * 1024;
const OWNER_MEMORY_MUTATION_STATUS_RESPONSE_BYTES = 64 * 1024;
const OWNER_MEMORY_HISTORY_RESPONSE_BYTES = 256 * 1024;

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

export type BrowserOwnerDecisionKind =
  "approve" | "edit_and_approve" | "reject" | "merge";

export interface BrowserOwnerDecisionEdit {
  canonicalText: string;
  title?: string;
  type?: BrowserOwnerMemoryType;
  scope?: { kind: BrowserOwnerScopeKind; id?: string; label?: string };
  sensitivity?: BrowserOwnerSensitivity;
  tags?: string[];
}

export interface BrowserOwnerDecisionRequest {
  decision: BrowserOwnerDecisionKind;
  decisionNote?: string;
  editedCandidate?: BrowserOwnerDecisionEdit;
}

export interface BrowserOwnerDecisionApplied {
  memoryId?: string;
  version?: number;
  contentHash?: string;
  deleted?: boolean;
  duplicateIds: string[];
}

export interface BrowserOwnerProposalDecision {
  kind: "owner_proposal_decision";
  schema: "memori-owner-proposal-decision/1";
  vaultId: string;
  vaultRevision: string;
  proposalId: string;
  operation: BrowserOwnerProposalOperation;
  proposalStatus: BrowserOwnerProposalStatus;
  decision: BrowserOwnerDecisionKind;
  decidedAt: string;
  replay: boolean;
  applied: BrowserOwnerDecisionApplied;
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

export type BrowserOwnerMemoryType =
  | "identity"
  | "preference"
  | "boundary"
  | "project"
  | "decision"
  | "procedure"
  | "commitment"
  | "relationship"
  | "correction"
  | "temporary"
  | "handoff"
  | "reference";
export type BrowserOwnerScopeKind =
  "global" | "workspace" | "project" | "person" | "organization" | "topic";
export type BrowserOwnerSensitivity =
  "normal" | "personal" | "private" | "highly_sensitive";
type BrowserOwnerProposalOperation =
  "create" | "update" | "supersede" | "expire" | "delete_request";
type BrowserOwnerProposalStatus =
  "pending" | "approved" | "edited_and_approved" | "rejected" | "merged";

export type BrowserOwnerMemoryMutationOperation =
  "create" | "update" | "supersede" | "expire" | "delete";

export type BrowserOwnerMemoryMutationStatusValue =
  | "pending"
  | "committed"
  | "committed_with_index_rebuild_required"
  | "rejected"
  | "conflict"
  | "cleanup_pending"
  | "outcome_unknown";

export interface BrowserOwnerMemoryCreateRequest {
  mutationId: string;
  title: string;
  canonicalText: string;
  type: BrowserOwnerMemoryType;
  scope?: {
    kind: BrowserOwnerScopeKind;
    id?: string;
  };
  tags?: string[];
  sensitivity?: BrowserOwnerSensitivity;
  sensitivityReasons?: string[];
  importance?: number;
  confidence?: number;
  validity?: {
    validFrom?: string;
    validTo?: string;
    expiresAt?: string;
    lastReviewedAt?: string;
    reviewAfter?: string;
  };
  sharing?: {
    defaultDecision: "deny" | "allow";
    allowedAssistantIds: string[];
    deniedAssistantIds: string[];
    allowedPurposes: string[];
    deniedPurposes: string[];
    allowedProjectIds: string[];
  };
  sourceNote?: string;
}

export type BrowserOwnerMemoryMutationRequest =
  | {
      operation: "update";
      mutationId: string;
      expectedVersion: number;
      patch: {
        title?: string;
        canonicalText?: string;
        type?: BrowserOwnerMemoryType;
        scope?: {
          kind: BrowserOwnerScopeKind;
          id?: string;
        };
        tags?: string[];
        sensitivity?: BrowserOwnerSensitivity;
        sensitivityReasons?: string[];
        importance?: number;
        confidence?: number;
        validity?: {
          validFrom?: string;
          validTo?: string;
          expiresAt?: string;
          lastReviewedAt?: string;
          reviewAfter?: string;
        };
        sharing?: {
          defaultDecision: "deny" | "allow";
          allowedAssistantIds: string[];
          deniedAssistantIds: string[];
          allowedPurposes: string[];
          deniedPurposes: string[];
          allowedProjectIds: string[];
        };
      };
      editNote?: string;
    }
  | {
      operation: "supersede";
      mutationId: string;
      expectedVersion: number;
      replacement: {
        title: string;
        canonicalText: string;
        type: BrowserOwnerMemoryType;
        scope?: {
          kind: BrowserOwnerScopeKind;
          id?: string;
        };
        tags?: string[];
        sensitivity?: BrowserOwnerSensitivity;
        sensitivityReasons?: string[];
        importance?: number;
        confidence?: number;
        validity?: {
          validFrom?: string;
          validTo?: string;
          expiresAt?: string;
          lastReviewedAt?: string;
          reviewAfter?: string;
        };
        sharing?: {
          defaultDecision: "deny" | "allow";
          allowedAssistantIds: string[];
          deniedAssistantIds: string[];
          allowedPurposes: string[];
          deniedPurposes: string[];
          allowedProjectIds: string[];
        };
      };
      supersedeNote?: string;
    }
  | {
      operation: "expire";
      mutationId: string;
      expectedVersion: number;
      expiresAt?: string;
      expireNote?: string;
    }
  | {
      operation: "delete";
      mutationId: string;
      expectedVersion?: number;
      reason: string;
    };

export interface BrowserOwnerMemoryMutationResult {
  kind: "owner_memory_mutation";
  schema: "memori-owner-memory-mutation/1";
  vaultId: string;
  vaultRevision: string;
  mutationId: string;
  operation: BrowserOwnerMemoryMutationOperation;
  status: BrowserOwnerMemoryMutationStatusValue;
  targetMemoryId?: string;
  memoryId?: string;
  version?: number;
  contentHash?: string;
  replay: boolean;
  appliedAt: string;
  deleted?: boolean;
}

export interface BrowserOwnerMemoryMutationStatusResult {
  kind: "owner_memory_mutation_status";
  schema: "memori-owner-memory-mutation-status/1";
  vaultId: string;
  vaultRevision: string;
  mutationId: string;
  operation: BrowserOwnerMemoryMutationOperation;
  status: BrowserOwnerMemoryMutationStatusValue;
  targetMemoryId?: string;
  memoryId?: string;
  version?: number;
  contentHash?: string;
  appliedAt?: string;
  deleted?: boolean;
}

export interface BrowserOwnerMemoryHistoryRequest {
  limit?: number;
  cursor?: number;
}

export interface BrowserOwnerMemoryHistorySummary {
  version: number;
  status: "active" | "archived" | "tombstoned" | "superseded" | "expired";
  title: string;
  scope: {
    kind: BrowserOwnerScopeKind;
    id?: string;
  };
  sensitivity: BrowserOwnerSensitivity;
  updatedAt: string;
  contentHash: string;
  provenanceType: string;
  supersedes: string[];
  supersededBy: string[];
  isCurrent: boolean;
}

export interface BrowserOwnerMemoryHistoryResult {
  kind: "owner_memory_history";
  schema: "memori-owner-memory-history/1";
  vaultId: string;
  vaultRevision: string;
  memoryId: string;
  total: number;
  truncated: boolean;
  nextCursor?: number;
  versions: BrowserOwnerMemoryHistorySummary[];
  contentIncluded: false;
}

export interface BrowserOwnerProposal {
  schemaVersion: 1;
  id: string;
  operation: BrowserOwnerProposalOperation;
  targetMemoryId?: string;
  candidate: {
    canonicalText: string;
    title?: string;
    type?: BrowserOwnerMemoryType;
    scope?: { kind: BrowserOwnerScopeKind; id?: string; label?: string };
    sensitivity?: BrowserOwnerSensitivity;
    tags?: string[];
  };
  rationale: string;
  confidence: number;
  source: {
    assistantId: string;
    sessionId?: string;
    excerpt?: string;
    sourceHash?: string;
    createdAt: string;
  };
  duplicateCandidateIds: string[];
  conflictCandidateIds: string[];
  sensitivityFlags: string[];
  status: BrowserOwnerProposalStatus;
  decidedAt?: string;
  decisionNote?: string;
}

export interface BrowserOwnerProposalSummary {
  id: string;
  operation: BrowserOwnerProposalOperation;
  targetMemoryId?: string;
  candidate: {
    type?: BrowserOwnerMemoryType;
    scope?: { kind: BrowserOwnerScopeKind; id?: string };
    sensitivity?: BrowserOwnerSensitivity;
  };
  confidence: number;
  source: { assistantId: string; createdAt: string };
  duplicateCandidateCount: number;
  conflictCandidateCount: number;
  sensitivityFlagCount: number;
  status: BrowserOwnerProposalStatus;
  decidedAt?: string;
}

export interface BrowserOwnerProposalList {
  kind: "owner_proposal_list";
  schema: "memori-owner-proposals/1";
  vaultId: string;
  vaultRevision: string;
  total: number;
  truncated: boolean;
  contentIncluded: false;
  proposals: BrowserOwnerProposalSummary[];
}

export interface BrowserOwnerProposalMemorySummary {
  id: string;
  title: string;
  type: BrowserOwnerMemoryType;
  status:
    "proposed" | "active" | "disputed" | "superseded" | "expired" | "deleted";
  scope: { kind: BrowserOwnerScopeKind; id?: string };
  sensitivity: BrowserOwnerSensitivity;
  confidence: number;
  version: number;
  updatedAt: string;
  contentIncluded: false;
}

export interface BrowserOwnerProposalDetail {
  kind: "owner_proposal_detail";
  schema: "memori-owner-proposal-detail/1";
  vaultId: string;
  vaultRevision: string;
  proposal: BrowserOwnerProposal;
  relatedMemoryTotal: number;
  relatedMemoryTruncated: boolean;
  relatedMemorySummaries: BrowserOwnerProposalMemorySummary[];
  missingMemoryIds: string[];
  contentIncluded: true;
}

export interface BrowserOwnerMemorySummary {
  id: string;
  title: string;
  type: BrowserOwnerMemoryType;
  status:
    "proposed" | "active" | "disputed" | "superseded" | "expired" | "deleted";
  scope: { kind: BrowserOwnerScopeKind; id?: string };
  sensitivity: BrowserOwnerSensitivity;
  verification: "unverified" | "user_verified" | "system_verified";
  tags: string[];
  tagsTruncated: boolean;
  version: number;
  updatedAt: string;
  contentIncluded: false;
}

export interface BrowserOwnerMemorySearchRequest {
  limit?: number;
  cursor?: string;
  query?: string;
}

export interface BrowserOwnerMemoryListResult {
  kind: "owner_memory_list";
  schema: "memori-owner-memories/1";
  vaultId: string;
  vaultRevision: string;
  total: number;
  truncated: boolean;
  nextCursor?: string;
  contentIncluded: false;
  memories: BrowserOwnerMemorySummary[];
}

export interface BrowserOwnerMemoryDetailRecord {
  schemaVersion: 1;
  id: string;
  vaultId: string;
  title: string;
  canonicalText: string;
  type: BrowserOwnerMemoryType;
  status:
    "proposed" | "active" | "disputed" | "superseded" | "expired" | "deleted";
  scope: { kind: BrowserOwnerScopeKind; id?: string };
  tags: string[];
  sensitivity: BrowserOwnerSensitivity;
  sensitivityReasons: string[];
  importance: number;
  confidence: number;
  verification: "unverified" | "user_verified" | "system_verified";
  provenance: Array<{
    source: string;
    session?: string;
    turn?: number;
    agentId?: string;
    observedAt?: string;
  }>;
  validity: {
    validFrom?: string;
    validTo?: string;
    expiresAt?: string;
    lastReviewedAt?: string;
    reviewAfter?: string;
  };
  sharing: {
    defaultDecision: "deny" | "allow";
    allowedAssistantIds: string[];
    deniedAssistantIds: string[];
    allowedPurposes: string[];
    deniedPurposes: string[];
    allowedProjectIds: string[];
  };
  relations: {
    supersedes: string[];
    supersededBy: string[];
    contradicts: string[];
    duplicates: string[];
    derivedFrom: string[];
    related: string[];
  };
  contentHash: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  createdBy: "user" | "assistant_proposal" | "import" | "migration";
}

export interface BrowserOwnerMemoryDetailResult {
  kind: "owner_memory_detail";
  schema: "memori-owner-memory-detail/1";
  vaultId: string;
  vaultRevision: string;
  memory: BrowserOwnerMemoryDetailRecord;
  contentIncluded: true;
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
  proposalList(
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerProposalList>>;
  proposalDetail(
    proposalId: string,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerProposalDetail>>;
  /**
   * Decide one pending proposal (approve, edit-and-approve, reject, merge).
   * A protected CSRF POST: the outcome is never retried blindly; an
   * unconfirmable outcome returns outcome_unknown for explicit resolution.
   */
  proposalDecision(
    proposalId: string,
    request: BrowserOwnerDecisionRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerProposalDecision>>;
  createMemory(
    request: BrowserOwnerMemoryCreateRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerMemoryMutationResult>>;
  ownerCreateMemory(
    request: BrowserOwnerMemoryCreateRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerMemoryMutationResult>>;
  mutateMemory(
    memoryId: string,
    mutation: BrowserOwnerMemoryMutationRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerMemoryMutationResult>>;
  ownerMutateMemory(
    memoryId: string,
    mutation: BrowserOwnerMemoryMutationRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerMemoryMutationResult>>;
  memoryHistory(
    memoryId: string,
    request?: BrowserOwnerMemoryHistoryRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerMemoryHistoryResult>>;
  ownerMemoryHistory(
    memoryId: string,
    request?: BrowserOwnerMemoryHistoryRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerMemoryHistoryResult>>;
  memoryMutationStatus(
    mutationId: string,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerMemoryMutationStatusResult>>;
  ownerMemoryMutationStatus(
    mutationId: string,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerMemoryMutationStatusResult>>;
  memoryList(
    request?: BrowserOwnerMemorySearchRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerMemoryListResult>>;
  memoryDetail(
    memoryId: string,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerMemoryDetailResult>>;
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
  required: readonly string[],
  optional: readonly string[] = [],
): Record<string, unknown> | undefined {
  if (!isRecord(value)) return;
  const actual = Object.keys(value).sort();
  const allowed = new Set([...required, ...optional]);
  if (
    actual.some((key) => !allowed.has(key)) ||
    required.some((key) => !Object.hasOwn(value, key))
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

function boundedUtf8(
  value: unknown,
  maximum: number,
  allowEmpty = false,
): string | undefined {
  if (
    typeof value !== "string" ||
    (!allowEmpty && value.length === 0) ||
    value.includes("\0") ||
    hasUnpairedSurrogate(value) ||
    new TextEncoder().encode(value).byteLength > maximum
  )
    return;
  return value;
}

function proposalId(value: unknown, maximum = 128): string | undefined {
  const id = boundedUtf8(value, maximum);
  if (id === undefined) return;
  const lower = id.toLowerCase();
  if (
    !/^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/.test(id) ||
    [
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
    ].includes(lower) ||
    /^(?:com|lpt)[1-9]$/.test(lower) ||
    lower.startsWith("tmp") ||
    lower.startsWith("temp") ||
    lower.endsWith("tmp") ||
    lower.endsWith("temp")
  )
    return;
  return id;
}

function proposalAssistantId(value: unknown): string | undefined {
  return value === "owner" ? value : proposalId(value, 64);
}

function canonicalIso(value: unknown): string | undefined {
  const iso = boundedUtf8(value, 32);
  if (iso === undefined) return;
  const milliseconds = Date.parse(iso);
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(iso) ||
    !Number.isFinite(milliseconds) ||
    new Date(milliseconds).toISOString() !== iso
  )
    return;
  return iso;
}

function unit(value: unknown): number | undefined {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 1
    ? value
    : undefined;
}

function proposalScope(
  value: unknown,
  allowLabel = true,
): { kind: BrowserOwnerScopeKind; id?: string; label?: string } | undefined {
  const scope = exactRecord(
    value,
    ["kind"],
    allowLabel ? ["id", "label"] : ["id"],
  );
  if (
    scope === undefined ||
    (scope.kind !== "global" &&
      scope.kind !== "workspace" &&
      scope.kind !== "project" &&
      scope.kind !== "person" &&
      scope.kind !== "organization" &&
      scope.kind !== "topic")
  )
    return;
  const hasId = Object.hasOwn(scope, "id");
  if ((scope.kind === "global" && hasId) || (scope.kind !== "global" && !hasId))
    return;
  const id = hasId ? proposalId(scope.id) : undefined;
  const label =
    allowLabel && Object.hasOwn(scope, "label")
      ? boundedUtf8(scope.label, 256)
      : undefined;
  if (
    (hasId && id === undefined) ||
    (allowLabel && Object.hasOwn(scope, "label") && label === undefined)
  )
    return;
  return {
    kind: scope.kind,
    ...(id === undefined ? {} : { id }),
    ...(label === undefined ? {} : { label }),
  };
}

function proposalIdArray(
  value: unknown,
  maximum: number,
): string[] | undefined {
  if (!Array.isArray(value) || value.length > maximum) return;
  const ids = value.map((item) => proposalId(item));
  if (ids.some((id) => id === undefined)) return;
  const normalized = ids as string[];
  return new Set(normalized).size === normalized.length
    ? normalized
    : undefined;
}

function proposalTextArray(
  value: unknown,
  maximumItems: number,
  maximumBytes: number,
): string[] | undefined {
  if (!Array.isArray(value) || value.length > maximumItems) return;
  const text = value.map((item) => boundedUtf8(item, maximumBytes));
  if (text.some((item) => item === undefined)) return;
  const normalized = text as string[];
  return new Set(normalized).size === normalized.length
    ? normalized
    : undefined;
}

function memoryType(value: unknown): BrowserOwnerMemoryType | undefined {
  return value === "identity" ||
    value === "preference" ||
    value === "boundary" ||
    value === "project" ||
    value === "decision" ||
    value === "procedure" ||
    value === "commitment" ||
    value === "relationship" ||
    value === "correction" ||
    value === "temporary" ||
    value === "handoff" ||
    value === "reference"
    ? value
    : undefined;
}

function sensitivity(value: unknown): BrowserOwnerSensitivity | undefined {
  return value === "normal" ||
    value === "personal" ||
    value === "private" ||
    value === "highly_sensitive"
    ? value
    : undefined;
}

function proposalStatus(
  value: unknown,
): BrowserOwnerProposalStatus | undefined {
  return value === "pending" ||
    value === "approved" ||
    value === "edited_and_approved" ||
    value === "rejected" ||
    value === "merged"
    ? value
    : undefined;
}

function proposalOperation(
  value: unknown,
): BrowserOwnerProposalOperation | undefined {
  return value === "create" ||
    value === "update" ||
    value === "supersede" ||
    value === "expire" ||
    value === "delete_request"
    ? value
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

function parseProposal(value: unknown): BrowserOwnerProposal | undefined {
  const row = exactRecord(
    value,
    [
      "schemaVersion",
      "id",
      "operation",
      "candidate",
      "rationale",
      "confidence",
      "source",
      "duplicateCandidateIds",
      "conflictCandidateIds",
      "sensitivityFlags",
      "status",
    ],
    ["targetMemoryId", "decidedAt", "decisionNote"],
  );
  if (row === undefined || row.schemaVersion !== 1) return;
  const id = proposalId(row.id);
  const operation = proposalOperation(row.operation);
  const status = proposalStatus(row.status);
  const hasTarget = Object.hasOwn(row, "targetMemoryId");
  const targetMemoryId = hasTarget ? proposalId(row.targetMemoryId) : undefined;
  if (
    id === undefined ||
    operation === undefined ||
    status === undefined ||
    (hasTarget && targetMemoryId === undefined) ||
    (operation === "create" && hasTarget) ||
    (operation !== "create" && !hasTarget)
  )
    return;

  const candidate = exactRecord(
    row.candidate,
    ["canonicalText"],
    ["title", "type", "scope", "sensitivity", "tags"],
  );
  const source = exactRecord(
    row.source,
    ["assistantId", "createdAt"],
    ["sessionId", "excerpt", "sourceHash"],
  );
  if (candidate === undefined || source === undefined) return;
  const canonicalText = boundedUtf8(candidate.canonicalText, 32_000);
  const title = Object.hasOwn(candidate, "title")
    ? boundedUtf8(candidate.title, 512, true)
    : undefined;
  const type = Object.hasOwn(candidate, "type")
    ? memoryType(candidate.type)
    : undefined;
  const scope = Object.hasOwn(candidate, "scope")
    ? proposalScope(candidate.scope)
    : undefined;
  const candidateSensitivity = Object.hasOwn(candidate, "sensitivity")
    ? sensitivity(candidate.sensitivity)
    : undefined;
  const tags = Object.hasOwn(candidate, "tags")
    ? proposalTextArray(candidate.tags, 256, 128)
    : undefined;
  const assistantId = proposalAssistantId(source.assistantId);
  const sessionId = Object.hasOwn(source, "sessionId")
    ? proposalId(source.sessionId, 256)
    : undefined;
  const excerpt = Object.hasOwn(source, "excerpt")
    ? boundedUtf8(source.excerpt, 8_000, true)
    : undefined;
  const sourceHash = Object.hasOwn(source, "sourceHash")
    ? boundedUtf8(source.sourceHash, 64)
    : undefined;
  const createdAt = canonicalIso(source.createdAt);
  const rationale = boundedUtf8(row.rationale, 8_000);
  const confidence = unit(row.confidence);
  const duplicateCandidateIds = proposalIdArray(row.duplicateCandidateIds, 256);
  const conflictCandidateIds = proposalIdArray(row.conflictCandidateIds, 256);
  const sensitivityFlags = proposalTextArray(row.sensitivityFlags, 64, 256);
  const hasDecisionAt = Object.hasOwn(row, "decidedAt");
  const decidedAt = hasDecisionAt ? canonicalIso(row.decidedAt) : undefined;
  const hasDecisionNote = Object.hasOwn(row, "decisionNote");
  const decisionNote = hasDecisionNote
    ? boundedUtf8(row.decisionNote, 4_000)
    : undefined;
  if (
    canonicalText === undefined ||
    (Object.hasOwn(candidate, "title") && title === undefined) ||
    (Object.hasOwn(candidate, "type") && type === undefined) ||
    (Object.hasOwn(candidate, "scope") && scope === undefined) ||
    (Object.hasOwn(candidate, "sensitivity") &&
      candidateSensitivity === undefined) ||
    (Object.hasOwn(candidate, "tags") && tags === undefined) ||
    assistantId === undefined ||
    (Object.hasOwn(source, "sessionId") && sessionId === undefined) ||
    (Object.hasOwn(source, "excerpt") && excerpt === undefined) ||
    (Object.hasOwn(source, "sourceHash") &&
      (sourceHash === undefined || !/^[0-9a-f]{64}$/.test(sourceHash))) ||
    createdAt === undefined ||
    duplicateCandidateIds === undefined ||
    conflictCandidateIds === undefined ||
    sensitivityFlags === undefined ||
    rationale === undefined ||
    confidence === undefined ||
    (status === "pending" && (hasDecisionAt || hasDecisionNote)) ||
    (status !== "pending" && (!hasDecisionAt || decidedAt === undefined)) ||
    (hasDecisionNote && decisionNote === undefined)
  )
    return;
  const proposal: BrowserOwnerProposal = {
    schemaVersion: 1,
    id,
    operation,
    ...(targetMemoryId === undefined ? {} : { targetMemoryId }),
    candidate: {
      canonicalText,
      ...(title === undefined ? {} : { title }),
      ...(type === undefined ? {} : { type }),
      ...(scope === undefined ? {} : { scope }),
      ...(candidateSensitivity === undefined
        ? {}
        : { sensitivity: candidateSensitivity }),
      ...(tags === undefined ? {} : { tags }),
    },
    rationale,
    confidence,
    source: {
      assistantId,
      ...(sessionId === undefined ? {} : { sessionId }),
      ...(excerpt === undefined ? {} : { excerpt }),
      ...(sourceHash === undefined ? {} : { sourceHash }),
      createdAt,
    },
    duplicateCandidateIds,
    conflictCandidateIds,
    sensitivityFlags,
    status,
    ...(decidedAt === undefined ? {} : { decidedAt }),
    ...(decisionNote === undefined ? {} : { decisionNote }),
  };
  if (
    new TextEncoder().encode(JSON.stringify(proposal)).byteLength >
    MAX_OWNER_PROPOSAL_SERIALIZED_BYTES
  )
    return;
  return proposal;
}

function proposalRelatedIds(proposal: BrowserOwnerProposal): string[] {
  return [
    ...(proposal.targetMemoryId === undefined ? [] : [proposal.targetMemoryId]),
    ...proposal.duplicateCandidateIds,
    ...proposal.conflictCandidateIds,
  ].filter((id, index, all) => all.indexOf(id) === index);
}

function parseProposalSummary(
  value: unknown,
): BrowserOwnerProposalSummary | undefined {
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
  if (row === undefined) return;
  const id = proposalId(row.id);
  const operation = proposalOperation(row.operation);
  const status = proposalStatus(row.status);
  const hasTarget = Object.hasOwn(row, "targetMemoryId");
  const targetMemoryId = hasTarget ? proposalId(row.targetMemoryId) : undefined;
  const candidate = exactRecord(
    row.candidate,
    [],
    ["type", "scope", "sensitivity"],
  );
  const source = exactRecord(row.source, ["assistantId", "createdAt"]);
  const type =
    candidate !== undefined && Object.hasOwn(candidate, "type")
      ? memoryType(candidate.type)
      : undefined;
  const scope =
    candidate !== undefined && Object.hasOwn(candidate, "scope")
      ? proposalScope(candidate.scope, false)
      : undefined;
  const candidateSensitivity =
    candidate !== undefined && Object.hasOwn(candidate, "sensitivity")
      ? sensitivity(candidate.sensitivity)
      : undefined;
  const assistantId =
    source === undefined ? undefined : proposalAssistantId(source.assistantId);
  const createdAt =
    source === undefined ? undefined : canonicalIso(source.createdAt);
  const hasDecisionAt = Object.hasOwn(row, "decidedAt");
  const decidedAt = hasDecisionAt ? canonicalIso(row.decidedAt) : undefined;
  const confidence = unit(row.confidence);
  const duplicateCandidateCount = nonnegativeInteger(
    row.duplicateCandidateCount,
  );
  const conflictCandidateCount = nonnegativeInteger(row.conflictCandidateCount);
  const sensitivityFlagCount = nonnegativeInteger(row.sensitivityFlagCount);
  if (
    id === undefined ||
    operation === undefined ||
    status === undefined ||
    candidate === undefined ||
    source === undefined ||
    (hasTarget && targetMemoryId === undefined) ||
    (operation === "create" && hasTarget) ||
    (operation !== "create" && !hasTarget) ||
    (Object.hasOwn(candidate, "type") && type === undefined) ||
    (Object.hasOwn(candidate, "scope") && scope === undefined) ||
    (Object.hasOwn(candidate, "sensitivity") &&
      candidateSensitivity === undefined) ||
    assistantId === undefined ||
    createdAt === undefined ||
    confidence === undefined ||
    duplicateCandidateCount === undefined ||
    duplicateCandidateCount > 256 ||
    conflictCandidateCount === undefined ||
    conflictCandidateCount > 256 ||
    sensitivityFlagCount === undefined ||
    sensitivityFlagCount > 64 ||
    (status === "pending" && hasDecisionAt) ||
    (status !== "pending" && (!hasDecisionAt || decidedAt === undefined))
  )
    return;
  return {
    id,
    operation,
    ...(targetMemoryId === undefined ? {} : { targetMemoryId }),
    candidate: {
      ...(type === undefined ? {} : { type }),
      ...(scope === undefined
        ? {}
        : {
            scope: {
              kind: scope.kind,
              ...(scope.id === undefined ? {} : { id: scope.id }),
            },
          }),
      ...(candidateSensitivity === undefined
        ? {}
        : { sensitivity: candidateSensitivity }),
    },
    confidence,
    source: { assistantId, createdAt },
    duplicateCandidateCount,
    conflictCandidateCount,
    sensitivityFlagCount,
    status,
    ...(decidedAt === undefined ? {} : { decidedAt }),
  };
}

function parseProposalList(
  value: unknown,
): BrowserOwnerProposalList | undefined {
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
    row === undefined ||
    row.kind !== "owner_proposal_list" ||
    row.schema !== "memori-owner-proposals/1" ||
    row.contentIncluded !== false ||
    typeof row.truncated !== "boolean" ||
    !Array.isArray(row.proposals) ||
    row.proposals.length > 128
  )
    return;
  const vaultId = proposalId(row.vaultId);
  const vaultRevision = boundedUtf8(row.vaultRevision, 10);
  const total = nonnegativeInteger(row.total);
  const proposals = row.proposals.map(parseProposalSummary);
  if (
    vaultId === undefined ||
    vaultRevision === undefined ||
    !/^(?:0|[1-9]\d{0,9})$/.test(vaultRevision) ||
    Number(vaultRevision) > 2_147_483_647 ||
    total === undefined ||
    total > 1_024 ||
    proposals.some((proposal) => proposal === undefined) ||
    proposals.length !== Math.min(total, 128) ||
    row.truncated !== total > proposals.length
  )
    return;
  const normalized = proposals as BrowserOwnerProposalSummary[];
  if (
    new Set(normalized.map((proposal) => proposal.id)).size !==
    normalized.length
  )
    return;
  return {
    kind: "owner_proposal_list",
    schema: "memori-owner-proposals/1",
    vaultId,
    vaultRevision,
    total,
    truncated: row.truncated,
    contentIncluded: false,
    proposals: normalized,
  };
}

function parseProposalMemorySummary(
  value: unknown,
): BrowserOwnerProposalMemorySummary | undefined {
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
  if (row === undefined || row.contentIncluded !== false) return;
  const id = proposalId(row.id);
  const title = boundedUtf8(row.title, 512);
  const type = memoryType(row.type);
  const scope = proposalScope(row.scope, false);
  const recordSensitivity = sensitivity(row.sensitivity);
  const confidence = unit(row.confidence);
  const version = nonnegativeInteger(row.version);
  const updatedAt = canonicalIso(row.updatedAt);
  if (
    id === undefined ||
    title === undefined ||
    type === undefined ||
    (row.status !== "proposed" &&
      row.status !== "active" &&
      row.status !== "disputed" &&
      row.status !== "superseded" &&
      row.status !== "expired" &&
      row.status !== "deleted") ||
    scope === undefined ||
    recordSensitivity === undefined ||
    confidence === undefined ||
    version === undefined ||
    version < 1 ||
    updatedAt === undefined
  )
    return;
  return {
    id,
    title,
    type,
    status: row.status,
    scope: {
      kind: scope.kind,
      ...(scope.id === undefined ? {} : { id: scope.id }),
    },
    sensitivity: recordSensitivity,
    confidence,
    version,
    updatedAt,
    contentIncluded: false,
  };
}

function parseProposalDetail(
  value: unknown,
): BrowserOwnerProposalDetail | undefined {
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
    row === undefined ||
    row.kind !== "owner_proposal_detail" ||
    row.schema !== "memori-owner-proposal-detail/1" ||
    row.contentIncluded !== true ||
    typeof row.relatedMemoryTruncated !== "boolean" ||
    !Array.isArray(row.relatedMemorySummaries) ||
    !Array.isArray(row.missingMemoryIds) ||
    row.relatedMemorySummaries.length > 64 ||
    row.missingMemoryIds.length > 64
  )
    return;
  const vaultId = proposalId(row.vaultId);
  const vaultRevision = boundedUtf8(row.vaultRevision, 10);
  const proposal = parseProposal(row.proposal);
  const relatedMemoryTotal = nonnegativeInteger(row.relatedMemoryTotal);
  const relatedMemorySummaries = row.relatedMemorySummaries.map(
    parseProposalMemorySummary,
  );
  const missingMemoryIds = row.missingMemoryIds.map((id) => proposalId(id));
  if (
    vaultId === undefined ||
    vaultRevision === undefined ||
    !/^(?:0|[1-9]\d{0,9})$/.test(vaultRevision) ||
    Number(vaultRevision) > 2_147_483_647 ||
    proposal === undefined ||
    relatedMemoryTotal === undefined ||
    relatedMemoryTotal > 513 ||
    relatedMemorySummaries.some((summary) => summary === undefined) ||
    missingMemoryIds.some((id) => id === undefined)
  )
    return;
  const summaries =
    relatedMemorySummaries as BrowserOwnerProposalMemorySummary[];
  const missing = missingMemoryIds as string[];
  const listedIds = [...summaries.map((summary) => summary.id), ...missing];
  const expectedRelatedIds = proposalRelatedIds(proposal);
  const reviewedRelatedIds = expectedRelatedIds.slice(0, 64);
  if (
    new Set(listedIds).size !== listedIds.length ||
    relatedMemoryTotal !== expectedRelatedIds.length ||
    listedIds.length !== Math.min(relatedMemoryTotal, 64) ||
    listedIds.some((id) => !reviewedRelatedIds.includes(id)) ||
    reviewedRelatedIds.some((id) => !listedIds.includes(id)) ||
    row.relatedMemoryTruncated !== relatedMemoryTotal > listedIds.length
  )
    return;
  return {
    kind: "owner_proposal_detail",
    schema: "memori-owner-proposal-detail/1",
    vaultId,
    vaultRevision,
    proposal,
    relatedMemoryTotal,
    relatedMemoryTruncated: row.relatedMemoryTruncated,
    relatedMemorySummaries: summaries,
    missingMemoryIds: missing,
    contentIncluded: true,
  };
}

function parseDecisionApplied(
  value: unknown,
): BrowserOwnerDecisionApplied | undefined {
  const row = exactRecord(
    value,
    ["duplicateIds"],
    ["memoryId", "version", "contentHash", "deleted"],
  );
  if (row === undefined || !Array.isArray(row.duplicateIds)) return;
  if (row.duplicateIds.length > 256) return;
  const duplicateIds = row.duplicateIds.map((id) => proposalId(id));
  if (duplicateIds.some((id) => id === undefined)) return;
  const memoryId =
    row.memoryId === undefined ? undefined : proposalId(row.memoryId);
  const version =
    row.version === undefined ? undefined : nonnegativeInteger(row.version);
  const contentHash =
    row.contentHash !== undefined &&
    typeof row.contentHash === "string" &&
    /^[0-9a-f]{64}$/.test(row.contentHash)
      ? row.contentHash
      : undefined;
  if (
    (row.contentHash !== undefined && contentHash === undefined) ||
    (row.memoryId !== undefined && memoryId === undefined) ||
    (row.version !== undefined && (version === undefined || version < 1)) ||
    (row.deleted !== undefined && typeof row.deleted !== "boolean")
  )
    return;
  return {
    ...(memoryId === undefined ? {} : { memoryId }),
    ...(version === undefined ? {} : { version }),
    ...(contentHash === undefined ? {} : { contentHash }),
    ...(row.deleted === undefined ? {} : { deleted: row.deleted }),
    duplicateIds: duplicateIds as string[],
  };
}

function parseProposalDecision(
  value: unknown,
  expectedProposalId: string,
): BrowserOwnerProposalDecision | undefined {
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
    row === undefined ||
    row.kind !== "owner_proposal_decision" ||
    row.schema !== "memori-owner-proposal-decision/1" ||
    typeof row.replay !== "boolean"
  )
    return;
  const vaultId = proposalId(row.vaultId);
  const vaultRevision = boundedUtf8(row.vaultRevision, 10);
  const proposalIdParsed = proposalId(row.proposalId);
  const decidedAt = canonicalIso(row.decidedAt);
  const applied = parseDecisionApplied(row.applied);
  if (
    vaultId === undefined ||
    vaultRevision === undefined ||
    proposalIdParsed !== expectedProposalId ||
    decidedAt === undefined ||
    applied === undefined ||
    !/^(?:0|[1-9]\d{0,9})$/.test(vaultRevision) ||
    Number(vaultRevision) > 2_147_483_647
  )
    return;
  const operation = row.operation;
  const proposalStatus = row.proposalStatus;
  const decision = row.decision;
  if (
    (operation !== "create" &&
      operation !== "update" &&
      operation !== "supersede" &&
      operation !== "expire" &&
      operation !== "delete_request") ||
    (proposalStatus !== "approved" &&
      proposalStatus !== "edited_and_approved" &&
      proposalStatus !== "rejected" &&
      proposalStatus !== "merged") ||
    (decision !== "approve" &&
      decision !== "edit_and_approve" &&
      decision !== "reject" &&
      decision !== "merge")
  )
    return;
  if (
    (decision === "approve" && proposalStatus !== "approved") ||
    (decision === "edit_and_approve" &&
      proposalStatus !== "edited_and_approved") ||
    (decision === "reject" && proposalStatus !== "rejected") ||
    (decision === "merge" && proposalStatus !== "merged")
  )
    return;
  return {
    kind: "owner_proposal_decision",
    schema: "memori-owner-proposal-decision/1",
    vaultId,
    vaultRevision,
    proposalId: proposalIdParsed,
    operation,
    proposalStatus,
    decision,
    decidedAt,
    replay: row.replay,
    applied,
  };
}

function parseBrowserOwnerMemorySummary(
  value: unknown,
): BrowserOwnerMemorySummary | undefined {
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
    row === undefined ||
    row.contentIncluded !== false ||
    typeof row.tagsTruncated !== "boolean" ||
    !Array.isArray(row.tags) ||
    row.tags.length > 32
  )
    return;
  const id = proposalId(row.id as string);
  const title = boundedUtf8(row.title, 512);
  const type = memoryType(row.type);
  const scope = proposalScope(row.scope, false);
  const recordSensitivity = sensitivity(row.sensitivity);
  const version = nonnegativeInteger(row.version);
  const updatedAt = canonicalIso(row.updatedAt);
  if (
    id === undefined ||
    title === undefined ||
    type === undefined ||
    (row.status !== "proposed" &&
      row.status !== "active" &&
      row.status !== "disputed" &&
      row.status !== "superseded" &&
      row.status !== "expired" &&
      row.status !== "deleted") ||
    scope === undefined ||
    recordSensitivity === undefined ||
    (row.verification !== "unverified" &&
      row.verification !== "user_verified" &&
      row.verification !== "system_verified") ||
    version === undefined ||
    version < 1 ||
    updatedAt === undefined
  )
    return;
  const tags: string[] = [];
  for (const t of row.tags) {
    const parsedTag = boundedUtf8(t, 128);
    if (parsedTag === undefined) return;
    tags.push(parsedTag);
  }
  return {
    id,
    title,
    type,
    status: row.status,
    scope: {
      kind: scope.kind,
      ...(scope.id === undefined ? {} : { id: scope.id }),
    },
    sensitivity: recordSensitivity,
    verification: row.verification,
    tags,
    tagsTruncated: row.tagsTruncated,
    version,
    updatedAt,
    contentIncluded: false,
  };
}

function parseBrowserOwnerMemoryListResult(
  value: unknown,
): BrowserOwnerMemoryListResult | undefined {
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
    row === undefined ||
    row.kind !== "owner_memory_list" ||
    row.schema !== "memori-owner-memories/1" ||
    row.contentIncluded !== false ||
    typeof row.truncated !== "boolean" ||
    !Array.isArray(row.memories) ||
    row.memories.length > 128
  )
    return;
  const vaultId = proposalId(row.vaultId as string);
  const vaultRevision = boundedUtf8(row.vaultRevision, 10);
  const total = nonnegativeInteger(row.total);
  if (
    vaultId === undefined ||
    vaultRevision === undefined ||
    !/^(?:0|[1-9]\d{0,9})$/.test(vaultRevision) ||
    Number(vaultRevision) > 2_147_483_647 ||
    total === undefined ||
    total > 10_000
  )
    return;
  const memories: BrowserOwnerMemorySummary[] = [];
  for (const item of row.memories) {
    const parsed = parseBrowserOwnerMemorySummary(item);
    if (parsed === undefined) return;
    memories.push(parsed);
  }
  for (let i = 1; i < memories.length; i++) {
    if (!(memories[i - 1]!.id < memories[i]!.id)) return;
  }
  let nextCursor: string | undefined;
  if (row.nextCursor !== undefined) {
    nextCursor = proposalId(row.nextCursor as string);
    if (nextCursor === undefined) return;
  }
  return {
    kind: "owner_memory_list",
    schema: "memori-owner-memories/1",
    vaultId,
    vaultRevision,
    total,
    truncated: row.truncated,
    ...(nextCursor !== undefined ? { nextCursor } : {}),
    contentIncluded: false,
    memories,
  };
}

function parseBrowserOwnerMemoryDetailResult(
  value: unknown,
  expectedId?: string,
): BrowserOwnerMemoryDetailResult | undefined {
  const row = exactRecord(value, [
    "kind",
    "schema",
    "vaultId",
    "vaultRevision",
    "memory",
    "contentIncluded",
  ]);
  if (
    row === undefined ||
    row.kind !== "owner_memory_detail" ||
    row.schema !== "memori-owner-memory-detail/1" ||
    row.contentIncluded !== true ||
    !isRecord(row.memory)
  )
    return;
  const vaultId = proposalId(row.vaultId as string);
  const vaultRevision = boundedUtf8(row.vaultRevision, 10);
  if (
    vaultId === undefined ||
    vaultRevision === undefined ||
    !/^(?:0|[1-9]\d{0,9})$/.test(vaultRevision) ||
    Number(vaultRevision) > 2_147_483_647
  )
    return;
  const m = row.memory;
  const id = proposalId(m.id as string);
  if (id === undefined || (expectedId !== undefined && id !== expectedId))
    return;
  if (m.vaultId !== vaultId) return;
  const title = boundedUtf8(m.title, 512);
  const canonicalText = boundedUtf8(m.canonicalText, 32_000);
  const type = memoryType(m.type);
  const recordSensitivity = sensitivity(m.sensitivity);
  const version = nonnegativeInteger(m.version);
  const createdAt = canonicalIso(m.createdAt);
  const updatedAt = canonicalIso(m.updatedAt);
  const contentHash = boundedUtf8(m.contentHash, 64);
  if (
    title === undefined ||
    canonicalText === undefined ||
    type === undefined ||
    recordSensitivity === undefined ||
    version === undefined ||
    version < 1 ||
    createdAt === undefined ||
    updatedAt === undefined ||
    contentHash === undefined ||
    !/^[0-9a-f]{64}$/.test(contentHash)
  )
    return;
  if (
    m.status !== "proposed" &&
    m.status !== "active" &&
    m.status !== "disputed" &&
    m.status !== "superseded" &&
    m.status !== "expired" &&
    m.status !== "deleted"
  )
    return;
  if (
    m.verification !== "unverified" &&
    m.verification !== "user_verified" &&
    m.verification !== "system_verified"
  )
    return;

  return {
    kind: "owner_memory_detail",
    schema: "memori-owner-memory-detail/1",
    vaultId,
    vaultRevision,
    memory: m as unknown as BrowserOwnerMemoryDetailRecord,
    contentIncluded: true,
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

function parseBrowserOwnerMemoryMutationResult(
  value: unknown,
  expectedMutationId: string,
): BrowserOwnerMemoryMutationResult | undefined {
  const row = exactRecord(
    value,
    [
      "kind",
      "schema",
      "vaultId",
      "vaultRevision",
      "mutationId",
      "operation",
      "status",
      "replay",
      "appliedAt",
    ],
    ["targetMemoryId", "memoryId", "version", "contentHash", "deleted"],
  );
  if (
    row === undefined ||
    row.kind !== "owner_memory_mutation" ||
    row.schema !== "memori-owner-memory-mutation/1" ||
    typeof row.replay !== "boolean"
  )
    return;
  const vaultId = proposalId(row.vaultId as string);
  const vaultRevision = boundedUtf8(row.vaultRevision, 128);
  const mutationIdParsed = proposalId(row.mutationId as string);
  const appliedAt = canonicalIso(row.appliedAt);
  if (
    vaultId === undefined ||
    vaultRevision === undefined ||
    mutationIdParsed !== expectedMutationId ||
    appliedAt === undefined
  )
    return;
  const op = row.operation;
  if (
    op !== "create" &&
    op !== "update" &&
    op !== "supersede" &&
    op !== "expire" &&
    op !== "delete"
  )
    return;
  const status = row.status;
  if (
    status !== "pending" &&
    status !== "committed" &&
    status !== "committed_with_index_rebuild_required" &&
    status !== "rejected" &&
    status !== "conflict" &&
    status !== "cleanup_pending" &&
    status !== "outcome_unknown"
  )
    return;

  let targetMemoryId: string | undefined;
  if (row.targetMemoryId !== undefined) {
    targetMemoryId = proposalId(row.targetMemoryId as string);
    if (targetMemoryId === undefined) return;
  }
  let memoryId: string | undefined;
  if (row.memoryId !== undefined) {
    memoryId = proposalId(row.memoryId as string);
    if (memoryId === undefined) return;
  }
  let version: number | undefined;
  if (row.version !== undefined) {
    if (
      typeof row.version !== "number" ||
      !Number.isSafeInteger(row.version) ||
      row.version < 1
    )
      return;
    version = row.version;
  }
  let contentHash: string | undefined;
  if (row.contentHash !== undefined) {
    if (
      typeof row.contentHash !== "string" ||
      !/^[0-9a-f]{64}$/.test(row.contentHash)
    )
      return;
    contentHash = row.contentHash;
  }
  let deleted: boolean | undefined;
  if (row.deleted !== undefined) {
    if (typeof row.deleted !== "boolean") return;
    deleted = row.deleted;
  }

  return {
    kind: "owner_memory_mutation",
    schema: "memori-owner-memory-mutation/1",
    vaultId,
    vaultRevision,
    mutationId: mutationIdParsed,
    operation: op,
    status,
    ...(targetMemoryId !== undefined ? { targetMemoryId } : {}),
    ...(memoryId !== undefined ? { memoryId } : {}),
    ...(version !== undefined ? { version } : {}),
    ...(contentHash !== undefined ? { contentHash } : {}),
    replay: row.replay,
    appliedAt,
    ...(deleted !== undefined ? { deleted } : {}),
  };
}

function parseBrowserOwnerMemoryMutationStatusResult(
  value: unknown,
  expectedMutationId: string,
): BrowserOwnerMemoryMutationStatusResult | undefined {
  const row = exactRecord(
    value,
    [
      "kind",
      "schema",
      "vaultId",
      "vaultRevision",
      "mutationId",
      "operation",
      "status",
    ],
    [
      "targetMemoryId",
      "memoryId",
      "version",
      "contentHash",
      "appliedAt",
      "deleted",
    ],
  );
  if (
    row === undefined ||
    row.kind !== "owner_memory_mutation_status" ||
    row.schema !== "memori-owner-memory-mutation-status/1"
  )
    return;
  const vaultId = proposalId(row.vaultId as string);
  const vaultRevision = boundedUtf8(row.vaultRevision, 128);
  const mutationIdParsed = proposalId(row.mutationId as string);
  if (
    vaultId === undefined ||
    vaultRevision === undefined ||
    mutationIdParsed !== expectedMutationId
  )
    return;
  const op = row.operation;
  if (
    op !== "create" &&
    op !== "update" &&
    op !== "supersede" &&
    op !== "expire" &&
    op !== "delete"
  )
    return;
  const status = row.status;
  if (
    status !== "pending" &&
    status !== "committed" &&
    status !== "committed_with_index_rebuild_required" &&
    status !== "rejected" &&
    status !== "conflict" &&
    status !== "cleanup_pending" &&
    status !== "outcome_unknown"
  )
    return;

  let targetMemoryId: string | undefined;
  if (row.targetMemoryId !== undefined) {
    targetMemoryId = proposalId(row.targetMemoryId as string);
    if (targetMemoryId === undefined) return;
  }
  let memoryId: string | undefined;
  if (row.memoryId !== undefined) {
    memoryId = proposalId(row.memoryId as string);
    if (memoryId === undefined) return;
  }
  let version: number | undefined;
  if (row.version !== undefined) {
    if (
      typeof row.version !== "number" ||
      !Number.isSafeInteger(row.version) ||
      row.version < 1
    )
      return;
    version = row.version;
  }
  let contentHash: string | undefined;
  if (row.contentHash !== undefined) {
    if (
      typeof row.contentHash !== "string" ||
      !/^[0-9a-f]{64}$/.test(row.contentHash)
    )
      return;
    contentHash = row.contentHash;
  }
  let appliedAt: string | undefined;
  if (row.appliedAt !== undefined) {
    appliedAt = canonicalIso(row.appliedAt);
    if (appliedAt === undefined) return;
  }
  let deleted: boolean | undefined;
  if (row.deleted !== undefined) {
    if (typeof row.deleted !== "boolean") return;
    deleted = row.deleted;
  }

  return {
    kind: "owner_memory_mutation_status",
    schema: "memori-owner-memory-mutation-status/1",
    vaultId,
    vaultRevision,
    mutationId: mutationIdParsed,
    operation: op,
    status,
    ...(targetMemoryId !== undefined ? { targetMemoryId } : {}),
    ...(memoryId !== undefined ? { memoryId } : {}),
    ...(version !== undefined ? { version } : {}),
    ...(contentHash !== undefined ? { contentHash } : {}),
    ...(appliedAt !== undefined ? { appliedAt } : {}),
    ...(deleted !== undefined ? { deleted } : {}),
  };
}

function parseBrowserOwnerMemoryHistoryResult(
  value: unknown,
  expectedMemoryId: string,
): BrowserOwnerMemoryHistoryResult | undefined {
  const row = exactRecord(
    value,
    [
      "kind",
      "schema",
      "vaultId",
      "vaultRevision",
      "memoryId",
      "total",
      "truncated",
      "versions",
      "contentIncluded",
    ],
    ["nextCursor"],
  );
  if (
    row === undefined ||
    row.kind !== "owner_memory_history" ||
    row.schema !== "memori-owner-memory-history/1" ||
    row.contentIncluded !== false ||
    typeof row.truncated !== "boolean" ||
    typeof row.total !== "number" ||
    !Number.isSafeInteger(row.total) ||
    row.total < 0 ||
    !Array.isArray(row.versions)
  )
    return;
  const vaultId = proposalId(row.vaultId as string);
  const vaultRevision = boundedUtf8(row.vaultRevision, 128);
  const memoryIdParsed = proposalId(row.memoryId as string);
  if (
    vaultId === undefined ||
    vaultRevision === undefined ||
    memoryIdParsed !== expectedMemoryId
  )
    return;

  let nextCursor: number | undefined;
  if (row.nextCursor !== undefined) {
    if (
      typeof row.nextCursor !== "number" ||
      !Number.isSafeInteger(row.nextCursor) ||
      row.nextCursor < 1
    )
      return;
    nextCursor = row.nextCursor;
  }

  const versions: BrowserOwnerMemoryHistorySummary[] = [];
  const seenVersions = new Set<number>();
  let prevVersion: number | undefined;

  for (const item of row.versions) {
    const v = exactRecord(
      item,
      [
        "version",
        "status",
        "title",
        "scope",
        "sensitivity",
        "updatedAt",
        "contentHash",
        "provenanceType",
        "supersedes",
        "supersededBy",
        "isCurrent",
      ],
      [],
    );
    if (v === undefined) return;
    if (
      typeof v.version !== "number" ||
      !Number.isSafeInteger(v.version) ||
      v.version < 1
    )
      return;
    if (seenVersions.has(v.version)) return;
    seenVersions.add(v.version);

    if (prevVersion !== undefined && v.version >= prevVersion) return;
    prevVersion = v.version;

    if (
      typeof v.status !== "string" ||
      (v.status !== "active" &&
        v.status !== "archived" &&
        v.status !== "tombstoned" &&
        v.status !== "superseded" &&
        v.status !== "expired")
    )
      return;

    const title = boundedUtf8(v.title, 512);
    if (title === undefined) return;

    if (!isRecord(v.scope) || typeof v.scope.kind !== "string") return;

    if (
      typeof v.sensitivity !== "string" ||
      (v.sensitivity !== "normal" &&
        v.sensitivity !== "personal" &&
        v.sensitivity !== "private" &&
        v.sensitivity !== "highly_sensitive")
    )
      return;

    const updatedAt = canonicalIso(v.updatedAt);
    if (updatedAt === undefined) return;

    if (
      typeof v.contentHash !== "string" ||
      !/^[0-9a-f]{64}$/.test(v.contentHash)
    )
      return;

    if (typeof v.provenanceType !== "string" || v.provenanceType.length === 0)
      return;

    if (!Array.isArray(v.supersedes) || !Array.isArray(v.supersededBy)) return;
    for (const sid of v.supersedes) {
      if (typeof sid !== "string" || proposalId(sid) === undefined) return;
    }
    for (const sid of v.supersededBy) {
      if (typeof sid !== "string" || proposalId(sid) === undefined) return;
    }

    if (typeof v.isCurrent !== "boolean") return;

    versions.push({
      version: v.version,
      status: v.status as any,
      title,
      scope: v.scope as any,
      sensitivity: v.sensitivity as any,
      updatedAt,
      contentHash: v.contentHash,
      provenanceType: v.provenanceType as any,
      supersedes: [...v.supersedes],
      supersededBy: [...v.supersededBy],
      isCurrent: v.isCurrent,
    });
  }

  return {
    kind: "owner_memory_history",
    schema: "memori-owner-memory-history/1",
    vaultId,
    vaultRevision,
    memoryId: memoryIdParsed,
    total: row.total,
    truncated: row.truncated,
    ...(nextCursor !== undefined ? { nextCursor } : {}),
    versions,
    contentIncluded: false,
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

  async proposalList(
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerProposalList>> {
    const result = await this.#request(
      "GET",
      "/v1/owner/proposals",
      undefined,
      OWNER_PROPOSAL_LIST_RESPONSE_BYTES,
      parseProposalList,
      options,
      false,
    );
    if (result.ok) this.#touch();
    return result;
  }

  async proposalDetail(
    proposalIdInput: string,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerProposalDetail>> {
    const id = proposalId(proposalIdInput);
    if (id === undefined) return failure("invalid_options");
    const result = await this.#request(
      "GET",
      `/v1/owner/proposals/${id}`,
      undefined,
      OWNER_PROPOSAL_DETAIL_RESPONSE_BYTES,
      parseProposalDetail,
      options,
      false,
    );
    if (result.ok) {
      if (result.value.proposal.id !== id) return failure("malformed_response");
      this.#touch();
    }
    return result;
  }

  async proposalDecision(
    proposalIdInput: string,
    request: BrowserOwnerDecisionRequest,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerProposalDecision>> {
    const id = proposalId(proposalIdInput);
    if (id === undefined) return failure("invalid_options");
    if (
      !isRecord(request) ||
      (request.decision !== "approve" &&
        request.decision !== "edit_and_approve" &&
        request.decision !== "reject" &&
        request.decision !== "merge") ||
      (request.decision === "edit_and_approve") !==
        (request.editedCandidate !== undefined) ||
      (request.decisionNote !== undefined &&
        (typeof request.decisionNote !== "string" ||
          request.decisionNote.length === 0 ||
          request.decisionNote.length > 4_000)) ||
      (request.editedCandidate !== undefined &&
        (!isRecord(request.editedCandidate) ||
          typeof request.editedCandidate.canonicalText !== "string" ||
          request.editedCandidate.canonicalText.length === 0 ||
          new TextEncoder().encode(request.editedCandidate.canonicalText)
            .byteLength > 32_000))
    )
      return failure("invalid_options");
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
      const body = {
        decision: request.decision,
        ...(request.decisionNote === undefined
          ? {}
          : { decisionNote: request.decisionNote }),
        ...(request.editedCandidate === undefined
          ? {}
          : { editedCandidate: request.editedCandidate }),
      };
      const result = await this.#request(
        "POST",
        `/v1/owner/proposals/${id}/decision`,
        body,
        OWNER_PROPOSAL_DECISION_RESPONSE_BYTES,
        (value: unknown) => parseProposalDecision(value, id),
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

  async createMemory(
    request: BrowserOwnerMemoryCreateRequest,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerMemoryMutationResult>> {
    if (
      !isRecord(request) ||
      typeof request.mutationId !== "string" ||
      proposalId(request.mutationId) === undefined ||
      typeof request.title !== "string" ||
      request.title.length === 0 ||
      new TextEncoder().encode(request.title).byteLength > 512 ||
      typeof request.canonicalText !== "string" ||
      request.canonicalText.length === 0 ||
      new TextEncoder().encode(request.canonicalText).byteLength > 32_000 ||
      typeof request.type !== "string"
    )
      return failure("invalid_options");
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
        "/v1/owner/memories/create",
        request,
        OWNER_MEMORY_MUTATION_RESPONSE_BYTES,
        (value: unknown) =>
          parseBrowserOwnerMemoryMutationResult(value, request.mutationId),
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

  ownerCreateMemory(
    request: BrowserOwnerMemoryCreateRequest,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerMemoryMutationResult>> {
    return this.createMemory(request, options);
  }

  async mutateMemory(
    memoryIdInput: string,
    mutation: BrowserOwnerMemoryMutationRequest,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerMemoryMutationResult>> {
    const id = proposalId(memoryIdInput);
    if (id === undefined) return failure("invalid_options");
    if (
      !isRecord(mutation) ||
      typeof mutation.operation !== "string" ||
      typeof mutation.mutationId !== "string" ||
      proposalId(mutation.mutationId) === undefined
    )
      return failure("invalid_options");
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
        `/v1/owner/memories/${id}/mutation`,
        mutation,
        OWNER_MEMORY_MUTATION_RESPONSE_BYTES,
        (value: unknown) =>
          parseBrowserOwnerMemoryMutationResult(value, mutation.mutationId),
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

  ownerMutateMemory(
    memoryIdInput: string,
    mutation: BrowserOwnerMemoryMutationRequest,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerMemoryMutationResult>> {
    return this.mutateMemory(memoryIdInput, mutation, options);
  }

  async memoryHistory(
    memoryIdInput: string,
    request: BrowserOwnerMemoryHistoryRequest = {},
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerMemoryHistoryResult>> {
    const id = proposalId(memoryIdInput);
    if (id === undefined) return failure("invalid_options");
    const reqObj = request as Record<string, unknown> | undefined;
    if (reqObj !== undefined && !isRecord(reqObj))
      return failure("invalid_options");
    if (reqObj !== undefined) {
      for (const key of Object.keys(reqObj)) {
        if (key !== "limit" && key !== "cursor")
          return failure("invalid_options");
      }
      if (reqObj.limit !== undefined) {
        if (
          typeof reqObj.limit !== "number" ||
          !positiveSafeInteger(reqObj.limit) ||
          reqObj.limit > 100
        )
          return failure("invalid_options");
      }
      if (reqObj.cursor !== undefined) {
        if (
          typeof reqObj.cursor !== "number" ||
          !positiveSafeInteger(reqObj.cursor)
        )
          return failure("invalid_options");
      }
    }
    if (this.closed) return failure("session_closed");
    const params = new URLSearchParams();
    if (reqObj?.limit !== undefined) params.set("limit", String(reqObj.limit));
    if (reqObj?.cursor !== undefined)
      params.set("cursor", String(reqObj.cursor));
    const query = params.toString();
    const route:
      | `/v1/owner/memories/${string}/history`
      | `/v1/owner/memories/${string}/history?${string}` = query
      ? `/v1/owner/memories/${id}/history?${query}`
      : `/v1/owner/memories/${id}/history`;
    const result = await this.#request(
      "GET",
      route,
      undefined,
      OWNER_MEMORY_HISTORY_RESPONSE_BYTES,
      (value: unknown) => parseBrowserOwnerMemoryHistoryResult(value, id),
      options,
      false,
    );
    if (result.ok) this.#touch();
    return result;
  }

  ownerMemoryHistory(
    memoryIdInput: string,
    request: BrowserOwnerMemoryHistoryRequest = {},
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerMemoryHistoryResult>> {
    return this.memoryHistory(memoryIdInput, request, options);
  }

  async memoryMutationStatus(
    mutationIdInput: string,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerMemoryMutationStatusResult>> {
    const id = proposalId(mutationIdInput);
    if (id === undefined) return failure("invalid_options");
    if (this.closed) return failure("session_closed");
    const result = await this.#request(
      "GET",
      `/v1/owner/memory-mutations/${id}`,
      undefined,
      OWNER_MEMORY_MUTATION_STATUS_RESPONSE_BYTES,
      (value: unknown) =>
        parseBrowserOwnerMemoryMutationStatusResult(value, id),
      options,
      false,
    );
    if (result.ok) this.#touch();
    return result;
  }

  ownerMemoryMutationStatus(
    mutationIdInput: string,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerMemoryMutationStatusResult>> {
    return this.memoryMutationStatus(mutationIdInput, options);
  }

  async memoryList(
    request?: BrowserOwnerMemorySearchRequest,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerMemoryListResult>> {
    if (this.closed) return failure("session_closed");
    const reqBody: Record<string, unknown> = {};
    if (request !== undefined) {
      if (!isRecord(request)) return failure("invalid_options");
      if (request.limit !== undefined) {
        if (
          typeof request.limit !== "number" ||
          !positiveSafeInteger(request.limit) ||
          request.limit > 128
        )
          return failure("invalid_options");
        reqBody.limit = request.limit;
      }
      if (request.cursor !== undefined) {
        if (typeof request.cursor !== "string")
          return failure("invalid_options");
        const c = proposalId(request.cursor);
        if (c === undefined) return failure("invalid_options");
        reqBody.cursor = c;
      }
      if (request.query !== undefined) {
        if (
          typeof request.query !== "string" ||
          new TextEncoder().encode(request.query).byteLength > 512
        )
          return failure("invalid_options");
        reqBody.query = request.query;
      }
    }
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
      "/v1/owner/memories",
      reqBody,
      OWNER_MEMORY_LIST_RESPONSE_BYTES,
      parseBrowserOwnerMemoryListResult,
      options,
      false,
      csrf.value,
    );
    if (result.ok) this.#touch();
    return result;
  }

  async memoryDetail(
    memoryIdInput: string,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerMemoryDetailResult>> {
    const id = proposalId(memoryIdInput);
    if (id === undefined) return failure("invalid_options");
    if (this.closed) return failure("session_closed");
    const result = await this.#request(
      "GET",
      `/v1/owner/memories/${id}`,
      undefined,
      OWNER_MEMORY_DETAIL_RESPONSE_BYTES,
      (value: unknown) => parseBrowserOwnerMemoryDetailResult(value, id),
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
    route:
      | "/status"
      | "/v1/csrf"
      | "/v1/verify"
      | "/v1/owner/proposals"
      | `/v1/owner/proposals/${string}`
      | `/v1/owner/proposals/${string}/decision`
      | "/v1/owner/memories"
      | `/v1/owner/memories/${string}`
      | "/v1/owner/memories/create"
      | `/v1/owner/memories/${string}/mutation`
      | `/v1/owner/memories/${string}/history`
      | `/v1/owner/memories/${string}/history?${string}`
      | `/v1/owner/memory-mutations/${string}`,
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
        // 409 is a definitive refusal that did not mutate; exposing it as a
        // request rejection lets owners resolve conflicts by status check.
        const knownRejection = [400, 403, 404, 408, 409, 413].includes(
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
