import type { HandoffCapsuleV1 } from "./types.ts";

export const MAX_OWNER_HANDOFF_PAYLOAD_BYTES = 512 * 1024;
export const OWNER_HANDOFF_MUTATION_SCHEMA =
  "memori-owner-handoff-mutation/1" as const;
export const OWNER_HANDOFF_MUTATION_STATUS_SCHEMA =
  "memori-owner-handoff-mutation-status/1" as const;

export type OwnerHandoffOperation = "create" | "revise" | "approve";

export type OwnerHandoffDraft = Omit<
  HandoffCapsuleV1,
  | "schemaVersion"
  | "id"
  | "version"
  | "status"
  | "contentHash"
  | "createdAt"
  | "updatedAt"
>;

export interface OwnerHandoffCreateRequest {
  mutationId: string;
  draft: OwnerHandoffDraft;
}

export interface OwnerHandoffReviseRequest {
  mutationId: string;
  operation: "revise";
  expectedVersion: number;
  expectedContentHash: string;
  draft: OwnerHandoffDraft;
}

export interface OwnerHandoffApproveRequest {
  mutationId: string;
  operation: "approve";
  expectedVersion: number;
  expectedContentHash: string;
}

export type OwnerHandoffMutateRequest =
  OwnerHandoffReviseRequest | OwnerHandoffApproveRequest;

export interface OwnerHandoffMutationResult {
  kind: "owner_handoff_mutation";
  schema: typeof OWNER_HANDOFF_MUTATION_SCHEMA;
  vaultId: string;
  vaultRevision: string;
  mutationId: string;
  operation: OwnerHandoffOperation;
  status: "committed";
  handoffId: string;
  version: number;
  contentHash: string;
  appliedAt: string;
  replay: boolean;
}

export interface OwnerHandoffMutationStatusResult {
  kind: "owner_handoff_mutation_status";
  schema: typeof OWNER_HANDOFF_MUTATION_STATUS_SCHEMA;
  vaultId: string;
  vaultRevision: string;
  mutationId: string;
  operation: OwnerHandoffOperation;
  status: "committed";
  handoffId: string;
  version: number;
  contentHash: string;
  appliedAt: string;
}

export interface OwnerHandoffMutationRecord {
  mutationId: string;
  requestHash: string;
  operation: OwnerHandoffOperation;
  status: "committed";
  handoffId: string;
  version: number;
  contentHash: string;
  appliedAt: string;
}
