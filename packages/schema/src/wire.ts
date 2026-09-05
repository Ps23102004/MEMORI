import type {
  AccessReceiptV1,
  AssistPolicyScope,
  AssistantPolicyV1,
  HandoffCapsuleV1,
  MemoryProposalV1,
  MemoryRecordV1,
  MemoryScope,
  MemoryStatus,
  MemoryType,
  ProvenanceEntry,
  ScopeKind,
  Sensitivity,
  VerificationState,
} from "./types.ts";

/** Content-free owner audit activity.  New sources are additive discriminants. */
export type OwnerActivityKind = "receipt" | "audit_event";
export type OwnerOperationalActivityKind =
  | "portable_export"
  | "portable_import"
  | "backup_artifact"
  | "isolated_restore"
  | "owner_memory_mutation"
  | "owner_assistant_mutation"
  | "operational_event";
export type OwnerActivityV2Kind =
  OwnerActivityKind | OwnerOperationalActivityKind;

/** Receipt operations only; mutation rows answer to `mutationOperation`. */
export type OwnerActivityReceiptOperation =
  "search" | "preview" | "deliver" | "read_handoff";

/** Closed mutation-operation union; never selects v2 on its own. */
export type OwnerActivityMutationOperation =
  | "create"
  | "update"
  | "supersede"
  | "expire"
  | "delete"
  | "enable"
  | "disable"
  | "set_expiry"
  | "rotate_credential";

/**
 * Broad dynamic filter shape the activity surfaces accept at runtime. Static
 * callers use `OwnerActivityV1Filters` or `OwnerOperationalActivityFilters`.
 */
export interface OwnerActivityFilters {
  kind?: OwnerActivityV2Kind;
  includeOperational?: boolean;
  assistantId?: string;
  operation?: OwnerActivityReceiptOperation;
  mutationOperation?: OwnerActivityMutationOperation;
  eventType?: string;
  projectId?: string;
  policyVersion?: number;
  from?: string;
  to?: string;
  limit?: number;
  cursor?: string;
}

/** Filters whose statically known keys can never select Activity v2. */
export interface OwnerActivityV1Filters {
  kind?: OwnerActivityKind;
  includeOperational?: false;
  mutationOperation?: never;
  assistantId?: string;
  operation?: OwnerActivityReceiptOperation;
  eventType?: string;
  projectId?: string;
  policyVersion?: number;
  from?: string;
  to?: string;
  limit?: number;
  cursor?: string;
}

/** Optional filters shared by every explicit Activity v2 selection. */
interface OwnerOperationalActivityFilterFields {
  assistantId?: string;
  operation?: OwnerActivityReceiptOperation;
  mutationOperation?: OwnerActivityMutationOperation;
  eventType?: string;
  projectId?: string;
  policyVersion?: number;
  from?: string;
  to?: string;
  limit?: number;
  cursor?: string;
}

/**
 * Filters that statically select Activity v2: an explicit `includeOperational`
 * selector or an operational `kind`. `mutationOperation` is meaningful only
 * inside a v2 selection and never implies one by itself.
 */
export type OwnerOperationalActivityFilters =
  | (OwnerOperationalActivityFilterFields & {
      includeOperational: true;
      kind?: OwnerActivityV2Kind;
    })
  | (OwnerOperationalActivityFilterFields & {
      includeOperational?: never;
      kind: OwnerOperationalActivityKind;
    });

/** Detail route kinds answered with the Activity v1 contract. */
export type OwnerActivityDetailKind = OwnerActivityKind;

/** Detail route kinds answered with the Activity v2 operational contract. */
export type OwnerOperationalActivityDetailKind = OwnerOperationalActivityKind;

/**
 * Content-free, closed operational projections. `id` is the owning snapshot
 * id; identity across a response is the pair `(kind,id)`.
 */
export interface OwnerPortableExportActivity {
  kind: "portable_export";
  id: string;
  state: "recorded_attempt";
  planHash: string;
  outputHash: string;
  preparedAt: string;
}

export type OwnerPortableImportActivity =
  | {
      kind: "portable_import";
      id: string;
      transactionId: string;
      planHash: string;
      state: "pending";
      preparedAt: string;
      admittedAt: string;
    }
  | {
      kind: "portable_import";
      id: string;
      transactionId: string;
      planHash: string;
      state: "committed" | "cleanup_pending";
      preparedAt: string;
      admittedAt: string;
      committedAt: string;
    }
  | {
      kind: "portable_import";
      id: string;
      transactionId: string;
      planHash: string;
      state: "compacted_outcome";
    };

export interface OwnerBackupArtifactActivity {
  kind: "backup_artifact";
  id: string;
  filenameHash: string;
  fileHash: string;
  vaultId: string;
  sourceRevision: number;
  byteLength: number;
}

export type OwnerIsolatedRestoreStatus =
  "unknown" | "pending" | "complete" | "cleanup_pending" | "unavailable";

export interface OwnerIsolatedRestoreActivity {
  kind: "isolated_restore";
  id: string;
  planHash: string;
  restorePlanHash: string;
  fileHash: string;
  sourceRevision: number;
  recordCount: number;
  policyCount: number;
  tombstoneCount: number;
  status: OwnerIsolatedRestoreStatus;
}

/** The four exact durable owner memory mutation outcome branches. */
export type OwnerMemoryMutationActivity =
  | {
      kind: "owner_memory_mutation";
      id: string;
      mutationId: string;
      operation: "create";
      status: "committed" | "committed_with_index_rebuild_required";
      appliedAt: string;
      memoryId: string;
      version: number;
      contentHash: string;
    }
  | {
      kind: "owner_memory_mutation";
      id: string;
      mutationId: string;
      operation: "update" | "expire";
      status: "committed" | "committed_with_index_rebuild_required";
      appliedAt: string;
      targetMemoryId: string;
      memoryId: string;
      version: number;
      contentHash: string;
    }
  | {
      kind: "owner_memory_mutation";
      id: string;
      mutationId: string;
      operation: "supersede";
      status: "committed" | "committed_with_index_rebuild_required";
      appliedAt: string;
      targetMemoryId: string;
      memoryId: string;
      version: number;
      contentHash: string;
    }
  | {
      kind: "owner_memory_mutation";
      id: string;
      mutationId: string;
      operation: "delete";
      status: "committed" | "cleanup_pending";
      appliedAt: string;
      targetMemoryId: string;
      memoryId: string;
      deleted: true;
    };

/** Closed durable owner assistant mutation outcome branches. */
export type OwnerAssistantMutationActivity =
  | {
      kind: "owner_assistant_mutation";
      id: string;
      mutationId: string;
      assistantId: string;
      operation: "create" | "enable" | "disable";
      status: "committed";
      policyVersion: number;
      appliedAt: string;
    }
  | {
      kind: "owner_assistant_mutation";
      id: string;
      mutationId: string;
      assistantId: string;
      operation: "update" | "set_expiry";
      status: "committed";
      policyVersion: number;
      appliedAt: string;
      expiresAt?: string;
    }
  | {
      kind: "owner_assistant_mutation";
      id: string;
      mutationId: string;
      assistantId: string;
      operation: "rotate_credential";
      status: "committed";
      policyVersion: number;
      appliedAt: string;
      credentialRotated: true;
    };

export type OwnerOperationalActivity =
  | OwnerPortableExportActivity
  | OwnerPortableImportActivity
  | OwnerBackupArtifactActivity
  | OwnerIsolatedRestoreActivity
  | OwnerMemoryMutationActivity
  | OwnerAssistantMutationActivity
  | OwnerOperationalEventActivity;

/** Content-free projection of a durable private operational transition. */
export type OwnerOperationalEventActivity =
  | {
      kind: "operational_event";
      id: string;
      observedAt: string;
      operationKind: "portable_export";
      operationId: string;
      state: "published";
      planHash: string;
      outputHash: string;
    }
  | {
      kind: "operational_event";
      id: string;
      observedAt: string;
      operationKind: "portable_import";
      operationId: string;
      state: "committed" | "cleanup_pending";
      transactionId: string;
      planHash: string;
    }
  | {
      kind: "operational_event";
      id: string;
      observedAt: string;
      operationKind: "backup_artifact";
      operationId: string;
      state: "published";
      artifactId: string;
      fileHash: string;
      sourceRevision: number;
      byteLength: number;
    }
  | {
      kind: "operational_event";
      id: string;
      observedAt: string;
      operationKind: "isolated_restore";
      operationId: string;
      state: "complete" | "cleanup_pending";
      planHash: string;
      restorePlanHash: string;
      fileHash: string;
      sourceRevision: number;
    };

/** Exact, frozen all-source coverage facts for an Activity v2 response. */
export interface OwnerActivityCoverageV2 {
  historicalComplete: false;
  receipts: {
    scope: "full_bounded_log";
    capturedCount: number;
    entryLimit: 10000;
    byteLimit: 8388608;
  };
  auditEvents: {
    scope: "full_bounded_log";
    capturedCount: number;
    entryLimit: 10000;
    byteLimit: 8388608;
  };
  portableExport: { scope: "recent_recorded_attempts"; limit: 32 };
  portableImport: {
    scope: "current_journal_plus_recent_checkpoint";
    recentLimit: 32;
    pendingLimit: 1;
  };
  backupArtifact: {
    scope: "current_artifacts";
    directory: "present" | "absent";
    artifactLimit: 32;
    aggregateByteLimit: 67108864;
  };
  isolatedRestore:
    | { scope: "unavailable" }
    | {
        scope: "current_prepared_registry";
        registry: "present" | "absent";
        planLimit: 32;
        statuses: "current_configured_destination_proof";
      };
  ownerMemoryMutation: { scope: "recent_durable_outcomes"; limit: 32 };
  ownerAssistantMutation: { scope: "recent_durable_outcomes"; limit: 32 };
}
export interface OwnerOperationalActivityListResult {
  kind: "owner_activity_list";
  schema: "memori-owner-activity-list/2";
  vaultId: string;
  vaultRevision: string;
  normalizedFilters: OwnerActivityFilters;
  coverage: OwnerActivityCoverageV2;
  activities: Array<OwnerActivity | OwnerOperationalActivity>;
  nextCursor?: string;
}
export interface OwnerOperationalActivityDetailResult {
  kind: "owner_activity_detail";
  schema: "memori-owner-activity-detail/2";
  vaultId: string;
  vaultRevision: string;
  activity: OwnerOperationalActivity;
}
export interface OwnerActivityReceipt {
  kind: "receipt";
  id: string;
  timestamp: string;
  assistantId: string;
  operation: AccessReceiptV1["operation"];
  declaredPurpose: string;
  projectId?: string;
  policyId: string;
  policyVersion: number;
  vaultRevision: string;
  returnedCount: number;
  redactedCount: number;
  omittedCount: number;
  payloadHash: string;
  estimatedTokens: number;
  durationMs: number;
  outcome?: AccessReceiptV1["outcome"];
  returnedRefs?: Array<{ memoryId: string; version: number }>;
  redactedMemoryIds?: string[];
  omittedReasonCounts?: Record<string, number>;
  queryHash?: string;
}
export interface OwnerActivityEvent {
  kind: "audit_event";
  id: string;
  timestamp: string;
  eventType: string;
  actor: "owner" | "assistant";
  assistantId?: string;
  operation?: string;
  logicalTargetKind?: string;
  logicalTargetId?: string;
  status?: string;
  version?: number;
  hash?: string;
  durationMs?: number;
  counts?: Record<string, number>;
  booleans?: Record<string, boolean>;
  decision?: "approve" | "edit_and_approve" | "reject" | "merge";
  decisionNotePresent?: boolean;
  originalCanonicalHash?: string;
  targetMemoryId?: string;
  mutationId?: string;
}
export type OwnerActivity = OwnerActivityReceipt | OwnerActivityEvent;
export interface OwnerActivityListResult {
  kind: "owner_activity_list";
  schema: "memori-owner-activity-list/1";
  vaultId: string;
  vaultRevision: string;
  normalizedFilters: OwnerActivityFilters;
  activities: OwnerActivity[];
  nextCursor?: string;
}
export interface OwnerActivityDetailResult {
  kind: "owner_activity_detail";
  schema: "memori-owner-activity-detail/1";
  vaultId: string;
  vaultRevision: string;
  activity: OwnerActivity;
}

/** Assistant-visible receipt metadata. Denied ids and denial counts are owner-only. */
export interface AccessReceiptSummary {
  id: string;
  assistantId: string;
  operation: AccessReceiptV1["operation"];
  policyId: string;
  policyVersion: number;
  vaultRevision: string;
  returnedMemoryIds: string[];
  payloadHash: string;
  estimatedTokens: number;
  durationMs: number;
}

/** The exact Context Passport that would be delivered (preview == delivery). */
export interface PassportPreview {
  markdown: string;
  items: Array<{ ref: string; section: string; text: string }>;
  omittedMemoryIds: string[];
  estimatedTokens: number;
  budgetExceeded: boolean;
  payloadHash: string;
  structure: unknown;
}

export interface SearchResult {
  kind: "search";
  effectiveAssistantId: string;
  passport: PassportPreview;
  receipt: AccessReceiptSummary;
}

export interface ContextPreviewResult {
  kind: "preview";
  effectiveAssistantId: string;
  passport: PassportPreview;
  receipt: AccessReceiptSummary;
}

export interface HandoffResult {
  kind: "read_handoff";
  effectiveAssistantId: string;
  handoff?: HandoffCapsuleV1;
  note?: string;
  passport: PassportPreview;
  receipt: AccessReceiptSummary;
}

/** Proposals are event-audited, not represented as memory-access receipts. */
export interface ProposalResult {
  kind: "propose";
  effectiveAssistantId: string;
  proposal: {
    id: string;
    status: "pending";
    operation: MemoryProposalV1["operation"];
    note: string;
  };
}

/** Content-free owner inbox row. Proposal content is detail-only. */
export interface OwnerProposalSummary {
  id: string;
  operation: MemoryProposalV1["operation"];
  targetMemoryId?: string;
  candidate: {
    type?: MemoryType;
    scope?: { kind: ScopeKind; id?: string };
    sensitivity?: Sensitivity;
  };
  confidence: number;
  source: { assistantId: string; createdAt: string };
  duplicateCandidateCount: number;
  conflictCandidateCount: number;
  sensitivityFlagCount: number;
  status: MemoryProposalV1["status"];
  decidedAt?: string;
}

/** A related durable-memory projection; canonical/provenance content is omitted. */
export interface OwnerProposalMemorySummary {
  id: string;
  title: string;
  type: MemoryType;
  status:
    "proposed" | "active" | "disputed" | "superseded" | "expired" | "deleted";
  scope: { kind: ScopeKind; id?: string };
  sensitivity: Sensitivity;
  confidence: number;
  version: number;
  updatedAt: string;
  contentIncluded: false;
}

/** Exact bounded owner-only proposal inbox list result. */
export interface OwnerProposalListResult {
  kind: "owner_proposal_list";
  schema: "memori-owner-proposals/1";
  vaultId: string;
  vaultRevision: string;
  total: number;
  truncated: boolean;
  contentIncluded: false;
  proposals: OwnerProposalSummary[];
}

/** Exact bounded owner-only proposal detail result. */
export interface OwnerProposalDetailResult {
  kind: "owner_proposal_detail";
  schema: "memori-owner-proposal-detail/1";
  vaultId: string;
  vaultRevision: string;
  proposal: MemoryProposalV1;
  relatedMemoryTotal: number;
  relatedMemoryTruncated: boolean;
  relatedMemorySummaries: OwnerProposalMemorySummary[];
  missingMemoryIds: string[];
  contentIncluded: true;
}

// Owner-only memory library read contract. The list/search projection is
// content-free: canonical text, provenance, and filesystem metadata appear only
// in the explicit per-record detail projection. Requests never carry identity,
// credentials, or authority time.
export interface OwnerMemorySearchRequest {
  query?: string;
  type?: MemoryType;
  status?: MemoryStatus;
  sensitivity?: Sensitivity;
  scope?: { kind: ScopeKind; id?: string };
  tag?: string;
  limit?: number;
  cursor?: string;
}

/** Content-free owner memory library row. */
export interface OwnerMemorySummary {
  id: string;
  title: string;
  type: MemoryType;
  status: MemoryStatus;
  scope: { kind: ScopeKind; id?: string };
  sensitivity: Sensitivity;
  verification: VerificationState;
  tags: string[];
  tagsTruncated: boolean;
  version: number;
  updatedAt: string;
  contentIncluded: false;
}

/** Exact bounded owner-only memory library list/search result. */
export interface OwnerMemoryListResult {
  kind: "owner_memory_list";
  schema: "memori-owner-memories/1";
  vaultId: string;
  vaultRevision: string;
  total: number;
  truncated: boolean;
  nextCursor?: string;
  contentIncluded: false;
  memories: OwnerMemorySummary[];
}

/** Exact bounded owner-only memory detail result. */
export interface OwnerMemoryDetailResult {
  kind: "owner_memory_detail";
  schema: "memori-owner-memory-detail/1";
  vaultId: string;
  vaultRevision: string;
  memory: MemoryRecordV1;
  contentIncluded: true;
}

/** Owner manual memory creation request. Server generates record id and manages timestamps/hash/version. */
export interface OwnerMemoryCreateRequest {
  mutationId: string;
  title: string;
  canonicalText: string;
  type: MemoryType;
  scope?: MemoryScope;
  tags?: string[];
  sensitivity?: Sensitivity;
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

export type OwnerMemoryMutationOperation =
  "create" | "update" | "supersede" | "expire" | "delete";

export interface OwnerMemoryUpdatePatch {
  title?: string;
  canonicalText?: string;
  type?: MemoryType;
  scope?: MemoryScope;
  tags?: string[];
  sensitivity?: Sensitivity;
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
}

export interface OwnerMemoryUpdateMutation {
  operation: "update";
  mutationId: string;
  expectedVersion: number;
  patch: OwnerMemoryUpdatePatch;
  editNote?: string;
}

export interface OwnerMemorySupersedeCandidate {
  title: string;
  canonicalText: string;
  type: MemoryType;
  scope?: MemoryScope;
  tags?: string[];
  sensitivity?: Sensitivity;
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
}

export interface OwnerMemorySupersedeMutation {
  operation: "supersede";
  mutationId: string;
  expectedVersion: number;
  replacement: OwnerMemorySupersedeCandidate;
  supersedeNote?: string;
}

export interface OwnerMemoryExpireMutation {
  operation: "expire";
  mutationId: string;
  expectedVersion: number;
  expiresAt?: string;
  expireNote?: string;
}

export interface OwnerMemoryDeleteMutation {
  operation: "delete";
  mutationId: string;
  expectedVersion?: number;
  reason: string;
}

export type OwnerMemoryMutationRequest =
  | OwnerMemoryUpdateMutation
  | OwnerMemorySupersedeMutation
  | OwnerMemoryExpireMutation
  | OwnerMemoryDeleteMutation;

export type OwnerMemoryMutationStatusValue =
  | "pending"
  | "committed"
  | "committed_with_index_rebuild_required"
  | "rejected"
  | "conflict"
  | "cleanup_pending"
  | "outcome_unknown";

export interface OwnerMemoryMutationResult {
  kind: "owner_memory_mutation";
  schema: "memori-owner-memory-mutation/1";
  vaultId: string;
  vaultRevision: string;
  mutationId: string;
  operation: OwnerMemoryMutationOperation;
  status: OwnerMemoryMutationStatusValue;
  targetMemoryId?: string;
  memoryId?: string;
  version?: number;
  contentHash?: string;
  replay: boolean;
  appliedAt: string;
  deleted?: boolean;
}

export interface OwnerMemoryMutationStatusResult {
  kind: "owner_memory_mutation_status";
  schema: "memori-owner-memory-mutation-status/1";
  vaultId: string;
  vaultRevision: string;
  mutationId: string;
  operation: OwnerMemoryMutationOperation;
  status: OwnerMemoryMutationStatusValue;
  targetMemoryId?: string;
  memoryId?: string;
  version?: number;
  contentHash?: string;
  appliedAt?: string;
  deleted?: boolean;
}

export interface OwnerMemoryHistoryRequest {
  limit?: number;
  cursor?: number;
}

export interface OwnerMemoryHistorySummary {
  version: number;
  status: MemoryStatus;
  title: string;
  scope: MemoryScope;
  sensitivity: Sensitivity;
  updatedAt: string;
  contentHash: string;
  provenanceType: ProvenanceEntry["sourceType"];
  supersedes: string[];
  supersededBy: string[];
  isCurrent: boolean;
}

export interface OwnerMemoryHistoryResult {
  kind: "owner_memory_history";
  schema: "memori-owner-memory-history/1";
  vaultId: string;
  vaultRevision: string;
  memoryId: string;
  total: number;
  truncated: boolean;
  nextCursor?: number;
  versions: OwnerMemoryHistorySummary[];
  contentIncluded: false;
}

// Owner-only handoff read contract. Requests never carry identity,
// credentials, or authority time; cursors are opaque server-issued tokens.
// List and history projections are bounded summaries only (no canonical
// capsule content, reference bodies, or task bodies) — the full validated
// capsule is disclosed only by the explicit detail/version projections.
export interface OwnerHandoffListRequest {
  query?: string;
  status?: HandoffCapsuleV1["status"];
  projectId?: string;
  limit?: number;
  cursor?: string;
}

/** Bounded owner handoff row; canonical capsule content is detail-only. */
export interface OwnerHandoffSummary {
  id: string;
  version: number;
  projectId: string;
  title: string;
  status: HandoffCapsuleV1["status"];
  tokenBudget: number;
  createdAt: string;
  updatedAt: string;
  contentHash: string;
  targetAssistantId?: string;
  expiresAt?: string;
}

/** Exact bounded owner-only handoff list result; rows ascend by handoff id. */
export interface OwnerHandoffListResult {
  kind: "owner_handoff_list";
  schema: "memori-owner-handoffs/1";
  vaultId: string;
  vaultRevision: string;
  total: number;
  truncated: boolean;
  nextCursor?: string;
  contentIncluded: false;
  handoffs: OwnerHandoffSummary[];
}

/** Exact owner-only disclosure of the current validated handoff capsule. */
export interface OwnerHandoffDetailResult {
  kind: "owner_handoff_detail";
  schema: "memori-owner-handoff-detail/1";
  vaultId: string;
  vaultRevision: string;
  handoff: HandoffCapsuleV1;
  contentIncluded: true;
}

export interface OwnerHandoffHistoryRequest {
  limit?: number;
  cursor?: string;
}

/** Content-free owner handoff version row; versions descend from current. */
export interface OwnerHandoffVersionSummary {
  version: number;
  status: HandoffCapsuleV1["status"];
  title: string;
  updatedAt: string;
  contentHash: string;
  isCurrent: boolean;
}

/**
 * Exact bounded owner-only handoff version history result. Versions are
 * contiguous descending within the page; `total` counts every retained
 * version including the current one, and no completeness claim is made
 * before `earliestRetainedVersion`.
 */
export interface OwnerHandoffHistoryResult {
  kind: "owner_handoff_history";
  schema: "memori-owner-handoff-history/1";
  vaultId: string;
  vaultRevision: string;
  handoffId: string;
  currentVersion: number;
  earliestRetainedVersion: number;
  continuity: "contiguous_from_earliest_retained";
  total: number;
  truncated: boolean;
  nextCursor?: string;
  versions: OwnerHandoffVersionSummary[];
  contentIncluded: false;
}

/** Exact owner-only disclosure of one retained handoff version capsule. */
export interface OwnerHandoffVersionResult {
  kind: "owner_handoff_version";
  schema: "memori-owner-handoff-version/1";
  vaultId: string;
  vaultRevision: string;
  handoffId: string;
  version: number;
  handoff: HandoffCapsuleV1;
  contentIncluded: true;
}

export type OwnerProposalDecisionKind =
  "approve" | "edit_and_approve" | "reject" | "merge";

/** Owner-supplied replacement candidate for an edit-and-approve decision. */
export interface OwnerProposalEdit {
  canonicalText: string;
  title?: string;
  type?: MemoryType;
  scope?: { kind: ScopeKind; id?: string; label?: string };
  sensitivity?: Sensitivity;
  tags?: string[];
}

export interface OwnerProposalDecisionRequest {
  proposalId: string;
  decision: OwnerProposalDecisionKind;
  decisionNote?: string;
  editedCandidate?: OwnerProposalEdit;
}

/** Bounded canonical effect of an applied (non-rejected) decision. */
export interface OwnerProposalDecisionApplied {
  memoryId?: string;
  version?: number;
  contentHash?: string;
  deleted?: boolean;
  duplicateIds: string[];
}

export interface OwnerProposalDecisionResult {
  kind: "owner_proposal_decision";
  schema: "memori-owner-proposal-decision/1";
  vaultId: string;
  vaultRevision: string;
  proposalId: string;
  operation: MemoryProposalV1["operation"];
  proposalStatus: MemoryProposalV1["status"];
  decision: OwnerProposalDecisionKind;
  decidedAt: string;
  replay: boolean;
  applied: OwnerProposalDecisionApplied;
}

export type AccessResult =
  SearchResult | ContextPreviewResult | HandoffResult | ProposalResult;

/** Public requests never carry identity, policy, credentials, or authority time. */
export interface SearchRequest {
  query?: string;
  purpose?: string;
  projectId?: string;
  maxItems?: number;
  tokenBudget?: number;
}

export interface ContextPreviewRequest {
  purpose?: string;
  query?: string;
  projectId?: string;
  tokenBudget?: number;
  includeActiveHandoff?: boolean;
}

export interface HandoffRequest {
  handoffId?: string;
  projectId?: string;
}

export type ProposalOperation = MemoryProposalV1["operation"];

export interface ProposeRequest {
  operation?: ProposalOperation;
  targetMemoryId?: string;
  canonicalText: string;
  title?: string;
  type?: MemoryType;
  scope?: { kind: ScopeKind; id?: string; label?: string };
  sensitivity?: Sensitivity;
  rationale?: string;
  confidence?: number;
  sourceExcerpt?: string;
  sessionId?: string;
}

// Owner-only portable file wire contract. Filesystem roots are daemon startup
// configuration; requests carry one safe leaf only and never carry identity,
// credentials, authority time, or a local path.
export interface PortableFileRequest {
  filename: string;
}

export interface PortableCommitRequest extends PortableFileRequest {
  planHash: string;
  sourceHash: string;
  destinationHash: string;
  secretReviewApproved: true;
}

export type PortableActionSummary =
  | {
      kind: "add";
      id: string;
      postHash: string;
      postVersion: number;
    }
  | {
      kind: "update";
      id: string;
      preHash: string;
      postHash: string;
      preVersion: number;
      postVersion: number;
    }
  | {
      kind: "delete";
      id: string;
      preHash: string;
      preVersion: number;
    }
  | {
      kind: "tombstone_add";
      id: string;
      targetId: string;
      postHash: string;
    };

/** Content-free owner review metadata. The canonical bundle never crosses HTTP. */
export interface PortablePlanSummary {
  schema: "memori-portable-plan/1";
  operation: "export" | "import";
  vaultId: string;
  preparedAt: string;
  sourceHash: string;
  destinationHash: string;
  actionDigest: string;
  outputHash: string;
  counts: {
    records: number;
    tombstones: number;
    actions: number;
    conflicts: number;
  };
  actions: PortableActionSummary[];
  conflicts: string[];
  committable: boolean;
  secretReviewRequired: true;
  planHash: string;
  reviewContentIncluded: false;
}

export interface PortableExportResult {
  outputHash: string;
  recordCount: number;
  tombstoneCount: number;
}

export interface PortableImportResult {
  transactionId: string;
  actionsApplied: number;
  recordsAdded: number;
  recordsUpdated: number;
  recordsDeleted: number;
  tombstonesAdded: number;
  indexRevision: number;
  cleanupPending: boolean;
}

export interface PortableRecoveryResult {
  recovered: boolean;
  transactionId?: string;
  committed: boolean;
  cleanupPending: boolean;
}

export type PortableOutcomeStatusValue =
  "unknown" | "pending" | "committed" | "cleanup_pending";

export type PortableStatusRequest =
  | { operation: "import"; planHash: string }
  | {
      operation: "export";
      filename: string;
      planHash: string;
      outputHash: string;
    };

export interface PortableOutcomeStatus {
  status: PortableOutcomeStatusValue;
}

// Owner-only deterministic backup and absent-destination restore wire contract.
// Requests carry bounded leaf names and authority hashes only; local directories
// remain daemon configuration and canonical content never crosses this surface.
export interface BackupFileRequest {
  filename: string;
}

export interface BackupPublicationResult {
  filename: string;
  vaultId: string;
  sourceRevision: number;
  byteLength: number;
  fileHash: string;
}

export type BackupStatusResult =
  | { status: "unknown" }
  | { status: "published"; publication: BackupPublicationResult };

export interface IsolatedRestorePreviewRequest extends BackupFileRequest {
  destinationName: string;
}

export interface IsolatedRestorePlanSummary {
  schema: "memori-backup-restore-plan/1";
  operation: "restore";
  vaultId: string;
  sourceRevision: number;
  backupByteLength: number;
  backupHash: string;
  destinationHash: string;
  planHash: string;
  counts: {
    records: number;
    policies: number;
    tombstones: number;
  };
  encryption: "plaintext";
  contentIncluded: false;
  overwrite: false;
  committable: true;
}

export interface IsolatedRestoreCommitRequest extends IsolatedRestorePreviewRequest {
  planHash: string;
  backupHash: string;
  destinationHash: string;
  plaintextReviewApproved: true;
}

export interface IsolatedRestoreOutcomeRequest {
  destinationName: string;
  planHash: string;
  backupHash: string;
}

export interface IsolatedRestoreResultMetadata {
  vaultId: string;
  sourceRevision: number;
  backupByteLength: number;
  backupHash: string;
  recordCount: number;
  policyCount: number;
  tombstoneCount: number;
}

export type IsolatedRestoreOutcomeResult =
  | { status: "unknown" | "pending" | "unavailable" }
  | {
      status: "committed" | "cleanup_pending";
      result: IsolatedRestoreResultMetadata;
    };

// ---- Owner assistant profile contract (P0-POLICY-UI-A) -------------------
// Owner-only Assistant Profile surfaces. Requests never carry identity,
// credentials, authority time, caller/role overrides, or filesystem paths.
// Profile summaries are bounded and content-free; the detail projection is the
// explicit owner disclosure of the full validated policy configuration. The
// generated-config result is the only surface that may name the managed
// credential file, and no surface ever carries a raw credential.

export type OwnerAssistantMutationOperation =
  | "create"
  | "update"
  | "enable"
  | "disable"
  | "set_expiry"
  | "rotate_credential";

export type OwnerAssistantMutationStatusValue =
  "pending" | "committed" | "rejected" | "conflict" | "outcome_unknown";

/** Bounded, content-free owner profile row. No credential or path material. */
export interface OwnerAssistantProfileSummary {
  assistantId: string;
  displayName: string;
  enabled: boolean;
  /** Daemon-derived: the policy has an expiresAt in the daemon's past. */
  expired: boolean;
  policyId: string;
  policyVersion: number;
  sensitivityCeiling: Sensitivity;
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

/** Exact bounded owner-only assistant profile list result. */
export interface OwnerAssistantProfileListResult {
  kind: "owner_assistant_profiles";
  schema: "memori-owner-assistants/1";
  vaultId: string;
  vaultRevision: string;
  total: number;
  truncated: boolean;
  contentIncluded: false;
  profiles: OwnerAssistantProfileSummary[];
}

/**
 * Full validated policy configuration for the owner editor. The canonical
 * AssistantPolicyV1 carries no secret or filesystem-path material by
 * construction, so the detail projection is the complete policy plus
 * daemon-derived availability facts.
 */
export interface OwnerAssistantProfileDetailResult {
  kind: "owner_assistant_profile_detail";
  schema: "memori-owner-assistant-detail/1";
  vaultId: string;
  vaultRevision: string;
  assistantId: string;
  policy: AssistantPolicyV1;
  expired: boolean;
  credentialPresent: boolean;
  configurationAvailable: boolean;
  contentIncluded: true;
}

/**
 * Owner-browser profile creation. Omitted fields fall back to conservative
 * deny-all defaults (disabled, no scopes, no types, no purposes, lowest
 * sensitivity ceiling, tight budget, preview required); they never inherit the
 * broad CLI provisioning defaults.
 */
export interface OwnerAssistantProfileCreateRequest {
  mutationId: string;
  assistantId: string;
  displayName: string;
  enabled?: boolean;
  sensitivityCeiling?: Sensitivity;
  allowedScopes?: AssistPolicyScope[];
  /** Convenience allow-list expanded into project-scope allow entries. */
  allowedProjectIds?: string[];
  defaultProjectId?: string;
  allowedMemoryTypes?: MemoryType[];
  allowedPurposes?: string[];
  tokenBudget?: number;
  maxItems?: number;
  requirePreview?: boolean;
  expiresAt?: string;
}

/** Owner update patch; omitted keys are unchanged. `null` clears optionals. */
export interface OwnerAssistantProfileUpdatePatch {
  displayName?: string;
  enabled?: boolean;
  sensitivityCeiling?: Sensitivity;
  allowedScopes?: AssistPolicyScope[];
  allowedProjectIds?: string[];
  defaultProjectId?: string | null;
  allowedMemoryTypes?: MemoryType[];
  allowedPurposes?: string[];
  tokenBudget?: number;
  maxItems?: number;
  requirePreview?: boolean;
  expiresAt?: string | null;
}

export interface OwnerAssistantUpdateMutation {
  operation: "update";
  mutationId: string;
  expectedPolicyVersion: number;
  patch: OwnerAssistantProfileUpdatePatch;
}

export interface OwnerAssistantEnableMutation {
  operation: "enable";
  mutationId: string;
  expectedPolicyVersion: number;
}

export interface OwnerAssistantDisableMutation {
  operation: "disable";
  mutationId: string;
  expectedPolicyVersion: number;
}

export interface OwnerAssistantSetExpiryMutation {
  operation: "set_expiry";
  mutationId: string;
  expectedPolicyVersion: number;
  /** Canonical daemon-time ISO instant; `null` clears the expiry. */
  expiresAt: string | null;
}

export interface OwnerAssistantRotateCredentialMutation {
  operation: "rotate_credential";
  mutationId: string;
  expectedPolicyVersion: number;
}

export type OwnerAssistantProfileMutationRequest =
  | OwnerAssistantUpdateMutation
  | OwnerAssistantEnableMutation
  | OwnerAssistantDisableMutation
  | OwnerAssistantSetExpiryMutation
  | OwnerAssistantRotateCredentialMutation;

/** Definitive owner mutation outcome. Never carries credential material. */
export interface OwnerAssistantProfileMutationResult {
  kind: "owner_assistant_mutation";
  schema: "memori-owner-assistant-mutation/1";
  vaultId: string;
  vaultRevision: string;
  mutationId: string;
  assistantId: string;
  operation: OwnerAssistantMutationOperation;
  status: OwnerAssistantMutationStatusValue;
  /** Policy version after the operation; rotations do not change it. */
  policyVersion?: number;
  replay: boolean;
  appliedAt: string;
  credentialRotated?: boolean;
  /** Effective expiry after set_expiry; omitted when cleared. */
  expiresAt?: string;
}

/** Durable status projection; queryable after restart. */
export interface OwnerAssistantProfileMutationStatusResult {
  kind: "owner_assistant_mutation_status";
  schema: "memori-owner-assistant-mutation-status/1";
  vaultId: string;
  vaultRevision: string;
  mutationId: string;
  assistantId: string;
  operation: OwnerAssistantMutationOperation;
  status: OwnerAssistantMutationStatusValue;
  policyVersion?: number;
  appliedAt?: string;
  credentialRotated?: boolean;
  expiresAt?: string;
}

/** One stdio MCP server descriptor as accepted by MCP clients. */
export interface AssistantStdioDescriptor {
  command: string;
  args: string[];
  env: {
    MEMORI_ASSISTANT_ID: string;
    MEMORI_DAEMON_URL: string;
    MEMORI_TOKEN_FILE: string;
  };
}

/**
 * Explicit owner disclosure of generated connection configuration. This is the
 * only owner surface that names the managed credential file, and it never
 * carries the credential itself. Configuration availability is not connection
 * success; the connection test classifies that separately.
 */
export interface OwnerAssistantConfigResult {
  kind: "owner_assistant_config";
  schema: "memori-owner-assistant-config/1";
  assistantId: string;
  tokenFile: string;
  generic: AssistantStdioDescriptor;
  qwen: { mcpServers: { memori: AssistantStdioDescriptor } };
}

export type OwnerAssistantConnectionClassification =
  | "success"
  | "daemon_unreachable"
  | "credential_invalid"
  | "identity_mismatch"
  | "disabled"
  | "expired"
  | "mcp_start_failed"
  | "protocol_failed"
  | "timeout";

/** Content-free real official-MCP connection test evidence. */
export interface OwnerAssistantConnectionTestResult {
  kind: "owner_assistant_connection_test";
  schema: "memori-owner-assistant-connection-test/1";
  assistantId: string;
  classification: OwnerAssistantConnectionClassification;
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

/**
 * Owner knowledge-simulation request. The assistant identity comes from the
 * route; the body mirrors the assistant context-preview contract exactly so
 * simulation and real retrieval share one deterministic composition.
 */
export interface OwnerAssistantKnowledgeSimulationRequest {
  query?: string;
  purpose?: string;
  projectId?: string;
  tokenBudget?: number;
  includeActiveHandoff?: boolean;
}

/** Content-free selected-memory metadata for the owner simulator. */
export interface OwnerAssistantKnowledgeSimulationItem {
  memoryId: string;
  version: number;
  title: string;
  type: MemoryType;
  sensitivity: Sensitivity;
}

/** Bounded owner-readable projection of what one assistant would receive. */
export interface OwnerAssistantKnowledgeSimulationResult {
  kind: "owner_assistant_knowledge_simulation";
  schema: "memori-owner-assistant-knowledge-simulation/1";
  assistantId: string;
  policyId: string;
  policyVersion: number;
  effectiveQuery?: string;
  effectivePurpose?: string;
  effectiveProjectId?: string;
  selected: OwnerAssistantKnowledgeSimulationItem[];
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

/** Owner-only exact composition request for one persisted assistant profile. */
export interface OwnerAssistantContextPreviewRequest {
  query?: string;
  purpose?: string;
  projectId?: string;
  tokenBudget?: number;
  includeActiveHandoff?: boolean;
}

/** Exact owner-readable Passport composed with the selected assistant policy. */
export interface OwnerAssistantContextPreviewResult {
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
  passport: PassportPreview;
  contentIncluded: true;
}
