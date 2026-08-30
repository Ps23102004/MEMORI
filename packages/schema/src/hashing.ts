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

/** Hash of the canonical, version-tied content (excludes volatile contentHash). */
export function contentHashOf(
  rec: MemoryRecordV1,
  fields?: Partial<MemoryRecordV1>,
): string {
  const payload = contentPayload({ ...rec, ...fields });
  return canonicalHash(payload);
}
