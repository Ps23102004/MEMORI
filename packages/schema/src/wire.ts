import type {
  AccessReceiptV1,
  HandoffCapsuleV1,
  MemoryProposalV1,
  MemoryType,
  ScopeKind,
  Sensitivity,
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
