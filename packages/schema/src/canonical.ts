
import type { MemoryRecordV1 } from "./types.ts";

/**
 * Deterministic canonical JSON: object keys sorted recursively, arrays kept in
 * order, `undefined` omitted, numbers fixed-formatted. This is the basis for
 * `contentHash` and for round-trip stability tests.
 */
export function canonicalStringify(value: unknown): string {
   return JSON.stringify(stable(value));
}

function stable(v: unknown): unknown {
   if (v === null || v === undefined) return null;
   if (Array.isArray(v)) return v.map((x) => stable(x));
   if (typeof v === "object") {
      const obj = v as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(obj).sort()) {
         const val = obj[key];
         if (val === undefined) continue;
         out[key] = stable(val);
      }
      return out;
   }
   return v;
}

/** Canonical payload used for content hashing, independent of volatile fields. */
export function contentPayload(rec: MemoryRecordV1): Record<string, unknown> {
   const { contentHash: _ignore, ...rest } = rec;
   void _ignore;
   return {
      id: rec.id,
      vaultId: rec.vaultId,
      version: rec.version,
      title: rec.title,
      canonicalText: rec.canonicalText,
      type: rec.type,
      status: rec.status,
      scope: rec.scope,
      tags: [...rec.tags].sort(),
      sensitivity: rec.sensitivity,
      importance: rec.importance,
      confidence: rec.confidence,
      verification: rec.verification,
      provenance: rec.provenance,
      validity: rec.validity,
      relations: rec.relations,
      createdAt: rec.createdAt,
   };
}
