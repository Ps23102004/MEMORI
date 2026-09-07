// The canonical wire contract lives in @memori/schema. This daemon module only
// owns server-local response helpers and admin/health shapes.
import type { AccessReceiptSummary, AccessReceiptV1 } from "@memori/schema";

export type {
  AccessReceiptSummary,
  AccessResult,
  ContextPreviewRequest,
  ContextPreviewResult,
  HandoffRequest,
  HandoffResult,
  PassportPreview,
  ProposalOperation,
  ProposalResult,
  ProposeRequest,
  SearchRequest,
  SearchResult,
} from "@memori/schema";

export type AccessOp = AccessReceiptV1["operation"];

/** Select only assistant-safe fields; denial evidence remains owner-only. */
export function toSummary(r: AccessReceiptV1): AccessReceiptSummary {
  return {
    id: r.id,
    assistantId: r.assistantId,
    operation: r.operation,
    policyId: r.policyId,
    policyVersion: r.policyVersion,
    vaultRevision: r.vaultRevision,
    returnedMemoryIds: r.returnedMemoryIds,
    payloadHash: r.payloadHash,
    estimatedTokens: r.estimatedTokens,
    durationMs: r.durationMs,
  };
}

/** Owner-side admin/health wire types (mirror of @memori/api-client/contract.ts). */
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

export interface Health {
  ok: boolean;
  provider: string;
  vaultState: "available" | "unavailable";
  version: string;
  loopback: true;
}

/**
 * Credential-free local inference discovery. This deliberately excludes vault
 * identity, counts, configuration, prompts, and model-generation output.
 */
export interface LocalBrain {
  ok: boolean;
  provider: string;
  /** The daemon default after checking the installed, allowlisted tags. */
  activeModel: string | null;
  models: Array<{
    id: string;
    tag: string;
    kind: "generation";
  }>;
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

export interface OwnerRerankDiagnostic {
  reranked: boolean;
  provider: string;
  model?: string;
  candidateCount?: number;
  fallbackReason?: string;
  durationMs?: number;
}
