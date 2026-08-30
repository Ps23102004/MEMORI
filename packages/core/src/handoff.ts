import type { HandoffCapsuleV1 } from "@memori/schema";
import {
  handoffCapsuleContentHash,
  validateHandoffCapsule,
  validateHandoffCapsulePayload,
} from "@memori/schema";

/** Stable content hash of a capsule payload (the volatile hash field is excluded). */
export function capsuleContentHash(
  cap: Omit<HandoffCapsuleV1, "contentHash"> & { contentHash?: string },
): string {
  return handoffCapsuleContentHash(cap);
}

/**
 * Create a new capsule version: bump version+1, stamp updatedAt, recompute hash.
 * Optional fields are inherited from the previous version unless the patch sets
 * them. The caller persists the prior version to history before replacing.
 */
export function nextCapsuleVersion(
  prev: HandoffCapsuleV1,
  patch: Partial<
    Omit<HandoffCapsuleV1, "contentHash" | "id" | "version" | "createdAt">
  >,
  updatedAt: string,
): HandoffCapsuleV1 {
  void validateHandoffCapsule(prev);
  const payload: Omit<HandoffCapsuleV1, "contentHash"> = {
    schemaVersion: prev.schemaVersion,
    id: prev.id,
    projectId: prev.projectId,
    title: patch.title ?? prev.title,
    goal: patch.goal ?? prev.goal,
    currentState: patch.currentState ?? prev.currentState,
    completed: patch.completed ?? prev.completed,
    decisions: patch.decisions ?? prev.decisions,
    openTasks: patch.openTasks ?? prev.openTasks,
    blockers: patch.blockers ?? prev.blockers,
    constraints: patch.constraints ?? prev.constraints,
    failedApproaches: patch.failedApproaches ?? prev.failedApproaches,
    relevantFiles: patch.relevantFiles ?? prev.relevantFiles,
    nextRecommendedAction:
      patch.nextRecommendedAction ?? prev.nextRecommendedAction,
    memoryIds: patch.memoryIds ?? prev.memoryIds,
    tokenBudget: patch.tokenBudget ?? prev.tokenBudget,
    status: patch.status ?? prev.status,
    version: prev.version + 1,
    createdAt: prev.createdAt,
    updatedAt,
  };
  const sourceAssistantId = patch.sourceAssistantId ?? prev.sourceAssistantId;
  if (sourceAssistantId !== undefined)
    payload.sourceAssistantId = sourceAssistantId;
  const targetAssistantId = patch.targetAssistantId ?? prev.targetAssistantId;
  if (targetAssistantId !== undefined)
    payload.targetAssistantId = targetAssistantId;
  // Apply expiresAt without tripping exactOptionalPropertyTypes: only include it
  // when it actually has a value.
  const expiresAt = patch.expiresAt ?? prev.expiresAt;
  if (expiresAt !== undefined) payload.expiresAt = expiresAt;
  const canonicalPayload = validateHandoffCapsulePayload(payload);
  return validateHandoffCapsule({
    ...canonicalPayload,
    contentHash: capsuleContentHash(canonicalPayload),
  });
}

/** Minimal line-based diff between two capsule versions ("what changed" view). */
export function capsuleDiff(
  a: HandoffCapsuleV1,
  b: HandoffCapsuleV1,
): { added: string[]; removed: string[] } {
  const linesA = new Set(JSON.stringify(a, null, 2).split("\n"));
  const linesB = JSON.stringify(b, null, 2).split("\n");
  const added: string[] = [];
  const removed: string[] = [];
  for (const l of linesB) {
    if (!linesA.has(l)) added.push(l);
  }
  for (const l of JSON.stringify(a, null, 2).split("\n")) {
    if (!linesB.includes(l)) removed.push(l);
  }
  return { added, removed };
}

/** Approval gate: only approved (or consumed), unexpired capsules are delivered. */
export function capsuleIsDeliverable(
  cap: HandoffCapsuleV1,
  nowIso: string,
): boolean {
  if (cap.status !== "approved" && cap.status !== "consumed") return false;
  if (
    cap.expiresAt &&
    new Date(cap.expiresAt).getTime() <= new Date(nowIso).getTime()
  )
    return false;
  return true;
}
