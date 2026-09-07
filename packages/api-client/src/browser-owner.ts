/**
 * Browser-only owner session transport.
 *
 * The bearer exists only in one private session instance. This module has no
 * Node dependency, persistence hook, arbitrary-route escape hatch, or retry
 * path. Health remains a separate credential-free boundary.
 */

import { normalizeBrowserLoopbackBaseUrl } from "./browser.ts";
import type {
  OwnerActivityDetailKind,
  OwnerActivityDetailResult,
  OwnerActivityFilters,
  OwnerActivityV2Kind,
  OwnerActivityListResult,
  OwnerActivityV1Filters,
  OwnerOperationalActivityDetailKind,
  OwnerOperationalActivityDetailResult,
  OwnerOperationalActivityFilters,
  OwnerOperationalActivityListResult,
  OwnerHandoffListRequest,
  OwnerHandoffListResult,
  OwnerHandoffSummary,
  OwnerHandoffDetailResult,
  OwnerHandoffHistoryRequest,
  OwnerHandoffHistoryResult,
  OwnerHandoffVersionSummary,
  OwnerHandoffVersionResult,
  BackupFileRequest,
  BackupPublicationResult,
  BackupStatusResult,
  IsolatedRestoreCommitRequest,
  IsolatedRestoreOutcomeRequest,
  IsolatedRestoreOutcomeResult,
  IsolatedRestorePlanSummary,
  IsolatedRestorePreviewRequest,
  IsolatedRestoreResultMetadata,
  PortableActionSummary,
  PortableCommitRequest,
  PortableExportResult,
  PortableFileRequest,
  PortableImportResult,
  PortableOutcomeStatus,
  PortableOutcomeStatusValue,
  PortablePlanSummary,
  PortableRecoveryResult,
  PortableStatusRequest,
} from "@memori/schema/src/wire.ts";
import type { HandoffCapsuleV1 } from "@memori/schema/src/types.ts";
import type {
  OwnerHandoffDraft,
  OwnerHandoffCreateRequest,
  OwnerHandoffReviseRequest,
  OwnerHandoffApproveRequest,
  OwnerHandoffMutateRequest,
  OwnerHandoffMutationResult,
  OwnerHandoffMutationStatusResult,
  OwnerHandoffOperation,
} from "@memori/schema/src/owner-handoff-mutation-types.ts";
import {
  MAX_OWNER_HANDOFF_APPROVAL_PREVIEW_BYTES,
  validateOwnerHandoffApprovalPreviewResult,
  type OwnerHandoffApprovalPreviewReason,
  type OwnerHandoffApprovalPreviewPolicy,
  type OwnerHandoffApprovalPreviewReferenceCounts,
  type OwnerHandoffApprovalPreviewResult,
} from "@memori/schema/src/owner-handoff-approval-preview.ts";
import {
  recoveryFileRequest,
  recoveryPortableCommit,
  recoveryPortableStatus,
  recoveryRestorePreview,
  recoveryRestoreCommit,
  recoveryRestoreOutcome,
  recoveryEmptyRequest,
} from "./recovery-input.ts";
import {
  parsePortablePlanSummary,
  parsePortableExportResult,
  parsePortableImportResult,
  parsePortableRecoveryResult,
  parsePortableOutcomeStatus,
  parseBackupPublicationResult,
  parseBackupStatusResult,
  parseIsolatedRestorePlanSummary,
  parseIsolatedRestoreOutcomeResult,
  PORTABLE_PLAN_RESPONSE_BYTES,
  PORTABLE_MUTATION_RESPONSE_BYTES,
  BACKUP_PUBLICATION_RESPONSE_BYTES,
  RESTORE_PLAN_RESPONSE_BYTES,
  RESTORE_OUTCOME_RESPONSE_BYTES,
} from "./recovery-response.ts";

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
const OWNER_MEMORY_MAP_RESPONSE_BYTES = 512 * 1024;
const OWNER_MEMORY_RERANK_RESPONSE_BYTES = 128 * 1024;
const OWNER_ASSISTANT_LIST_RESPONSE_BYTES = 512 * 1024;
const OWNER_ASSISTANT_DETAIL_RESPONSE_BYTES = 512 * 1024;
const OWNER_ASSISTANT_MUTATION_RESPONSE_BYTES = 64 * 1024;
const OWNER_ASSISTANT_MUTATION_STATUS_RESPONSE_BYTES = 64 * 1024;
const OWNER_ASSISTANT_CONFIG_RESPONSE_BYTES = 64 * 1024;
const OWNER_ASSISTANT_CONNECTION_RESPONSE_BYTES = 64 * 1024;
const OWNER_ASSISTANT_SIMULATION_RESPONSE_BYTES = 512 * 1024;
const OWNER_ASSISTANT_CONTEXT_PREVIEW_RESPONSE_BYTES = 512 * 1024;
const OWNER_ACTIVITY_RESPONSE_BYTES = 512 * 1024;
const OWNER_HANDOFF_LIST_RESPONSE_BYTES = 512 * 1024;
const OWNER_HANDOFF_DETAIL_RESPONSE_BYTES = 512 * 1024;
const OWNER_HANDOFF_HISTORY_RESPONSE_BYTES = 512 * 1024;
const OWNER_HANDOFF_VERSION_RESPONSE_BYTES = 512 * 1024;
const OWNER_HANDOFF_MUTATION_RESPONSE_BYTES = 512 * 1024;
const OWNER_HANDOFF_MUTATION_STATUS_RESPONSE_BYTES = 512 * 1024;
const OWNER_HANDOFF_APPROVAL_PREVIEW_RESPONSE_BYTES =
  MAX_OWNER_HANDOFF_APPROVAL_PREVIEW_BYTES;
// Mirrors the owning capsule byte cap; summaries share the envelope cap.
const MAX_BROWSER_OWNER_HANDOFF_CAPSULE_BYTES = 256 * 1024;
const MAX_BROWSER_OWNER_HANDOFF_ROWS = 100;
const MAX_BROWSER_OWNER_HANDOFF_COLLECTION_ITEMS = 512;
const MAX_BROWSER_OWNER_HANDOFF_REFERENCES = 4096;
const BROWSER_OWNER_HANDOFF_STATUSES = [
  "draft",
  "approved",
  "consumed",
  "superseded",
  "expired",
] as const;
const BROWSER_OWNER_HANDOFF_TASK_STATUSES = [
  "todo",
  "doing",
  "blocked",
] as const;
const BROWSER_OWNER_HANDOFF_RESERVED_NAMES = new Set([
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
const BROWSER_OWNER_HANDOFF_CURSOR_ASCII = /^[\x21-\x7e]{1,512}$/;

/** Legacy /1 aliases retained for browser owner callers. */
export type BrowserOwnerActivityFilters = OwnerActivityFilters;
export type BrowserOwnerActivityV1Filters = OwnerActivityV1Filters;
export type BrowserOwnerOperationalActivityFilters =
  OwnerOperationalActivityFilters;
export type BrowserOwnerActivityList = OwnerActivityListResult;
export type BrowserOwnerActivityDetail = OwnerActivityDetailResult;
/** Separate exact /2 browser aliases; the import above is type-only. */
export type BrowserOwnerOperationalActivityList =
  OwnerOperationalActivityListResult;
export type BrowserOwnerOperationalActivityDetail =
  OwnerOperationalActivityDetailResult;

export type {
  BackupFileRequest,
  BackupPublicationResult,
  BackupStatusResult,
  IsolatedRestoreCommitRequest,
  IsolatedRestoreOutcomeRequest,
  IsolatedRestoreOutcomeResult,
  IsolatedRestorePlanSummary,
  IsolatedRestorePreviewRequest,
  IsolatedRestoreResultMetadata,
  PortableActionSummary,
  PortableCommitRequest,
  PortableExportResult,
  PortableFileRequest,
  PortableImportResult,
  PortableOutcomeStatus,
  PortableOutcomeStatusValue,
  PortablePlanSummary,
  PortableRecoveryResult,
  PortableStatusRequest,
};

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

// ---- Owner handoff read surfaces (C1B) -------------------------------------
// The frozen OwnerHandoff wire DTOs are re-used verbatim through type-only
// imports. The pure parsers below enforce the same closed shapes without any
// Node dependency; capsule hashes are syntax-checked exactly like parsed
// memory records, not cryptographically recomputed in the browser.

export type BrowserOwnerHandoffListRequest = OwnerHandoffListRequest;
export type BrowserOwnerHandoffStatus = OwnerHandoffListRequest["status"];
export type BrowserOwnerHandoffListResult = OwnerHandoffListResult;
export type BrowserOwnerHandoffDetailResult = OwnerHandoffDetailResult;
export type BrowserOwnerHandoffHistoryRequest = OwnerHandoffHistoryRequest;
export type BrowserOwnerHandoffHistoryResult = OwnerHandoffHistoryResult;
export type BrowserOwnerHandoffVersionResult = OwnerHandoffVersionResult;
export type BrowserOwnerHandoffCapsule = HandoffCapsuleV1;
export type BrowserOwnerHandoffDraft = OwnerHandoffDraft;
export type BrowserOwnerHandoffCreateRequest = OwnerHandoffCreateRequest;
export type BrowserOwnerHandoffReviseRequest = OwnerHandoffReviseRequest;
export type BrowserOwnerHandoffApproveRequest = OwnerHandoffApproveRequest;
export type BrowserOwnerHandoffMutateRequest = OwnerHandoffMutateRequest;
export type BrowserOwnerHandoffMutationResult = OwnerHandoffMutationResult;
export type BrowserOwnerHandoffMutationStatusResult =
  OwnerHandoffMutationStatusResult;
export type BrowserOwnerHandoffOperation = OwnerHandoffOperation;
export type BrowserOwnerHandoffApprovalPreviewReason =
  OwnerHandoffApprovalPreviewReason;
export type BrowserOwnerHandoffApprovalPreviewPolicy =
  OwnerHandoffApprovalPreviewPolicy;
export type BrowserOwnerHandoffApprovalPreviewReferenceCounts =
  OwnerHandoffApprovalPreviewReferenceCounts;
export type BrowserOwnerHandoffApprovalPreviewResult =
  OwnerHandoffApprovalPreviewResult;

export type {
  OwnerHandoffApprovalPreviewReason,
  OwnerHandoffApprovalPreviewPolicy,
  OwnerHandoffApprovalPreviewReferenceCounts,
  OwnerHandoffApprovalPreviewResult,
};

/** Locally validated list/history query input; limit is always pinned. */
interface BrowserOwnerHandoffWireInput {
  limit: number;
  query?: string;
  status?: BrowserOwnerHandoffStatus;
  projectId?: string;
  cursor?: string;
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
  verification:
    "user_confirmed" | "assistant_proposed" | "imported" | "inferred";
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
  type?: BrowserOwnerMemoryType;
  status?: BrowserOwnerMemorySummary["status"];
  sensitivity?: BrowserOwnerSensitivity;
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
  verification:
    "user_confirmed" | "assistant_proposed" | "imported" | "inferred";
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

export interface BrowserOwnerMemoryClusterAggregate {
  clusterId: string;
  label: string;
  count: number;
  typeCounts: Record<string, number>;
  scopeCounts: Record<string, number>;
  sensitivityCounts: Record<string, number>;
  statusCounts: Record<string, number>;
  recency: {
    newestCreatedAt: string | null;
    oldestCreatedAt: string | null;
    newestUpdatedAt: string | null;
    oldestUpdatedAt: string | null;
  };
  importance: { min: number; max: number; avg: number };
}

export interface BrowserOwnerMemoryMapResult {
  kind: "owner_memory_map";
  schema: "memori-owner-memory-map/1";
  schemaVersion: 1;
  vaultId: string;
  vaultRevision: string;
  total: number;
  counts: {
    byType: Record<string, number>;
    byScope: Record<string, number>;
    bySensitivity: Record<string, number>;
    byStatus: Record<string, number>;
  };
  clusters: Record<string, BrowserOwnerMemoryClusterAggregate>;
}

export interface BrowserOwnerMemoryRerankRequest {
  query: string;
  candidateIds?: string[];
  model?: "gemma4:e4b-mlx" | "gemma4:e2b-mlx";
}

const LOCAL_BRAIN_MODEL_TAGS = new Set([
  "gemma4:e4b-mlx",
  "gemma4:e2b-mlx",
]);

export interface BrowserOwnerMemoryRerankResult {
  kind: "owner_memory_rerank";
  schema: "memori-owner-memory-rerank/1";
  vaultId: string;
  vaultRevision: string;
  query: string;
  items: Array<{
    id: string;
    score: number;
    deterministicScore: number;
    relevance?: number;
    rationaleCode?: string;
  }>;
  diagnostic: {
    applied: boolean;
    provider: string;
    model?: string;
    candidateCount: number;
    fallbackReason?:
      | "provider_disabled"
      | "provider_unavailable"
      | "model_unavailable"
      | "provider_error"
      | "malformed_output"
      | "input_limit_exceeded";
    durationMs: number;
  };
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
  activityList(): Promise<BrowserOwnerResult<BrowserOwnerActivityList>>;
  activityList(
    filters?: BrowserOwnerActivityV1Filters,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerActivityList>>;
  activityList(
    filters: BrowserOwnerOperationalActivityFilters,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerOperationalActivityList>>;
  activityList(
    filters: BrowserOwnerActivityFilters,
    options?: BrowserOwnerRequestOptions,
  ): Promise<
    BrowserOwnerResult<
      BrowserOwnerActivityList | BrowserOwnerOperationalActivityList
    >
  >;
  activityList(
    filters: BrowserOwnerActivityFilters | undefined,
    options?: BrowserOwnerRequestOptions,
  ): Promise<
    BrowserOwnerResult<
      BrowserOwnerActivityList | BrowserOwnerOperationalActivityList
    >
  >;
  activityDetail(
    kind: OwnerActivityDetailKind,
    id: string,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerActivityDetail>>;
  activityDetail(
    kind: OwnerOperationalActivityDetailKind,
    id: string,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerOperationalActivityDetail>>;
  activityDetail(
    kind: OwnerActivityV2Kind,
    id: string,
    options?: BrowserOwnerRequestOptions,
  ): Promise<
    BrowserOwnerResult<
      BrowserOwnerActivityDetail | BrowserOwnerOperationalActivityDetail
    >
  >;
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
  ownerMemoryMap(
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerMemoryMapResult>>;
  ownerMemoryRerank(
    request: BrowserOwnerMemoryRerankRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerMemoryRerankResult>>;
  assistantProfiles(
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantProfileListResult>>;
  ownerAssistantProfiles(
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantProfileListResult>>;
  assistantProfile(
    assistantId: string,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantProfileDetailResult>>;
  ownerAssistantProfile(
    assistantId: string,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantProfileDetailResult>>;
  createAssistantProfile(
    request: BrowserOwnerAssistantCreateRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantMutationResult>>;
  ownerCreateAssistantProfile(
    request: BrowserOwnerAssistantCreateRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantMutationResult>>;
  mutateAssistantProfile(
    assistantId: string,
    mutation: BrowserOwnerAssistantMutationRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantMutationResult>>;
  ownerMutateAssistantProfile(
    assistantId: string,
    mutation: BrowserOwnerAssistantMutationRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantMutationResult>>;
  assistantMutationStatus(
    mutationId: string,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantMutationStatusResult>>;
  ownerAssistantMutationStatus(
    mutationId: string,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantMutationStatusResult>>;
  assistantConfig(
    assistantId: string,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantConfigResult>>;
  ownerAssistantConfig(
    assistantId: string,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantConfigResult>>;
  testAssistantConnection(
    assistantId: string,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantConnectionTestResult>>;
  ownerTestAssistantConnection(
    assistantId: string,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantConnectionTestResult>>;
  simulateAssistantKnowledge(
    assistantId: string,
    request: BrowserOwnerAssistantSimulationRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantSimulationResult>>;
  ownerSimulateAssistantKnowledge(
    assistantId: string,
    request: BrowserOwnerAssistantSimulationRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantSimulationResult>>;
  contextPreviewAssistant(
    assistantId: string,
    request: BrowserOwnerAssistantSimulationRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantContextPreviewResult>>;
  /**
   * Owner-only bounded handoff list over a fixed GET route. The input is
   * validated locally before any fetch; summaries never carry capsule
   * content, reference bodies, or task bodies.
   */
  listHandoffs(
    input?: BrowserOwnerHandoffListRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerHandoffListResult>>;
  /** Owner-only disclosure of the current validated handoff capsule. */
  handoffDetail(
    handoffId: string,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerHandoffDetailResult>>;
  /** Owner-only content-free handoff version history, newest first. */
  handoffHistory(
    handoffId: string,
    input?: BrowserOwnerHandoffHistoryRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerHandoffHistoryResult>>;
  /** Owner-only disclosure of one retained handoff version capsule. */
  handoffVersion(
    handoffId: string,
    version: number,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerHandoffVersionResult>>;
  /** Owner-only preview of handoff approval eligibility and reference counts. */
  handoffApprovalPreview(
    handoffId: string,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<OwnerHandoffApprovalPreviewResult>>;
  ownerHandoffApprovalPreview(
    handoffId: string,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<OwnerHandoffApprovalPreviewResult>>;
  /**
   * Owner-only creation of a new draft handoff capsule under deterministic identity.
   * A protected CSRF POST: outcome is never retried blindly; unconfirmable outcome
   * returns outcome_unknown for explicit resolution.
   */
  createHandoff(
    request: BrowserOwnerHandoffCreateRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerHandoffMutationResult>>;
  ownerCreateHandoff(
    request: BrowserOwnerHandoffCreateRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerHandoffMutationResult>>;
  /**
   * Owner-only revision or approval of an existing handoff capsule with dual version/hash guards.
   * A protected CSRF POST: outcome is never retried blindly; unconfirmable outcome
   * returns outcome_unknown for explicit resolution.
   */
  mutateHandoff(
    handoffId: string,
    request: BrowserOwnerHandoffMutateRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerHandoffMutationResult>>;
  ownerMutateHandoff(
    handoffId: string,
    request: BrowserOwnerHandoffMutateRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerHandoffMutationResult>>;
  /** Owner-only query for historical committed handoff mutation outcome. */
  handoffMutationStatus(
    mutationId: string,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerHandoffMutationStatusResult>>;
  ownerHandoffMutationStatus(
    mutationId: string,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerHandoffMutationStatusResult>>;
  /** Owner preview of portable export plan. Never mutates. */
  ownerPreviewPortableExport(
    input: PortableFileRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<PortablePlanSummary>>;
  /** One-shot commit of portable export. Outcome-sensitive. */
  ownerCommitPortableExport(
    input: PortableCommitRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<PortableExportResult>>;
  /** Owner preview of portable import plan. Never mutates. */
  ownerPreviewPortableImport(
    input: PortableFileRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<PortablePlanSummary>>;
  /** One-shot commit of portable import. Outcome-sensitive. */
  ownerCommitPortableImport(
    input: PortableCommitRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<PortableImportResult>>;
  /** Query outcome status for portable export or import. */
  ownerPortableStatus(
    input: PortableStatusRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<PortableOutcomeStatus>>;
  /** One-shot recovery of interrupted portable transactions. Outcome-sensitive. */
  ownerRecoverPortableTransactions(
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<PortableRecoveryResult>>;
  ownerRecoverPortableTransactions(
    input?: Record<string, never>,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<PortableRecoveryResult>>;
  /** One-shot backup archive creation. Outcome-sensitive. */
  ownerCreateBackup(
    input: BackupFileRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BackupPublicationResult>>;
  /** Query status of backup publication. */
  ownerBackupStatus(
    input: BackupFileRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BackupStatusResult>>;
  /** Owner preview of isolated restore plan into absent destination. Never mutates. */
  ownerPreviewIsolatedRestore(
    input: IsolatedRestorePreviewRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<IsolatedRestorePlanSummary>>;
  /** One-shot commit of isolated restore. Outcome-sensitive. */
  ownerCommitIsolatedRestore(
    input: IsolatedRestoreCommitRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<IsolatedRestoreOutcomeResult>>;
  /** Query status of isolated restore. */
  ownerIsolatedRestoreStatus(
    input: IsolatedRestoreOutcomeRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<IsolatedRestoreOutcomeResult>>;
  /** One-shot recovery of interrupted isolated restore. Outcome-sensitive. */
  ownerRecoverIsolatedRestore(
    input: IsolatedRestoreOutcomeRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<IsolatedRestoreOutcomeResult>>;
  /** Observe automatic idle/authentication locks without receiving authority. */
  onClose(listener: () => void): () => void;
  /** Drops the bearer reference and aborts in-flight work; it does not rotate it. */
  close(): void;
}

// ---- Owner assistant profile surfaces (P0-POLICY-UI-A) --------------------

export type BrowserOwnerAssistantScopeKind =
  "global" | "workspace" | "project" | "person" | "organization" | "topic";

export interface BrowserOwnerAssistantScope {
  kind: BrowserOwnerAssistantScopeKind;
  id?: string;
}

export type BrowserOwnerAssistantSensitivity =
  "normal" | "personal" | "private" | "highly_sensitive";

export type BrowserOwnerAssistantMemoryType =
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

export interface BrowserOwnerAssistantProfileSummary {
  kind: "owner_assistant_profiles";
  schema: "memori-owner-assistants/1";
  assistantId: string;
  displayName: string;
  enabled: boolean;
  expired: boolean;
  policyId: string;
  policyVersion: number;
  sensitivityCeiling: BrowserOwnerAssistantSensitivity;
  allowedScopeCount: number;
  allowedMemoryTypeCount: number;
  allowedPurposeCount: number;
  hasDefaultProject: boolean;
  tokenBudget: number;
  maxItems: number;
  requirePreview: boolean;
  expiresAt?: string;
  credentialPresent: boolean;
  configurationAvailable: boolean;
  contentIncluded: false;
}

export interface BrowserOwnerAssistantProfileListResult {
  kind: "owner_assistant_profiles";
  schema: "memori-owner-assistants/1";
  vaultId: string;
  vaultRevision: string;
  total: number;
  truncated: boolean;
  contentIncluded: false;
  profiles: BrowserOwnerAssistantProfileSummary[];
}

export interface BrowserOwnerAssistantPolicy {
  schemaVersion: 1;
  policyId: string;
  version: number;
  assistantId: string;
  displayName: string;
  enabled: boolean;
  defaultDecision: "deny";
  allowedScopes: BrowserOwnerAssistantScope[];
  deniedScopes: BrowserOwnerAssistantScope[];
  allowedMemoryTypes: BrowserOwnerAssistantMemoryType[];
  deniedMemoryTypes: BrowserOwnerAssistantMemoryType[];
  sensitivityCeiling: BrowserOwnerAssistantSensitivity;
  allowedPurposes: string[];
  deniedPurposes: string[];
  defaultProjectId?: string;
  maxItems: number;
  tokenBudget: number;
  requirePreview: boolean;
  writeMode: "propose-only";
  expiresAt?: string;
}

export interface BrowserOwnerAssistantProfileDetailResult {
  kind: "owner_assistant_profile_detail";
  schema: "memori-owner-assistant-detail/1";
  vaultId: string;
  vaultRevision: string;
  assistantId: string;
  policy: BrowserOwnerAssistantPolicy;
  expired: boolean;
  credentialPresent: boolean;
  configurationAvailable: boolean;
  contentIncluded: true;
}

export interface BrowserOwnerAssistantCreateRequest {
  mutationId: string;
  assistantId: string;
  displayName: string;
  enabled?: boolean;
  sensitivityCeiling?: BrowserOwnerAssistantSensitivity;
  allowedScopes?: BrowserOwnerAssistantScope[];
  allowedProjectIds?: string[];
  defaultProjectId?: string;
  allowedMemoryTypes?: BrowserOwnerAssistantMemoryType[];
  allowedPurposes?: string[];
  tokenBudget?: number;
  maxItems?: number;
  requirePreview?: boolean;
  expiresAt?: string;
}

export interface BrowserOwnerAssistantPatch {
  displayName?: string;
  enabled?: boolean;
  sensitivityCeiling?: BrowserOwnerAssistantSensitivity;
  allowedScopes?: BrowserOwnerAssistantScope[];
  allowedProjectIds?: string[];
  defaultProjectId?: string | null;
  allowedMemoryTypes?: BrowserOwnerAssistantMemoryType[];
  allowedPurposes?: string[];
  tokenBudget?: number;
  maxItems?: number;
  requirePreview?: boolean;
  expiresAt?: string | null;
}

export type BrowserOwnerAssistantMutationRequest =
  | {
      operation: "update";
      mutationId: string;
      expectedPolicyVersion: number;
      patch: BrowserOwnerAssistantPatch;
    }
  | {
      operation: "enable" | "disable" | "rotate_credential";
      mutationId: string;
      expectedPolicyVersion: number;
    }
  | {
      operation: "set_expiry";
      mutationId: string;
      expectedPolicyVersion: number;
      expiresAt: string | null;
    };

export interface BrowserOwnerAssistantMutationResult {
  kind: "owner_assistant_mutation";
  schema: "memori-owner-assistant-mutation/1";
  vaultId: string;
  vaultRevision: string;
  mutationId: string;
  assistantId: string;
  operation:
    | "create"
    | "update"
    | "enable"
    | "disable"
    | "set_expiry"
    | "rotate_credential";
  status: "pending" | "committed" | "rejected" | "conflict" | "outcome_unknown";
  policyVersion?: number;
  replay: boolean;
  appliedAt: string;
  credentialRotated?: boolean;
  expiresAt?: string;
}

export interface BrowserOwnerAssistantMutationStatusResult {
  kind: "owner_assistant_mutation_status";
  schema: "memori-owner-assistant-mutation-status/1";
  vaultId: string;
  vaultRevision: string;
  mutationId: string;
  assistantId: string;
  operation:
    | "create"
    | "update"
    | "enable"
    | "disable"
    | "set_expiry"
    | "rotate_credential";
  status: "pending" | "committed" | "rejected" | "conflict" | "outcome_unknown";
  policyVersion?: number;
  appliedAt?: string;
  credentialRotated?: boolean;
  expiresAt?: string;
}

export interface BrowserOwnerAssistantStdioDescriptor {
  command: string;
  args: string[];
  env: {
    MEMORI_ASSISTANT_ID: string;
    MEMORI_DAEMON_URL: string;
    MEMORI_TOKEN_FILE: string;
  };
}

export interface BrowserOwnerAssistantConfigResult {
  kind: "owner_assistant_config";
  schema: "memori-owner-assistant-config/1";
  assistantId: string;
  tokenFile: string;
  generic: BrowserOwnerAssistantStdioDescriptor;
  qwen: { mcpServers: { memori: BrowserOwnerAssistantStdioDescriptor } };
}

export interface BrowserOwnerAssistantConnectionTestResult {
  kind: "owner_assistant_connection_test";
  schema: "memori-owner-assistant-connection-test/1";
  assistantId: string;
  classification:
    | "success"
    | "daemon_unreachable"
    | "credential_invalid"
    | "identity_mismatch"
    | "disabled"
    | "expired"
    | "mcp_start_failed"
    | "protocol_failed"
    | "timeout";
  checks: {
    daemonReachable: boolean;
    profilePresent: boolean;
    profileEnabled: boolean;
    profileUnexpired: boolean;
    credentialReadable: boolean;
    credentialAccepted: boolean;
    identityMatched: boolean;
    mcpStarted: boolean;
    initializeOk: boolean;
    toolSurfaceOk: boolean;
    cleanShutdown: boolean;
  };
  observedToolCount?: number;
  durationMs: number;
}

export interface BrowserOwnerAssistantSimulationRequest {
  query?: string;
  purpose?: string;
  projectId?: string;
  tokenBudget?: number;
  includeActiveHandoff?: boolean;
}

export interface BrowserOwnerAssistantKnowledgeSimulationItem {
  memoryId: string;
  version: number;
  title: string;
  type: BrowserOwnerAssistantMemoryType;
  sensitivity: BrowserOwnerAssistantSensitivity;
}

export interface BrowserOwnerAssistantSimulationResult {
  kind: "owner_assistant_knowledge_simulation";
  schema: "memori-owner-assistant-knowledge-simulation/1";
  assistantId: string;
  policyId: string;
  policyVersion: number;
  effectiveQuery?: string;
  effectivePurpose?: string;
  effectiveProjectId?: string;
  selected: BrowserOwnerAssistantKnowledgeSimulationItem[];
  selectedCount: number;
  estimatedTokens: number;
  effectiveTokenBudget: number;
  maxItems: number;
  truncated: boolean;
  omittedReasonCounts: Record<string, number>;
  payloadHash: string;
  activeHandoffId?: string;
  contentIncluded: false;
}

export interface BrowserOwnerAssistantContextPreviewResult {
  kind: "owner_assistant_context_preview";
  schema: "memori-owner-assistant-context-preview/1";
  assistantId: string;
  policyId: string;
  policyVersion: number;
  effectiveQuery?: string;
  effectivePurpose?: string;
  effectiveProjectId?: string;
  requestedTokenBudget?: number;
  policyTokenBudget: number;
  effectiveTokenBudget: number;
  maxItems: number;
  utf8Bytes: number;
  truncated: boolean;
  omittedReasonCounts: Record<string, number>;
  activeHandoffId?: string;
  passport: {
    markdown: string;
    items: Array<{ ref: string; section: string; text: string }>;
    omittedMemoryIds: string[];
    estimatedTokens: number;
    budgetExceeded: boolean;
    payloadHash: string;
    structure: unknown;
  };
  contentIncluded: true;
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

function safeId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/.test(value) &&
    value.length <= 128
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validActivityFilters(value: BrowserOwnerActivityFilters): boolean {
  const keys = new Set([
    "kind",
    "includeOperational",
    "assistantId",
    "operation",
    "mutationOperation",
    "eventType",
    "projectId",
    "policyVersion",
    "from",
    "to",
    "limit",
    "cursor",
  ]);
  if (Object.keys(value).some((key) => !keys.has(key))) return false;
  if (
    value.kind !== undefined &&
    value.kind !== "receipt" &&
    value.kind !== "audit_event" &&
    ![
      "portable_export",
      "portable_import",
      "backup_artifact",
      "isolated_restore",
      "owner_memory_mutation",
      "owner_assistant_mutation",
      "operational_event",
    ].includes(value.kind)
  )
    return false;
  if (
    value.includeOperational !== undefined &&
    typeof value.includeOperational !== "boolean"
  )
    return false;
  const operationalKind = [
    "portable_export",
    "portable_import",
    "backup_artifact",
    "isolated_restore",
    "owner_memory_mutation",
    "owner_assistant_mutation",
    "operational_event",
  ].includes(value.kind as string);
  if (
    value.mutationOperation !== undefined &&
    ![
      "create",
      "update",
      "supersede",
      "expire",
      "delete",
      "enable",
      "disable",
      "set_expiry",
      "rotate_credential",
    ].includes(value.mutationOperation)
  )
    return false;
  if (
    (value.mutationOperation !== undefined &&
      value.includeOperational !== true &&
      !operationalKind) ||
    (value.includeOperational === false &&
      (operationalKind || value.mutationOperation !== undefined))
  )
    return false;
  if (
    value.operation !== undefined &&
    !["search", "preview", "deliver", "read_handoff"].includes(value.operation)
  )
    return false;
  if (
    value.limit !== undefined &&
    (!Number.isInteger(value.limit) || value.limit < 1 || value.limit > 100)
  )
    return false;
  if (
    value.policyVersion !== undefined &&
    (!Number.isSafeInteger(value.policyVersion) || value.policyVersion < 1)
  )
    return false;
  if (
    value.cursor !== undefined &&
    (typeof value.cursor !== "string" ||
      value.cursor.length === 0 ||
      hasUnpairedSurrogate(value.cursor) ||
      new TextEncoder().encode(value.cursor).byteLength > 512)
  )
    return false;
  for (const date of [value.from, value.to])
    if (
      date !== undefined &&
      (typeof date !== "string" ||
        Number.isNaN(Date.parse(date)) ||
        new Date(date).toISOString() !== date)
    )
      return false;
  if (
    typeof value.from === "string" &&
    typeof value.to === "string" &&
    value.from > value.to
  )
    return false;
  return [value.assistantId, value.eventType, value.projectId].every(
    (entry) => entry === undefined || safeId(entry),
  );
}

function parseActivityList(
  value: unknown,
  selectsOperational: boolean,
): BrowserOwnerActivityList | BrowserOwnerOperationalActivityList | undefined {
  if (
    !isRecord(value) ||
    !exactRecord(
      value,
      [
        "kind",
        "schema",
        "vaultId",
        "vaultRevision",
        "normalizedFilters",
        "activities",
      ],
      ["nextCursor", "coverage"],
    ) ||
    value.kind !== "owner_activity_list" ||
    (selectsOperational
      ? value.schema !== "memori-owner-activity-list/2"
      : value.schema !== "memori-owner-activity-list/1") ||
    !safeId(value.vaultId) ||
    boundedUtf8(value.vaultRevision, 16) === undefined ||
    !isRecord(value.normalizedFilters) ||
    !validActivityFilters(value.normalizedFilters) ||
    !Array.isArray(value.activities) ||
    value.activities.length > 100 ||
    !value.activities.every((entry) =>
      value.schema === "memori-owner-activity-list/2"
        ? validActivity(entry) || validOperationalActivity(entry)
        : validActivity(entry),
    ) ||
    (value.nextCursor !== undefined &&
      (typeof value.nextCursor !== "string" ||
        value.nextCursor.length === 0 ||
        new TextEncoder().encode(value.nextCursor).byteLength > 512))
  )
    return undefined;
  if (
    value.schema === "memori-owner-activity-list/1" &&
    value.coverage !== undefined
  )
    return undefined;
  if (
    value.schema === "memori-owner-activity-list/2" &&
    (!validActivityCoverage(value.coverage) ||
      !activityRowsWithinCoverage(value.activities, value.coverage) ||
      !exactRecord(
        value,
        [
          "kind",
          "schema",
          "vaultId",
          "vaultRevision",
          "normalizedFilters",
          "coverage",
          "activities",
        ],
        ["nextCursor"],
      ))
  )
    return undefined;
  if (selectsV2(value.normalizedFilters) !== selectsOperational)
    return undefined;
  if (
    new Set(
      value.activities.map((row) =>
        value.schema === "memori-owner-activity-list/2"
          ? `${row.kind}:${row.id}`
          : row.id,
      ),
    ).size !== value.activities.length
  )
    return undefined;
  return value as unknown as
    BrowserOwnerActivityList | BrowserOwnerOperationalActivityList;
}
function parseActivityDetail(
  value: unknown,
  selectsOperational: boolean,
):
  | BrowserOwnerActivityDetail
  | BrowserOwnerOperationalActivityDetail
  | undefined {
  if (
    !isRecord(value) ||
    !exactRecord(
      value,
      ["kind", "schema", "vaultId", "vaultRevision", "activity"],
      [],
    ) ||
    value.kind !== "owner_activity_detail" ||
    (selectsOperational
      ? value.schema !== "memori-owner-activity-detail/2"
      : value.schema !== "memori-owner-activity-detail/1") ||
    !safeId(value.vaultId) ||
    boundedUtf8(value.vaultRevision, 16) === undefined ||
    !(value.schema === "memori-owner-activity-detail/2"
      ? validOperationalActivity(value.activity)
      : validActivity(value.activity, true))
  )
    return undefined;
  return value as unknown as
    BrowserOwnerActivityDetail | BrowserOwnerOperationalActivityDetail;
}
function selectsV2(value: BrowserOwnerActivityFilters): boolean {
  return (
    value.includeOperational === true ||
    [
      "portable_export",
      "portable_import",
      "backup_artifact",
      "isolated_restore",
      "owner_memory_mutation",
      "owner_assistant_mutation",
      "operational_event",
    ].includes(value.kind as string)
  );
}
function hash(value: unknown): boolean {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}
function sameActivityFilters(
  requested: BrowserOwnerActivityFilters,
  normalized: BrowserOwnerActivityFilters,
): boolean {
  const requestedEntries = Object.entries(requested).filter(
    ([, value]) => value !== undefined,
  );
  return (
    requestedEntries.length === Object.keys(normalized).length &&
    requestedEntries.every(
      ([key, value]) =>
        Object.hasOwn(normalized, key) &&
        normalized[key as keyof BrowserOwnerActivityFilters] === value,
    )
  );
}
function canonicalDate(value: unknown): boolean {
  return canonicalIso(value) !== undefined;
}
function validOperationalActivity(
  value: unknown,
): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  if (value.kind === "operational_event")
    return validOperationalEventActivity(value);
  if (value.kind === "portable_export")
    return (
      !!exactRecord(
        value,
        ["kind", "id", "state", "planHash", "outputHash", "preparedAt"],
        [],
      ) &&
      hash(value.id) &&
      value.state === "recorded_attempt" &&
      hash(value.planHash) &&
      hash(value.outputHash) &&
      canonicalDate(value.preparedAt)
    );
  if (value.kind === "portable_import") {
    const terminal =
      value.state === "committed" || value.state === "cleanup_pending";
    const shape =
      value.state === "pending"
        ? [
            "kind",
            "id",
            "transactionId",
            "planHash",
            "state",
            "preparedAt",
            "admittedAt",
          ]
        : terminal
          ? [
              "kind",
              "id",
              "transactionId",
              "planHash",
              "state",
              "preparedAt",
              "admittedAt",
              "committedAt",
            ]
          : value.state === "compacted_outcome"
            ? ["kind", "id", "transactionId", "planHash", "state"]
            : undefined;
    return (
      shape !== undefined &&
      !!exactRecord(value, shape, []) &&
      hash(value.id) &&
      typeof value.transactionId === "string" &&
      /^ptx_[0-9a-f]{32}$/.test(value.transactionId) &&
      hash(value.planHash) &&
      (value.state === "compacted_outcome" ||
        (canonicalDate(value.preparedAt) &&
          canonicalDate(value.admittedAt) &&
          (!terminal || canonicalDate(value.committedAt))))
    );
  }
  if (value.kind === "backup_artifact")
    return (
      !!exactRecord(
        value,
        [
          "kind",
          "id",
          "filenameHash",
          "fileHash",
          "vaultId",
          "sourceRevision",
          "byteLength",
        ],
        [],
      ) &&
      hash(value.id) &&
      hash(value.filenameHash) &&
      hash(value.fileHash) &&
      safeId(value.vaultId) &&
      nonnegativeInteger(value.sourceRevision) !== undefined &&
      (value.sourceRevision as number) <= 2_147_483_647 &&
      positiveSafeInteger(value.byteLength as number) &&
      (value.byteLength as number) <= 67_108_864
    );
  if (value.kind === "isolated_restore")
    return (
      !!exactRecord(
        value,
        [
          "kind",
          "id",
          "planHash",
          "restorePlanHash",
          "fileHash",
          "sourceRevision",
          "recordCount",
          "policyCount",
          "tombstoneCount",
          "status",
        ],
        [],
      ) &&
      hash(value.id) &&
      hash(value.planHash) &&
      hash(value.restorePlanHash) &&
      hash(value.fileHash) &&
      nonnegativeInteger(value.sourceRevision) !== undefined &&
      (value.sourceRevision as number) <= 2_147_483_647 &&
      [value.recordCount, value.policyCount, value.tombstoneCount].every(
        (entry) => nonnegativeInteger(entry) !== undefined,
      ) &&
      (value.recordCount as number) <= 10_000 &&
      (value.policyCount as number) <= 1_024 &&
      (value.tombstoneCount as number) <= 10_000 &&
      [
        "unknown",
        "pending",
        "complete",
        "cleanup_pending",
        "unavailable",
      ].includes(value.status as string)
    );
  if (value.kind === "owner_memory_mutation")
    return validMemoryMutationActivity(value);
  if (value.kind === "owner_assistant_mutation")
    return validAssistantMutationActivity(value);
  return false;
}
function validOperationalEventActivity(
  value: Record<string, unknown>,
): boolean {
  const common = [
    "kind",
    "id",
    "observedAt",
    "operationKind",
    "operationId",
    "state",
  ];
  const operationKind = value.operationKind;
  const shape =
    operationKind === "portable_export"
      ? [...common, "planHash", "outputHash"]
      : operationKind === "portable_import"
        ? [...common, "transactionId", "planHash"]
        : operationKind === "backup_artifact"
          ? [
              ...common,
              "artifactId",
              "fileHash",
              "sourceRevision",
              "byteLength",
            ]
          : operationKind === "isolated_restore"
            ? [
                ...common,
                "planHash",
                "restorePlanHash",
                "fileHash",
                "sourceRevision",
              ]
            : undefined;
  if (
    shape === undefined ||
    !exactRecord(value, shape, []) ||
    !hash(value.id) ||
    !hash(value.operationId) ||
    !canonicalDate(value.observedAt)
  )
    return false;
  if (operationKind === "portable_export")
    return (
      value.state === "published" &&
      hash(value.planHash) &&
      hash(value.outputHash)
    );
  if (operationKind === "portable_import")
    return (
      (value.state === "committed" || value.state === "cleanup_pending") &&
      typeof value.transactionId === "string" &&
      /^ptx_[0-9a-f]{32}$/.test(value.transactionId) &&
      hash(value.planHash)
    );
  if (operationKind === "backup_artifact")
    return (
      value.state === "published" &&
      value.operationId === value.artifactId &&
      hash(value.artifactId) &&
      hash(value.fileHash) &&
      nonnegativeInteger(value.sourceRevision) !== undefined &&
      (value.sourceRevision as number) <= 2_147_483_647 &&
      positiveSafeInteger(value.byteLength as number) &&
      (value.byteLength as number) <= 67_108_864
    );
  return (
    (value.state === "complete" || value.state === "cleanup_pending") &&
    value.operationId === value.planHash &&
    hash(value.planHash) &&
    hash(value.restorePlanHash) &&
    hash(value.fileHash) &&
    nonnegativeInteger(value.sourceRevision) !== undefined &&
    (value.sourceRevision as number) <= 2_147_483_647
  );
}
function validMemoryMutationActivity(value: Record<string, unknown>): boolean {
  const common = [
    "kind",
    "id",
    "mutationId",
    "operation",
    "status",
    "appliedAt",
    "memoryId",
  ];
  const op = value.operation;
  const shape =
    op === "create"
      ? [...common, "version", "contentHash"]
      : ["update", "expire", "supersede"].includes(op as string)
        ? [...common, "targetMemoryId", "version", "contentHash"]
        : op === "delete"
          ? [...common, "targetMemoryId", "deleted"]
          : undefined;
  if (
    !shape ||
    !exactRecord(value, shape, []) ||
    !safeId(value.id) ||
    value.id !== value.mutationId ||
    !safeId(value.memoryId) ||
    !canonicalDate(value.appliedAt)
  )
    return false;
  if (op === "delete")
    return (
      ["committed", "cleanup_pending"].includes(value.status as string) &&
      value.targetMemoryId === value.memoryId &&
      value.deleted === true
    );
  if (
    !["committed", "committed_with_index_rebuild_required"].includes(
      value.status as string,
    ) ||
    !positiveSafeInteger(value.version as number) ||
    !hash(value.contentHash)
  )
    return false;
  return (
    op === "create" ||
    (safeId(value.targetMemoryId) &&
      (op === "supersede"
        ? value.targetMemoryId !== value.memoryId
        : value.targetMemoryId === value.memoryId))
  );
}
function validAssistantMutationActivity(
  value: Record<string, unknown>,
): boolean {
  const common = [
    "kind",
    "id",
    "mutationId",
    "assistantId",
    "operation",
    "status",
    "policyVersion",
    "appliedAt",
  ];
  const op = value.operation;
  const shape = ["create", "enable", "disable"].includes(op as string)
    ? common
    : ["update", "set_expiry"].includes(op as string)
      ? common
      : op === "rotate_credential"
        ? [...common, "credentialRotated"]
        : undefined;
  return (
    !!shape &&
    !!exactRecord(
      value,
      shape,
      ["update", "set_expiry"].includes(op as string) ? ["expiresAt"] : [],
    ) &&
    safeId(value.id) &&
    value.id === value.mutationId &&
    safeId(value.assistantId) &&
    value.status === "committed" &&
    positiveSafeInteger(value.policyVersion as number) &&
    canonicalDate(value.appliedAt) &&
    (op !== "rotate_credential" || value.credentialRotated === true) &&
    (value.expiresAt === undefined || canonicalDate(value.expiresAt))
  );
}
function validActivityCoverage(value: unknown): boolean {
  const c = exactRecord(
    value,
    [
      "historicalComplete",
      "receipts",
      "auditEvents",
      "portableExport",
      "portableImport",
      "backupArtifact",
      "isolatedRestore",
      "ownerMemoryMutation",
      "ownerAssistantMutation",
    ],
    [],
  );
  if (!c || c.historicalComplete !== false) return false;
  const logs = [c.receipts, c.auditEvents].every(
    (x) =>
      !!exactRecord(
        x,
        ["scope", "capturedCount", "entryLimit", "byteLimit"],
        [],
      ) &&
      (x as Record<string, unknown>).scope === "full_bounded_log" &&
      nonnegativeInteger((x as Record<string, unknown>).capturedCount) !==
        undefined &&
      ((x as Record<string, unknown>).capturedCount as number) <= 10_000 &&
      (x as Record<string, unknown>).entryLimit === 10_000 &&
      (x as Record<string, unknown>).byteLimit === 8_388_608,
  );
  const e = exactRecord(c.portableExport, ["scope", "limit"], []),
    i = exactRecord(
      c.portableImport,
      ["scope", "recentLimit", "pendingLimit"],
      [],
    ),
    b = exactRecord(
      c.backupArtifact,
      ["scope", "directory", "artifactLimit", "aggregateByteLimit"],
      [],
    ),
    r = isRecord(c.isolatedRestore) ? c.isolatedRestore : undefined;
  const restore =
    !!r &&
    (r.scope === "unavailable"
      ? !!exactRecord(r, ["scope"], [])
      : !!exactRecord(r, ["scope", "registry", "planLimit", "statuses"], []) &&
        r.scope === "current_prepared_registry" &&
        (r.registry === "present" || r.registry === "absent") &&
        r.planLimit === 32 &&
        r.statuses === "current_configured_destination_proof");
  return (
    logs &&
    !!e &&
    e.scope === "recent_recorded_attempts" &&
    e.limit === 32 &&
    !!i &&
    i.scope === "current_journal_plus_recent_checkpoint" &&
    i.recentLimit === 32 &&
    i.pendingLimit === 1 &&
    !!b &&
    b.scope === "current_artifacts" &&
    (b.directory === "present" || b.directory === "absent") &&
    b.artifactLimit === 32 &&
    b.aggregateByteLimit === 67_108_864 &&
    restore &&
    [c.ownerMemoryMutation, c.ownerAssistantMutation].every(
      (x) =>
        !!exactRecord(x, ["scope", "limit"], []) &&
        (x as Record<string, unknown>).scope === "recent_durable_outcomes" &&
        (x as Record<string, unknown>).limit === 32,
    )
  );
}

function activityRowsWithinCoverage(
  activities: unknown[],
  coverage: unknown,
): boolean {
  if (!isRecord(coverage)) return false;
  const receipts = isRecord(coverage.receipts)
      ? nonnegativeInteger(coverage.receipts.capturedCount)
      : undefined,
    auditEvents = isRecord(coverage.auditEvents)
      ? nonnegativeInteger(coverage.auditEvents.capturedCount)
      : undefined,
    backupDirectory = isRecord(coverage.backupArtifact)
      ? coverage.backupArtifact.directory
      : undefined,
    restore = isRecord(coverage.isolatedRestore)
      ? coverage.isolatedRestore
      : undefined;
  if (receipts === undefined || auditEvents === undefined) return false;
  const limits = new Map<string, number>([
    ["receipt", receipts],
    ["audit_physical", auditEvents],
    ["portable_export", 32],
    ["import_pending", 1],
    ["import_completed", 32],
    ["backup_artifact", backupDirectory === "absent" ? 0 : 32],
    [
      "isolated_restore",
      restore &&
      restore.scope !== "unavailable" &&
      restore.registry !== "absent"
        ? 32
        : 0,
    ],
    ["owner_memory_mutation", 32],
    ["owner_assistant_mutation", 32],
  ]);
  const counts = new Map<string, number>();
  for (const row of activities) {
    if (!isRecord(row) || typeof row.kind !== "string") return false;
    const source =
      row.kind === "audit_event" || row.kind === "operational_event"
        ? "audit_physical"
        : row.kind === "portable_import"
          ? row.state === "pending"
            ? "import_pending"
            : "import_completed"
          : row.kind;
    counts.set(source, (counts.get(source) ?? 0) + 1);
  }
  return [...counts.entries()].every(
    ([source, count]) => count <= (limits.get(source) ?? 0),
  );
}

function validActivity(
  value: unknown,
  detail = false,
): value is Record<string, unknown> {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.timestamp !== "string" ||
    Number.isNaN(Date.parse(value.timestamp)) ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value.timestamp) ||
    new Date(value.timestamp).toISOString() !== value.timestamp
  )
    return false;
  if (value.kind === "receipt")
    return (
      !!exactRecord(
        value,
        [
          "kind",
          "id",
          "timestamp",
          "assistantId",
          "operation",
          "declaredPurpose",
          "policyId",
          "policyVersion",
          "vaultRevision",
          "returnedCount",
          "redactedCount",
          "omittedCount",
          "payloadHash",
          "estimatedTokens",
          "durationMs",
        ],
        detail
          ? [
              "projectId",
              "outcome",
              "returnedRefs",
              "redactedMemoryIds",
              "omittedReasonCounts",
              "queryHash",
            ]
          : ["projectId", "outcome"],
      ) &&
      safeId(value.id) &&
      safeId(value.assistantId) &&
      ["search", "preview", "deliver", "read_handoff"].includes(
        value.operation as string,
      ) &&
      typeof value.declaredPurpose === "string" &&
      safeId(value.policyId) &&
      positiveSafeInteger(value.policyVersion as number) &&
      typeof value.vaultRevision === "string" &&
      /^[0-9a-f]{64}$/.test(value.payloadHash as string) &&
      [
        value.returnedCount,
        value.redactedCount,
        value.omittedCount,
        value.estimatedTokens,
        value.durationMs,
      ].every(
        (n) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0,
      ) &&
      (value.projectId === undefined || safeId(value.projectId)) &&
      (value.outcome === undefined ||
        ["useful", "not_useful", "incorrect", "unknown"].includes(
          value.outcome as string,
        )) &&
      (!detail || validReceiptDetail(value))
    );
  if (value.kind === "audit_event")
    return (
      !!exactRecord(
        value,
        ["kind", "id", "timestamp", "eventType", "actor"],
        [
          "assistantId",
          "operation",
          "logicalTargetKind",
          "logicalTargetId",
          "status",
          "version",
          "hash",
          "durationMs",
          "counts",
          "booleans",
          "decision",
          "decisionNotePresent",
          "originalCanonicalHash",
          "targetMemoryId",
          "mutationId",
        ],
      ) &&
      /^[0-9a-f]{64}$/.test(value.id) &&
      safeId(value.eventType) &&
      (value.actor === "owner" || value.actor === "assistant") &&
      [
        "assistantId",
        "operation",
        "logicalTargetKind",
        "logicalTargetId",
        "status",
      ].every(
        (key) =>
          value[key] === undefined ||
          (typeof value[key] === "string" &&
            value[key].length > 0 &&
            value[key].length <= 128),
      ) &&
      (value.version === undefined ||
        positiveSafeInteger(value.version as number)) &&
      (value.durationMs === undefined ||
        (typeof value.durationMs === "number" &&
          Number.isSafeInteger(value.durationMs) &&
          value.durationMs >= 0)) &&
      (value.hash === undefined ||
        (typeof value.hash === "string" &&
          /^[0-9a-f]{64}$/.test(value.hash))) &&
      validActivityCounts(value.counts) &&
      validActivityBooleans(value.booleans) &&
      (value.decision === undefined ||
        ["approve", "edit_and_approve", "reject", "merge"].includes(
          value.decision as string,
        )) &&
      (value.decisionNotePresent === undefined ||
        typeof value.decisionNotePresent === "boolean") &&
      (value.originalCanonicalHash === undefined ||
        (typeof value.originalCanonicalHash === "string" &&
          /^[0-9a-f]{64}$/.test(value.originalCanonicalHash))) &&
      (value.targetMemoryId === undefined || safeId(value.targetMemoryId)) &&
      (value.mutationId === undefined || safeId(value.mutationId)) &&
      validActivityEventShape(value)
    );
  return false;
}

function validReceiptDetail(value: Record<string, unknown>): boolean {
  if (
    value.queryHash !== undefined &&
    (typeof value.queryHash !== "string" ||
      !/^[0-9a-f]{64}$/.test(value.queryHash))
  )
    return false;
  if (
    !Array.isArray(value.returnedRefs) ||
    value.returnedRefs.length !== value.returnedCount ||
    !value.returnedRefs.every(
      (ref) =>
        isRecord(ref) &&
        !!exactRecord(ref, ["memoryId", "version"], []) &&
        safeId(ref.memoryId) &&
        positiveSafeInteger(ref.version as number),
    )
  )
    return false;
  if (
    !Array.isArray(value.redactedMemoryIds) ||
    value.redactedMemoryIds.length !== value.redactedCount ||
    !value.redactedMemoryIds.every(safeId)
  )
    return false;
  if (
    !isRecord(value.omittedReasonCounts) ||
    !validActivityCounts(value.omittedReasonCounts) ||
    Object.values(value.omittedReasonCounts).reduce<number>(
      (total, entry) => total + (entry as number),
      0,
    ) !== value.omittedCount
  )
    return false;
  return true;
}

function validActivityCounts(value: unknown): boolean {
  if (value === undefined) return true;
  if (!isRecord(value) || Object.keys(value).length > 16) return false;
  return Object.entries(value).every(
    ([key, entry]) =>
      /^[A-Za-z0-9_][A-Za-z0-9_-]{0,126}[A-Za-z0-9_]$/.test(key) &&
      typeof entry === "number" &&
      Number.isSafeInteger(entry) &&
      entry >= 0 &&
      entry <= 2_147_483_647,
  );
}

function validActivityBooleans(value: unknown): boolean {
  if (value === undefined) return true;
  if (!isRecord(value) || Object.keys(value).length > 16) return false;
  return Object.entries(value).every(
    ([key, entry]) =>
      /^[A-Za-z0-9_][A-Za-z0-9_-]{0,126}[A-Za-z0-9_]$/.test(key) &&
      typeof entry === "boolean",
  );
}

function validActivityEventShape(value: Record<string, unknown>): boolean {
  const event = value.eventType;
  const allowed: Record<string, string[]> = {
    quarantine: [],
    propose: [
      "assistantId",
      "operation",
      "status",
      "logicalTargetKind",
      "logicalTargetId",
      "counts",
      "durationMs",
    ],
    owner_memory_mutation: [
      "operation",
      "logicalTargetKind",
      "logicalTargetId",
      "mutationId",
      "targetMemoryId",
      "version",
      "hash",
    ],
    proposal_decision: [
      "operation",
      "status",
      "logicalTargetKind",
      "logicalTargetId",
      "decision",
      "decisionNotePresent",
      "counts",
      "targetMemoryId",
      "version",
      "hash",
      "booleans",
      "originalCanonicalHash",
    ],
    durable_upsert: ["logicalTargetKind", "logicalTargetId", "version", "hash"],
    delete_memory: ["logicalTargetKind", "logicalTargetId", "booleans"],
    create_policy: ["assistantId"],
    index_rebuild: ["counts"],
    owner_assistant_mutation: [
      "assistantId",
      "operation",
      "logicalTargetKind",
      "logicalTargetId",
      "mutationId",
    ],
  };
  const extras = Object.keys(value).filter(
    (key) =>
      !new Set([
        "kind",
        "id",
        "timestamp",
        "eventType",
        "actor",
        ...(allowed[event as string] ?? []),
      ]).has(key),
  );
  if (extras.length > 0) return false;
  const has = (...keys: string[]) =>
    keys.every((key) => Object.hasOwn(value, key));
  const exactCounts = (...keys: string[]) =>
    isRecord(value.counts) &&
    Object.keys(value.counts).length === keys.length &&
    keys.every((key) =>
      Object.hasOwn(value.counts as Record<string, unknown>, key),
    );
  const exactBooleans = (...keys: string[]) =>
    isRecord(value.booleans) &&
    Object.keys(value.booleans).length === keys.length &&
    keys.every((key) =>
      Object.hasOwn(value.booleans as Record<string, unknown>, key),
    );
  if (event === "quarantine") return value.actor === "owner";
  if (event === "propose")
    return (
      has(
        "assistantId",
        "operation",
        "status",
        "logicalTargetKind",
        "logicalTargetId",
        "counts",
        "durationMs",
      ) &&
      value.actor === "assistant" &&
      value.logicalTargetKind === "proposal" &&
      value.status === "pending" &&
      ["create", "update", "supersede", "expire", "delete_request"].includes(
        value.operation as string,
      ) &&
      exactCounts("duplicates", "conflicts")
    );
  if (event === "owner_memory_mutation")
    return (
      has(
        "operation",
        "logicalTargetKind",
        "logicalTargetId",
        "mutationId",
        "version",
        "hash",
      ) &&
      value.actor === "owner" &&
      value.logicalTargetKind === "memory" &&
      ["create", "update", "supersede", "expire"].includes(
        value.operation as string,
      ) &&
      (["create", "update"].includes(value.operation as string)
        ? value.targetMemoryId === undefined
        : safeId(value.targetMemoryId)) &&
      (value.operation !== "expire" ||
        value.targetMemoryId === value.logicalTargetId)
    );
  if (event === "proposal_decision")
    return (
      has(
        "operation",
        "status",
        "logicalTargetKind",
        "logicalTargetId",
        "decision",
        "decisionNotePresent",
      ) &&
      value.actor === "owner" &&
      value.logicalTargetKind === "proposal" &&
      ["create", "update", "supersede", "expire", "delete_request"].includes(
        value.operation as string,
      ) &&
      (
        {
          approve: "approved",
          edit_and_approve: "edited_and_approved",
          reject: "rejected",
          merge: "merged",
        } as Record<string, string>
      )[value.decision as string] === value.status &&
      validDecisionEffects(value, exactCounts, exactBooleans)
    );
  if (event === "durable_upsert")
    return (
      has("logicalTargetKind", "logicalTargetId", "version", "hash") &&
      value.actor === "owner" &&
      value.logicalTargetKind === "memory"
    );
  if (event === "delete_memory")
    return (
      has("logicalTargetKind", "logicalTargetId", "booleans") &&
      value.actor === "owner" &&
      value.logicalTargetKind === "memory" &&
      exactBooleans(
        "tombstoned",
        "alreadyTombstoned",
        "removedCanonical",
        "indexPurged",
        "cleanupPending",
      )
    );
  if (event === "create_policy")
    return has("assistantId") && value.actor === "owner";
  if (event === "index_rebuild")
    return has("counts") && value.actor === "owner" && exactCounts("entries");
  if (event === "owner_assistant_mutation")
    return (
      has(
        "assistantId",
        "operation",
        "logicalTargetKind",
        "logicalTargetId",
        "mutationId",
      ) &&
      value.actor === "owner" &&
      value.logicalTargetKind === "mutation" &&
      [
        "create",
        "update",
        "enable",
        "disable",
        "set_expiry",
        "rotate_credential",
      ].includes(value.operation as string)
    );
  return false;
}

function validDecisionEffects(
  value: Record<string, unknown>,
  exactCounts: (...keys: string[]) => boolean,
  exactBooleans: (...keys: string[]) => boolean,
): boolean {
  const has = (key: string) => Object.hasOwn(value, key);
  if (has("counts") && value.decision !== "merge") return false;
  if (has("originalCanonicalHash") && value.decision !== "edit_and_approve")
    return false;
  const effects = [
    "targetMemoryId",
    "version",
    "hash",
    "booleans",
    "counts",
    "originalCanonicalHash",
  ].filter(has);
  if (value.decision === "reject") return effects.length === 0;
  if (value.operation === "delete_request")
    return (
      safeId(value.targetMemoryId) &&
      exactBooleans("deleted") &&
      value.booleans !== undefined &&
      (value.booleans as Record<string, unknown>).deleted === true &&
      !has("version") &&
      !has("hash") &&
      !has("counts")
    );
  if (
    !safeId(value.targetMemoryId) ||
    !has("version") ||
    !has("hash") ||
    has("booleans")
  )
    return false;
  if (value.counts !== undefined && !exactCounts("duplicateIds")) return false;
  if (value.decision === "merge")
    return (
      (value.operation === "create" || value.operation === "update") &&
      exactCounts("duplicateIds") &&
      ((value.counts as Record<string, unknown>).duplicateIds as number) >= 1
    );
  return (
    value.originalCanonicalHash === undefined ||
    value.decision === "edit_and_approve"
  );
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

function memoryStatus(
  value: unknown,
): BrowserOwnerMemorySummary["status"] | undefined {
  return value === "proposed" ||
    value === "active" ||
    value === "disputed" ||
    value === "superseded" ||
    value === "expired" ||
    value === "deleted"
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
    (row.verification !== "user_confirmed" &&
      row.verification !== "assistant_proposed" &&
      row.verification !== "imported" &&
      row.verification !== "inferred") ||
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
    m.verification !== "user_confirmed" &&
    m.verification !== "assistant_proposed" &&
    m.verification !== "imported" &&
    m.verification !== "inferred"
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

function parseOwnerMemoryCountMap(
  value: unknown,
  maximum: number,
): Record<string, number> | undefined {
  if (!isRecord(value) || Object.keys(value).length > 64) return;
  const counts: Record<string, number> = {};
  for (const [key, rawCount] of Object.entries(value)) {
    if (boundedUtf8(key, 128) === undefined) return;
    const count = nonnegativeInteger(rawCount);
    if (count === undefined || count > maximum) return;
    counts[key] = count;
  }
  return counts;
}

function parseBrowserOwnerMemoryMapResult(
  value: unknown,
): BrowserOwnerMemoryMapResult | undefined {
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
    row === undefined ||
    row.kind !== "owner_memory_map" ||
    row.schema !== "memori-owner-memory-map/1" ||
    row.schemaVersion !== 1
  )
    return;
  const vaultId = proposalId(row.vaultId);
  const vaultRevision = boundedUtf8(row.vaultRevision, 10);
  const total = nonnegativeInteger(row.total);
  if (
    vaultId === undefined ||
    vaultRevision === undefined ||
    !/^(?:0|[1-9]\d{0,9})$/.test(vaultRevision) ||
    Number(vaultRevision) > 2_147_483_647 ||
    total === undefined ||
    total > 10_000_000 ||
    !isRecord(row.counts) ||
    !isRecord(row.clusters)
  )
    return;
  const counts = exactRecord(row.counts, [
    "byType",
    "byScope",
    "bySensitivity",
    "byStatus",
  ]);
  if (counts === undefined) return;
  const byType = parseOwnerMemoryCountMap(counts.byType, total);
  const byScope = parseOwnerMemoryCountMap(counts.byScope, total);
  const bySensitivity = parseOwnerMemoryCountMap(counts.bySensitivity, total);
  const byStatus = parseOwnerMemoryCountMap(counts.byStatus, total);
  if (
    byType === undefined ||
    byScope === undefined ||
    bySensitivity === undefined ||
    byStatus === undefined
  )
    return;
  const sum = (map: Record<string, number>): number =>
    Object.values(map).reduce((totalCount, count) => totalCount + count, 0);
  if (
    sum(byType) !== total ||
    sum(byScope) !== total ||
    sum(bySensitivity) !== total ||
    sum(byStatus) !== total ||
    Object.keys(row.clusters).length > 64
  )
    return;
  const clusters: Record<string, BrowserOwnerMemoryClusterAggregate> = {};
  for (const [clusterId, rawCluster] of Object.entries(row.clusters)) {
    if (!/^type-[a-f0-9]{16}$/.test(clusterId) || !isRecord(rawCluster)) return;
    const cluster = exactRecord(rawCluster, [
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
    if (cluster === undefined || cluster.clusterId !== clusterId) return;
    const count = nonnegativeInteger(cluster.count);
    const label = boundedUtf8(cluster.label, 128);
    if (
      count === undefined ||
      count > total ||
      label === undefined ||
      !isRecord(cluster.recency) ||
      !isRecord(cluster.importance)
    )
      return;
    const typeCounts = parseOwnerMemoryCountMap(cluster.typeCounts, count);
    const scopeCounts = parseOwnerMemoryCountMap(cluster.scopeCounts, count);
    const sensitivityCounts = parseOwnerMemoryCountMap(
      cluster.sensitivityCounts,
      count,
    );
    const statusCounts = parseOwnerMemoryCountMap(cluster.statusCounts, count);
    if (
      typeCounts === undefined ||
      scopeCounts === undefined ||
      sensitivityCounts === undefined ||
      statusCounts === undefined ||
      sum(typeCounts) !== count ||
      sum(scopeCounts) !== count ||
      sum(sensitivityCounts) !== count ||
      sum(statusCounts) !== count
    )
      return;
    const recency = exactRecord(cluster.recency, [
      "newestCreatedAt",
      "oldestCreatedAt",
      "newestUpdatedAt",
      "oldestUpdatedAt",
    ]);
    const importance = exactRecord(cluster.importance, ["min", "max", "avg"]);
    if (recency === undefined || importance === undefined) return;
    const recencyValues = [
      recency.newestCreatedAt,
      recency.oldestCreatedAt,
      recency.newestUpdatedAt,
      recency.oldestUpdatedAt,
    ];
    if (
      recencyValues.some(
        (stamp) => stamp !== null && canonicalIso(stamp) === undefined,
      )
    )
      return;
    const min = unit(importance.min);
    const max = unit(importance.max);
    const avg = unit(importance.avg);
    if (min === undefined || max === undefined || avg === undefined) return;
    if (min > avg || avg > max) return;
    clusters[clusterId] = {
      clusterId,
      label,
      count,
      typeCounts,
      scopeCounts,
      sensitivityCounts,
      statusCounts,
      recency: {
        newestCreatedAt: recency.newestCreatedAt as string | null,
        oldestCreatedAt: recency.oldestCreatedAt as string | null,
        newestUpdatedAt: recency.newestUpdatedAt as string | null,
        oldestUpdatedAt: recency.oldestUpdatedAt as string | null,
      },
      importance: { min, max, avg },
    };
  }
  const result: BrowserOwnerMemoryMapResult = {
    kind: "owner_memory_map",
    schema: "memori-owner-memory-map/1",
    schemaVersion: 1,
    vaultId,
    vaultRevision,
    total,
    counts: { byType, byScope, bySensitivity, byStatus },
    clusters,
  };
  return new TextEncoder().encode(JSON.stringify(result)).byteLength <=
    OWNER_MEMORY_MAP_RESPONSE_BYTES
    ? result
    : undefined;
}

function parseBrowserOwnerMemoryRerankResult(
  value: unknown,
): BrowserOwnerMemoryRerankResult | undefined {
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
    row === undefined ||
    row.kind !== "owner_memory_rerank" ||
    row.schema !== "memori-owner-memory-rerank/1" ||
    !Array.isArray(row.items) ||
    row.items.length > 32 ||
    !isRecord(row.diagnostic)
  )
    return;
  const vaultId = proposalId(row.vaultId);
  const vaultRevision = boundedUtf8(row.vaultRevision, 10);
  const query = boundedUtf8(row.query, 2_048);
  if (
    vaultId === undefined ||
    vaultRevision === undefined ||
    query === undefined
  )
    return;
  const items: BrowserOwnerMemoryRerankResult["items"] = [];
  for (const rawItem of row.items) {
    const item = exactRecord(
      rawItem,
      ["id", "score", "deterministicScore"],
      ["relevance", "rationaleCode"],
    );
    if (item === undefined) return;
    const id = proposalId(item.id);
    const score = unit(item.score);
    const deterministicScore = unit(item.deterministicScore);
    if (
      id === undefined ||
      score === undefined ||
      deterministicScore === undefined
    )
      return;
    const parsed: BrowserOwnerMemoryRerankResult["items"][number] = {
      id,
      score,
      deterministicScore,
    };
    if (Object.hasOwn(item, "relevance")) {
      const relevance = unit(item.relevance);
      if (relevance === undefined) return;
      parsed.relevance = relevance;
    }
    if (Object.hasOwn(item, "rationaleCode")) {
      if (
        item.rationaleCode !== "semantic_match" &&
        item.rationaleCode !== "context_match" &&
        item.rationaleCode !== "weak_match" &&
        item.rationaleCode !== "no_match"
      )
        return;
      parsed.rationaleCode = item.rationaleCode;
    }
    items.push(parsed);
  }
  if (new Set(items.map((item) => item.id)).size !== items.length) return;
  const diagnostic = exactRecord(
    row.diagnostic,
    ["applied", "provider", "candidateCount", "durationMs"],
    ["model", "fallbackReason"],
  );
  if (diagnostic === undefined || typeof diagnostic.applied !== "boolean")
    return;
  const provider = boundedUtf8(diagnostic.provider, 64);
  const candidateCount = nonnegativeInteger(diagnostic.candidateCount);
  const durationMs = nonnegativeInteger(diagnostic.durationMs);
  if (
    provider === undefined ||
    candidateCount === undefined ||
    candidateCount > 32 ||
    durationMs === undefined ||
    durationMs > 120_000 ||
    candidateCount !== items.length
  )
    return;
  const parsedDiagnostic: BrowserOwnerMemoryRerankResult["diagnostic"] = {
    applied: diagnostic.applied,
    provider,
    candidateCount,
    durationMs,
  };
  if (Object.hasOwn(diagnostic, "model")) {
    const model = boundedUtf8(diagnostic.model, 128);
    if (model === undefined) return;
    parsedDiagnostic.model = model;
  }
  if (Object.hasOwn(diagnostic, "fallbackReason")) {
    if (
      diagnostic.fallbackReason !== "provider_disabled" &&
      diagnostic.fallbackReason !== "provider_unavailable" &&
      diagnostic.fallbackReason !== "model_unavailable" &&
      diagnostic.fallbackReason !== "provider_error" &&
      diagnostic.fallbackReason !== "malformed_output" &&
      diagnostic.fallbackReason !== "input_limit_exceeded"
    )
      return;
    parsedDiagnostic.fallbackReason = diagnostic.fallbackReason;
  }
  if (
    parsedDiagnostic.applied ===
    (parsedDiagnostic.fallbackReason !== undefined)
  )
    return;
  const result: BrowserOwnerMemoryRerankResult = {
    kind: "owner_memory_rerank",
    schema: "memori-owner-memory-rerank/1",
    vaultId,
    vaultRevision,
    query,
    items,
    diagnostic: parsedDiagnostic,
  };
  return new TextEncoder().encode(JSON.stringify(result)).byteLength <=
    OWNER_MEMORY_RERANK_RESPONSE_BYTES
    ? result
    : undefined;
}

const ASSISTANT_SCOPE_KINDS = [
  "global",
  "workspace",
  "project",
  "person",
  "organization",
  "topic",
] as const;

const ASSISTANT_SENSITIVITIES = [
  "normal",
  "personal",
  "private",
  "highly_sensitive",
] as const;

const ASSISTANT_MEMORY_TYPES = [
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
] as const;

function assistantSensitivity(
  value: unknown,
): BrowserOwnerAssistantSensitivity | undefined {
  return (ASSISTANT_SENSITIVITIES as readonly string[]).includes(
    value as string,
  )
    ? (value as BrowserOwnerAssistantSensitivity)
    : undefined;
}

function assistantMemoryType(
  value: unknown,
): BrowserOwnerAssistantMemoryType | undefined {
  return (ASSISTANT_MEMORY_TYPES as readonly string[]).includes(value as string)
    ? (value as BrowserOwnerAssistantMemoryType)
    : undefined;
}

function assistantScope(
  value: unknown,
): BrowserOwnerAssistantScope | undefined {
  if (!isRecord(value)) return;
  const keys = Object.keys(value).sort();
  if (
    keys.length !== 1 &&
    !(keys.length === 2 && keys[0] === "id" && keys[1] === "kind")
  )
    return;
  const kind = value.kind;
  if (!(ASSISTANT_SCOPE_KINDS as readonly string[]).includes(kind as string))
    return;
  if (value.id === undefined)
    return { kind: kind as BrowserOwnerAssistantScopeKind };
  const id = proposalId(value.id);
  if (id === undefined) return;
  return {
    kind: kind as BrowserOwnerAssistantScopeKind,
    id,
  };
}

function assistantScopeArray(
  value: unknown,
): BrowserOwnerAssistantScope[] | undefined {
  if (!Array.isArray(value) || value.length > 256) return;
  const scopes: BrowserOwnerAssistantScope[] = [];
  for (const entry of value) {
    const scope = assistantScope(entry);
    if (scope === undefined) return;
    scopes.push(scope);
  }
  return scopes;
}

function assistantIdArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length > 256) return;
  const ids: string[] = [];
  for (const entry of value) {
    const id = proposalId(entry);
    if (id === undefined) return;
    ids.push(id);
  }
  return ids;
}

function assistantMemoryTypeArray(
  value: unknown,
): BrowserOwnerAssistantMemoryType[] | undefined {
  if (!Array.isArray(value) || value.length > 12) return;
  const types: BrowserOwnerAssistantMemoryType[] = [];
  for (const entry of value) {
    const type = assistantMemoryType(entry);
    if (type === undefined) return;
    types.push(type);
  }
  return types;
}

function assistantPurposeArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length > 256) return;
  const purposes: string[] = [];
  for (const entry of value) {
    const purpose = boundedUtf8(entry, 256);
    if (purpose === undefined) return;
    purposes.push(purpose);
  }
  return purposes;
}

function assistantBudget(value: unknown, maximum: number): number | undefined {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 1 &&
    value <= maximum
    ? value
    : undefined;
}

interface AssistantProfileFields {
  displayName?: string;
  enabled?: boolean;
  sensitivityCeiling?: BrowserOwnerAssistantSensitivity;
  allowedScopes?: BrowserOwnerAssistantScope[];
  allowedProjectIds?: string[];
  defaultProjectId?: string | null;
  allowedMemoryTypes?: BrowserOwnerAssistantMemoryType[];
  allowedPurposes?: string[];
  tokenBudget?: number;
  maxItems?: number;
  requirePreview?: boolean;
  expiresAt?: string | null;
}

/** Strict bounded profile-field validation shared by create and patch. */
function assistantProfileFields(
  value: unknown,
  allowNullClears: boolean,
): AssistantProfileFields | undefined {
  if (!isRecord(value)) return;
  const fields: AssistantProfileFields = {};
  let seen = false;
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    seen = true;
    const entry = record[key];
    if (key === "displayName") {
      const displayName = boundedUtf8(entry, 256);
      if (displayName === undefined) return;
      fields.displayName = displayName;
    } else if (key === "enabled" || key === "requirePreview") {
      if (typeof entry !== "boolean") return;
      if (key === "enabled") fields.enabled = entry;
      else fields.requirePreview = entry;
    } else if (key === "sensitivityCeiling") {
      const ceiling = assistantSensitivity(entry);
      if (ceiling === undefined) return;
      fields.sensitivityCeiling = ceiling;
    } else if (key === "allowedScopes") {
      const scopes = assistantScopeArray(entry);
      if (scopes === undefined) return;
      fields.allowedScopes = scopes;
    } else if (key === "allowedProjectIds") {
      const ids = assistantIdArray(entry);
      if (ids === undefined) return;
      fields.allowedProjectIds = ids;
    } else if (key === "defaultProjectId") {
      if (entry === null && allowNullClears) {
        fields.defaultProjectId = null;
        continue;
      }
      const id = proposalId(entry);
      if (id === undefined) return;
      fields.defaultProjectId = id;
    } else if (key === "allowedMemoryTypes") {
      const types = assistantMemoryTypeArray(entry);
      if (types === undefined) return;
      fields.allowedMemoryTypes = types;
    } else if (key === "allowedPurposes") {
      const purposes = assistantPurposeArray(entry);
      if (purposes === undefined) return;
      fields.allowedPurposes = purposes;
    } else if (key === "tokenBudget") {
      const budget = assistantBudget(entry, 20_000);
      if (budget === undefined) return;
      fields.tokenBudget = budget;
    } else if (key === "maxItems") {
      const items = assistantBudget(entry, 1000);
      if (items === undefined) return;
      fields.maxItems = items;
    } else if (key === "expiresAt") {
      if (entry === null && allowNullClears) {
        fields.expiresAt = null;
        continue;
      }
      const expiresAt = canonicalIso(entry);
      if (expiresAt === undefined) return;
      fields.expiresAt = expiresAt;
    } else {
      return;
    }
  }
  return seen ? fields : undefined;
}

function buildAssistantCreateBody(request: BrowserOwnerAssistantCreateRequest):
  | (BrowserOwnerAssistantCreateRequest & {
      mutationId: string;
      assistantId: string;
    })
  | undefined {
  if (!isRecord(request)) return;
  const mutationId = proposalId(request.mutationId);
  const assistantId = proposalId(request.assistantId, 64);
  const displayName = boundedUtf8(request.displayName, 256);
  if (
    mutationId === undefined ||
    assistantId === undefined ||
    displayName === undefined
  )
    return;
  const body: Record<string, unknown> = {
    mutationId,
    assistantId,
    displayName,
  };
  if (request.enabled !== undefined) {
    if (typeof request.enabled !== "boolean") return;
    body.enabled = request.enabled;
  }
  if (request.sensitivityCeiling !== undefined) {
    const ceiling = assistantSensitivity(request.sensitivityCeiling);
    if (ceiling === undefined) return;
    body.sensitivityCeiling = ceiling;
  }
  if (request.allowedScopes !== undefined) {
    const scopes = assistantScopeArray(request.allowedScopes);
    if (scopes === undefined) return;
    body.allowedScopes = scopes;
  }
  if (request.allowedProjectIds !== undefined) {
    const ids = assistantIdArray(request.allowedProjectIds);
    if (ids === undefined) return;
    body.allowedProjectIds = ids;
  }
  if (request.defaultProjectId !== undefined) {
    const id = proposalId(request.defaultProjectId);
    if (id === undefined) return;
    body.defaultProjectId = id;
  }
  if (request.allowedMemoryTypes !== undefined) {
    const types = assistantMemoryTypeArray(request.allowedMemoryTypes);
    if (types === undefined) return;
    body.allowedMemoryTypes = types;
  }
  if (request.allowedPurposes !== undefined) {
    const purposes = assistantPurposeArray(request.allowedPurposes);
    if (purposes === undefined) return;
    body.allowedPurposes = purposes;
  }
  if (request.tokenBudget !== undefined) {
    const budget = assistantBudget(request.tokenBudget, 20_000);
    if (budget === undefined) return;
    body.tokenBudget = budget;
  }
  if (request.maxItems !== undefined) {
    const items = assistantBudget(request.maxItems, 1000);
    if (items === undefined) return;
    body.maxItems = items;
  }
  if (request.requirePreview !== undefined) {
    if (typeof request.requirePreview !== "boolean") return;
    body.requirePreview = request.requirePreview;
  }
  if (request.expiresAt !== undefined) {
    const expiresAt = canonicalIso(request.expiresAt);
    if (expiresAt === undefined) return;
    body.expiresAt = expiresAt;
  }
  return body as unknown as BrowserOwnerAssistantCreateRequest & {
    mutationId: string;
    assistantId: string;
  };
}

function buildAssistantMutationBody(
  mutation: BrowserOwnerAssistantMutationRequest,
): (Record<string, unknown> & { mutationId: string }) | undefined {
  if (!isRecord(mutation)) return;
  const mutationId = proposalId(mutation.mutationId);
  const version = assistantBudget(
    mutation.expectedPolicyVersion,
    Number.MAX_SAFE_INTEGER,
  );
  if (mutationId === undefined || version === undefined) return;
  const operation = mutation.operation;
  if (operation === "update") {
    const patch = assistantProfileFields(mutation.patch, true);
    if (patch === undefined) return;
    return { operation, mutationId, expectedPolicyVersion: version, patch };
  }
  if (operation === "set_expiry") {
    if (mutation.expiresAt === null)
      return {
        operation,
        mutationId,
        expectedPolicyVersion: version,
        expiresAt: null,
      };
    const expiresAt = canonicalIso(mutation.expiresAt);
    if (expiresAt === undefined) return;
    return { operation, mutationId, expectedPolicyVersion: version, expiresAt };
  }
  if (
    operation === "enable" ||
    operation === "disable" ||
    operation === "rotate_credential"
  )
    return { operation, mutationId, expectedPolicyVersion: version };
  return;
}

function buildAssistantSimulationBody(
  request: BrowserOwnerAssistantSimulationRequest,
): Record<string, unknown> | undefined {
  if (!isRecord(request)) return;
  const body: Record<string, unknown> = {};
  const keys = Object.keys(request);
  if (keys.length > 5) return;
  if (request.query !== undefined) {
    const query = boundedUtf8(request.query, 8000);
    if (query === undefined || query.length === 0) return;
    body.query = query;
  }
  if (request.purpose !== undefined) {
    const purpose = boundedUtf8(request.purpose, 256);
    if (purpose === undefined || purpose.length === 0) return;
    body.purpose = purpose;
  }
  if (request.projectId !== undefined) {
    const projectId = proposalId(request.projectId);
    if (projectId === undefined) return;
    body.projectId = projectId;
  }
  if (request.tokenBudget !== undefined) {
    const budget = assistantBudget(request.tokenBudget, 20_000);
    if (budget === undefined) return;
    body.tokenBudget = budget;
  }
  if (request.includeActiveHandoff !== undefined) {
    if (typeof request.includeActiveHandoff !== "boolean") return;
    body.includeActiveHandoff = request.includeActiveHandoff;
  }
  return body;
}

function parseBrowserOwnerAssistantProfileRow(
  value: unknown,
): Omit<BrowserOwnerAssistantProfileSummary, "kind" | "schema"> | undefined {
  const row = exactRecord(
    value,
    [
      "assistantId",
      "displayName",
      "enabled",
      "expired",
      "policyId",
      "policyVersion",
      "sensitivityCeiling",
      "allowedScopeCount",
      "allowedMemoryTypeCount",
      "allowedPurposeCount",
      "hasDefaultProject",
      "tokenBudget",
      "maxItems",
      "requirePreview",
      "credentialPresent",
      "configurationAvailable",
      "contentIncluded",
    ],
    ["expiresAt"],
  );
  if (row === undefined) return;
  const assistantId = proposalId(row.assistantId as string, 64);
  const displayName = boundedUtf8(row.displayName, 256);
  const policyId = proposalId(row.policyId as string);
  if (
    assistantId === undefined ||
    displayName === undefined ||
    policyId === undefined ||
    typeof row.enabled !== "boolean" ||
    typeof row.expired !== "boolean" ||
    typeof row.hasDefaultProject !== "boolean" ||
    typeof row.credentialPresent !== "boolean" ||
    typeof row.configurationAvailable !== "boolean" ||
    row.contentIncluded !== false
  )
    return;
  const ceiling = assistantSensitivity(row.sensitivityCeiling);
  if (ceiling === undefined) return;
  const counts = [
    row.policyVersion,
    row.allowedScopeCount,
    row.allowedMemoryTypeCount,
    row.allowedPurposeCount,
    row.tokenBudget,
    row.maxItems,
  ];
  for (const count of counts) {
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0)
      return;
  }
  if (typeof row.requirePreview !== "boolean") return;
  let expiresAt: string | undefined;
  if (row.expiresAt !== undefined) {
    expiresAt = canonicalIso(row.expiresAt);
    if (expiresAt === undefined) return;
  }
  return {
    assistantId,
    displayName,
    enabled: row.enabled,
    expired: row.expired,
    policyId,
    policyVersion: row.policyVersion as number,
    sensitivityCeiling: ceiling,
    allowedScopeCount: row.allowedScopeCount as number,
    allowedMemoryTypeCount: row.allowedMemoryTypeCount as number,
    allowedPurposeCount: row.allowedPurposeCount as number,
    hasDefaultProject: row.hasDefaultProject,
    tokenBudget: row.tokenBudget as number,
    maxItems: row.maxItems as number,
    requirePreview: row.requirePreview,
    ...(expiresAt !== undefined ? { expiresAt } : {}),
    credentialPresent: row.credentialPresent,
    configurationAvailable: row.configurationAvailable,
    contentIncluded: false,
  };
}

function parseBrowserOwnerAssistantProfileList(
  value: unknown,
): BrowserOwnerAssistantProfileListResult | undefined {
  const row = exactRecord(value, [
    "kind",
    "schema",
    "vaultId",
    "vaultRevision",
    "total",
    "truncated",
    "contentIncluded",
    "profiles",
  ]);
  if (
    row === undefined ||
    row.kind !== "owner_assistant_profiles" ||
    row.schema !== "memori-owner-assistants/1" ||
    typeof row.truncated !== "boolean" ||
    row.contentIncluded !== false ||
    !Array.isArray(row.profiles)
  )
    return;
  const vaultId = proposalId(row.vaultId as string);
  const vaultRevision = boundedUtf8(row.vaultRevision, 128);
  if (
    vaultId === undefined ||
    vaultRevision === undefined ||
    typeof row.total !== "number" ||
    !Number.isSafeInteger(row.total) ||
    row.total < 0 ||
    row.profiles.length > 512 ||
    row.profiles.length > row.total
  )
    return;
  const profiles: BrowserOwnerAssistantProfileSummary[] = [];
  let previous = "";
  for (const entry of row.profiles) {
    const profile = parseBrowserOwnerAssistantProfileRow(entry);
    if (profile === undefined) return;
    if (profile.assistantId <= previous) return;
    previous = profile.assistantId;
    profiles.push({
      kind: "owner_assistant_profiles",
      schema: "memori-owner-assistants/1",
      ...profile,
    });
  }
  return {
    kind: "owner_assistant_profiles",
    schema: "memori-owner-assistants/1",
    vaultId,
    vaultRevision,
    total: row.total,
    truncated: row.truncated,
    contentIncluded: false,
    profiles,
  };
}

function parseBrowserOwnerAssistantPolicy(
  value: unknown,
  expectedAssistantId: string,
): BrowserOwnerAssistantPolicy | undefined {
  const row = exactRecord(
    value,
    [
      "schemaVersion",
      "policyId",
      "version",
      "assistantId",
      "displayName",
      "enabled",
      "defaultDecision",
      "allowedScopes",
      "deniedScopes",
      "allowedMemoryTypes",
      "deniedMemoryTypes",
      "sensitivityCeiling",
      "allowedPurposes",
      "deniedPurposes",
      "maxItems",
      "tokenBudget",
      "requirePreview",
      "writeMode",
    ],
    ["defaultProjectId", "expiresAt", "createdAt", "updatedAt"],
  );
  if (
    row === undefined ||
    row.schemaVersion !== 1 ||
    row.defaultDecision !== "deny" ||
    row.writeMode !== "propose-only"
  )
    return;
  const policyId = proposalId(row.policyId as string);
  if (
    policyId === undefined ||
    typeof row.version !== "number" ||
    !Number.isSafeInteger(row.version) ||
    row.version < 1 ||
    typeof row.assistantId !== "string" ||
    row.assistantId !== expectedAssistantId
  )
    return;
  const displayName = boundedUtf8(row.displayName, 256);
  const ceiling = assistantSensitivity(row.sensitivityCeiling);
  const allowedScopes = assistantScopeArray(row.allowedScopes);
  const deniedScopes = assistantScopeArray(row.deniedScopes);
  const allowedTypes = assistantMemoryTypeArray(row.allowedMemoryTypes);
  const deniedTypes = assistantMemoryTypeArray(row.deniedMemoryTypes);
  const allowedPurposes = assistantPurposeArray(row.allowedPurposes);
  const deniedPurposes = assistantPurposeArray(row.deniedPurposes);
  if (
    displayName === undefined ||
    ceiling === undefined ||
    allowedScopes === undefined ||
    deniedScopes === undefined ||
    allowedTypes === undefined ||
    deniedTypes === undefined ||
    allowedPurposes === undefined ||
    deniedPurposes === undefined ||
    typeof row.enabled !== "boolean" ||
    typeof row.requirePreview !== "boolean"
  )
    return;
  const maxItems = assistantBudget(row.maxItems, 1000);
  const tokenBudget = assistantBudget(row.tokenBudget, 20_000);
  if (maxItems === undefined || tokenBudget === undefined) return;
  let defaultProjectId: string | undefined;
  if (row.defaultProjectId !== undefined) {
    defaultProjectId = proposalId(row.defaultProjectId);
    if (defaultProjectId === undefined) return;
  }
  let expiresAt: string | undefined;
  if (row.expiresAt !== undefined) {
    expiresAt = canonicalIso(row.expiresAt);
    if (expiresAt === undefined) return;
  }
  for (const auditStamp of [row.createdAt, row.updatedAt]) {
    if (auditStamp !== undefined && canonicalIso(auditStamp) === undefined)
      return;
  }
  return {
    schemaVersion: 1,
    policyId,
    version: row.version,
    assistantId: expectedAssistantId,
    displayName,
    enabled: row.enabled,
    defaultDecision: "deny",
    allowedScopes,
    deniedScopes,
    allowedMemoryTypes: allowedTypes,
    deniedMemoryTypes: deniedTypes,
    sensitivityCeiling: ceiling,
    allowedPurposes,
    deniedPurposes,
    ...(defaultProjectId !== undefined ? { defaultProjectId } : {}),
    maxItems,
    tokenBudget,
    requirePreview: row.requirePreview,
    writeMode: "propose-only",
    ...(expiresAt !== undefined ? { expiresAt } : {}),
  };
}

function parseBrowserOwnerAssistantProfileDetail(
  value: unknown,
  expectedAssistantId: string,
): BrowserOwnerAssistantProfileDetailResult | undefined {
  const row = exactRecord(value, [
    "kind",
    "schema",
    "vaultId",
    "vaultRevision",
    "assistantId",
    "policy",
    "expired",
    "credentialPresent",
    "configurationAvailable",
    "contentIncluded",
  ]);
  if (
    row === undefined ||
    row.kind !== "owner_assistant_profile_detail" ||
    row.schema !== "memori-owner-assistant-detail/1" ||
    row.contentIncluded !== true ||
    typeof row.expired !== "boolean" ||
    typeof row.credentialPresent !== "boolean" ||
    typeof row.configurationAvailable !== "boolean"
  )
    return;
  const vaultId = proposalId(row.vaultId as string);
  const vaultRevision = boundedUtf8(row.vaultRevision, 128);
  if (
    vaultId === undefined ||
    vaultRevision === undefined ||
    typeof row.assistantId !== "string" ||
    row.assistantId !== expectedAssistantId
  )
    return;
  const policy = parseBrowserOwnerAssistantPolicy(
    row.policy,
    expectedAssistantId,
  );
  if (policy === undefined) return;
  return {
    kind: "owner_assistant_profile_detail",
    schema: "memori-owner-assistant-detail/1",
    vaultId,
    vaultRevision,
    assistantId: expectedAssistantId,
    policy,
    expired: row.expired,
    credentialPresent: row.credentialPresent,
    configurationAvailable: row.configurationAvailable,
    contentIncluded: true,
  };
}

function parseBrowserOwnerAssistantMutationResult(
  value: unknown,
  expectedMutationId: string,
  expectedAssistantId: string,
): BrowserOwnerAssistantMutationResult | undefined {
  const row = exactRecord(
    value,
    [
      "kind",
      "schema",
      "vaultId",
      "vaultRevision",
      "mutationId",
      "assistantId",
      "operation",
      "status",
      "replay",
      "appliedAt",
    ],
    ["policyVersion", "credentialRotated", "expiresAt"],
  );
  if (
    row === undefined ||
    row.kind !== "owner_assistant_mutation" ||
    row.schema !== "memori-owner-assistant-mutation/1" ||
    typeof row.replay !== "boolean"
  )
    return;
  const vaultId = proposalId(row.vaultId as string);
  const vaultRevision = boundedUtf8(row.vaultRevision, 128);
  const mutationId = proposalId(row.mutationId as string);
  const assistantId = proposalId(row.assistantId as string, 64);
  const appliedAt = canonicalIso(row.appliedAt);
  if (
    vaultId === undefined ||
    vaultRevision === undefined ||
    mutationId !== expectedMutationId ||
    assistantId !== expectedAssistantId ||
    appliedAt === undefined
  )
    return;
  const operation = row.operation;
  if (
    operation !== "create" &&
    operation !== "update" &&
    operation !== "enable" &&
    operation !== "disable" &&
    operation !== "set_expiry" &&
    operation !== "rotate_credential"
  )
    return;
  const status = row.status;
  if (
    status !== "pending" &&
    status !== "committed" &&
    status !== "rejected" &&
    status !== "conflict" &&
    status !== "outcome_unknown"
  )
    return;
  let policyVersion: number | undefined;
  if (row.policyVersion !== undefined) {
    if (
      typeof row.policyVersion !== "number" ||
      !Number.isSafeInteger(row.policyVersion) ||
      row.policyVersion < 1
    )
      return;
    policyVersion = row.policyVersion;
  }
  let credentialRotated: boolean | undefined;
  if (row.credentialRotated !== undefined) {
    if (typeof row.credentialRotated !== "boolean") return;
    credentialRotated = row.credentialRotated;
  }
  let expiresAt: string | undefined;
  if (row.expiresAt !== undefined) {
    expiresAt = canonicalIso(row.expiresAt);
    if (expiresAt === undefined) return;
  }
  return {
    kind: "owner_assistant_mutation",
    schema: "memori-owner-assistant-mutation/1",
    vaultId,
    vaultRevision,
    mutationId,
    assistantId,
    operation,
    status,
    ...(policyVersion !== undefined ? { policyVersion } : {}),
    replay: row.replay,
    appliedAt,
    ...(credentialRotated !== undefined ? { credentialRotated } : {}),
    ...(expiresAt !== undefined ? { expiresAt } : {}),
  };
}

function parseBrowserOwnerAssistantMutationStatus(
  value: unknown,
  expectedMutationId: string,
): BrowserOwnerAssistantMutationStatusResult | undefined {
  const row = exactRecord(
    value,
    [
      "kind",
      "schema",
      "vaultId",
      "vaultRevision",
      "mutationId",
      "assistantId",
      "operation",
      "status",
    ],
    ["policyVersion", "appliedAt", "credentialRotated", "expiresAt"],
  );
  if (
    row === undefined ||
    row.kind !== "owner_assistant_mutation_status" ||
    row.schema !== "memori-owner-assistant-mutation-status/1"
  )
    return;
  const vaultId = proposalId(row.vaultId as string);
  const vaultRevision = boundedUtf8(row.vaultRevision, 128);
  const mutationId = proposalId(row.mutationId as string);
  const assistantId = proposalId(row.assistantId as string, 64);
  if (
    vaultId === undefined ||
    vaultRevision === undefined ||
    mutationId !== expectedMutationId ||
    assistantId === undefined
  )
    return;
  const operation = row.operation;
  if (
    operation !== "create" &&
    operation !== "update" &&
    operation !== "enable" &&
    operation !== "disable" &&
    operation !== "set_expiry" &&
    operation !== "rotate_credential"
  )
    return;
  const status = row.status;
  if (
    status !== "pending" &&
    status !== "committed" &&
    status !== "rejected" &&
    status !== "conflict" &&
    status !== "outcome_unknown"
  )
    return;
  let policyVersion: number | undefined;
  if (row.policyVersion !== undefined) {
    if (
      typeof row.policyVersion !== "number" ||
      !Number.isSafeInteger(row.policyVersion) ||
      row.policyVersion < 1
    )
      return;
    policyVersion = row.policyVersion;
  }
  let appliedAt: string | undefined;
  if (row.appliedAt !== undefined) {
    appliedAt = canonicalIso(row.appliedAt);
    if (appliedAt === undefined) return;
  }
  let credentialRotated: boolean | undefined;
  if (row.credentialRotated !== undefined) {
    if (typeof row.credentialRotated !== "boolean") return;
    credentialRotated = row.credentialRotated;
  }
  let expiresAt: string | undefined;
  if (row.expiresAt !== undefined) {
    expiresAt = canonicalIso(row.expiresAt);
    if (expiresAt === undefined) return;
  }
  return {
    kind: "owner_assistant_mutation_status",
    schema: "memori-owner-assistant-mutation-status/1",
    vaultId,
    vaultRevision,
    mutationId,
    assistantId,
    operation,
    status,
    ...(policyVersion !== undefined ? { policyVersion } : {}),
    ...(appliedAt !== undefined ? { appliedAt } : {}),
    ...(credentialRotated !== undefined ? { credentialRotated } : {}),
    ...(expiresAt !== undefined ? { expiresAt } : {}),
  };
}

function parseBrowserOwnerStdioDescriptor(
  value: unknown,
  expectedAssistantId: string,
  expectedTokenFile: string,
): BrowserOwnerAssistantStdioDescriptor | undefined {
  const row = exactRecord(value, ["command", "args", "env"]);
  if (row === undefined || !Array.isArray(row.args) || row.args.length > 64)
    return;
  const command = boundedUtf8(row.command, 1024);
  if (command === undefined) return;
  const args: string[] = [];
  for (const entry of row.args) {
    const arg = boundedUtf8(entry, 1024);
    if (arg === undefined) return;
    args.push(arg);
  }
  const env = row.env;
  if (!isRecord(env)) return;
  const envKeys = Object.keys(env).sort();
  if (
    envKeys.length !== 3 ||
    envKeys[0] !== "MEMORI_ASSISTANT_ID" ||
    envKeys[1] !== "MEMORI_DAEMON_URL" ||
    envKeys[2] !== "MEMORI_TOKEN_FILE"
  )
    return;
  if (
    env.MEMORI_ASSISTANT_ID !== expectedAssistantId ||
    env.MEMORI_TOKEN_FILE !== expectedTokenFile
  )
    return;
  const daemonUrl = boundedUtf8(env.MEMORI_DAEMON_URL, 256);
  if (daemonUrl === undefined) return;
  return {
    command,
    args,
    env: {
      MEMORI_ASSISTANT_ID: expectedAssistantId,
      MEMORI_DAEMON_URL: daemonUrl,
      MEMORI_TOKEN_FILE: expectedTokenFile,
    },
  };
}

function parseBrowserOwnerAssistantConfig(
  value: unknown,
  expectedAssistantId: string,
): BrowserOwnerAssistantConfigResult | undefined {
  const row = exactRecord(value, [
    "kind",
    "schema",
    "assistantId",
    "tokenFile",
    "generic",
    "qwen",
  ]);
  if (
    row === undefined ||
    row.kind !== "owner_assistant_config" ||
    row.schema !== "memori-owner-assistant-config/1" ||
    typeof row.assistantId !== "string" ||
    row.assistantId !== expectedAssistantId ||
    typeof row.tokenFile !== "string"
  )
    return;
  const tokenFile = boundedUtf8(row.tokenFile, 1024);
  if (tokenFile === undefined) return;
  const generic = parseBrowserOwnerStdioDescriptor(
    row.generic,
    expectedAssistantId,
    tokenFile,
  );
  if (generic === undefined) return;
  const qwen = row.qwen;
  if (!isRecord(qwen)) return;
  const qwenKeys = Object.keys(qwen).sort();
  if (qwenKeys.length !== 1 || qwenKeys[0] !== "mcpServers") return;
  const servers = qwen.mcpServers;
  if (!isRecord(servers)) return;
  const serverKeys = Object.keys(servers).sort();
  if (serverKeys.length !== 1 || serverKeys[0] !== "memori") return;
  const qwenDescriptor = parseBrowserOwnerStdioDescriptor(
    servers.memori,
    expectedAssistantId,
    tokenFile,
  );
  if (qwenDescriptor === undefined) return;
  return {
    kind: "owner_assistant_config",
    schema: "memori-owner-assistant-config/1",
    assistantId: expectedAssistantId,
    tokenFile,
    generic,
    qwen: { mcpServers: { memori: qwenDescriptor } },
  };
}

const CONNECTION_CHECK_NAMES = [
  "daemonReachable",
  "profilePresent",
  "profileEnabled",
  "profileUnexpired",
  "credentialReadable",
  "credentialAccepted",
  "identityMatched",
  "mcpStarted",
  "initializeOk",
  "toolSurfaceOk",
  "cleanShutdown",
] as const;

function parseBrowserOwnerAssistantConnection(
  value: unknown,
  expectedAssistantId: string,
): BrowserOwnerAssistantConnectionTestResult | undefined {
  const row = exactRecord(
    value,
    ["kind", "schema", "assistantId", "classification", "checks", "durationMs"],
    ["observedToolCount"],
  );
  if (
    row === undefined ||
    row.kind !== "owner_assistant_connection_test" ||
    row.schema !== "memori-owner-assistant-connection-test/1" ||
    typeof row.assistantId !== "string" ||
    row.assistantId !== expectedAssistantId
  )
    return;
  const classifications = [
    "success",
    "daemon_unreachable",
    "credential_invalid",
    "identity_mismatch",
    "disabled",
    "expired",
    "mcp_start_failed",
    "protocol_failed",
    "timeout",
  ];
  if (!(classifications as string[]).includes(row.classification as string))
    return;
  const checksRow = row.checks;
  if (!isRecord(checksRow)) return;
  const checkKeys = Object.keys(checksRow).sort();
  if (checkKeys.length !== CONNECTION_CHECK_NAMES.length) return;
  const checks = {} as BrowserOwnerAssistantConnectionTestResult["checks"];
  for (const name of CONNECTION_CHECK_NAMES) {
    const entry = checksRow[name];
    if (typeof entry !== "boolean") return;
    checks[name] = entry;
  }
  let observedToolCount: number | undefined;
  if (row.observedToolCount !== undefined) {
    if (
      typeof row.observedToolCount !== "number" ||
      !Number.isSafeInteger(row.observedToolCount) ||
      row.observedToolCount < 0 ||
      row.observedToolCount > 64
    )
      return;
    observedToolCount = row.observedToolCount;
  }
  if (
    typeof row.durationMs !== "number" ||
    !Number.isSafeInteger(row.durationMs) ||
    row.durationMs < 0
  )
    return;
  return {
    kind: "owner_assistant_connection_test",
    schema: "memori-owner-assistant-connection-test/1",
    assistantId: expectedAssistantId,
    classification:
      row.classification as BrowserOwnerAssistantConnectionTestResult["classification"],
    checks,
    ...(observedToolCount !== undefined ? { observedToolCount } : {}),
    durationMs: row.durationMs,
  };
}

function parseBrowserOwnerAssistantSimulation(
  value: unknown,
  expectedAssistantId: string,
): BrowserOwnerAssistantSimulationResult | undefined {
  const row = exactRecord(
    value,
    [
      "kind",
      "schema",
      "assistantId",
      "policyId",
      "policyVersion",
      "selected",
      "selectedCount",
      "estimatedTokens",
      "effectiveTokenBudget",
      "maxItems",
      "truncated",
      "omittedReasonCounts",
      "payloadHash",
      "contentIncluded",
    ],
    [
      "effectiveQuery",
      "effectivePurpose",
      "effectiveProjectId",
      "activeHandoffId",
    ],
  );
  if (
    row === undefined ||
    row.kind !== "owner_assistant_knowledge_simulation" ||
    row.schema !== "memori-owner-assistant-knowledge-simulation/1" ||
    typeof row.assistantId !== "string" ||
    row.assistantId !== expectedAssistantId ||
    row.contentIncluded !== false ||
    typeof row.truncated !== "boolean" ||
    !Array.isArray(row.selected)
  )
    return;
  const policyId = proposalId(row.policyId as string);
  if (
    policyId === undefined ||
    typeof row.policyVersion !== "number" ||
    !Number.isSafeInteger(row.policyVersion) ||
    row.policyVersion < 1
  )
    return;
  const selected: BrowserOwnerAssistantKnowledgeSimulationItem[] = [];
  for (const entry of row.selected) {
    const item = exactRecord(entry, [
      "memoryId",
      "version",
      "title",
      "type",
      "sensitivity",
    ]);
    if (item === undefined) return;
    const memoryId = proposalId(item.memoryId as string);
    const title = boundedUtf8(item.title, 512);
    const type = assistantMemoryType(item.type);
    const sensitivity = assistantSensitivity(item.sensitivity);
    if (
      memoryId === undefined ||
      title === undefined ||
      type === undefined ||
      sensitivity === undefined ||
      typeof item.version !== "number" ||
      !Number.isSafeInteger(item.version) ||
      item.version < 1
    )
      return;
    selected.push({
      memoryId,
      version: item.version,
      title,
      type,
      sensitivity,
    });
  }
  const scalars = [
    row.selectedCount,
    row.estimatedTokens,
    row.effectiveTokenBudget,
    row.maxItems,
  ];
  for (const scalar of scalars) {
    if (
      typeof scalar !== "number" ||
      !Number.isSafeInteger(scalar) ||
      scalar < 0
    )
      return;
  }
  if ((row.selectedCount as number) !== selected.length) return;
  const omitted = row.omittedReasonCounts;
  if (!isRecord(omitted) || Object.keys(omitted).length > 64) return;
  const omittedReasonCounts: Record<string, number> = {};
  for (const reason of Object.keys(omitted).sort()) {
    const count = omitted[reason];
    if (
      typeof count !== "number" ||
      !Number.isSafeInteger(count) ||
      count < 0 ||
      boundedUtf8(reason, 64) === undefined
    )
      return;
    omittedReasonCounts[reason] = count;
  }
  if (
    typeof row.payloadHash !== "string" ||
    !/^[0-9a-f]{64}$/.test(row.payloadHash)
  )
    return;
  let effectiveQuery: string | undefined;
  if (row.effectiveQuery !== undefined) {
    effectiveQuery = boundedUtf8(row.effectiveQuery, 8000);
    if (effectiveQuery === undefined) return;
  }
  let effectivePurpose: string | undefined;
  if (row.effectivePurpose !== undefined) {
    effectivePurpose = boundedUtf8(row.effectivePurpose, 256);
    if (effectivePurpose === undefined) return;
  }
  let effectiveProjectId: string | undefined;
  if (row.effectiveProjectId !== undefined) {
    effectiveProjectId = proposalId(row.effectiveProjectId);
    if (effectiveProjectId === undefined) return;
  }
  let activeHandoffId: string | undefined;
  if (row.activeHandoffId !== undefined) {
    activeHandoffId = proposalId(row.activeHandoffId);
    if (activeHandoffId === undefined) return;
  }
  return {
    kind: "owner_assistant_knowledge_simulation",
    schema: "memori-owner-assistant-knowledge-simulation/1",
    assistantId: expectedAssistantId,
    policyId,
    policyVersion: row.policyVersion,
    ...(effectiveQuery !== undefined ? { effectiveQuery } : {}),
    ...(effectivePurpose !== undefined ? { effectivePurpose } : {}),
    ...(effectiveProjectId !== undefined ? { effectiveProjectId } : {}),
    selected,
    selectedCount: row.selectedCount as number,
    estimatedTokens: row.estimatedTokens as number,
    effectiveTokenBudget: row.effectiveTokenBudget as number,
    maxItems: row.maxItems as number,
    truncated: row.truncated,
    omittedReasonCounts,
    payloadHash: row.payloadHash,
    ...(activeHandoffId !== undefined ? { activeHandoffId } : {}),
    contentIncluded: false,
  };
}

function parseBrowserOwnerAssistantContextPreview(
  value: unknown,
  expectedAssistantId: string,
): BrowserOwnerAssistantContextPreviewResult | undefined {
  const row = exactRecord(
    value,
    [
      "kind",
      "schema",
      "assistantId",
      "policyId",
      "policyVersion",
      "policyTokenBudget",
      "effectiveTokenBudget",
      "maxItems",
      "utf8Bytes",
      "truncated",
      "omittedReasonCounts",
      "passport",
      "contentIncluded",
    ],
    [
      "effectiveQuery",
      "effectivePurpose",
      "effectiveProjectId",
      "requestedTokenBudget",
      "activeHandoffId",
    ],
  );
  if (
    row === undefined ||
    row.kind !== "owner_assistant_context_preview" ||
    row.schema !== "memori-owner-assistant-context-preview/1" ||
    row.assistantId !== expectedAssistantId ||
    row.contentIncluded !== true ||
    typeof row.policyId !== "string" ||
    typeof row.policyVersion !== "number" ||
    !Number.isSafeInteger(row.policyVersion) ||
    row.policyVersion < 1 ||
    typeof row.truncated !== "boolean"
  )
    return;
  const positive = [
    row.policyTokenBudget,
    row.effectiveTokenBudget,
    row.maxItems,
  ];
  if (
    positive.some(
      (entry) =>
        typeof entry !== "number" || !Number.isSafeInteger(entry) || entry < 1,
    ) ||
    typeof row.utf8Bytes !== "number" ||
    !Number.isSafeInteger(row.utf8Bytes) ||
    row.utf8Bytes < 0 ||
    row.utf8Bytes > 40_000
  )
    return;
  const passportRow = exactRecord(row.passport, [
    "markdown",
    "items",
    "omittedMemoryIds",
    "estimatedTokens",
    "budgetExceeded",
    "payloadHash",
    "structure",
  ]);
  if (
    passportRow === undefined ||
    typeof passportRow.markdown !== "string" ||
    new TextEncoder().encode(passportRow.markdown).byteLength > 40_000 ||
    typeof passportRow.estimatedTokens !== "number" ||
    !Number.isSafeInteger(passportRow.estimatedTokens) ||
    passportRow.estimatedTokens < 0 ||
    typeof passportRow.budgetExceeded !== "boolean" ||
    typeof passportRow.payloadHash !== "string" ||
    !/^[0-9a-f]{64}$/.test(passportRow.payloadHash) ||
    !Array.isArray(passportRow.items) ||
    !Array.isArray(passportRow.omittedMemoryIds)
  )
    return;
  if (
    row.utf8Bytes !== new TextEncoder().encode(passportRow.markdown).byteLength
  )
    return;
  const items: Array<{ ref: string; section: string; text: string }> = [];
  const itemByRef = new Map<string, { section: string; text: string }>();
  let memoryItems = 0;
  const sections = new Set([
    "Boundaries and corrections",
    "Active project state",
    "Preferences relevant to this task",
    "Current handoff",
    "Supporting context",
  ]);
  for (const value of passportRow.items) {
    const item = exactRecord(value, ["ref", "section", "text"]);
    if (
      item === undefined ||
      typeof item.ref !== "string" ||
      typeof item.section !== "string" ||
      typeof item.text !== "string"
    )
      return;
    const reference =
      /^(?:mem|handoff):([A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?)@v([1-9][0-9]*)$/.exec(
        item.ref,
      );
    if (
      reference === null ||
      proposalId(reference[1], 128) === undefined ||
      !sections.has(item.section) ||
      boundedUtf8(item.text, 40_000) === undefined ||
      itemByRef.has(item.ref)
    )
      return;
    if (!passportRow.markdown.includes(item.text)) return;
    items.push({ ref: item.ref, section: item.section, text: item.text });
    itemByRef.set(item.ref, { section: item.section, text: item.text });
    if (item.ref.startsWith("mem:")) memoryItems++;
  }
  if (
    items.length > (row.maxItems as number) + 1 ||
    memoryItems > (row.maxItems as number) ||
    passportRow.omittedMemoryIds.some(
      (id) =>
        typeof id !== "string" ||
        proposalId(id.startsWith("handoff:") ? id.slice(8) : id, 128) ===
          undefined,
    ) ||
    passportRow.omittedMemoryIds.length > 1_000
  )
    return;
  if (
    new Set(passportRow.omittedMemoryIds).size !==
    passportRow.omittedMemoryIds.length
  )
    return;
  if (
    !isRecord(row.omittedReasonCounts) ||
    Object.keys(row.omittedReasonCounts).length > 64
  )
    return;
  const policyId = proposalId(row.policyId, 128);
  if (
    policyId === undefined ||
    (passportRow.estimatedTokens as number) >
      (row.effectiveTokenBudget as number)
  )
    return;
  const expectedBudget = Math.min(
    (row.requestedTokenBudget as number | undefined) ??
      (row.policyTokenBudget as number),
    row.policyTokenBudget as number,
  );
  if (row.effectiveTokenBudget !== expectedBudget) return;
  const omittedMemoryIds = passportRow.omittedMemoryIds as unknown[];
  const structure = exactRecord(passportRow.structure, [
    "purpose",
    "projectId",
    "vaultRevision",
    "policyId",
    "policyVersion",
    "sections",
    "items",
    "omittedMemoryIds",
  ]);
  if (
    structure === undefined ||
    structure.purpose !== (row.effectivePurpose ?? "general") ||
    structure.projectId !== (row.effectiveProjectId ?? null) ||
    structure.policyId !== row.policyId ||
    structure.policyVersion !== row.policyVersion ||
    boundedUtf8(structure.vaultRevision, 128) === undefined ||
    !isRecord(structure.sections) ||
    !Array.isArray(structure.items) ||
    !Array.isArray(structure.omittedMemoryIds) ||
    structure.items.length !== items.length ||
    structure.omittedMemoryIds.length !== omittedMemoryIds.length ||
    structure.omittedMemoryIds.some(
      (id, index) => id !== omittedMemoryIds[index],
    )
  )
    return;
  for (const [section, values] of Object.entries(structure.sections)) {
    if (
      !sections.has(section) ||
      !Array.isArray(values) ||
      values.length > 1_001 ||
      values.some(
        (text) =>
          typeof text !== "string" || boundedUtf8(text, 40_000) === undefined,
      )
    )
      return;
  }
  const expectedSectionTexts = new Map<string, string[]>();
  for (const item of items) {
    const texts = expectedSectionTexts.get(item.section) ?? [];
    texts.push(item.text);
    expectedSectionTexts.set(item.section, texts);
  }
  if (Object.keys(structure.sections).length !== expectedSectionTexts.size)
    return;
  for (const [section, expected] of expectedSectionTexts) {
    const values = structure.sections[section];
    if (
      !Array.isArray(values) ||
      values.length !== expected.length ||
      expected.some((text, index) => text !== values[index])
    )
      return;
  }
  for (const [index, entry] of structure.items.entries()) {
    const item = exactRecord(entry, ["ref", "section", "explanation"]);
    if (
      item === undefined ||
      typeof item.ref !== "string" ||
      typeof item.section !== "string"
    )
      return;
    const paired = itemByRef.get(item.ref);
    const texts = structure.sections[item.section];
    if (
      paired === undefined ||
      item.ref !== items[index]?.ref ||
      paired.section !== item.section ||
      !Array.isArray(texts) ||
      !texts.includes(paired.text)
    )
      return;
    const explanation = exactRecord(item.explanation, [
      "memoryId",
      "version",
      "section",
      "rationale",
      "score",
      "sensitivity",
      "verification",
      "stale",
      "conflict",
    ]);
    const reference =
      /^(?:mem|handoff):([A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?)@v([1-9][0-9]*)$/.exec(
        item.ref,
      );
    if (
      explanation === undefined ||
      proposalId(explanation.memoryId as string, 128) === undefined ||
      explanation.section !== item.section ||
      boundedUtf8(explanation.rationale, 512) === undefined ||
      typeof explanation.score !== "number" ||
      !Number.isFinite(explanation.score) ||
      !["normal", "personal", "private", "highly_sensitive"].includes(
        explanation.sensitivity as string,
      ) ||
      ![
        "user_confirmed",
        "assistant_proposed",
        "imported",
        "inferred",
      ].includes(explanation.verification as string) ||
      typeof explanation.stale !== "boolean" ||
      typeof explanation.conflict !== "boolean" ||
      typeof explanation.version !== "number" ||
      !Number.isSafeInteger(explanation.version) ||
      explanation.version < 1 ||
      reference === null ||
      explanation.memoryId !== reference[1] ||
      explanation.version !== Number(reference[2])
    )
      return;
  }
  const omittedReasonCounts: Record<string, number> = {};
  for (const key of Object.keys(row.omittedReasonCounts).sort()) {
    const count = row.omittedReasonCounts[key];
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0)
      return;
    omittedReasonCounts[key] = count;
  }
  const optionalText = (
    key:
      | "effectiveQuery"
      | "effectivePurpose"
      | "effectiveProjectId"
      | "activeHandoffId",
  ) => {
    const value = row[key];
    return value === undefined || typeof value === "string" ? value : undefined;
  };
  if (
    [
      "effectiveQuery",
      "effectivePurpose",
      "effectiveProjectId",
      "activeHandoffId",
    ].some(
      (key) =>
        row[key] !== undefined &&
        optionalText(key as "effectiveQuery") === undefined,
    )
  )
    return;
  if (
    row.requestedTokenBudget !== undefined &&
    (typeof row.requestedTokenBudget !== "number" ||
      !Number.isSafeInteger(row.requestedTokenBudget) ||
      row.requestedTokenBudget < 1 ||
      row.requestedTokenBudget > 20_000)
  )
    return;
  return {
    kind: row.kind,
    schema: row.schema,
    assistantId: row.assistantId,
    policyId,
    policyVersion: row.policyVersion,
    ...(row.effectiveQuery === undefined
      ? {}
      : { effectiveQuery: row.effectiveQuery as string }),
    ...(row.effectivePurpose === undefined
      ? {}
      : { effectivePurpose: row.effectivePurpose as string }),
    ...(row.effectiveProjectId === undefined
      ? {}
      : { effectiveProjectId: row.effectiveProjectId as string }),
    ...(row.requestedTokenBudget === undefined
      ? {}
      : { requestedTokenBudget: row.requestedTokenBudget as number }),
    policyTokenBudget: row.policyTokenBudget as number,
    effectiveTokenBudget: row.effectiveTokenBudget as number,
    maxItems: row.maxItems as number,
    utf8Bytes: row.utf8Bytes,
    truncated: row.truncated,
    omittedReasonCounts,
    ...(row.activeHandoffId === undefined
      ? {}
      : { activeHandoffId: row.activeHandoffId as string }),
    passport: {
      markdown: passportRow.markdown,
      items,
      omittedMemoryIds: passportRow.omittedMemoryIds as string[],
      estimatedTokens: passportRow.estimatedTokens,
      budgetExceeded: passportRow.budgetExceeded,
      payloadHash: passportRow.payloadHash,
      structure: passportRow.structure,
    },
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

// ---- Owner handoff read parsers (C1B) --------------------------------------
// Pure browser-safe mirrors of the owning OwnerHandoff wire validators. They
// enforce the same closed keys, bounds, orderings, and page relations; a
// malformed response becomes one fixed malformed_response failure with no
// retry and no raw echo of daemon content.

function browserOwnerHandoffStatus(
  value: unknown,
): BrowserOwnerHandoffStatus | undefined {
  return typeof value === "string" &&
    (BROWSER_OWNER_HANDOFF_STATUSES as readonly string[]).includes(value)
    ? (value as BrowserOwnerHandoffStatus)
    : undefined;
}

/** Code-unit bounded like the owning capsule validator: not 512 UTF-8 bytes. */
function handoffTitle(value: unknown): string | undefined {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 512 ||
    value.includes("\0")
  )
    return;
  return value;
}

/** Mirrors the owning capsule's boundedString: code units, NUL-free. */
function capsuleText(
  value: unknown,
  max: number,
  allowEmpty: boolean,
): string | undefined {
  if (
    typeof value !== "string" ||
    value.length > max ||
    (!allowEmpty && value.length === 0) ||
    value.includes("\0")
  )
    return;
  return value;
}

function positiveSafeIntegerValue(
  value: unknown,
  maximum?: number,
): number | undefined {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 1 ||
    (maximum !== undefined && value > maximum)
  )
    return;
  return value;
}

function handoffCursorToken(value: unknown): string | undefined {
  if (
    typeof value !== "string" ||
    !BROWSER_OWNER_HANDOFF_CURSOR_ASCII.test(value)
  )
    return;
  return value;
}

function capsuleTextArray(
  value: unknown,
  maxItems: number,
  maxString: number,
): string[] | undefined {
  if (!Array.isArray(value) || value.length > maxItems) return;
  const items: string[] = [];
  for (const entry of value) {
    if (capsuleText(entry, maxString, true) === undefined) return;
    items.push(entry as string);
  }
  return items;
}

function capsuleResourceIdArray(value: unknown): string[] | undefined {
  if (
    !Array.isArray(value) ||
    value.length > MAX_BROWSER_OWNER_HANDOFF_REFERENCES
  )
    return;
  const ids: string[] = [];
  for (const entry of value) {
    const id = proposalId(entry);
    if (id === undefined) return;
    ids.push(id);
  }
  if (new Set(ids).size !== ids.length) return;
  return ids;
}

function safeRelativeHandoffPath(value: unknown): string | undefined {
  if (capsuleText(value, 4096, false) === undefined) return;
  const candidate = value as string;
  if (
    candidate.startsWith("/") ||
    candidate.startsWith("~") ||
    candidate.includes("\\") ||
    candidate.includes("%") ||
    /[\0-\x1f]/.test(candidate) ||
    !/^[A-Za-z0-9._ /-]+$/.test(candidate)
  )
    return;
  const segments = candidate.split("/");
  if (
    segments.some(
      (segment) =>
        segment === "" ||
        segment === "." ||
        segment === ".." ||
        segment.endsWith(".") ||
        segment.endsWith(" "),
    )
  )
    return;
  for (const segment of segments) {
    const base = segment.split(".")[0]?.toLowerCase() ?? "";
    if (
      BROWSER_OWNER_HANDOFF_RESERVED_NAMES.has(base) ||
      /^(?:com|lpt)[1-9]$/.test(base)
    )
      return;
  }
  return candidate;
}

function parseBrowserOwnerHandoffDecisions(
  value: unknown,
): HandoffCapsuleV1["decisions"] | undefined {
  if (
    !Array.isArray(value) ||
    value.length > MAX_BROWSER_OWNER_HANDOFF_COLLECTION_ITEMS
  )
    return;
  const decisions: HandoffCapsuleV1["decisions"] = [];
  for (const entry of value) {
    const row = exactRecord(entry, ["decision", "memoryIds"], ["rationale"]);
    if (row === undefined) return;
    const decision = capsuleText(row.decision, 8000, true);
    if (decision === undefined) return;
    let rationale: string | undefined;
    if (Object.hasOwn(row, "rationale")) {
      rationale = capsuleText(row.rationale, 8000, false);
      if (rationale === undefined) return;
    }
    const memoryIds = capsuleResourceIdArray(row.memoryIds);
    if (memoryIds === undefined) return;
    decisions.push({
      decision,
      ...(rationale === undefined ? {} : { rationale }),
      memoryIds,
    });
  }
  return decisions;
}

function parseBrowserOwnerHandoffTasks(
  value: unknown,
): HandoffCapsuleV1["openTasks"] | undefined {
  if (
    !Array.isArray(value) ||
    value.length > MAX_BROWSER_OWNER_HANDOFF_COLLECTION_ITEMS
  )
    return;
  const tasks: HandoffCapsuleV1["openTasks"] = [];
  for (const entry of value) {
    const row = exactRecord(entry, ["text", "status"], ["owner"]);
    if (row === undefined) return;
    const text = capsuleText(row.text, 4000, true);
    if (text === undefined) return;
    if (
      typeof row.status !== "string" ||
      !(BROWSER_OWNER_HANDOFF_TASK_STATUSES as readonly string[]).includes(
        row.status,
      )
    )
      return;
    let owner: string | undefined;
    if (Object.hasOwn(row, "owner")) {
      owner = capsuleText(row.owner, 256, false);
      if (owner === undefined) return;
    }
    tasks.push({
      text,
      status: row.status as HandoffCapsuleV1["openTasks"][number]["status"],
      ...(owner === undefined ? {} : { owner }),
    });
  }
  return tasks;
}

function parseBrowserOwnerHandoffRelevantFiles(
  value: unknown,
): HandoffCapsuleV1["relevantFiles"] | undefined {
  if (
    !Array.isArray(value) ||
    value.length > MAX_BROWSER_OWNER_HANDOFF_COLLECTION_ITEMS
  )
    return;
  const files: HandoffCapsuleV1["relevantFiles"] = [];
  for (const entry of value) {
    const row = exactRecord(entry, ["path", "contentIncluded"], ["note"]);
    if (row === undefined || row.contentIncluded !== false) return;
    const path = safeRelativeHandoffPath(row.path);
    if (path === undefined) return;
    let note: string | undefined;
    if (Object.hasOwn(row, "note")) {
      note = capsuleText(row.note, 4000, false);
      if (note === undefined) return;
    }
    files.push({
      path,
      ...(note === undefined ? {} : { note }),
      contentIncluded: false,
    });
  }
  return files;
}

/**
 * Strict shape/bounds mirror of the persisted handoff capsule. Like parsed
 * memory records, the content hash is checked for canonical lowercase hex
 * sha256 syntax only — the browser does not recompute the cryptographic
 * identity; the daemon's strict validator and the Node client do.
 */
function parseBrowserOwnerHandoffCapsule(
  value: unknown,
): BrowserOwnerHandoffCapsule | undefined {
  // Reject oversized capsules before walking their shape.
  let serialized: string;
  try {
    serialized = JSON.stringify(value);
  } catch {
    return;
  }
  if (
    serialized === undefined ||
    new TextEncoder().encode(serialized).byteLength >
      MAX_BROWSER_OWNER_HANDOFF_CAPSULE_BYTES
  )
    return;
  const root = exactRecord(
    value,
    [
      "schemaVersion",
      "id",
      "version",
      "projectId",
      "title",
      "goal",
      "currentState",
      "completed",
      "decisions",
      "openTasks",
      "blockers",
      "constraints",
      "failedApproaches",
      "relevantFiles",
      "nextRecommendedAction",
      "memoryIds",
      "tokenBudget",
      "status",
      "contentHash",
      "createdAt",
      "updatedAt",
    ],
    ["sourceAssistantId", "targetAssistantId", "expiresAt"],
  );
  if (root === undefined || root.schemaVersion !== 1) return;
  const status = browserOwnerHandoffStatus(root.status);
  if (status === undefined) return;
  const id = proposalId(root.id);
  if (id === undefined) return;
  const version = positiveSafeIntegerValue(root.version);
  if (version === undefined) return;
  const projectId = proposalId(root.projectId);
  if (projectId === undefined) return;
  const title = handoffTitle(root.title);
  if (title === undefined) return;
  let sourceAssistantId: string | undefined;
  if (Object.hasOwn(root, "sourceAssistantId")) {
    sourceAssistantId = proposalId(root.sourceAssistantId, 64);
    if (sourceAssistantId === undefined) return;
  }
  let targetAssistantId: string | undefined;
  if (Object.hasOwn(root, "targetAssistantId")) {
    targetAssistantId = proposalId(root.targetAssistantId, 64);
    if (targetAssistantId === undefined) return;
  }
  let expiresAt: string | undefined;
  if (Object.hasOwn(root, "expiresAt")) {
    expiresAt = canonicalIso(root.expiresAt);
    if (expiresAt === undefined) return;
  }
  const goal = capsuleText(root.goal, 8000, true);
  const currentState = capsuleText(root.currentState, 16_000, true);
  const completed = capsuleTextArray(
    root.completed,
    MAX_BROWSER_OWNER_HANDOFF_COLLECTION_ITEMS,
    4000,
  );
  const decisions = parseBrowserOwnerHandoffDecisions(root.decisions);
  const openTasks = parseBrowserOwnerHandoffTasks(root.openTasks);
  const blockers = capsuleTextArray(
    root.blockers,
    MAX_BROWSER_OWNER_HANDOFF_COLLECTION_ITEMS,
    4000,
  );
  const constraints = capsuleTextArray(
    root.constraints,
    MAX_BROWSER_OWNER_HANDOFF_COLLECTION_ITEMS,
    4000,
  );
  const failedApproaches = capsuleTextArray(
    root.failedApproaches,
    MAX_BROWSER_OWNER_HANDOFF_COLLECTION_ITEMS,
    4000,
  );
  const relevantFiles = parseBrowserOwnerHandoffRelevantFiles(
    root.relevantFiles,
  );
  const nextRecommendedAction = capsuleText(
    root.nextRecommendedAction,
    4000,
    true,
  );
  const memoryIds = capsuleResourceIdArray(root.memoryIds);
  const tokenBudget = positiveSafeIntegerValue(root.tokenBudget, 20_000);
  const createdAt = canonicalIso(root.createdAt);
  const updatedAt = canonicalIso(root.updatedAt);
  if (
    goal === undefined ||
    currentState === undefined ||
    completed === undefined ||
    decisions === undefined ||
    openTasks === undefined ||
    blockers === undefined ||
    constraints === undefined ||
    failedApproaches === undefined ||
    relevantFiles === undefined ||
    nextRecommendedAction === undefined ||
    memoryIds === undefined ||
    tokenBudget === undefined ||
    createdAt === undefined ||
    updatedAt === undefined
  )
    return;
  if (
    typeof root.contentHash !== "string" ||
    !/^[0-9a-f]{64}$/.test(root.contentHash)
  )
    return;
  return {
    schemaVersion: 1,
    id,
    version,
    projectId,
    title,
    ...(sourceAssistantId === undefined ? {} : { sourceAssistantId }),
    ...(targetAssistantId === undefined ? {} : { targetAssistantId }),
    goal,
    currentState,
    completed,
    decisions,
    openTasks,
    blockers,
    constraints,
    failedApproaches,
    relevantFiles,
    nextRecommendedAction,
    memoryIds,
    tokenBudget,
    status,
    ...(expiresAt === undefined ? {} : { expiresAt }),
    contentHash: root.contentHash,
    createdAt,
    updatedAt,
  };
}

function parseBrowserOwnerHandoffSummary(
  value: unknown,
): OwnerHandoffSummary | undefined {
  const row = exactRecord(
    value,
    [
      "id",
      "version",
      "projectId",
      "title",
      "status",
      "tokenBudget",
      "createdAt",
      "updatedAt",
      "contentHash",
    ],
    ["targetAssistantId", "expiresAt"],
  );
  if (row === undefined) return;
  const id = proposalId(row.id);
  const version = positiveSafeIntegerValue(row.version);
  const projectId = proposalId(row.projectId);
  const title = handoffTitle(row.title);
  const status = browserOwnerHandoffStatus(row.status);
  const tokenBudget = positiveSafeIntegerValue(row.tokenBudget, 20_000);
  const createdAt = canonicalIso(row.createdAt);
  const updatedAt = canonicalIso(row.updatedAt);
  if (
    id === undefined ||
    version === undefined ||
    projectId === undefined ||
    title === undefined ||
    status === undefined ||
    tokenBudget === undefined ||
    createdAt === undefined ||
    updatedAt === undefined ||
    typeof row.contentHash !== "string" ||
    !/^[0-9a-f]{64}$/.test(row.contentHash)
  )
    return;
  let targetAssistantId: string | undefined;
  if (Object.hasOwn(row, "targetAssistantId")) {
    targetAssistantId = proposalId(row.targetAssistantId, 64);
    if (targetAssistantId === undefined) return;
  }
  let expiresAt: string | undefined;
  if (Object.hasOwn(row, "expiresAt")) {
    expiresAt = canonicalIso(row.expiresAt);
    if (expiresAt === undefined) return;
  }
  return {
    id,
    version,
    projectId,
    title,
    status,
    tokenBudget,
    createdAt,
    updatedAt,
    contentHash: row.contentHash,
    ...(targetAssistantId === undefined ? {} : { targetAssistantId }),
    ...(expiresAt === undefined ? {} : { expiresAt }),
  };
}

function parseBrowserOwnerHandoffListResult(
  value: unknown,
  requested: { limit: number },
): BrowserOwnerHandoffListResult | undefined {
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
      "handoffs",
    ],
    ["nextCursor"],
  );
  if (
    row === undefined ||
    row.kind !== "owner_handoff_list" ||
    row.schema !== "memori-owner-handoffs/1" ||
    row.contentIncluded !== false ||
    typeof row.truncated !== "boolean" ||
    !Array.isArray(row.handoffs) ||
    row.handoffs.length > MAX_BROWSER_OWNER_HANDOFF_ROWS
  )
    return;
  const vaultId = proposalId(row.vaultId);
  const vaultRevision = boundedUtf8(row.vaultRevision, 128);
  const total = nonnegativeInteger(row.total);
  if (
    vaultId === undefined ||
    vaultRevision === undefined ||
    total === undefined ||
    total > 2_147_483_647
  )
    return;
  const handoffs: OwnerHandoffSummary[] = [];
  for (const entry of row.handoffs) {
    const summary = parseBrowserOwnerHandoffSummary(entry);
    if (summary === undefined) return;
    handoffs.push(summary);
  }
  for (let index = 1; index < handoffs.length; index++) {
    if (!(handoffs[index - 1]!.id < handoffs[index]!.id)) return;
  }
  // A terminal list page may legitimately show fewer rows than total, but a
  // truncated page must be nonempty and leave rows unshown.
  if (
    handoffs.length > total ||
    (row.truncated && (handoffs.length === 0 || handoffs.length >= total)) ||
    handoffs.length > requested.limit
  )
    return;
  let nextCursor: string | undefined;
  if (Object.hasOwn(row, "nextCursor")) {
    nextCursor = handoffCursorToken(row.nextCursor);
    if (nextCursor === undefined) return;
    if (!row.truncated) return;
  } else if (row.truncated) return;
  return {
    kind: "owner_handoff_list",
    schema: "memori-owner-handoffs/1",
    vaultId,
    vaultRevision,
    total,
    truncated: row.truncated,
    ...(nextCursor === undefined ? {} : { nextCursor }),
    contentIncluded: false,
    handoffs,
  };
}

function parseBrowserOwnerHandoffDetailResult(
  value: unknown,
  expectedId: string,
): BrowserOwnerHandoffDetailResult | undefined {
  const row = exactRecord(value, [
    "kind",
    "schema",
    "vaultId",
    "vaultRevision",
    "handoff",
    "contentIncluded",
  ]);
  if (
    row === undefined ||
    row.kind !== "owner_handoff_detail" ||
    row.schema !== "memori-owner-handoff-detail/1" ||
    row.contentIncluded !== true
  )
    return;
  const vaultId = proposalId(row.vaultId);
  const vaultRevision = boundedUtf8(row.vaultRevision, 128);
  if (vaultId === undefined || vaultRevision === undefined) return;
  const handoff = parseBrowserOwnerHandoffCapsule(row.handoff);
  if (handoff === undefined || handoff.id !== expectedId) return;
  return {
    kind: "owner_handoff_detail",
    schema: "memori-owner-handoff-detail/1",
    vaultId,
    vaultRevision,
    handoff,
    contentIncluded: true,
  };
}

function parseBrowserOwnerHandoffHistoryResult(
  value: unknown,
  expectedId: string,
  requested: { limit: number; cursor?: string },
): BrowserOwnerHandoffHistoryResult | undefined {
  const row = exactRecord(
    value,
    [
      "kind",
      "schema",
      "vaultId",
      "vaultRevision",
      "handoffId",
      "currentVersion",
      "earliestRetainedVersion",
      "continuity",
      "total",
      "truncated",
      "versions",
      "contentIncluded",
    ],
    ["nextCursor"],
  );
  if (
    row === undefined ||
    row.kind !== "owner_handoff_history" ||
    row.schema !== "memori-owner-handoff-history/1" ||
    row.contentIncluded !== false ||
    typeof row.truncated !== "boolean" ||
    row.continuity !== "contiguous_from_earliest_retained" ||
    !Array.isArray(row.versions) ||
    row.versions.length > MAX_BROWSER_OWNER_HANDOFF_ROWS
  )
    return;
  const vaultId = proposalId(row.vaultId);
  const vaultRevision = boundedUtf8(row.vaultRevision, 128);
  const handoffId = proposalId(row.handoffId);
  const currentVersion = positiveSafeIntegerValue(row.currentVersion);
  const earliestRetainedVersion = positiveSafeIntegerValue(
    row.earliestRetainedVersion,
  );
  const total = nonnegativeInteger(row.total);
  if (
    vaultId === undefined ||
    vaultRevision === undefined ||
    handoffId !== expectedId ||
    currentVersion === undefined ||
    earliestRetainedVersion === undefined ||
    earliestRetainedVersion > currentVersion ||
    total === undefined ||
    total > 2_147_483_647 ||
    total !== currentVersion - earliestRetainedVersion + 1 ||
    row.versions.length === 0
  )
    return;
  const versions: OwnerHandoffVersionSummary[] = [];
  const seen = new Set<number>();
  let previousVersion: number | undefined;
  let currentMarked = false;
  for (const [index, entry] of row.versions.entries()) {
    const field = exactRecord(entry, [
      "version",
      "status",
      "title",
      "updatedAt",
      "contentHash",
      "isCurrent",
    ]);
    if (field === undefined) return;
    const version = positiveSafeIntegerValue(field.version);
    if (version === undefined) return;
    if (seen.has(version)) return;
    seen.add(version);
    if (previousVersion !== undefined && version !== previousVersion - 1)
      return;
    previousVersion = version;
    if (version < earliestRetainedVersion || version > currentVersion) return;
    const status = browserOwnerHandoffStatus(field.status);
    const title = handoffTitle(field.title);
    const updatedAt = canonicalIso(field.updatedAt);
    if (
      status === undefined ||
      title === undefined ||
      updatedAt === undefined ||
      typeof field.contentHash !== "string" ||
      !/^[0-9a-f]{64}$/.test(field.contentHash) ||
      typeof field.isCurrent !== "boolean"
    )
      return;
    if (field.isCurrent) {
      if (index !== 0 || version !== currentVersion) return;
      currentMarked = true;
    }
    versions.push({
      version,
      status,
      title,
      updatedAt,
      contentHash: field.contentHash,
      isCurrent: field.isCurrent,
    });
  }
  const firstVersion = versions[0]!.version;
  if (firstVersion === currentVersion && !currentMarked) return;
  if (row.truncated !== previousVersion! > earliestRetainedVersion) return;
  // The initial (cursor-free) page must start at the current version, and a
  // page never exceeds the requested limit.
  if (
    versions.length > requested.limit ||
    (requested.cursor === undefined && firstVersion !== currentVersion)
  )
    return;
  let nextCursor: string | undefined;
  if (Object.hasOwn(row, "nextCursor")) {
    nextCursor = handoffCursorToken(row.nextCursor);
    if (nextCursor === undefined || !row.truncated) return;
  } else if (row.truncated) return;
  return {
    kind: "owner_handoff_history",
    schema: "memori-owner-handoff-history/1",
    vaultId,
    vaultRevision,
    handoffId,
    currentVersion,
    earliestRetainedVersion,
    continuity: "contiguous_from_earliest_retained",
    total,
    truncated: row.truncated,
    ...(nextCursor === undefined ? {} : { nextCursor }),
    versions,
    contentIncluded: false,
  };
}

function parseBrowserOwnerHandoffVersionResult(
  value: unknown,
  expectedId: string,
  expectedVersion: number,
): BrowserOwnerHandoffVersionResult | undefined {
  const row = exactRecord(value, [
    "kind",
    "schema",
    "vaultId",
    "vaultRevision",
    "handoffId",
    "version",
    "handoff",
    "contentIncluded",
  ]);
  if (
    row === undefined ||
    row.kind !== "owner_handoff_version" ||
    row.schema !== "memori-owner-handoff-version/1" ||
    row.contentIncluded !== true
  )
    return;
  const vaultId = proposalId(row.vaultId);
  const vaultRevision = boundedUtf8(row.vaultRevision, 128);
  const handoffId = proposalId(row.handoffId);
  const version = positiveSafeIntegerValue(row.version);
  if (
    vaultId === undefined ||
    vaultRevision === undefined ||
    handoffId !== expectedId ||
    version !== expectedVersion
  )
    return;
  const handoff = parseBrowserOwnerHandoffCapsule(row.handoff);
  if (
    handoff === undefined ||
    handoff.id !== handoffId ||
    handoff.version !== version
  )
    return;
  return {
    kind: "owner_handoff_version",
    schema: "memori-owner-handoff-version/1",
    vaultId,
    vaultRevision,
    handoffId,
    version,
    handoff,
    contentIncluded: true,
  };
}

export function parseBrowserOwnerHandoffApprovalPreviewResult(
  value: unknown,
  expectedHandoffId: string,
): OwnerHandoffApprovalPreviewResult | undefined {
  try {
    const validated = validateOwnerHandoffApprovalPreviewResult(value);
    if (validated.handoffId !== expectedHandoffId) return;
    return validated;
  } catch {
    return;
  }
}

function handoffListWireInput(
  input: BrowserOwnerHandoffListRequest | undefined,
): BrowserOwnerHandoffWireInput | undefined {
  if (input !== undefined && !isRecord(input)) return;
  const req: Record<string, unknown> = input ?? {};
  const allowed = new Set(["query", "status", "projectId", "limit", "cursor"]);
  for (const key of Object.keys(req)) {
    if (!allowed.has(key)) return;
    if (req[key] === undefined) return;
  }
  let query: string | undefined;
  if (Object.hasOwn(req, "query")) {
    const candidate = req.query;
    if (
      typeof candidate !== "string" ||
      candidate.length === 0 ||
      candidate.includes("\0") ||
      hasUnpairedSurrogate(candidate) ||
      new TextEncoder().encode(candidate).byteLength > 256
    )
      return;
    query = candidate;
  }
  let status: BrowserOwnerHandoffStatus | undefined;
  if (Object.hasOwn(req, "status")) {
    status = browserOwnerHandoffStatus(req.status);
    if (status === undefined) return;
  }
  let projectId: string | undefined;
  if (Object.hasOwn(req, "projectId")) {
    projectId = proposalId(req.projectId);
    if (projectId === undefined) return;
  }
  let limit = 50;
  if (Object.hasOwn(req, "limit")) {
    const candidate = positiveSafeIntegerValue(req.limit, 100);
    if (candidate === undefined) return;
    limit = candidate;
  }
  let cursor: string | undefined;
  if (Object.hasOwn(req, "cursor")) {
    cursor = handoffCursorToken(req.cursor);
    if (cursor === undefined) return;
  }
  return {
    limit,
    ...(query === undefined ? {} : { query }),
    ...(status === undefined ? {} : { status }),
    ...(projectId === undefined ? {} : { projectId }),
    ...(cursor === undefined ? {} : { cursor }),
  };
}

function handoffHistoryWireInput(
  input: BrowserOwnerHandoffHistoryRequest | undefined,
): BrowserOwnerHandoffWireInput | undefined {
  if (input !== undefined && !isRecord(input)) return;
  const req: Record<string, unknown> = input ?? {};
  const allowed = new Set(["limit", "cursor"]);
  for (const key of Object.keys(req)) {
    if (!allowed.has(key)) return;
    if (req[key] === undefined) return;
  }
  let limit = 50;
  if (Object.hasOwn(req, "limit")) {
    const candidate = positiveSafeIntegerValue(req.limit, 100);
    if (candidate === undefined) return;
    limit = candidate;
  }
  let cursor: string | undefined;
  if (Object.hasOwn(req, "cursor")) {
    cursor = handoffCursorToken(req.cursor);
    if (cursor === undefined) return;
  }
  return {
    limit,
    ...(cursor === undefined ? {} : { cursor }),
  };
}

const BROWSER_OWNER_HANDOFF_SERVER_OWNED = [
  "schemaVersion",
  "id",
  "version",
  "status",
  "contentHash",
  "createdAt",
  "updatedAt",
] as const;

const BROWSER_OWNER_HANDOFF_DRAFT_REQUIRED = [
  "projectId",
  "title",
  "goal",
  "currentState",
  "completed",
  "decisions",
  "openTasks",
  "blockers",
  "constraints",
  "failedApproaches",
  "relevantFiles",
  "nextRecommendedAction",
  "memoryIds",
  "tokenBudget",
] as const;

const BROWSER_OWNER_HANDOFF_DRAFT_OPTIONAL = [
  "sourceAssistantId",
  "targetAssistantId",
  "expiresAt",
] as const;

function canonicalVaultRevision(value: unknown): string | undefined {
  if (typeof value !== "string" || !/^(?:0|[1-9]\d*)$/.test(value)) return;
  const num = Number(value);
  if (!Number.isSafeInteger(num) || num < 0 || String(num) !== value) return;
  return value;
}

export function validateBrowserOwnerHandoffDraft(
  value: unknown,
): BrowserOwnerHandoffDraft | undefined {
  if (!isRecord(value)) return;

  // Reject server-owned fields first
  for (const key of BROWSER_OWNER_HANDOFF_SERVER_OWNED) {
    if (Object.hasOwn(value, key)) return;
  }

  // Reject unknown fields and present undefined
  const allowed = new Set<string>([
    ...BROWSER_OWNER_HANDOFF_DRAFT_REQUIRED,
    ...BROWSER_OWNER_HANDOFF_DRAFT_OPTIONAL,
  ]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) return;
    if (value[key] === undefined) return;
  }

  // Ensure all required fields exist
  for (const key of BROWSER_OWNER_HANDOFF_DRAFT_REQUIRED) {
    if (!Object.hasOwn(value, key)) return;
  }

  // Inject canonical server metadata to reuse parseBrowserOwnerHandoffCapsule
  const syntheticCapsule: Record<string, unknown> = {
    ...value,
    schemaVersion: 1,
    id: "a",
    version: 1,
    status: "draft",
    contentHash: "0".repeat(64),
    createdAt: "1970-01-01T00:00:00.000Z",
    updatedAt: "1970-01-01T00:00:00.000Z",
  };

  const parsedCapsule = parseBrowserOwnerHandoffCapsule(syntheticCapsule);
  if (parsedCapsule === undefined) return;

  const {
    schemaVersion: _schemaVersion,
    id: _id,
    version: _version,
    status: _status,
    contentHash: _contentHash,
    createdAt: _createdAt,
    updatedAt: _updatedAt,
    ...draft
  } = parsedCapsule;

  return draft as BrowserOwnerHandoffDraft;
}

export function validateBrowserOwnerHandoffCreateRequest(
  value: unknown,
): BrowserOwnerHandoffCreateRequest | undefined {
  if (!isRecord(value)) return;
  for (const key of Object.keys(value)) {
    if (key !== "mutationId" && key !== "draft") return;
    if (value[key] === undefined) return;
  }
  if (!Object.hasOwn(value, "mutationId") || !Object.hasOwn(value, "draft"))
    return;
  const mutationId = proposalId(value.mutationId);
  if (mutationId === undefined) return;
  const draft = validateBrowserOwnerHandoffDraft(value.draft);
  if (draft === undefined) return;
  return { mutationId, draft };
}

export function validateBrowserOwnerHandoffMutateRequest(
  value: unknown,
): BrowserOwnerHandoffMutateRequest | undefined {
  if (!isRecord(value)) return;
  if (typeof value.operation !== "string") return;

  if (value.operation === "revise") {
    const required = [
      "mutationId",
      "operation",
      "expectedVersion",
      "expectedContentHash",
      "draft",
    ];
    for (const key of Object.keys(value)) {
      if (!required.includes(key) || value[key] === undefined) return;
    }
    for (const key of required) {
      if (!Object.hasOwn(value, key)) return;
    }
    const mutationId = proposalId(value.mutationId);
    if (mutationId === undefined) return;
    const expectedVersion = positiveSafeIntegerValue(
      value.expectedVersion,
      Number.MAX_SAFE_INTEGER - 1,
    );
    if (expectedVersion === undefined) return;
    if (
      typeof value.expectedContentHash !== "string" ||
      !/^[0-9a-f]{64}$/.test(value.expectedContentHash)
    )
      return;
    const draft = validateBrowserOwnerHandoffDraft(value.draft);
    if (draft === undefined) return;
    return {
      mutationId,
      operation: "revise",
      expectedVersion,
      expectedContentHash: value.expectedContentHash,
      draft,
    };
  }

  if (value.operation === "approve") {
    const required = [
      "mutationId",
      "operation",
      "expectedVersion",
      "expectedContentHash",
    ];
    for (const key of Object.keys(value)) {
      if (!required.includes(key) || value[key] === undefined) return;
    }
    for (const key of required) {
      if (!Object.hasOwn(value, key)) return;
    }
    const mutationId = proposalId(value.mutationId);
    if (mutationId === undefined) return;
    const expectedVersion = positiveSafeIntegerValue(
      value.expectedVersion,
      Number.MAX_SAFE_INTEGER - 1,
    );
    if (expectedVersion === undefined) return;
    if (
      typeof value.expectedContentHash !== "string" ||
      !/^[0-9a-f]{64}$/.test(value.expectedContentHash)
    )
      return;
    return {
      mutationId,
      operation: "approve",
      expectedVersion,
      expectedContentHash: value.expectedContentHash,
    };
  }

  return;
}

export function parseBrowserOwnerHandoffMutationResult(
  value: unknown,
  expectedMutationId: string,
  expectedOperation: BrowserOwnerHandoffOperation,
  expectedHandoffId?: string,
  expectedNextVersion?: number,
): BrowserOwnerHandoffMutationResult | undefined {
  const row = exactRecord(value, [
    "kind",
    "schema",
    "vaultId",
    "vaultRevision",
    "mutationId",
    "operation",
    "status",
    "handoffId",
    "version",
    "contentHash",
    "appliedAt",
    "replay",
  ]);
  if (
    row === undefined ||
    row.kind !== "owner_handoff_mutation" ||
    row.schema !== "memori-owner-handoff-mutation/1" ||
    row.status !== "committed" ||
    typeof row.replay !== "boolean"
  )
    return;
  const vaultId = proposalId(row.vaultId);
  const vaultRevision = canonicalVaultRevision(row.vaultRevision);
  const mutationId = proposalId(row.mutationId);
  const handoffId = proposalId(row.handoffId);
  const version = positiveSafeIntegerValue(
    row.version,
    Number.MAX_SAFE_INTEGER,
  );
  const appliedAt = canonicalIso(row.appliedAt);
  if (
    vaultId === undefined ||
    vaultRevision === undefined ||
    mutationId === undefined ||
    mutationId !== expectedMutationId ||
    row.operation !== expectedOperation ||
    handoffId === undefined ||
    version === undefined ||
    appliedAt === undefined ||
    typeof row.contentHash !== "string" ||
    !/^[0-9a-f]{64}$/.test(row.contentHash)
  )
    return;

  if (expectedHandoffId !== undefined && handoffId !== expectedHandoffId) {
    return;
  }

  // "create version1 onlyfornonreplay"
  if (expectedOperation === "create" && !row.replay && version !== 1) {
    return;
  }

  // "Match requestmutationId/operation/handoffId/nonreplayexpectednextversion, guardMAXSAFE arithmetic; no inventedcurrentstatefromhistoricalreplay."
  if (
    expectedOperation !== "create" &&
    !row.replay &&
    expectedNextVersion !== undefined &&
    version !== expectedNextVersion
  ) {
    return;
  }

  return {
    kind: "owner_handoff_mutation",
    schema: "memori-owner-handoff-mutation/1",
    vaultId,
    vaultRevision,
    mutationId,
    operation: row.operation as BrowserOwnerHandoffOperation,
    status: "committed",
    handoffId,
    version,
    contentHash: row.contentHash,
    appliedAt,
    replay: row.replay,
  };
}

export function parseBrowserOwnerHandoffMutationStatusResult(
  value: unknown,
  expectedMutationId: string,
): BrowserOwnerHandoffMutationStatusResult | undefined {
  const row = exactRecord(value, [
    "kind",
    "schema",
    "vaultId",
    "vaultRevision",
    "mutationId",
    "operation",
    "status",
    "handoffId",
    "version",
    "contentHash",
    "appliedAt",
  ]);
  if (
    row === undefined ||
    row.kind !== "owner_handoff_mutation_status" ||
    row.schema !== "memori-owner-handoff-mutation-status/1" ||
    row.status !== "committed"
  )
    return;
  const vaultId = proposalId(row.vaultId);
  const vaultRevision = canonicalVaultRevision(row.vaultRevision);
  const mutationId = proposalId(row.mutationId);
  const handoffId = proposalId(row.handoffId);
  const version = positiveSafeIntegerValue(
    row.version,
    Number.MAX_SAFE_INTEGER,
  );
  const appliedAt = canonicalIso(row.appliedAt);
  if (
    vaultId === undefined ||
    vaultRevision === undefined ||
    mutationId === undefined ||
    mutationId !== expectedMutationId ||
    (row.operation !== "create" &&
      row.operation !== "revise" &&
      row.operation !== "approve") ||
    handoffId === undefined ||
    version === undefined ||
    appliedAt === undefined ||
    typeof row.contentHash !== "string" ||
    !/^[0-9a-f]{64}$/.test(row.contentHash)
  )
    return;

  return {
    kind: "owner_handoff_mutation_status",
    schema: "memori-owner-handoff-mutation-status/1",
    vaultId,
    vaultRevision,
    mutationId,
    operation: row.operation as BrowserOwnerHandoffOperation,
    status: "committed",
    handoffId,
    version,
    contentHash: row.contentHash,
    appliedAt,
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
  readonly #sendOriginHeader: boolean;
  readonly #defaultTimeoutMs: number;
  readonly #idleTimeoutMs: number;
  readonly #pageOrigin: string;
  readonly #cookies = new Map<string, string>();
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
    // Browsers own the protected Origin header for CORS requests. The explicit
    // test adapter needs it because a mocked fetch does not synthesize one.
    this.#sendOriginHeader = options.fetchImpl !== undefined;
    this.#pageOrigin = options.pageOrigin;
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

  activityList(): Promise<BrowserOwnerResult<BrowserOwnerActivityList>>;
  activityList(
    filters?: BrowserOwnerActivityV1Filters,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerActivityList>>;
  activityList(
    filters: BrowserOwnerOperationalActivityFilters,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerOperationalActivityList>>;
  activityList(
    filters: BrowserOwnerActivityFilters,
    options?: BrowserOwnerRequestOptions,
  ): Promise<
    BrowserOwnerResult<
      BrowserOwnerActivityList | BrowserOwnerOperationalActivityList
    >
  >;
  async activityList(
    filters: BrowserOwnerActivityFilters = {},
    options: BrowserOwnerRequestOptions = {},
  ): Promise<
    BrowserOwnerResult<
      BrowserOwnerActivityList | BrowserOwnerOperationalActivityList
    >
  > {
    if (!validActivityFilters(filters)) return failure("invalid_options");
    const operational = selectsV2(filters);
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(filters))
      if (value !== undefined) query.set(key, String(value));
    const route: "/v1/owner/activity" | `/v1/owner/activity?${string}` =
      query.size === 0 ? "/v1/owner/activity" : `/v1/owner/activity?${query}`;
    const result = await this.#request(
      "GET",
      route,
      undefined,
      OWNER_ACTIVITY_RESPONSE_BYTES,
      (value) => parseActivityList(value, operational),
      options,
      false,
    );
    if (
      result.ok &&
      !sameActivityFilters(filters, result.value.normalizedFilters)
    )
      return failure("malformed_response");
    if (result.ok) this.#touch();
    return result;
  }

  activityDetail(
    kind: OwnerActivityDetailKind,
    id: string,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerActivityDetail>>;
  activityDetail(
    kind: OwnerOperationalActivityDetailKind,
    id: string,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerOperationalActivityDetail>>;
  activityDetail(
    kind: OwnerActivityV2Kind,
    id: string,
    options?: BrowserOwnerRequestOptions,
  ): Promise<
    BrowserOwnerResult<
      BrowserOwnerActivityDetail | BrowserOwnerOperationalActivityDetail
    >
  >;
  async activityDetail(
    kind: OwnerActivityV2Kind,
    id: string,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<
    BrowserOwnerResult<
      BrowserOwnerActivityDetail | BrowserOwnerOperationalActivityDetail
    >
  > {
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
      return failure("invalid_options");
    const result = await this.#request(
      "GET",
      `/v1/owner/activity/${kind}/${id}`,
      undefined,
      OWNER_ACTIVITY_RESPONSE_BYTES,
      (value) =>
        parseActivityDetail(value, !["receipt", "audit_event"].includes(kind)),
      options,
      false,
    );
    if (
      result.ok &&
      (result.value.activity.id !== id || result.value.activity.kind !== kind)
    )
      return failure("malformed_response");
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
      if (request.type !== undefined) {
        const type = memoryType(request.type);
        if (type === undefined) return failure("invalid_options");
        reqBody.type = type;
      }
      if (request.status !== undefined) {
        const status = memoryStatus(request.status);
        if (status === undefined) return failure("invalid_options");
        reqBody.status = status;
      }
      if (request.sensitivity !== undefined) {
        const level = sensitivity(request.sensitivity);
        if (level === undefined) return failure("invalid_options");
        reqBody.sensitivity = level;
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

  async ownerMemoryMap(
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerMemoryMapResult>> {
    if (this.closed) return failure("session_closed");
    const result = await this.#request(
      "GET",
      "/v1/owner/memory-map",
      undefined,
      OWNER_MEMORY_MAP_RESPONSE_BYTES,
      parseBrowserOwnerMemoryMapResult,
      options,
      false,
    );
    if (result.ok) this.#touch();
    return result;
  }

  async ownerMemoryRerank(
    request: BrowserOwnerMemoryRerankRequest,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerMemoryRerankResult>> {
    if (this.closed) return failure("session_closed");
    if (!isRecord(request)) return failure("invalid_options");
    const query = boundedUtf8(request.query, 2_048);
    if (query === undefined) return failure("invalid_options");
    let candidateIds: string[] | undefined;
    if (request.candidateIds !== undefined) {
      if (
        !Array.isArray(request.candidateIds) ||
        request.candidateIds.length === 0 ||
        request.candidateIds.length > 32
      )
        return failure("invalid_options");
      const parsedCandidateIds = request.candidateIds.map((id) =>
        proposalId(id),
      );
      if (
        parsedCandidateIds.some((id) => id === undefined) ||
        new Set(parsedCandidateIds).size !== parsedCandidateIds.length
      )
        return failure("invalid_options");
      candidateIds = parsedCandidateIds as string[];
    }
    const model = request.model;
    if (model !== undefined && !LOCAL_BRAIN_MODEL_TAGS.has(model))
      return failure("invalid_options");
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
    const body: BrowserOwnerMemoryRerankRequest = {
      query,
      ...(candidateIds === undefined
        ? {}
        : { candidateIds: candidateIds as string[] }),
      ...(model === undefined ? {} : { model }),
    };
    const result = await this.#request(
      "POST",
      "/v1/owner/memory-rerank",
      body,
      OWNER_MEMORY_RERANK_RESPONSE_BYTES,
      parseBrowserOwnerMemoryRerankResult,
      options,
      false,
      csrf.value,
    );
    if (result.ok) this.#touch();
    return result;
  }

  async assistantProfiles(
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantProfileListResult>> {
    if (this.closed) return failure("session_closed");
    const result = await this.#request(
      "GET",
      "/v1/owner/assistants",
      undefined,
      OWNER_ASSISTANT_LIST_RESPONSE_BYTES,
      parseBrowserOwnerAssistantProfileList,
      options,
      false,
    );
    if (result.ok) this.#touch();
    return result;
  }

  ownerAssistantProfiles(
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantProfileListResult>> {
    return this.assistantProfiles(options);
  }

  async assistantProfile(
    assistantIdInput: string,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantProfileDetailResult>> {
    const id = proposalId(assistantIdInput, 64);
    if (id === undefined) return failure("invalid_options");
    if (this.closed) return failure("session_closed");
    const result = await this.#request(
      "GET",
      `/v1/owner/assistants/${id}`,
      undefined,
      OWNER_ASSISTANT_DETAIL_RESPONSE_BYTES,
      (value: unknown) => parseBrowserOwnerAssistantProfileDetail(value, id),
      options,
      false,
    );
    if (result.ok) this.#touch();
    return result;
  }

  ownerAssistantProfile(
    assistantId: string,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantProfileDetailResult>> {
    return this.assistantProfile(assistantId, options);
  }

  async createAssistantProfile(
    request: BrowserOwnerAssistantCreateRequest,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantMutationResult>> {
    if (this.closed) return failure("session_closed");
    if (this.#operationActive) return failure("operation_in_progress");
    const body = buildAssistantCreateBody(request);
    if (body === undefined) return failure("invalid_options");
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
        "/v1/owner/assistants/create",
        body,
        OWNER_ASSISTANT_MUTATION_RESPONSE_BYTES,
        (value: unknown) =>
          parseBrowserOwnerAssistantMutationResult(
            value,
            body.mutationId,
            body.assistantId,
          ),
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

  ownerCreateAssistantProfile(
    request: BrowserOwnerAssistantCreateRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantMutationResult>> {
    return this.createAssistantProfile(request, options);
  }

  async mutateAssistantProfile(
    assistantIdInput: string,
    mutation: BrowserOwnerAssistantMutationRequest,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantMutationResult>> {
    const id = proposalId(assistantIdInput, 64);
    if (id === undefined) return failure("invalid_options");
    if (this.closed) return failure("session_closed");
    if (this.#operationActive) return failure("operation_in_progress");
    const body = buildAssistantMutationBody(mutation);
    if (body === undefined) return failure("invalid_options");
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
        `/v1/owner/assistants/${id}/mutation`,
        body,
        OWNER_ASSISTANT_MUTATION_RESPONSE_BYTES,
        (value: unknown) =>
          parseBrowserOwnerAssistantMutationResult(value, body.mutationId, id),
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

  ownerMutateAssistantProfile(
    assistantId: string,
    mutation: BrowserOwnerAssistantMutationRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantMutationResult>> {
    return this.mutateAssistantProfile(assistantId, mutation, options);
  }

  async assistantMutationStatus(
    mutationIdInput: string,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantMutationStatusResult>> {
    const id = proposalId(mutationIdInput);
    if (id === undefined) return failure("invalid_options");
    if (this.closed) return failure("session_closed");
    const result = await this.#request(
      "GET",
      `/v1/owner/assistant-mutations/${id}`,
      undefined,
      OWNER_ASSISTANT_MUTATION_STATUS_RESPONSE_BYTES,
      (value: unknown) => parseBrowserOwnerAssistantMutationStatus(value, id),
      options,
      false,
    );
    if (result.ok) this.#touch();
    return result;
  }

  ownerAssistantMutationStatus(
    mutationId: string,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantMutationStatusResult>> {
    return this.assistantMutationStatus(mutationId, options);
  }

  async assistantConfig(
    assistantIdInput: string,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantConfigResult>> {
    const id = proposalId(assistantIdInput, 64);
    if (id === undefined) return failure("invalid_options");
    if (this.closed) return failure("session_closed");
    const result = await this.#request(
      "GET",
      `/v1/owner/assistants/${id}/config`,
      undefined,
      OWNER_ASSISTANT_CONFIG_RESPONSE_BYTES,
      (value: unknown) => parseBrowserOwnerAssistantConfig(value, id),
      options,
      false,
    );
    if (result.ok) this.#touch();
    return result;
  }

  ownerAssistantConfig(
    assistantId: string,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantConfigResult>> {
    return this.assistantConfig(assistantId, options);
  }

  async testAssistantConnection(
    assistantIdInput: string,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantConnectionTestResult>> {
    const id = proposalId(assistantIdInput, 64);
    if (id === undefined) return failure("invalid_options");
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
        `/v1/owner/assistants/${id}/connection-test`,
        {},
        OWNER_ASSISTANT_CONNECTION_RESPONSE_BYTES,
        (value: unknown) => parseBrowserOwnerAssistantConnection(value, id),
        options,
        false,
        csrf.value,
      );
      if (result.ok) this.#touch();
      return result;
    } finally {
      this.#operationActive = false;
    }
  }

  ownerTestAssistantConnection(
    assistantId: string,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantConnectionTestResult>> {
    return this.testAssistantConnection(assistantId, options);
  }

  async simulateAssistantKnowledge(
    assistantIdInput: string,
    request: BrowserOwnerAssistantSimulationRequest,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantSimulationResult>> {
    const id = proposalId(assistantIdInput, 64);
    if (id === undefined) return failure("invalid_options");
    if (this.closed) return failure("session_closed");
    if (this.#operationActive) return failure("operation_in_progress");
    const body = buildAssistantSimulationBody(request);
    if (body === undefined) return failure("invalid_options");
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
        `/v1/owner/assistants/${id}/simulate`,
        body,
        OWNER_ASSISTANT_SIMULATION_RESPONSE_BYTES,
        (value: unknown) => parseBrowserOwnerAssistantSimulation(value, id),
        options,
        false,
        csrf.value,
      );
      if (result.ok) this.#touch();
      return result;
    } finally {
      this.#operationActive = false;
    }
  }

  ownerSimulateAssistantKnowledge(
    assistantId: string,
    request: BrowserOwnerAssistantSimulationRequest,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantSimulationResult>> {
    return this.simulateAssistantKnowledge(assistantId, request, options);
  }

  async contextPreviewAssistant(
    assistantIdInput: string,
    request: BrowserOwnerAssistantSimulationRequest,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerAssistantContextPreviewResult>> {
    const id = proposalId(assistantIdInput, 64);
    const body = buildAssistantSimulationBody(request);
    if (id === undefined || body === undefined)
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
        `/v1/owner/assistants/${id}/context-preview`,
        body,
        OWNER_ASSISTANT_CONTEXT_PREVIEW_RESPONSE_BYTES,
        (value: unknown) => parseBrowserOwnerAssistantContextPreview(value, id),
        options,
        false,
        csrf.value,
      );
      if (result.ok) this.#touch();
      return result;
    } finally {
      this.#operationActive = false;
    }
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

  async listHandoffs(
    input: BrowserOwnerHandoffListRequest = {},
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerHandoffListResult>> {
    const wire = handoffListWireInput(input);
    if (wire === undefined) return failure("invalid_options");
    if (this.closed) return failure("session_closed");
    const params = new URLSearchParams();
    if (wire.query !== undefined) params.set("query", wire.query);
    if (wire.status !== undefined) params.set("status", wire.status);
    if (wire.projectId !== undefined) params.set("projectId", wire.projectId);
    // Pin one explicit page size so the daemon never chooses a wider default.
    params.set("limit", String(wire.limit));
    if (wire.cursor !== undefined) params.set("cursor", wire.cursor);
    const result = await this.#request(
      "GET",
      `/v1/owner/handoffs?${params.toString()}`,
      undefined,
      OWNER_HANDOFF_LIST_RESPONSE_BYTES,
      (value: unknown) => parseBrowserOwnerHandoffListResult(value, wire),
      options,
      false,
    );
    if (result.ok) this.#touch();
    return result;
  }

  async handoffDetail(
    handoffIdInput: string,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerHandoffDetailResult>> {
    const id = proposalId(handoffIdInput);
    if (id === undefined) return failure("invalid_options");
    if (this.closed) return failure("session_closed");
    const result = await this.#request(
      "GET",
      `/v1/owner/handoffs/${id}`,
      undefined,
      OWNER_HANDOFF_DETAIL_RESPONSE_BYTES,
      (value: unknown) => parseBrowserOwnerHandoffDetailResult(value, id),
      options,
      false,
    );
    if (result.ok) this.#touch();
    return result;
  }

  async handoffHistory(
    handoffIdInput: string,
    input: BrowserOwnerHandoffHistoryRequest = {},
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerHandoffHistoryResult>> {
    const id = proposalId(handoffIdInput);
    if (id === undefined) return failure("invalid_options");
    const wire = handoffHistoryWireInput(input);
    if (wire === undefined) return failure("invalid_options");
    if (this.closed) return failure("session_closed");
    const params = new URLSearchParams();
    params.set("limit", String(wire.limit));
    if (wire.cursor !== undefined) params.set("cursor", wire.cursor);
    const result = await this.#request(
      "GET",
      `/v1/owner/handoffs/${id}/history?${params.toString()}`,
      undefined,
      OWNER_HANDOFF_HISTORY_RESPONSE_BYTES,
      (value: unknown) =>
        parseBrowserOwnerHandoffHistoryResult(value, id, wire),
      options,
      false,
    );
    if (result.ok) this.#touch();
    return result;
  }

  async handoffVersion(
    handoffIdInput: string,
    version: number,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerHandoffVersionResult>> {
    const id = proposalId(handoffIdInput);
    if (id === undefined) return failure("invalid_options");
    if (typeof version !== "number" || !positiveSafeInteger(version))
      return failure("invalid_options");
    if (this.closed) return failure("session_closed");
    // A positive safe integer always renders as the canonical decimal form.
    const route: `/v1/owner/handoffs/${string}/versions/${string}` = `/v1/owner/handoffs/${id}/versions/${version}`;
    const result = await this.#request(
      "GET",
      route,
      undefined,
      OWNER_HANDOFF_VERSION_RESPONSE_BYTES,
      (value: unknown) =>
        parseBrowserOwnerHandoffVersionResult(value, id, version),
      options,
      false,
    );
    if (result.ok) this.#touch();
    return result;
  }

  async handoffApprovalPreview(
    handoffIdInput: string,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<OwnerHandoffApprovalPreviewResult>> {
    const id = proposalId(handoffIdInput);
    if (id === undefined) return failure("invalid_options");
    if (this.closed) return failure("session_closed");
    const route: `/v1/owner/handoffs/${string}/approval-preview` = `/v1/owner/handoffs/${id}/approval-preview`;
    const result = await this.#request(
      "GET",
      route,
      undefined,
      OWNER_HANDOFF_APPROVAL_PREVIEW_RESPONSE_BYTES,
      (value: unknown) =>
        parseBrowserOwnerHandoffApprovalPreviewResult(value, id),
      options,
      false,
    );
    if (result.ok) this.#touch();
    return result;
  }

  ownerHandoffApprovalPreview(
    handoffIdInput: string,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<OwnerHandoffApprovalPreviewResult>> {
    return this.handoffApprovalPreview(handoffIdInput, options);
  }

  async createHandoff(
    request: BrowserOwnerHandoffCreateRequest,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerHandoffMutationResult>> {
    const validated = validateBrowserOwnerHandoffCreateRequest(request);
    if (validated === undefined) return failure("invalid_options");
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
        "/v1/owner/handoffs",
        validated,
        OWNER_HANDOFF_MUTATION_RESPONSE_BYTES,
        (value: unknown) =>
          parseBrowserOwnerHandoffMutationResult(
            value,
            validated.mutationId,
            "create",
          ),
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

  ownerCreateHandoff(
    request: BrowserOwnerHandoffCreateRequest,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerHandoffMutationResult>> {
    return this.createHandoff(request, options);
  }

  async mutateHandoff(
    handoffIdInput: string,
    request: BrowserOwnerHandoffMutateRequest,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerHandoffMutationResult>> {
    const id = proposalId(handoffIdInput);
    if (id === undefined) return failure("invalid_options");
    const validated = validateBrowserOwnerHandoffMutateRequest(request);
    if (validated === undefined) return failure("invalid_options");
    if (this.closed) return failure("session_closed");
    if (this.#operationActive) return failure("operation_in_progress");
    const expectedNextVersion = validated.expectedVersion + 1;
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
      const route: `/v1/owner/handoffs/${string}/mutations` = `/v1/owner/handoffs/${id}/mutations`;
      const result = await this.#request(
        "POST",
        route,
        validated,
        OWNER_HANDOFF_MUTATION_RESPONSE_BYTES,
        (value: unknown) =>
          parseBrowserOwnerHandoffMutationResult(
            value,
            validated.mutationId,
            validated.operation,
            id,
            expectedNextVersion,
          ),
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

  ownerMutateHandoff(
    handoffIdInput: string,
    request: BrowserOwnerHandoffMutateRequest,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerHandoffMutationResult>> {
    return this.mutateHandoff(handoffIdInput, request, options);
  }

  async handoffMutationStatus(
    mutationIdInput: string,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerHandoffMutationStatusResult>> {
    const id = proposalId(mutationIdInput);
    if (id === undefined) return failure("invalid_options");
    if (this.closed) return failure("session_closed");
    const route: `/v1/owner/handoff-mutations/${string}` = `/v1/owner/handoff-mutations/${id}`;
    const result = await this.#request(
      "GET",
      route,
      undefined,
      OWNER_HANDOFF_MUTATION_STATUS_RESPONSE_BYTES,
      (value: unknown) =>
        parseBrowserOwnerHandoffMutationStatusResult(value, id),
      options,
      false,
    );
    if (result.ok) this.#touch();
    return result;
  }

  ownerHandoffMutationStatus(
    mutationIdInput: string,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BrowserOwnerHandoffMutationStatusResult>> {
    return this.handoffMutationStatus(mutationIdInput, options);
  }

  async ownerPreviewPortableExport(
    input: PortableFileRequest,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<PortablePlanSummary>> {
    let validated: PortableFileRequest;
    try {
      validated = recoveryFileRequest(input, ".mem");
    } catch {
      return failure("invalid_options");
    }
    if (this.closed) return failure("session_closed");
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
      "/v1/admin/portable/export/preview",
      validated,
      PORTABLE_PLAN_RESPONSE_BYTES,
      (value: unknown) => parsePortablePlanSummary(value, "export"),
      options,
      false,
      csrf.value,
    );
    if (result.ok) this.#touch();
    return result;
  }

  async ownerCommitPortableExport(
    input: PortableCommitRequest,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<PortableExportResult>> {
    let validated: PortableCommitRequest;
    try {
      validated = recoveryPortableCommit(input);
    } catch {
      return failure("invalid_options");
    }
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
        "/v1/admin/portable/export/commit",
        validated,
        PORTABLE_MUTATION_RESPONSE_BYTES,
        parsePortableExportResult,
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

  async ownerPreviewPortableImport(
    input: PortableFileRequest,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<PortablePlanSummary>> {
    let validated: PortableFileRequest;
    try {
      validated = recoveryFileRequest(input, ".mem");
    } catch {
      return failure("invalid_options");
    }
    if (this.closed) return failure("session_closed");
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
      "/v1/admin/portable/import/preview",
      validated,
      PORTABLE_PLAN_RESPONSE_BYTES,
      (value: unknown) => parsePortablePlanSummary(value, "import"),
      options,
      false,
      csrf.value,
    );
    if (result.ok) this.#touch();
    return result;
  }

  async ownerCommitPortableImport(
    input: PortableCommitRequest,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<PortableImportResult>> {
    let validated: PortableCommitRequest;
    try {
      validated = recoveryPortableCommit(input);
    } catch {
      return failure("invalid_options");
    }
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
        "/v1/admin/portable/import/commit",
        validated,
        PORTABLE_MUTATION_RESPONSE_BYTES,
        parsePortableImportResult,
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

  async ownerPortableStatus(
    input: PortableStatusRequest,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<PortableOutcomeStatus>> {
    let validated: PortableStatusRequest;
    try {
      validated = recoveryPortableStatus(input);
    } catch {
      return failure("invalid_options");
    }
    if (this.closed) return failure("session_closed");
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
      "/v1/admin/portable/status",
      validated,
      PORTABLE_MUTATION_RESPONSE_BYTES,
      parsePortableOutcomeStatus,
      options,
      false,
      csrf.value,
    );
    if (result.ok) this.#touch();
    return result;
  }

  async ownerRecoverPortableTransactions(
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<PortableRecoveryResult>>;
  async ownerRecoverPortableTransactions(
    input?: Record<string, never>,
    options?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<PortableRecoveryResult>>;
  async ownerRecoverPortableTransactions(
    arg1?: Record<string, never> | BrowserOwnerRequestOptions,
    arg2?: BrowserOwnerRequestOptions,
  ): Promise<BrowserOwnerResult<PortableRecoveryResult>> {
    let options: BrowserOwnerRequestOptions = {};
    let req: unknown = {};
    if (arg2 !== undefined) {
      options = arg2;
      req = arg1;
    } else if (
      arg1 !== undefined &&
      ("signal" in arg1 || "timeoutMs" in arg1)
    ) {
      options = arg1;
      req = {};
    } else if (arg1 !== undefined) {
      req = arg1;
    }
    let validated: Record<string, never>;
    try {
      validated = recoveryEmptyRequest(req);
    } catch {
      return failure("invalid_options");
    }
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
        "/v1/admin/portable/recover",
        validated,
        PORTABLE_MUTATION_RESPONSE_BYTES,
        parsePortableRecoveryResult,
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

  async ownerCreateBackup(
    input: BackupFileRequest,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BackupPublicationResult>> {
    let validated: BackupFileRequest;
    try {
      validated = recoveryFileRequest(input, ".mbak");
    } catch {
      return failure("invalid_options");
    }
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
        "/v1/admin/backup/create",
        validated,
        BACKUP_PUBLICATION_RESPONSE_BYTES,
        (value: unknown) =>
          parseBackupPublicationResult(value, validated.filename),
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

  async ownerBackupStatus(
    input: BackupFileRequest,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<BackupStatusResult>> {
    let validated: BackupFileRequest;
    try {
      validated = recoveryFileRequest(input, ".mbak");
    } catch {
      return failure("invalid_options");
    }
    if (this.closed) return failure("session_closed");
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
      "/v1/admin/backup/status",
      validated,
      BACKUP_PUBLICATION_RESPONSE_BYTES,
      (value: unknown) => parseBackupStatusResult(value, validated.filename),
      options,
      false,
      csrf.value,
    );
    if (result.ok) this.#touch();
    return result;
  }

  async ownerPreviewIsolatedRestore(
    input: IsolatedRestorePreviewRequest,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<IsolatedRestorePlanSummary>> {
    let validated: IsolatedRestorePreviewRequest;
    try {
      validated = recoveryRestorePreview(input);
    } catch {
      return failure("invalid_options");
    }
    if (this.closed) return failure("session_closed");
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
      "/v1/admin/restore/preview",
      validated,
      RESTORE_PLAN_RESPONSE_BYTES,
      parseIsolatedRestorePlanSummary,
      options,
      false,
      csrf.value,
    );
    if (result.ok) this.#touch();
    return result;
  }

  async ownerCommitIsolatedRestore(
    input: IsolatedRestoreCommitRequest,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<IsolatedRestoreOutcomeResult>> {
    let validated: IsolatedRestoreCommitRequest;
    try {
      validated = recoveryRestoreCommit(input);
    } catch {
      return failure("invalid_options");
    }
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
        "/v1/admin/restore/commit",
        validated,
        RESTORE_OUTCOME_RESPONSE_BYTES,
        (value: unknown) =>
          parseIsolatedRestoreOutcomeResult(value, validated.backupHash),
        options,
        true,
        csrf.value,
      );
      if (result.ok) {
        if (result.value.status === "committed") {
          this.close();
        } else {
          this.#touch();
        }
      }
      return result;
    } finally {
      this.#operationActive = false;
    }
  }

  async ownerIsolatedRestoreStatus(
    input: IsolatedRestoreOutcomeRequest,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<IsolatedRestoreOutcomeResult>> {
    let validated: IsolatedRestoreOutcomeRequest;
    try {
      validated = recoveryRestoreOutcome(input);
    } catch {
      return failure("invalid_options");
    }
    if (this.closed) return failure("session_closed");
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
      "/v1/admin/restore/status",
      validated,
      RESTORE_OUTCOME_RESPONSE_BYTES,
      (value: unknown) =>
        parseIsolatedRestoreOutcomeResult(value, validated.backupHash),
      options,
      false,
      csrf.value,
    );
    if (result.ok) {
      if (result.value.status === "committed") {
        this.close();
      } else {
        this.#touch();
      }
    }
    return result;
  }

  async ownerRecoverIsolatedRestore(
    input: IsolatedRestoreOutcomeRequest,
    options: BrowserOwnerRequestOptions = {},
  ): Promise<BrowserOwnerResult<IsolatedRestoreOutcomeResult>> {
    let validated: IsolatedRestoreOutcomeRequest;
    try {
      validated = recoveryRestoreOutcome(input);
    } catch {
      return failure("invalid_options");
    }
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
        "/v1/admin/restore/recover",
        validated,
        RESTORE_OUTCOME_RESPONSE_BYTES,
        (value: unknown) =>
          parseIsolatedRestoreOutcomeResult(value, validated.backupHash),
        options,
        true,
        csrf.value,
      );
      if (result.ok) {
        if (result.value.status === "committed") {
          this.close();
        } else {
          this.#touch();
        }
      }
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
      | "/v1/owner/activity"
      | `/v1/owner/activity?${string}`
      | `/v1/owner/activity/receipt/${string}`
      | `/v1/owner/activity/audit_event/${string}`
      | `/v1/owner/activity/portable_export/${string}`
      | `/v1/owner/activity/portable_import/${string}`
      | `/v1/owner/activity/backup_artifact/${string}`
      | `/v1/owner/activity/isolated_restore/${string}`
      | `/v1/owner/activity/owner_memory_mutation/${string}`
      | `/v1/owner/activity/owner_assistant_mutation/${string}`
      | `/v1/owner/activity/operational_event/${string}`
      | `/v1/owner/proposals/${string}`
      | `/v1/owner/proposals/${string}/decision`
      | "/v1/owner/memories"
      | `/v1/owner/memories/${string}`
      | "/v1/owner/memory-map"
      | "/v1/owner/memory-rerank"
      | "/v1/owner/memories/create"
      | `/v1/owner/memories/${string}/mutation`
      | `/v1/owner/memories/${string}/history`
      | `/v1/owner/memories/${string}/history?${string}`
      | `/v1/owner/memory-mutations/${string}`
      | "/v1/owner/assistants"
      | "/v1/owner/assistants/create"
      | `/v1/owner/assistants/${string}`
      | `/v1/owner/assistants/${string}/mutation`
      | `/v1/owner/assistants/${string}/config`
      | `/v1/owner/assistants/${string}/connection-test`
      | `/v1/owner/assistants/${string}/simulate`
      | `/v1/owner/assistants/${string}/context-preview`
      | `/v1/owner/assistant-mutations/${string}`
      | "/v1/owner/handoffs"
      | `/v1/owner/handoffs?${string}`
      | `/v1/owner/handoffs/${string}`
      | `/v1/owner/handoffs/${string}/mutations`
      | `/v1/owner/handoffs/${string}/history`
      | `/v1/owner/handoffs/${string}/history?${string}`
      | `/v1/owner/handoffs/${string}/versions/${string}`
      | `/v1/owner/handoffs/${string}/approval-preview`
      | `/v1/owner/handoff-mutations/${string}`
      | "/v1/admin/portable/export/preview"
      | "/v1/admin/portable/export/commit"
      | "/v1/admin/portable/import/preview"
      | "/v1/admin/portable/import/commit"
      | "/v1/admin/portable/recover"
      | "/v1/admin/portable/status"
      | "/v1/admin/backup/create"
      | "/v1/admin/backup/status"
      | "/v1/admin/restore/preview"
      | "/v1/admin/restore/commit"
      | "/v1/admin/restore/recover"
      | "/v1/admin/restore/status",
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
        ...(this.#sendOriginHeader ? { origin: this.#pageOrigin } : {}),
      };
      if (this.#cookies.size > 0) {
        const pairs = [...this.#cookies.entries()].map(
          ([name, value]) => `${name}=${value}`,
        );
        headers["cookie"] = pairs.join("; ");
      }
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

      const setCookies = response.headers.getSetCookie?.() ?? [];
      for (const rawCookie of setCookies) {
        const pair = rawCookie.split(";", 1)[0] ?? "";
        const equals = pair.indexOf("=");
        if (equals <= 0) continue;
        const name = pair.slice(0, equals).trim();
        const value = pair.slice(equals + 1).trim();
        if (value === "") this.#cookies.delete(name);
        else this.#cookies.set(name, value);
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

      let value: T | undefined;
      try {
        value = decoded === undefined ? undefined : parser(decoded);
      } catch {
        value = undefined;
      }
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
