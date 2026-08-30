import { validateHandoffCapsule, type HandoffCapsuleV1 } from "@memori/schema";
import { capsuleIsDeliverable } from "@memori/core";

import type { Caller } from "./auth.ts";
import { compareAsciiOrdinal } from "./handoff-loader-protocol.ts";

export type HandoffSelectionMode = "preview" | "read";
export type HandoffSelectionReason =
  | "selected"
  | "not_found"
  | "not_authorized"
  | "not_deliverable"
  | "project_required";

export interface HandoffSelectionInput {
  caller: Caller;
  capsules: readonly HandoffCapsuleV1[];
  nowIso: string;
  mode: HandoffSelectionMode;
  handoffId?: string;
  projectId?: string;
}

export interface HandoffSelection {
  selected?: HandoffCapsuleV1;
  selectionProjectId?: string;
  reason: HandoffSelectionReason;
}

type GateResult =
  | { capsule: HandoffCapsuleV1 }
  | { reason: "not_authorized" | "not_deliverable" };

function projectScopeMatches(
  scope: { kind: string; id?: string },
  projectId: string,
): boolean {
  return (
    scope.kind === "project" &&
    (scope.id === undefined || scope.id === projectId)
  );
}

function gate(
  caller: Caller,
  candidate: HandoffCapsuleV1,
  nowIso: string,
  selectionProjectId: string | undefined,
): GateResult {
  let capsule: HandoffCapsuleV1;
  try {
    capsule = validateHandoffCapsule(candidate);
  } catch {
    return { reason: "not_deliverable" };
  }
  if (
    selectionProjectId !== undefined &&
    capsule.projectId !== selectionProjectId
  )
    return { reason: "not_authorized" };
  const nowMilliseconds = Date.parse(nowIso);
  if (
    !Number.isFinite(nowMilliseconds) ||
    !capsuleIsDeliverable(capsule, nowIso)
  )
    return { reason: "not_deliverable" };
  if (caller.role === "owner") return { capsule };

  const policy = caller.policy;
  if (
    capsule.targetAssistantId !== caller.assistantId ||
    policy.enabled !== true ||
    !Array.isArray(policy.allowedPurposes) ||
    !Array.isArray(policy.deniedPurposes) ||
    !Array.isArray(policy.allowedScopes) ||
    !Array.isArray(policy.deniedScopes)
  )
    return { reason: "not_authorized" };
  const policyExpiry =
    policy.expiresAt === undefined ? undefined : Date.parse(policy.expiresAt);
  if (
    policyExpiry !== undefined &&
    (!Number.isFinite(policyExpiry) || policyExpiry <= nowMilliseconds)
  )
    return { reason: "not_authorized" };
  if (
    policy.deniedPurposes.includes("handoff") ||
    !policy.allowedPurposes.includes("handoff")
  )
    return { reason: "not_authorized" };
  if (
    policy.deniedScopes.some((scope) =>
      projectScopeMatches(scope, capsule.projectId),
    )
  )
    return { reason: "not_authorized" };
  if (
    !policy.allowedScopes.some((scope) =>
      projectScopeMatches(scope, capsule.projectId),
    )
  )
    return { reason: "not_authorized" };
  return { capsule };
}

function latestFirst(left: HandoffCapsuleV1, right: HandoffCapsuleV1): number {
  const byUpdated = Date.parse(right.updatedAt) - Date.parse(left.updatedAt);
  if (byUpdated !== 0) return byUpdated;
  if (left.id === right.id && left.version !== right.version)
    return right.version - left.version;
  return compareAsciiOrdinal(left.id, right.id);
}

/** Pure shared selection and authorization for preview and explicit/latest reads. */
export function selectHandoff(input: HandoffSelectionInput): HandoffSelection {
  const selectionProjectId =
    input.projectId ??
    (input.caller.role === "assistant" &&
    (input.mode === "preview" || input.handoffId === undefined)
      ? input.caller.policy.defaultProjectId
      : undefined);

  if (input.mode === "preview" && selectionProjectId === undefined)
    return { reason: "project_required" };

  if (input.handoffId !== undefined) {
    const matched = input.capsules.find(
      (capsule) => capsule.id === input.handoffId,
    );
    if (matched === undefined)
      return {
        ...(selectionProjectId !== undefined ? { selectionProjectId } : {}),
        reason: "not_found",
      };
    const result = gate(
      input.caller,
      matched,
      input.nowIso,
      selectionProjectId,
    );
    return {
      ...("capsule" in result ? { selected: result.capsule } : {}),
      ...(selectionProjectId !== undefined ? { selectionProjectId } : {}),
      reason: "capsule" in result ? "selected" : result.reason,
    };
  }

  const eligible: HandoffCapsuleV1[] = [];
  for (const candidate of input.capsules) {
    const result = gate(
      input.caller,
      candidate,
      input.nowIso,
      selectionProjectId,
    );
    if ("capsule" in result) eligible.push(result.capsule);
  }
  const selected = eligible.sort(latestFirst)[0];
  return {
    ...(selected !== undefined ? { selected } : {}),
    ...(selectionProjectId !== undefined ? { selectionProjectId } : {}),
    reason: selected === undefined ? "not_found" : "selected",
  };
}
