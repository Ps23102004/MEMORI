import type { HandoffCapsuleV1 } from "@memori/schema";

export const HANDOFF_LOADER_PROTOCOL_VERSION = 1;
export const MAX_HANDOFF_DIRECTORY_ENTRIES = 1024;
export const MAX_HANDOFF_ENTRY_NAME_BYTES = 255;
export const MAX_HANDOFF_TOTAL_RAW_BYTES = 8 * 1024 * 1024;
export const MAX_HANDOFF_WORKER_OUTPUT_BYTES =
  MAX_HANDOFF_TOTAL_RAW_BYTES + 64 * 1024;
export const HANDOFF_WORKER_TIMEOUT_MS = 5000;
export const MAX_HANDOFF_WORKER_WRITE_CALLS = 8192;

/** Locale-independent ordinal order for the handoff contract's safe ASCII IDs. */
export function compareAsciiOrdinal(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export interface HandoffLoaderSuccess {
  version: typeof HANDOFF_LOADER_PROTOCOL_VERSION;
  ok: true;
  cwd: {
    dev: string;
    ino: string;
  };
  capsules: HandoffCapsuleV1[];
}

export interface HandoffLoaderFailure {
  version: typeof HANDOFF_LOADER_PROTOCOL_VERSION;
  ok: false;
}

export type HandoffLoaderMessage = HandoffLoaderSuccess | HandoffLoaderFailure;
