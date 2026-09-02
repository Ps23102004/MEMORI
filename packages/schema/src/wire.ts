import type {
  AccessReceiptV1,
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
