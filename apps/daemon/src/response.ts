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
