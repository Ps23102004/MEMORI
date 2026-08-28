
import {
   SENSITIVITY_RANK,
   type Sensitivity,
} from "./types.ts";

export class SchemaError extends Error {
   readonly path: string;
   constructor(path: string, reason: string) {
      super(`schema[${path}]: ${reason}`);
      this.name = "SchemaError";
      this.path = path;
    }
}

const TYPES = [
   "identity","preference","boundary","project","decision","procedure",
   "commitment","relationship","correction","temporary","handoff","reference",
];
const STATUSES = ["proposed","active","disputed","superseded","expired","deleted"];
const SENSITIVITIES = ["normal","personal","private","highly_sensitive"];
const VERIFICATION = ["user_confirmed","assistant_proposed","imported","inferred"];
const SCOPE_KINDS = [
   "global","workspace","project","person","organization","topic",
];
const CREATEDBY = ["user","assistant_proposal","import","migration"];

function isFinite01(x: unknown, p: string): number {
   if (typeof x !== "number" || !Number.isFinite(x) || x < 0 || x > 1) {
      throw new SchemaError(p, "must be a finite number in [0,1]");
    }
   return x;
}

function member(x: unknown, set: string[], p: string): string {
   if (typeof x !== "string" || !set.includes(x)) {
      throw new SchemaError(p, `must be one of ${set.join(", ")}`);
    }
   return x;
}

// Structural validation that throws SchemaError on any violation.
export function validateMemoryRecord(rec: unknown): void {
   const r = rec as Record<string, unknown>;
   if (r.schemaVersion !== 1) throw new SchemaError("schemaVersion", "must be 1");
   if (typeof r.id !== "string" || r.id.trim() === "")
      throw new SchemaError("id", "must be a non-empty string");
   if (typeof r.vaultId !== "string" || r.vaultId.trim() === "")
      throw new SchemaError("vaultId", "must be a non-empty string");
   if (typeof r.title !== "string") throw new SchemaError("title", "must be a string");
   if (typeof r.canonicalText !== "string")
      throw new SchemaError("canonicalText", "must be a string");
   member(r.type, TYPES, "type");
   member(r.status, STATUSES, "status");
   const scope = r.scope as Record<string, unknown>;
   if (!scope || typeof scope !== "object")
      throw new SchemaError("scope", "must be an object");
   member(scope.kind, SCOPE_KINDS, "scope.kind");
   if (!Array.isArray(r.tags) || !r.tags.every((t) => typeof t === "string"))
      throw new SchemaError("tags", "must be string[]");
   member(r.sensitivity, SENSITIVITIES, "sensitivity");
   if (!Array.isArray(r.sensitivityReasons))
      throw new SchemaError("sensitivityReasons", "must be an array");
   isFinite01(r.importance, "importance");
   isFinite01(r.confidence, "confidence");
   member(r.verification, VERIFICATION, "verification");
   if (!Array.isArray(r.provenance))
      throw new SchemaError("provenance", "must be an array");
   if (typeof r.version !== "number" || r.version < 1)
      throw new SchemaError("version", "must be a positive integer");
   if (typeof r.createdAt !== "string")
      throw new SchemaError("createdAt", "must be ISO string");
   if (typeof r.updatedAt !== "string")
      throw new SchemaError("updatedAt", "must be ISO string");
   member(r.createdBy, CREATEDBY, "createdBy");

    // Imported/inferred records must be at least "private" until reviewed.
   const v = r.verification;
   if ((v === "imported" || v === "inferred") &&
      SENSITIVITY_RANK[r.sensitivity as Sensitivity] < SENSITIVITY_RANK.private) {
      throw new SchemaError(
          "sensitivity",
          "imported/inferred records must be at least 'private' until reviewed",
          );
    }
}

// Sensitivity may only ever increase across a record's lifecycle.
export function assertSensitivityNotLowered(
   current: Sensitivity,
   proposed: Sensitivity,
): void {
   if (SENSITIVITY_RANK[proposed] < SENSITIVITY_RANK[current]) {
      throw new SchemaError(
          "sensitivity",
          `cannot lower from "${current}" to "${proposed}"; corrections outrank inference`,
         );
    }
}
