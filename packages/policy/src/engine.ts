
import {
   SENSITIVITY_RANK,
   type AccessRequest,
   type AssistantPolicyV1,
   type MemoryRecordV1,
   type PolicyDecision,
   type PolicyReason,
   type ScopeKind,
} from "./policy-types.ts";

/**
 * Deterministic Memory Firewall (spec §11).
 *
 * Invariants:
 *  - Default DENY: a record is denied unless every check passes.
 *  - No LLM involvement. Pure functions of the inputs.
 *  - Reasons are ordered: the FIRST failing check wins, giving stable, testable
 *    outcomes and a clear owner-facing explanation.
 *  - Existence of a denied record is never part of the decision payload beyond
 *    the boolean+reason; callers must not leak a denied item's text/counts.
 */
export function evaluatePolicy(
   policy: AssistantPolicyV1,
   record: MemoryRecordV1,
   request: AccessRequest,
   nowIso: string,
): PolicyDecision {
   const base: PolicyDecision = {
      allowed: false,
      reason: "allowed",
      policyId: policy.policyId,
      policyVersion: policy.version,
   };

   // 1. Assistant enabled.
   if (!policy.enabled) {
      return { ...base, reason: "assistant_disabled" };
   }

   // 2. Policy expiry (a past expiry disables the whole policy).
   if (policy.expiresAt && new Date(policy.expiresAt).getTime() < new Date(nowIso).getTime()) {
      return { ...base, reason: "policy_expired" };
   }

   // 3. Record status: only "active" records are retrievable.
   if (record.status === "deleted" || record.status === "expired") {
      return { ...base, reason: record.status === "expired" ? "record_expired" : "record_inactive" };
   }
   if (record.status !== "active") {
      // proposed / disputed / superseded are not authorized recall.
      return { ...base, reason: "record_inactive" };
   }

   // 4. Record validity window.
   if (record.validity.validFrom && new Date(record.validity.validFrom).getTime() > new Date(nowIso).getTime()) {
      return { ...base, reason: "record_expired" };
   }
   if (record.validity.expiresAt && new Date(record.validity.expiresAt).getTime() < new Date(nowIso).getTime()) {
      return { ...base, reason: "record_expired" };
   }

   // 5. Per-record sharing override: a deny on the record wins over a permissive
   //    assistant policy. (Principle: least privilege; user-approved boundaries.)
   if (record.sharing.deniedAssistantIds.includes(request.assistantId)) {
      return { ...base, reason: "record_override_denied" };
   }
   if (request.purpose && record.sharing.deniedPurposes.includes(request.purpose)) {
      return { ...base, reason: "record_override_denied" };
   }
   if (record.sharing.defaultDecision === "deny") {
      const allowedByRecord =
          record.sharing.allowedAssistantIds.includes(request.assistantId) ||
          (request.purpose !== undefined && record.sharing.allowedPurposes.includes(request.purpose));
      if (!allowedByRecord) {
         return { ...base, reason: "record_override_denied" };
      }
   }

   // 6. Scope. Denied scopes beat allowed. Then required-by-record project.
   if (scopeDenied(policy, record, request)) {
      return { ...base, reason: "scope_denied" };
   }

   // 7. Memory type.
   if (typeDenied(policy, record)) {
      return { ...base, reason: "type_denied" };
   }

   // 8. Sensitivity ceiling: deny if record sensitivity exceeds the policy ceiling.
   if (SENSITIVITY_RANK[record.sensitivity] > SENSITIVITY_RANK[policy.sensitivityCeiling]) {
      return { ...base, reason: "sensitivity_denied" };
   }

   // 9. Purpose.
   if (purposeDenied(policy, request)) {
      return { ...base, reason: "purpose_denied" };
   }

   // All passed: allow.
   return { ...base, allowed: true, reason: "allowed" };
}

function scopeDenied(policy: AssistantPolicyV1, record: MemoryRecordV1, request: AccessRequest): boolean {
   const rs = record.scope.kind;
   const rid = record.scope.id;
   // An explicit denied scope always wins.
   for (const d of policy.deniedScopes) {
      if (d.kind === rs && (d.id === undefined || d.id === rid)) return true;
   }
   // Global records are reachable unless explicitly denied above.
   if (rs === "global") return false;
   // Project-scoped records must match the request's project when supplied.
   if (rs === "project") {
      const reqProj = request.projectId ?? policy.defaultProjectId;
      if (rid && reqProj && rid !== reqProj) return true;
   }
   // Otherwise require an explicit allowed scope for the kind.
   const allowed = policy.allowedScopes.some((a) => a.kind === rs && (a.id === undefined || a.id === rid));
   if (!allowed) {
      // Global/none policies default-deny non-global scopes too.
      return true;
   }
   return false;
}

function typeDenied(policy: AssistantPolicyV1, record: MemoryRecordV1): boolean {
   if (policy.deniedMemoryTypes.includes(record.type)) return true;
   // Explicit allow-list; an empty allow-list means "no types authorized".
   if (policy.allowedMemoryTypes.length === 0) return true;
   return !policy.allowedMemoryTypes.includes(record.type);
}

function purposeDenied(policy: AssistantPolicyV1, request: AccessRequest): boolean {
   if (!request.purpose) return false; // No declared purpose is not itself a denial.
   if (policy.deniedPurposes.includes(request.purpose)) return true;
   if (policy.allowedPurposes.length === 0) return true;
   return !policy.allowedPurposes.includes(request.purpose);
}

/** Filter a candidate set, applying policy and returning per-item decisions. */
export function filterByPolicy(
   policy: AssistantPolicyV1,
   records: MemoryRecordV1[],
   request: AccessRequest,
   nowIso: string,
): { allowed: MemoryRecordV1[]; decisions: PolicyDecision[] } {
   const allowed: MemoryRecordV1[] = [];
   const decisions: PolicyDecision[] = [];
   for (const r of records) {
      const d = evaluatePolicy(policy, r, request, nowIso);
      decisions.push(d);
      if (d.allowed) allowed.push(r);
    }
   return { allowed, decisions };
}
