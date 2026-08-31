import type { MemoryProposalV1 } from "@memori/schema";

/** Private parent/worker protocol for a descriptor-bound owner proposal read. */
export const OWNER_PROPOSAL_LOADER_PROTOCOL_VERSION = 1;
export const MAX_OWNER_PROPOSAL_COUNT = 1_024;
export const MAX_OWNER_PROPOSAL_AGGREGATE_BYTES = 8 * 1024 * 1024;
export const MAX_OWNER_PROPOSAL_WORKER_OUTPUT_BYTES =
  MAX_OWNER_PROPOSAL_AGGREGATE_BYTES + 64 * 1024;
export const OWNER_PROPOSAL_WORKER_TIMEOUT_MS = 5_000;
export const MAX_OWNER_PROPOSAL_WORKER_WRITE_CALLS = 8_192;

/** Locale-independent ordinal order for safe ASCII proposal identifiers. */
export function compareAsciiOrdinal(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export interface OwnerProposalLoaderSuccess {
  version: typeof OWNER_PROPOSAL_LOADER_PROTOCOL_VERSION;
  ok: true;
  cwd: {
    dev: string;
    ino: string;
  };
  proposals: MemoryProposalV1[];
}

export interface OwnerProposalLoaderFailure {
  version: typeof OWNER_PROPOSAL_LOADER_PROTOCOL_VERSION;
  ok: false;
}

export type OwnerProposalLoaderMessage =
  OwnerProposalLoaderSuccess | OwnerProposalLoaderFailure;
