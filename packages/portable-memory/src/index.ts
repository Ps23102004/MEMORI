
/**
 * Portable Memory `.mem` adapter -- MEMORI internal L0 deterministic export.
 *
 * Honest status (spec 15): this is an internal, inspectable, checksummed,
 * tombstone-first export seam. It is NOT claimed conformant with official
 * Portable Memory fixtures, which are not vendored locally. A plain `.mem`
 * bundle is NOT encrypted. Unknown fields are preserved via `ext`.
 */
import { createHash } from "node:crypto";
import type { MemoryRecordV1 } from "@memori/schema";
import type { Tombstone } from "@memori/audit";

export const MEMBUNDLE_SCHEMA_VERSION = "memori-portable/0.1";

export interface MemBundle {
   schema: string;
   exportedAt: string;
   vaultId: string;
   manifest: {
      schemaVersion: number;
      vaultId: string;
      recordCount: number;
      tombstoneIds: string[];
      };
   records: MemoryRecordV1[];
   tombstones: Tombstone[];
   checksums: Record<string, string>;
   ext: Record<string, unknown>;
   encryption: "plaintext";
}

export class BundleValidationError extends Error {
   readonly code: string;
   constructor(code: string, message: string) {
      super(`[bundle:${code}] ${message}`);
      this.name = "BundleValidationError";
      this.code = code;
      }
}

export const SAFETY = {
   maxRecordBytes: 512 * 1024,
   maxRecords: 100000,
   maxTombstones: 100000,
} as const;

function sha256(s: string): string {
   return createHash("sha256").update(s).digest("hex");
}

export function exportBundle(params: {
   vaultId: string;
   records: MemoryRecordV1[];
   tombstones: Tombstone[];
   exportedAt: string;
   ext?: Record<string, unknown>;
}): MemBundle {
   const active = params.records.filter((r) => r.status === "active");
   const tombstones = params.tombstones;
   const checksums: Record<string, string> = {};
   checksums["records.jsonl"] = sha256(
        active.map((r) => JSON.stringify(r)).join("\n"));
   checksums["tombstones.jsonl"] = sha256(
        tombstones.map((t) => JSON.stringify(t)).join("\n"));
   if (active.length > SAFETY.maxRecords)
      throw new BundleValidationError("too_many_records",
            `export has ${active.length} records`);
   if (tombstones.length > SAFETY.maxTombstones)
      throw new BundleValidationError("too_many_tombstones", "too many tombstones");
   for (const r of active) {
      if (JSON.stringify(r).length > SAFETY.maxRecordBytes)
         throw new BundleValidationError("record_too_large",
               `record ${r.id} exceeds byte limit`);
          }
   return {
      schema: MEMBUNDLE_SCHEMA_VERSION,
      exportedAt: params.exportedAt,
      vaultId: params.vaultId,
      manifest: {
         schemaVersion: 1,
         vaultId: params.vaultId,
         recordCount: active.length,
         tombstoneIds: tombstones.map((t) => t.targetId),
            },
      records: active,
      tombstones,
      checksums,
      ext: params.ext ?? {},
      encryption: "plaintext",
       };
}

/**
 * Validate a bundle: schema match, checksum integrity, and safety limits.
 * Throws on any violation. Tombstone-aware callers must apply tombstones before
 * additions on import.
 */
export function validateBundle(bundle: MemBundle): MemBundle {
   if (bundle.schema !== MEMBUNDLE_SCHEMA_VERSION)
      throw new BundleValidationError("schema_mismatch",
            `expected ${MEMBUNDLE_SCHEMA_VERSION}`);
   if (bundle.encryption !== "plaintext")
      throw new BundleValidationError("unsupported_encryption",
            "only plaintext bundles supported; envelopes are P1");
   const expectedRecords = sha256(
        bundle.records.map((r) => JSON.stringify(r)).join("\n"));
   if (expectedRecords !== bundle.checksums["records.jsonl"])
      throw new BundleValidationError("records_checksum",
            "records checksum mismatch");
   const expectedTomb = sha256(
        bundle.tombstones.map((t) => JSON.stringify(t)).join("\n"));
   if (expectedTomb !== bundle.checksums["tombstones.jsonl"])
      throw new BundleValidationError("tombstones_checksum",
            "tombstones checksum mismatch");
   for (const r of bundle.records) {
      if (JSON.stringify(r).length > SAFETY.maxRecordBytes)
         throw new BundleValidationError("record_too_large",
               "record exceeds limit");
          }
   return bundle;
}

/**
 * Idempotent merge by (id, version): newer version wins; tombstones win over
 * any record with the same id, so deleted content is not resurrected.
 */
export function mergeBundleInto(
   existing: MemoryRecordV1[],
   tombstones: Tombstone[],
   bundle: MemBundle,
): { merged: MemoryRecordV1[]; tombstones: Tombstone[] } {
   validateBundle(bundle);
   const tombById = new Map<string, Tombstone>(
        [...tombstones, ...bundle.tombstones].map((t) => [t.targetId, t]));
   const tomb = Array.from(tombById.values());
   const byId = new Map<string, MemoryRecordV1>();
   for (const r of existing) byId.set(r.id, r);
   for (const r of bundle.records) {
      if (tombById.has(r.id)) continue;
      const prev = byId.get(r.id);
      if (!prev || r.version > prev.version) byId.set(r.id, r);
          }
   return { merged: Array.from(byId.values()), tombstones: tomb };
}
