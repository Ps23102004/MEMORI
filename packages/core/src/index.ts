
import { randomUUID, createHash } from "node:crypto";

/** Opaque id. Uses a UUID as a stable surrogate; UUIDv7 ordering is a P1 upgrade. */
export function newId(prefix = "mem"): string {
   return `${prefix}_${randomUUID()}`;
}

/** Stable short hash for query/preview de-duplication. */
export function shortHash(input: string): string {
   return createHash("sha256").update(input).digest("hex").slice(0, 16);
}


export * from "./handoff.ts";
