// ---- Enumerations as string-literal unions (node type-strip friendly) ----
export type MemoryType =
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

export type MemoryStatus =
  "proposed" | "active" | "disputed" | "superseded" | "expired" | "deleted";

export type Sensitivity =
  "normal" | "personal" | "private" | "highly_sensitive";

export type VerificationState =
  "user_confirmed" | "assistant_proposed" | "imported" | "inferred";

export type ScopeKind =
  "global" | "workspace" | "project" | "person" | "organization" | "topic";

export type MemoryScope =
  | { kind: "global"; id?: never; label?: string }
  | {
      kind: Exclude<ScopeKind, "global">;
      id: string;
      label?: string;
    };

export const SENSITIVITY_RANK: Record<Sensitivity, number> = {
  normal: 0,
  personal: 1,
  private: 2,
  highly_sensitive: 3,
};

// ---- Canonical persistence DTOs ----
export interface ProvenanceEntry {
  sourceType: "manual" | "assistant" | "import" | "file" | "migration";
  assistantId?: string;
  sessionId?: string;
  conversationId?: string;
  sourcePath?: string;
  sourceExcerpt?: string;
  sourceHash?: string;
  observedAt: string; // ISO-8601
}

export interface MemoryRecordV1 {
  schemaVersion: 1;
  id: string; // bounded opaque safe identifier; UUID shape is not required
  vaultId: string;
  title: string;
  canonicalText: string;
  type: MemoryType;
  status: MemoryStatus;
  scope: MemoryScope;
  tags: string[];
  sensitivity: Sensitivity;
  sensitivityReasons: string[];
  importance: number; // 0..1
  confidence: number; // 0..1, never asserted as certainty
  verification: VerificationState;
  provenance: ProvenanceEntry[];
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
  contentHash: string; // SHA-256 of the complete persisted DTO except this field
  version: number;
  createdAt: string;
  updatedAt: string;
  createdBy: "user" | "assistant_proposal" | "import" | "migration";
}

export interface SecretRef {
  id: string;
  label: string;
  category: string;
  provider?: string;
  locationHint?: string;
  sensitivity: "highly_sensitive";
  valuePresent: false;
}

export interface MemoryProposalV1 {
  schemaVersion: 1;
  id: string;
  operation: "create" | "update" | "supersede" | "expire" | "delete_request";
  targetMemoryId?: string;
  candidate: {
    canonicalText: string;
    title?: string;
    type?: MemoryType;
    scope?: { kind: ScopeKind; id?: string; label?: string };
    sensitivity?: Sensitivity;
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
  status:
    "pending" | "approved" | "edited_and_approved" | "rejected" | "merged";
  decidedAt?: string;
  decisionNote?: string;
}

export interface AssistPolicyScope {
  kind: ScopeKind;
  id?: string;
}

export interface AssistantPolicyV1 {
  schemaVersion: 1;
  policyId: string;
  version: number;
  assistantId: string; // immutable internal id
  displayName: string;
  enabled: boolean;
  defaultDecision: "deny";
  allowedScopes: AssistPolicyScope[];
  deniedScopes: AssistPolicyScope[];
  allowedMemoryTypes: MemoryType[];
  deniedMemoryTypes: MemoryType[];
  sensitivityCeiling: Sensitivity;
  allowedPurposes: string[];
  deniedPurposes: string[];
  defaultProjectId?: string;
  maxItems: number;
  tokenBudget: number;
  requirePreview: boolean;
  writeMode: "propose-only";
  expiresAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AccessReceiptV1 {
  schemaVersion: 1;
  id: string;
  timestamp: string;
  assistantId: string;
  operation: "search" | "preview" | "deliver" | "read_handoff";
  declaredPurpose: string;
  projectId?: string;
  queryHash?: string;
  policyId: string;
  policyVersion: number;
  vaultRevision: string;
  returnedMemoryIds: string[];
  returnedVersions: number[];
  redactedMemoryIds: string[]; // owner-visible only, never returned to assistant
  omittedReasonCounts: Record<string, number>;
  payloadHash: string;
  estimatedTokens: number;
  durationMs: number;
  outcome?: "useful" | "not_useful" | "incorrect" | "unknown";
}

export interface OpenTask {
  text: string;
  status: "todo" | "doing" | "blocked";
  owner?: string;
}

export interface HandoffCapsuleV1 {
  schemaVersion: 1;
  id: string;
  version: number;
  projectId: string;
  title: string;
  sourceAssistantId?: string;
  targetAssistantId?: string;
  goal: string;
  currentState: string;
  completed: string[];
  decisions: Array<{
    decision: string;
    rationale?: string;
    memoryIds: string[];
  }>;
  openTasks: OpenTask[];
  blockers: string[];
  constraints: string[];
  failedApproaches: string[];
  relevantFiles: Array<{ path: string; note?: string; contentIncluded: false }>;
  nextRecommendedAction: string;
  memoryIds: string[];
  tokenBudget: number;
  status: "draft" | "approved" | "consumed" | "superseded" | "expired";
  expiresAt?: string;
  contentHash: string;
  createdAt: string;
  updatedAt: string;
}

export interface VaultManifest {
  schemaVersion: 1;
  vaultId: string;
  createdAt: string;
  updatedAt: string;
  lastCleanShutdown?: string;
  indexRevision: number;
  capabilities: string[];
}

export type PolicyReason =
  | "allowed"
  | "invalid_policy"
  | "invalid_record"
  | "assistant_disabled"
  | "policy_expired"
  | "scope_denied"
  | "type_denied"
  | "sensitivity_denied"
  | "purpose_denied"
  | "record_inactive"
  | "record_expired"
  | "record_override_denied";

export interface PolicyDecision {
  allowed: boolean;
  reason: PolicyReason;
  policyId: string;
  policyVersion: number;
}

export interface ScoreComponents {
  lexical_relevance: number;
  scope_match: number;
  purpose_match: number;
  importance: number;
  verification_strength: number;
  freshness: number;
  correction_or_boundary_boost: number;
  stale_penalty: number;
  dispute_penalty: number;
  conflict_penalty: number;
  total: number;
}

export interface RelevanceResult {
  memory: MemoryRecordV1;
  score: number;
  components: ScoreComponents;
  reason: string;
}

export type ContextMode = "markdown" | "json";
