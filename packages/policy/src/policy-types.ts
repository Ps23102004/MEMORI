// Policy engine public surface. AssistantPolicyV1 / PolicyDecision /
// PolicyReason / MemoryRecordV1 / ScopeKind / SENSITIVITY_RANK come from the
// schema package; AccessRequest is defined here because it is request-scoped.

export type {
  AssistantPolicyV1,
  MemoryRecordV1,
  PolicyDecision,
  PolicyReason,
  ScopeKind,
} from "@memori/schema";
export {
  SENSITIVITY_RANK,
  validateAssistantPolicy,
  validateMemoryRecord,
  verifyMemoryRecordHash,
} from "@memori/schema";

export interface AccessRequest {
  // Identity is supplied by the calling adapter/daemon, NOT by tool input.
  assistantId: string;
  purpose?: string;
  projectId?: string;
}
