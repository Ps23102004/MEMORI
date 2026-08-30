import {
  type MemoryRecordV1,
  type AssistantPolicyV1,
  contentHashOf,
} from "@memori/schema";

let counter = 0;

export function isoNow(): string {
  return "2026-01-01T00:00:00.000Z";
}

export function makeMemory(over: Partial<MemoryRecordV1> = {}): MemoryRecordV1 {
  counter += 1;
  const id = `mem_test_${counter.toString().padStart(3, "0")}`;
  const base = {
    schemaVersion: 1 as const,
    id,
    vaultId: `vault_${id}`,
    title: `Memory ${id}`,
    canonicalText: "a durable fact about the user",
    type: "preference",
    status: "active",
    scope: { kind: "global" },
    tags: [],
    sensitivity: "normal",
    sensitivityReasons: [],
    importance: 0.5,
    confidence: 0.7,
    verification: "user_confirmed",
    provenance: [{ sourceType: "manual", observedAt: isoNow() }],
    validity: {},
    sharing: {
      defaultDecision: "deny",
      allowedAssistantIds: [],
      deniedAssistantIds: [],
      allowedPurposes: [],
      deniedPurposes: [],
      allowedProjectIds: [],
    },
    relations: {
      supersedes: [],
      supersededBy: [],
      contradicts: [],
      duplicates: [],
      derivedFrom: [],
      related: [],
    },
    contentHash: "",
    version: 1,
    createdAt: isoNow(),
    updatedAt: isoNow(),
    createdBy: "user",
  } as MemoryRecordV1;

  // Apply overrides but never clobber id (stable identity) or recompute yet.
  const keys: (keyof MemoryRecordV1)[] = [
    "title",
    "canonicalText",
    "type",
    "status",
    "scope",
    "tags",
    "sensitivity",
    "sensitivityReasons",
    "importance",
    "confidence",
    "verification",
    "provenance",
    "validity",
    "sharing",
    "relations",
    "version",
    "createdAt",
    "updatedAt",
    "createdBy",
    "vaultId",
  ];
  for (const k of keys) {
    if (k in over)
      (base as unknown as Record<string, unknown>)[k as string] = over[k];
  }
  base.contentHash = contentHashOf(base);
  return base;
}

export function makePolicy(
  over: Partial<AssistantPolicyV1> = {},
): AssistantPolicyV1 {
  const now = isoNow();
  const p: AssistantPolicyV1 = {
    schemaVersion: 1,
    policyId: `pol_${over.assistantId ?? "a"}`,
    version: over.version ?? 1,
    assistantId: over.assistantId ?? "assistant_qwen",
    displayName: over.displayName ?? "Qwen",
    enabled: over.enabled ?? true,
    defaultDecision: "deny",
    allowedScopes: over.allowedScopes ?? [
      { kind: "global" },
      { kind: "project" },
    ],
    deniedScopes: over.deniedScopes ?? [],
    allowedMemoryTypes: over.allowedMemoryTypes ?? [
      "preference",
      "project",
      "decision",
      "boundary",
      "correction",
      "procedure",
      "reference",
      "commitment",
      "relationship",
      "temporary",
      "handoff",
      "identity",
    ],
    deniedMemoryTypes: over.deniedMemoryTypes ?? [],
    sensitivityCeiling: over.sensitivityCeiling ?? "private",
    allowedPurposes: over.allowedPurposes ?? ["review", "drafting", "coding"],
    deniedPurposes: over.deniedPurposes ?? [],
    maxItems: over.maxItems ?? 20,
    tokenBudget: over.tokenBudget ?? 2000,
    requirePreview: over.requirePreview ?? false,
    writeMode: "propose-only",
    createdAt: now,
    updatedAt: now,
  };
  if (over.defaultProjectId !== undefined)
    p.defaultProjectId = over.defaultProjectId;
  if (over.expiresAt !== undefined) p.expiresAt = over.expiresAt;
  return p;
}
