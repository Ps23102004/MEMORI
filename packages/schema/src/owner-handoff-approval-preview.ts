/**
 * Pure browser-safe DTO definitions, wire constants, and validator for
 * Owner Handoff Approval Preview (C2).
 *
 * This module is completely self-contained and free of Node.js dependencies
 * (no imports from hashing, validate, handoff, or index).
 */

export const OWNER_HANDOFF_APPROVAL_PREVIEW_SCHEMA =
  "memori-owner-handoff-approval-preview/1" as const;

export const MAX_OWNER_HANDOFF_APPROVAL_PREVIEW_BYTES = 16 * 1024;

/**
 * Numeric upper bound on requested token budget for a handoff capsule.
 * Corresponds to MAX_HANDOFF_TOKEN_BUDGET in handoff schema.
 */
export const MAX_HANDOFF_TOKEN_BUDGET_WIRE = 20_000;

/** Conservative maximum for the deduplicated root plus decision reference union. */
export const MAX_OWNER_HANDOFF_APPROVAL_PREVIEW_REFERENCES = 2_101_248;

export type OwnerHandoffApprovalPreviewReason =
  | "eligible"
  | "not_draft"
  | "handoff_expired"
  | "version_exhausted"
  | "target_required"
  | "policy_unavailable"
  | "budget_exceeded"
  | "reference_deleted"
  | "reference_unavailable"
  | "reference_denied"
  | "target_not_authorized"
  | "not_deliverable";

export interface OwnerHandoffApprovalPreviewPolicy {
  assistantId: string;
  policyId: string;
  policyVersion: number;
  enabled: boolean;
  expiresAt: string | null;
  tokenBudget: number;
}

export interface OwnerHandoffApprovalPreviewReferenceCounts {
  total: number;
  eligible: number;
  denied: number;
  deleted: number;
  unavailable: number;
}

export interface OwnerHandoffApprovalPreviewResult {
  kind: "owner_handoff_approval_preview";
  schema: typeof OWNER_HANDOFF_APPROVAL_PREVIEW_SCHEMA;
  vaultId: string;
  vaultRevision: string;
  checkedAt: string;
  handoffId: string;
  version: number;
  contentHash: string;
  projectId: string;
  targetAssistantId: string | null;
  reason: OwnerHandoffApprovalPreviewReason;
  targetPolicy: OwnerHandoffApprovalPreviewPolicy | null;
  requestedTokenBudget: number;
  effectiveTokenBudget: number | null;
  referenceCounts: OwnerHandoffApprovalPreviewReferenceCounts | null;
}

export class OwnerHandoffApprovalPreviewSchemaError extends Error {
  readonly path: string;
  constructor(path: string, reason: string) {
    super(`schema[${path}]: ${reason}`);
    this.name = "SchemaError";
    this.path = path;
  }
}

type JsonObject = Record<string, unknown>;

const SAFE_RESOURCE_ID = /^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/;
const RESERVED_NAMES = new Set([
  "con",
  "prn",
  "aux",
  "nul",
  "clock$",
  "owner",
  "root",
  "admin",
  "administrator",
  "system",
]);
const CANONICAL_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const CANONICAL_DECIMAL = /^(?:0|[1-9]\d*)$/;
const HASH_LOWERCASE_64 = /^[a-f0-9]{64}$/;

const ALL_REASONS: readonly OwnerHandoffApprovalPreviewReason[] = [
  "eligible",
  "not_draft",
  "handoff_expired",
  "version_exhausted",
  "target_required",
  "policy_unavailable",
  "budget_exceeded",
  "reference_deleted",
  "reference_unavailable",
  "reference_denied",
  "target_not_authorized",
  "not_deliverable",
] as const;

const NULL_COUNTS_REASONS = new Set<OwnerHandoffApprovalPreviewReason>([
  "version_exhausted",
  "not_draft",
  "handoff_expired",
  "target_required",
  "policy_unavailable",
  "budget_exceeded",
]);

const AFTER_TARGET_POLICY_REASONS = new Set<OwnerHandoffApprovalPreviewReason>([
  "budget_exceeded",
  "reference_deleted",
  "reference_unavailable",
  "reference_denied",
  "target_not_authorized",
  "not_deliverable",
  "eligible",
]);

const ROOT_REQUIRED_KEYS = [
  "kind",
  "schema",
  "vaultId",
  "vaultRevision",
  "checkedAt",
  "handoffId",
  "version",
  "contentHash",
  "projectId",
  "targetAssistantId",
  "reason",
  "targetPolicy",
  "requestedTokenBudget",
  "effectiveTokenBudget",
  "referenceCounts",
] as const;

const POLICY_REQUIRED_KEYS = [
  "assistantId",
  "policyId",
  "policyVersion",
  "enabled",
  "expiresAt",
  "tokenBudget",
] as const;

const COUNTS_REQUIRED_KEYS = [
  "total",
  "eligible",
  "denied",
  "deleted",
  "unavailable",
] as const;

function objectAt(value: unknown, field: string): JsonObject {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.prototype.toString.call(value) !== "[object Object]"
  ) {
    throw new OwnerHandoffApprovalPreviewSchemaError(
      field,
      "must be an object",
    );
  }
  return value as JsonObject;
}

function exactKeys(
  value: JsonObject,
  required: readonly string[],
  optional: readonly string[],
  field: string,
): void {
  const allowed = new Set<string>([...required, ...optional]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      throw new OwnerHandoffApprovalPreviewSchemaError(
        field,
        `contains an unknown field: ${key}`,
      );
    }
    if (value[key] === undefined) {
      throw new OwnerHandoffApprovalPreviewSchemaError(
        key,
        "must not be undefined",
      );
    }
  }
  for (const key of required) {
    if (!Object.hasOwn(value, key)) {
      throw new OwnerHandoffApprovalPreviewSchemaError(
        field,
        `is missing a required field: ${key}`,
      );
    }
  }
}

function assertPayloadSize(value: unknown, field: string): void {
  let serialized: string;
  try {
    serialized = JSON.stringify(value);
  } catch {
    throw new OwnerHandoffApprovalPreviewSchemaError(
      field,
      "must be serializable JSON",
    );
  }
  if (
    serialized === undefined ||
    new TextEncoder().encode(serialized).byteLength >
      MAX_OWNER_HANDOFF_APPROVAL_PREVIEW_BYTES
  ) {
    throw new OwnerHandoffApprovalPreviewSchemaError(
      field,
      `exceeds maximum allowed size of ${MAX_OWNER_HANDOFF_APPROVAL_PREVIEW_BYTES} bytes`,
    );
  }
}

function boundedString(
  value: unknown,
  field: string,
  max: number,
  allowEmpty = true,
): string {
  if (
    typeof value !== "string" ||
    value.length > max ||
    (!allowEmpty && value.length === 0) ||
    value.includes("\0")
  ) {
    throw new OwnerHandoffApprovalPreviewSchemaError(
      field,
      "must be a bounded string",
    );
  }
  return value;
}

function safeResourceId(value: unknown, field: string, max = 128): string {
  const id = boundedString(value, field, max, false);
  const lower = id.toLowerCase();
  if (
    !SAFE_RESOURCE_ID.test(id) ||
    RESERVED_NAMES.has(lower) ||
    /^(?:com|lpt)[1-9]$/.test(lower) ||
    lower.startsWith("tmp") ||
    lower.startsWith("temp") ||
    lower.endsWith("tmp") ||
    lower.endsWith("temp")
  ) {
    throw new OwnerHandoffApprovalPreviewSchemaError(
      field,
      "must be a safe resource identifier",
    );
  }
  return id;
}

function canonicalIso(value: unknown, field: string): string {
  const iso = boundedString(value, field, 32, false);
  const milliseconds = Date.parse(iso);
  if (
    !CANONICAL_ISO.test(iso) ||
    !Number.isFinite(milliseconds) ||
    new Date(milliseconds).toISOString() !== iso
  ) {
    throw new OwnerHandoffApprovalPreviewSchemaError(
      field,
      "must be a canonical finite ISO timestamp",
    );
  }
  return iso;
}

function canonicalVaultRevision(value: unknown, field: string): string {
  if (typeof value !== "string" || !CANONICAL_DECIMAL.test(value)) {
    throw new OwnerHandoffApprovalPreviewSchemaError(
      field,
      "must be a canonical nonnegative safe decimal string",
    );
  }
  const num = Number(value);
  if (!Number.isSafeInteger(num) || num < 0 || String(num) !== value) {
    throw new OwnerHandoffApprovalPreviewSchemaError(
      field,
      "must be a canonical nonnegative safe decimal string",
    );
  }
  return value;
}

function boundedPositiveInteger(
  value: unknown,
  field: string,
  max: number,
): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > max
  ) {
    throw new OwnerHandoffApprovalPreviewSchemaError(
      field,
      "must be a bounded positive integer",
    );
  }
  return value;
}

function nonnegativeSafeInteger(
  value: unknown,
  field: string,
  max = Number.MAX_SAFE_INTEGER,
): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > max
  ) {
    throw new OwnerHandoffApprovalPreviewSchemaError(
      field,
      "must be a nonnegative safe integer",
    );
  }
  return value;
}

function lowercaseHash64(value: unknown, field: string): string {
  if (typeof value !== "string" || !HASH_LOWERCASE_64.test(value)) {
    throw new OwnerHandoffApprovalPreviewSchemaError(
      field,
      "must be a 64-character lowercase hex hash",
    );
  }
  return value;
}

/**
 * Strictly validate an owner handoff approval preview result envelope.
 * Performs deep structural, canonical, type, and semantic coherence validation.
 */
export function validateOwnerHandoffApprovalPreviewResult(
  value: unknown,
): OwnerHandoffApprovalPreviewResult {
  assertPayloadSize(value, "approvalPreviewResult");
  const root = objectAt(value, "approvalPreviewResult");
  exactKeys(root, ROOT_REQUIRED_KEYS, [], "approvalPreviewResult");

  if (root.kind !== "owner_handoff_approval_preview") {
    throw new OwnerHandoffApprovalPreviewSchemaError(
      "kind",
      "must be 'owner_handoff_approval_preview'",
    );
  }
  if (root.schema !== OWNER_HANDOFF_APPROVAL_PREVIEW_SCHEMA) {
    throw new OwnerHandoffApprovalPreviewSchemaError(
      "schema",
      `must be '${OWNER_HANDOFF_APPROVAL_PREVIEW_SCHEMA}'`,
    );
  }

  const vaultId = safeResourceId(root.vaultId, "vaultId", 128);
  const vaultRevision = canonicalVaultRevision(
    root.vaultRevision,
    "vaultRevision",
  );
  const checkedAt = canonicalIso(root.checkedAt, "checkedAt");
  const handoffId = safeResourceId(root.handoffId, "handoffId", 128);
  const version = boundedPositiveInteger(
    root.version,
    "version",
    Number.MAX_SAFE_INTEGER,
  );
  const contentHash = lowercaseHash64(root.contentHash, "contentHash");
  const projectId = safeResourceId(root.projectId, "projectId", 128);

  let targetAssistantId: string | null = null;
  if (root.targetAssistantId !== null) {
    targetAssistantId = safeResourceId(
      root.targetAssistantId,
      "targetAssistantId",
      64,
    );
  }

  if (
    typeof root.reason !== "string" ||
    !ALL_REASONS.includes(root.reason as OwnerHandoffApprovalPreviewReason)
  ) {
    throw new OwnerHandoffApprovalPreviewSchemaError(
      "reason",
      "must be a valid approval preview reason",
    );
  }
  const reason = root.reason as OwnerHandoffApprovalPreviewReason;

  const requestedTokenBudget = boundedPositiveInteger(
    root.requestedTokenBudget,
    "requestedTokenBudget",
    MAX_HANDOFF_TOKEN_BUDGET_WIRE,
  );

  let targetPolicy: OwnerHandoffApprovalPreviewPolicy | null = null;
  if (root.targetPolicy !== null) {
    const policyObj = objectAt(root.targetPolicy, "targetPolicy");
    exactKeys(policyObj, POLICY_REQUIRED_KEYS, [], "targetPolicy");

    const asstId = safeResourceId(
      policyObj.assistantId,
      "targetPolicy.assistantId",
      64,
    );
    const polId = safeResourceId(
      policyObj.policyId,
      "targetPolicy.policyId",
      128,
    );
    const polVersion = boundedPositiveInteger(
      policyObj.policyVersion,
      "targetPolicy.policyVersion",
      Number.MAX_SAFE_INTEGER,
    );
    if (typeof policyObj.enabled !== "boolean") {
      throw new OwnerHandoffApprovalPreviewSchemaError(
        "targetPolicy.enabled",
        "must be a boolean",
      );
    }
    const enabled = policyObj.enabled;

    let expiresAt: string | null = null;
    if (policyObj.expiresAt !== null) {
      expiresAt = canonicalIso(policyObj.expiresAt, "targetPolicy.expiresAt");
    }

    const tokenBudget = boundedPositiveInteger(
      policyObj.tokenBudget,
      "targetPolicy.tokenBudget",
      MAX_HANDOFF_TOKEN_BUDGET_WIRE,
    );

    targetPolicy = {
      assistantId: asstId,
      policyId: polId,
      policyVersion: polVersion,
      enabled,
      expiresAt,
      tokenBudget,
    };
  }

  // Coherence between targetAssistantId and targetPolicy
  if (targetPolicy !== null) {
    if (targetAssistantId === null) {
      throw new OwnerHandoffApprovalPreviewSchemaError(
        "targetPolicy",
        "cannot be present when targetAssistantId is null",
      );
    }
    if (targetPolicy.assistantId !== targetAssistantId) {
      throw new OwnerHandoffApprovalPreviewSchemaError(
        "targetPolicy.assistantId",
        "must match targetAssistantId",
      );
    }
  }

  // Effective token budget arithmetic
  let effectiveTokenBudget: number | null = null;
  if (targetPolicy === null) {
    if (root.effectiveTokenBudget !== null) {
      throw new OwnerHandoffApprovalPreviewSchemaError(
        "effectiveTokenBudget",
        "must be null when targetPolicy is null",
      );
    }
  } else {
    if (root.effectiveTokenBudget === null) {
      throw new OwnerHandoffApprovalPreviewSchemaError(
        "effectiveTokenBudget",
        "must not be null when targetPolicy is present",
      );
    }
    if (root.effectiveTokenBudget !== targetPolicy.tokenBudget) {
      throw new OwnerHandoffApprovalPreviewSchemaError(
        "effectiveTokenBudget",
        "must equal targetPolicy.tokenBudget",
      );
    }
    effectiveTokenBudget = targetPolicy.tokenBudget;
  }

  // Reference counts validation and nullability partition
  let referenceCounts: OwnerHandoffApprovalPreviewReferenceCounts | null = null;
  if (NULL_COUNTS_REASONS.has(reason)) {
    if (root.referenceCounts !== null) {
      throw new OwnerHandoffApprovalPreviewSchemaError(
        "referenceCounts",
        `must be null when reason is '${reason}'`,
      );
    }
  } else {
    if (root.referenceCounts === null) {
      throw new OwnerHandoffApprovalPreviewSchemaError(
        "referenceCounts",
        `must not be null when reason is '${reason}'`,
      );
    }
    const countsObj = objectAt(root.referenceCounts, "referenceCounts");
    exactKeys(countsObj, COUNTS_REQUIRED_KEYS, [], "referenceCounts");

    const total = nonnegativeSafeInteger(
      countsObj.total,
      "referenceCounts.total",
      MAX_OWNER_HANDOFF_APPROVAL_PREVIEW_REFERENCES,
    );
    const eligible = nonnegativeSafeInteger(
      countsObj.eligible,
      "referenceCounts.eligible",
      MAX_OWNER_HANDOFF_APPROVAL_PREVIEW_REFERENCES,
    );
    const denied = nonnegativeSafeInteger(
      countsObj.denied,
      "referenceCounts.denied",
      MAX_OWNER_HANDOFF_APPROVAL_PREVIEW_REFERENCES,
    );
    const deleted = nonnegativeSafeInteger(
      countsObj.deleted,
      "referenceCounts.deleted",
      MAX_OWNER_HANDOFF_APPROVAL_PREVIEW_REFERENCES,
    );
    const unavailable = nonnegativeSafeInteger(
      countsObj.unavailable,
      "referenceCounts.unavailable",
      MAX_OWNER_HANDOFF_APPROVAL_PREVIEW_REFERENCES,
    );

    if (total !== eligible + denied + deleted + unavailable) {
      throw new OwnerHandoffApprovalPreviewSchemaError(
        "referenceCounts",
        "total must equal eligible + denied + deleted + unavailable",
      );
    }

    referenceCounts = {
      total,
      eligible,
      denied,
      deleted,
      unavailable,
    };
  }

  // Reason-specific structural and semantic invariants
  if (reason === "target_required" && targetAssistantId !== null) {
    throw new OwnerHandoffApprovalPreviewSchemaError(
      "targetAssistantId",
      "must be null when reason is 'target_required'",
    );
  }

  if (reason === "policy_unavailable") {
    if (targetAssistantId === null) {
      throw new OwnerHandoffApprovalPreviewSchemaError(
        "targetAssistantId",
        "must not be null when reason is 'policy_unavailable'",
      );
    }
    if (targetPolicy !== null) {
      throw new OwnerHandoffApprovalPreviewSchemaError(
        "targetPolicy",
        "must be null when reason is 'policy_unavailable'",
      );
    }
  }

  if (AFTER_TARGET_POLICY_REASONS.has(reason) && targetPolicy === null) {
    throw new OwnerHandoffApprovalPreviewSchemaError(
      "targetPolicy",
      `must be present when reason is '${reason}'`,
    );
  }

  if (reason === "budget_exceeded") {
    if (effectiveTokenBudget === null) {
      throw new OwnerHandoffApprovalPreviewSchemaError(
        "effectiveTokenBudget",
        "must not be null when reason is 'budget_exceeded'",
      );
    }
    if (requestedTokenBudget <= effectiveTokenBudget) {
      throw new OwnerHandoffApprovalPreviewSchemaError(
        "requestedTokenBudget",
        "must exceed effectiveTokenBudget when reason is 'budget_exceeded'",
      );
    }
  }

  if (reason === "reference_deleted") {
    if (referenceCounts === null || referenceCounts.deleted === 0) {
      throw new OwnerHandoffApprovalPreviewSchemaError(
        "referenceCounts.deleted",
        "must be greater than 0 when reason is 'reference_deleted'",
      );
    }
  }

  if (reason === "reference_unavailable") {
    if (referenceCounts === null || referenceCounts.unavailable === 0) {
      throw new OwnerHandoffApprovalPreviewSchemaError(
        "referenceCounts.unavailable",
        "must be greater than 0 when reason is 'reference_unavailable'",
      );
    }
  }

  if (reason === "reference_denied") {
    if (referenceCounts === null || referenceCounts.denied === 0) {
      throw new OwnerHandoffApprovalPreviewSchemaError(
        "referenceCounts.denied",
        "must be greater than 0 when reason is 'reference_denied'",
      );
    }
  }

  if (
    (reason === "reference_unavailable" || reason === "reference_denied") &&
    referenceCounts !== null &&
    referenceCounts.deleted > 0
  ) {
    throw new OwnerHandoffApprovalPreviewSchemaError(
      "referenceCounts.deleted",
      "must be zero when a later reference reason is reported",
    );
  }
  if (
    reason === "reference_denied" &&
    referenceCounts !== null &&
    referenceCounts.unavailable > 0
  ) {
    throw new OwnerHandoffApprovalPreviewSchemaError(
      "referenceCounts.unavailable",
      "must be zero when reason is 'reference_denied'",
    );
  }

  if (
    AFTER_TARGET_POLICY_REASONS.has(reason) &&
    reason !== "budget_exceeded" &&
    effectiveTokenBudget !== null &&
    requestedTokenBudget > effectiveTokenBudget
  ) {
    throw new OwnerHandoffApprovalPreviewSchemaError(
      "requestedTokenBudget",
      "must not exceed effectiveTokenBudget after the budget gate",
    );
  }

  if (reason === "version_exhausted" && version !== Number.MAX_SAFE_INTEGER) {
    throw new OwnerHandoffApprovalPreviewSchemaError(
      "version",
      "must equal MAX_SAFE_INTEGER when reason is 'version_exhausted'",
    );
  }
  if (reason !== "version_exhausted" && version >= Number.MAX_SAFE_INTEGER) {
    throw new OwnerHandoffApprovalPreviewSchemaError(
      "version",
      "must be less than MAX_SAFE_INTEGER unless version is exhausted",
    );
  }

  if (reason === "eligible") {
    if (targetPolicy === null) {
      throw new OwnerHandoffApprovalPreviewSchemaError(
        "targetPolicy",
        "must be present when reason is 'eligible'",
      );
    }
    if (
      targetAssistantId === null ||
      targetPolicy.assistantId !== targetAssistantId
    ) {
      throw new OwnerHandoffApprovalPreviewSchemaError(
        "targetAssistantId",
        "must match targetPolicy assistantId when reason is 'eligible'",
      );
    }
    if (!targetPolicy.enabled) {
      throw new OwnerHandoffApprovalPreviewSchemaError(
        "targetPolicy.enabled",
        "must be enabled when reason is 'eligible'",
      );
    }
    if (
      targetPolicy.expiresAt !== null &&
      Date.parse(targetPolicy.expiresAt) <= Date.parse(checkedAt)
    ) {
      throw new OwnerHandoffApprovalPreviewSchemaError(
        "targetPolicy.expiresAt",
        "policy must not be expired when reason is 'eligible'",
      );
    }
    if (version >= Number.MAX_SAFE_INTEGER) {
      throw new OwnerHandoffApprovalPreviewSchemaError(
        "version",
        "version must be less than MAX_SAFE_INTEGER when reason is 'eligible'",
      );
    }
    if (
      effectiveTokenBudget === null ||
      requestedTokenBudget > effectiveTokenBudget
    ) {
      throw new OwnerHandoffApprovalPreviewSchemaError(
        "requestedTokenBudget",
        "must not exceed effectiveTokenBudget when reason is 'eligible'",
      );
    }
    if (referenceCounts === null) {
      throw new OwnerHandoffApprovalPreviewSchemaError(
        "referenceCounts",
        "must be present when reason is 'eligible'",
      );
    }
    if (
      referenceCounts.denied !== 0 ||
      referenceCounts.deleted !== 0 ||
      referenceCounts.unavailable !== 0 ||
      referenceCounts.total !== referenceCounts.eligible
    ) {
      throw new OwnerHandoffApprovalPreviewSchemaError(
        "referenceCounts",
        "all references must be eligible when reason is 'eligible'",
      );
    }
  }

  if (
    (reason === "target_not_authorized" || reason === "not_deliverable") &&
    (referenceCounts === null ||
      referenceCounts.denied !== 0 ||
      referenceCounts.deleted !== 0 ||
      referenceCounts.unavailable !== 0 ||
      referenceCounts.total !== referenceCounts.eligible)
  ) {
    throw new OwnerHandoffApprovalPreviewSchemaError(
      "referenceCounts",
      "all references must be eligible after reference evaluation",
    );
  }

  return {
    kind: "owner_handoff_approval_preview",
    schema: OWNER_HANDOFF_APPROVAL_PREVIEW_SCHEMA,
    vaultId,
    vaultRevision,
    checkedAt,
    handoffId,
    version,
    contentHash,
    projectId,
    targetAssistantId,
    reason,
    targetPolicy,
    requestedTokenBudget,
    effectiveTokenBudget,
    referenceCounts,
  };
}
