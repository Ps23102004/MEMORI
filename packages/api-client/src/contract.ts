// Typed local daemon API contract (spec §18 / §19). Wire request, result, and
// assistant-safe receipt types are canonical in @memori/schema and re-exported
// here for adapters. Identity and authority time never come from request bodies.

import type {
  AccessReceiptV1,
  BackupFileRequest,
  BackupPublicationResult,
  BackupStatusResult,
  ContextPreviewRequest,
  ContextPreviewResult,
  HandoffRequest,
  HandoffResult,
  IsolatedRestoreCommitRequest,
  IsolatedRestoreOutcomeRequest,
  IsolatedRestoreOutcomeResult,
  IsolatedRestorePlanSummary,
  IsolatedRestorePreviewRequest,
  OwnerProposalDecisionKind,
  OwnerProposalDecisionRequest,
  OwnerProposalDecisionResult,
  OwnerProposalDetailResult,
  OwnerProposalListResult,
  OwnerMemorySearchRequest,
  OwnerMemoryListResult,
  OwnerMemoryDetailResult,
  OwnerMemoryCreateRequest,
  OwnerMemoryMutationRequest,
  OwnerMemoryMutationResult,
  OwnerMemoryMutationStatusResult,
  OwnerMemoryHistoryRequest,
  OwnerMemoryHistoryResult,
  OwnerMemoryHistorySummary,
  OwnerMemoryMutationOperation,
  OwnerMemoryMutationStatusValue,
  OwnerAssistantProfileListResult,
  OwnerAssistantProfileDetailResult,
  OwnerAssistantProfileCreateRequest,
  OwnerAssistantProfileMutationRequest,
  OwnerAssistantProfileMutationResult,
  OwnerAssistantProfileMutationStatusResult,
  OwnerAssistantConfigResult,
  OwnerAssistantConnectionTestResult,
  OwnerAssistantKnowledgeSimulationRequest,
  OwnerAssistantKnowledgeSimulationResult,
  OwnerAssistantContextPreviewRequest,
  OwnerAssistantContextPreviewResult,
  OwnerActivityFilters,
  OwnerActivityV2Kind,
  OwnerActivityV1Filters,
  OwnerOperationalActivityFilters,
  OwnerActivityDetailKind,
  OwnerOperationalActivityDetailKind,
  OwnerActivityListResult,
  OwnerActivityDetailResult,
  OwnerOperationalActivityListResult,
  OwnerOperationalActivityDetailResult,
  ProposalResult,
  ProposeRequest,
  PortableCommitRequest,
  PortableExportResult,
  PortableFileRequest,
  PortableImportResult,
  PortableOutcomeStatus,
  PortablePlanSummary,
  PortableRecoveryResult,
  PortableStatusRequest,
  SearchRequest,
  SearchResult,
} from "@memori/schema";

export type {
  AccessReceiptSummary,
  AccessResult,
  BackupFileRequest,
  OwnerMemorySearchRequest,
  OwnerMemoryListResult,
  OwnerMemoryDetailResult,
  OwnerMemorySummary,
  BackupPublicationResult,
  BackupStatusResult,
  ContextPreviewRequest,
  ContextPreviewResult,
  HandoffRequest,
  HandoffResult,
  IsolatedRestoreCommitRequest,
  IsolatedRestoreOutcomeRequest,
  IsolatedRestoreOutcomeResult,
  IsolatedRestorePlanSummary,
  IsolatedRestorePreviewRequest,
  IsolatedRestoreResultMetadata,
  OwnerProposalDecisionApplied,
  OwnerProposalDecisionKind,
  OwnerProposalDecisionRequest,
  OwnerProposalDecisionResult,
  OwnerProposalDetailResult,
  OwnerProposalListResult,
  PassportPreview,
  ProposalOperation,
  ProposalResult,
  ProposeRequest,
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
  SearchRequest,
  SearchResult,
  OwnerMemoryCreateRequest,
  OwnerMemoryMutationRequest,
  OwnerMemoryMutationResult,
  OwnerMemoryMutationStatusResult,
  OwnerMemoryHistoryRequest,
  OwnerMemoryHistoryResult,
  OwnerMemoryHistorySummary,
  OwnerMemoryMutationOperation,
  OwnerMemoryMutationStatusValue,
  OwnerAssistantProfileSummary,
  OwnerAssistantProfileListResult,
  OwnerAssistantProfileDetailResult,
  OwnerAssistantProfileCreateRequest,
  OwnerAssistantProfileMutationRequest,
  OwnerAssistantProfileMutationResult,
  OwnerAssistantProfileMutationStatusResult,
  OwnerAssistantMutationOperation,
  OwnerAssistantMutationStatusValue,
  AssistantStdioDescriptor,
  OwnerAssistantConfigResult,
  OwnerAssistantConnectionClassification,
  OwnerAssistantConnectionTestResult,
  OwnerAssistantKnowledgeSimulationRequest,
  OwnerAssistantKnowledgeSimulationResult,
  OwnerAssistantContextPreviewRequest,
  OwnerAssistantContextPreviewResult,
  OwnerActivityFilters,
  OwnerActivityV2Kind,
  OwnerActivityV1Filters,
  OwnerOperationalActivityFilters,
  OwnerActivityDetailKind,
  OwnerOperationalActivityDetailKind,
  OwnerActivityListResult,
  OwnerActivityDetailResult,
  OwnerOperationalActivityListResult,
  OwnerOperationalActivityDetailResult,
} from "@memori/schema";

export interface Health {
  ok: boolean;
  provider: string;
  vaultState: "available" | "unavailable";
  version: string;
  loopback: true;
}

export interface MemoryClusterAggregate {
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
  importance: {
    min: number;
    max: number;
    avg: number;
  };
}

export interface OwnerMemoryMapResult {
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
  clusters: Record<string, MemoryClusterAggregate>;
}

export interface OwnerMemoryRerankRequest {
  query: string;
  candidateIds?: string[];
  model?: "gemma4:e4b-mlx" | "gemma4:e2b-mlx";
}

export interface OwnerMemoryRerankItem {
  id: string;
  score: number;
  deterministicScore: number;
  relevance?: number;
  rationaleCode?: string;
}

export interface OwnerMemoryRerankResult {
  kind: "owner_memory_rerank";
  schema: "memori-owner-memory-rerank/1";
  vaultId: string;
  vaultRevision: string;
  query: string;
  items: OwnerMemoryRerankItem[];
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

export interface OwnerRerankDiagnostic {
  reranked: boolean;
  provider: string;
  model?: string;
  candidateCount?: number;
  fallbackReason?: string;
  durationMs?: number;
}

export interface DaemonStatus {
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

export interface VerifyReport {
  ok: boolean;
  floors: {
    sensitive_leak: number;
    tombstoned_retrieval: number;
    token_budget_violations: number;
    path_traversal_accepted: number;
  };
  notes: string[];
}

/** Per-call cancellation/timeout controls; never serialized onto the wire. */
export interface RequestOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

/**
 * The client the mcp/web layers use. Loopback-only by construction. Method names
 * follow the brief: health / search / contextPreview / proposeMemory / readHandoff
 * plus owner-only surfaces. Owner credential creation returns the 0600 token
 * *path* only, never the raw secret (the owner reads the file, the config never
 * embeds it).
 */
export interface DaemonClient {
  base: string;
  loopback: boolean;
  health(options?: RequestOptions): Promise<Health>;
  search(req: SearchRequest, options?: RequestOptions): Promise<SearchResult>;
  contextPreview(
    req: ContextPreviewRequest,
    options?: RequestOptions,
  ): Promise<ContextPreviewResult>;
  proposeMemory(
    req: ProposeRequest,
    options?: RequestOptions,
  ): Promise<ProposalResult>;
  readHandoff(
    req: HandoffRequest,
    options?: RequestOptions,
  ): Promise<HandoffResult>;
  ownerStatus(options?: RequestOptions): Promise<DaemonStatus>;
  ownerVerify(options?: RequestOptions): Promise<VerifyReport>;
  ownerRebuild(
    options?: RequestOptions,
  ): Promise<{ indexRevision: number; entries: number }>;
  ownerReceipts(options?: RequestOptions): Promise<AccessReceiptV1[]>;
  ownerActivityList?(): Promise<OwnerActivityListResult>;
  ownerActivityList?(
    filters?: OwnerActivityV1Filters,
    options?: RequestOptions,
  ): Promise<OwnerActivityListResult>;
  ownerActivityList?(
    filters: OwnerOperationalActivityFilters,
    options?: RequestOptions,
  ): Promise<OwnerOperationalActivityListResult>;
  ownerActivityList?(
    filters: OwnerActivityFilters,
    options?: RequestOptions,
  ): Promise<OwnerActivityListResult | OwnerOperationalActivityListResult>;
  ownerActivityList?(
    filters: OwnerActivityFilters | undefined,
    options?: RequestOptions,
  ): Promise<OwnerActivityListResult | OwnerOperationalActivityListResult>;
  ownerActivityDetail?(
    kind: OwnerActivityDetailKind,
    id: string,
    options?: RequestOptions,
  ): Promise<OwnerActivityDetailResult>;
  ownerActivityDetail?(
    kind: OwnerOperationalActivityDetailKind,
    id: string,
    options?: RequestOptions,
  ): Promise<OwnerOperationalActivityDetailResult>;
  ownerActivityDetail?(
    kind: OwnerActivityV2Kind,
    id: string,
    options?: RequestOptions,
  ): Promise<OwnerActivityDetailResult | OwnerOperationalActivityDetailResult>;
  ownerAssistantProfiles(
    options?: RequestOptions,
  ): Promise<OwnerAssistantProfileListResult>;
  ownerAssistantProfile(
    assistantId: string,
    options?: RequestOptions,
  ): Promise<OwnerAssistantProfileDetailResult>;
  ownerCreateAssistantProfile(
    request: OwnerAssistantProfileCreateRequest,
    options?: RequestOptions,
  ): Promise<OwnerAssistantProfileMutationResult>;
  ownerMutateAssistantProfile(
    assistantId: string,
    mutation: OwnerAssistantProfileMutationRequest,
    options?: RequestOptions,
  ): Promise<OwnerAssistantProfileMutationResult>;
  ownerAssistantMutationStatus(
    mutationId: string,
    options?: RequestOptions,
  ): Promise<OwnerAssistantProfileMutationStatusResult>;
  ownerAssistantConfig(
    assistantId: string,
    options?: RequestOptions,
  ): Promise<OwnerAssistantConfigResult>;
  ownerTestAssistantConnection(
    assistantId: string,
    options?: RequestOptions,
  ): Promise<OwnerAssistantConnectionTestResult>;
  ownerSimulateAssistantKnowledge(
    assistantId: string,
    request: OwnerAssistantKnowledgeSimulationRequest,
    options?: RequestOptions,
  ): Promise<OwnerAssistantKnowledgeSimulationResult>;
  ownerCreateBackup(
    input: BackupFileRequest,
    options?: RequestOptions,
  ): Promise<BackupPublicationResult>;
  ownerBackupStatus(
    input: BackupFileRequest,
    options?: RequestOptions,
  ): Promise<BackupStatusResult>;
  ownerPreviewIsolatedRestore(
    input: IsolatedRestorePreviewRequest,
    options?: RequestOptions,
  ): Promise<IsolatedRestorePlanSummary>;
  ownerCommitIsolatedRestore(
    input: IsolatedRestoreCommitRequest,
    options?: RequestOptions,
  ): Promise<IsolatedRestoreOutcomeResult>;
  ownerRecoverIsolatedRestore(
    input: IsolatedRestoreOutcomeRequest,
    options?: RequestOptions,
  ): Promise<IsolatedRestoreOutcomeResult>;
  ownerIsolatedRestoreStatus(
    input: IsolatedRestoreOutcomeRequest,
    options?: RequestOptions,
  ): Promise<IsolatedRestoreOutcomeResult>;
  ownerPreviewPortableExport(
    input: PortableFileRequest,
    options?: RequestOptions,
  ): Promise<PortablePlanSummary>;
  ownerCommitPortableExport(
    input: PortableCommitRequest,
    options?: RequestOptions,
  ): Promise<PortableExportResult>;
  ownerPreviewPortableImport(
    input: PortableFileRequest,
    options?: RequestOptions,
  ): Promise<PortablePlanSummary>;
  ownerCommitPortableImport(
    input: PortableCommitRequest,
    options?: RequestOptions,
  ): Promise<PortableImportResult>;
  ownerRecoverPortableTransactions(
    options?: RequestOptions,
  ): Promise<PortableRecoveryResult>;
  ownerPortableStatus(
    input: PortableStatusRequest,
    options?: RequestOptions,
  ): Promise<PortableOutcomeStatus>;
  ownerMemoryLibraryList(
    request?: OwnerMemorySearchRequest,
    options?: RequestOptions,
  ): Promise<OwnerMemoryListResult>;
  ownerMemoryLibraryDetail(
    memoryId: string,
    options?: RequestOptions,
  ): Promise<OwnerMemoryDetailResult>;
  ownerCreateMemory(
    request: OwnerMemoryCreateRequest,
    options?: RequestOptions,
  ): Promise<OwnerMemoryMutationResult>;
  ownerMutateMemory(
    memoryId: string,
    mutation: OwnerMemoryMutationRequest,
    options?: RequestOptions,
  ): Promise<OwnerMemoryMutationResult>;
  ownerMemoryHistory(
    memoryId: string,
    request?: OwnerMemoryHistoryRequest,
    options?: RequestOptions,
  ): Promise<OwnerMemoryHistoryResult>;
  ownerMemoryMutationStatus(
    mutationId: string,
    options?: RequestOptions,
  ): Promise<OwnerMemoryMutationStatusResult>;
  ownerMemoryMap(options?: RequestOptions): Promise<OwnerMemoryMapResult>;
  ownerMemoryRerank?(
    request: OwnerMemoryRerankRequest,
    options?: RequestOptions,
  ): Promise<OwnerMemoryRerankResult>;
}

/**
 * Owner Review Inbox extension, including the proposal decision lifecycle.
 * Decisions are the only inbox mutations; each maps to one exact owner route.
 */
export interface OwnerReviewDaemonClient extends DaemonClient {
  ownerProposalList(options?: RequestOptions): Promise<OwnerProposalListResult>;
  ownerProposalDetail(
    proposalId: string,
    options?: RequestOptions,
  ): Promise<OwnerProposalDetailResult>;
  ownerDecideProposal(
    request: OwnerProposalDecisionRequest,
    options?: RequestOptions,
  ): Promise<OwnerProposalDecisionResult>;
}
