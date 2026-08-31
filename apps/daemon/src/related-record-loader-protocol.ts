import type { OwnerProposalMemorySummary } from "@memori/schema";

/** Private parent/worker protocol for bound owner-detail related records. */
export const OWNER_RELATED_RECORD_LOADER_PROTOCOL_VERSION = 1;
export const MAX_OWNER_RELATED_RECORDS = 64;
export const MAX_OWNER_RELATED_RECORD_AGGREGATE_BYTES = 8 * 1024 * 1024;
export const MAX_OWNER_RELATED_RECORD_WORKER_INPUT_BYTES = 16 * 1024;
export const MAX_OWNER_RELATED_RECORD_WORKER_OUTPUT_BYTES = 128 * 1024;
export const OWNER_RELATED_RECORD_WORKER_TIMEOUT_MS = 5_000;
export const MAX_OWNER_RELATED_RECORD_WORKER_WRITE_CALLS = 2_048;

export interface OwnerRelatedRecordLoaderInput {
  version: typeof OWNER_RELATED_RECORD_LOADER_PROTOCOL_VERSION;
  vaultId: string;
  ids: string[];
}

export interface OwnerRelatedRecordLoaderSuccess {
  version: typeof OWNER_RELATED_RECORD_LOADER_PROTOCOL_VERSION;
  ok: true;
  cwd: { dev: string; ino: string };
  summaries: OwnerProposalMemorySummary[];
}

export interface OwnerRelatedRecordLoaderFailure {
  version: typeof OWNER_RELATED_RECORD_LOADER_PROTOCOL_VERSION;
  ok: false;
}

export type OwnerRelatedRecordLoaderMessage =
  OwnerRelatedRecordLoaderSuccess | OwnerRelatedRecordLoaderFailure;
