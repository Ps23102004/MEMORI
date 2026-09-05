import { createHash } from "node:crypto";
import { canonicalStringify, contentPayload } from "./canonical.ts";
import type { MemoryRecordV1 } from "./types.ts";

export function sha256(input: string | Buffer): string {
  const h = createHash("sha256");
  h.update(input);
  return h.digest("hex");
}

export function canonicalHash(value: unknown): string {
  return sha256(canonicalStringify(value));
}

/** Stable private identity binding a portable import to its transaction. */
export function portableImportOperationIdentity(transactionId: string): string {
  if (
    typeof transactionId !== "string" ||
    !/^ptx_[0-9a-f]{32}$/.test(transactionId)
  )
    throw new Error("invalid portable import transaction identifier");
  return canonicalHash({
    domain: "memori-portable-import-activity-id/1",
    transactionId,
  });
}

/** Hash of the complete persisted record DTO except contentHash itself. */
export function contentHashOf(
  rec: MemoryRecordV1,
  fields?: Partial<MemoryRecordV1>,
): string {
  const payload = contentPayload({ ...rec, ...fields });
  return canonicalHash(payload);
}
