import { contentHashOf } from "./hashing.ts";
import { validateHandoffCapsule } from "./handoff.ts";
import {
  SENSITIVITY_RANK,
  type AccessReceiptV1,
  type AssistPolicyScope,
  type AssistantPolicyV1,
  type HandoffCapsuleV1,
  type MemoryRecordV1,
  type MemoryProposalV1,
  type MemoryType,
  type Sensitivity,
  type VaultManifest,
} from "./types.ts";
import type {
  OwnerAssistantConnectionTestResult,
  OwnerAssistantKnowledgeSimulationRequest,
  OwnerAssistantKnowledgeSimulationResult,
  OwnerAssistantContextPreviewRequest,
  OwnerAssistantContextPreviewResult,
  OwnerAssistantProfileCreateRequest,
  OwnerAssistantProfileDetailResult,
  OwnerAssistantProfileListResult,
  OwnerAssistantProfileMutationRequest,
  OwnerAssistantProfileMutationResult,
  OwnerAssistantProfileMutationStatusResult,
  OwnerAssistantProfileSummary,
  OwnerAssistantConfigResult,
  OwnerMemoryCreateRequest,
  OwnerMemoryHistoryRequest,
  OwnerMemoryHistoryResult,
  OwnerMemoryMutationOperation,
  OwnerMemoryMutationRequest,
  OwnerMemoryMutationResult,
  OwnerMemoryMutationStatusResult,
  OwnerMemoryMutationStatusValue,
  OwnerHandoffDetailResult,
  OwnerHandoffHistoryRequest,
  OwnerHandoffHistoryResult,
  OwnerHandoffListRequest,
  OwnerHandoffListResult,
  OwnerHandoffVersionResult,
  OwnerActivityFilters,
  OwnerActivityListResult,
  OwnerActivityDetailResult,
  OwnerOperationalActivityListResult,
  OwnerOperationalActivityDetailResult,
} from "./wire.ts";

export class SchemaError extends Error {
  readonly path: string;
  constructor(path: string, reason: string) {
    super(`schema[${path}]: ${reason}`);
    this.name = "SchemaError";
    this.path = path;
  }
}

export const MAX_MEMORY_RECORD_BYTES = 512 * 1024;
export const MAX_MEMORY_PROPOSAL_BYTES = 256 * 1024;
export const MAX_ASSISTANT_POLICY_BYTES = 256 * 1024;
export const MAX_ACCESS_RECEIPT_BYTES = 256 * 1024;
export const MAX_OWNER_ACTIVITY_RESPONSE_BYTES = 512 * 1024;

const MEMORY_TYPES = [
  "identity",
  "preference",
  "boundary",
  "project",
  "decision",
  "procedure",
  "commitment",
  "relationship",
  "correction",
  "temporary",
  "handoff",
  "reference",
] as const;
const MEMORY_STATUSES = [
  "proposed",
  "active",
  "disputed",
  "superseded",
  "expired",
  "deleted",
] as const;
const SENSITIVITIES = [
  "normal",
  "personal",
  "private",
  "highly_sensitive",
] as const;
const VERIFICATIONS = [
  "user_confirmed",
  "assistant_proposed",
  "imported",
  "inferred",
] as const;
const VERIFICATION_STATES = [
  "user_confirmed",
  "assistant_proposed",
  "imported",
  "inferred",
] as const;
const SCOPE_KINDS = [
  "global",
  "workspace",
  "project",
  "person",
  "organization",
  "topic",
] as const;
const CREATED_BY = [
  "user",
  "assistant_proposal",
  "import",
  "migration",
] as const;
const PROVENANCE_SOURCES = [
  "manual",
  "assistant",
  "import",
  "file",
  "migration",
] as const;
const PROPOSAL_OPERATIONS = [
  "create",
  "update",
  "supersede",
  "expire",
  "delete_request",
] as const;
const PROPOSAL_STATUSES = [
  "pending",
  "approved",
  "edited_and_approved",
  "rejected",
  "merged",
] as const;

const MEMORY_ROOT_KEYS = [
  "schemaVersion",
  "id",
  "vaultId",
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
  "contentHash",
  "version",
  "createdAt",
  "updatedAt",
  "createdBy",
] as const;
const PROPOSAL_ROOT_REQUIRED = [
  "schemaVersion",
  "id",
  "operation",
  "candidate",
  "rationale",
  "confidence",
  "source",
  "duplicateCandidateIds",
  "conflictCandidateIds",
  "sensitivityFlags",
  "status",
] as const;
const PROPOSAL_ROOT_OPTIONAL = [
  "targetMemoryId",
  "decidedAt",
  "decisionNote",
] as const;
const POLICY_ROOT_REQUIRED = [
  "schemaVersion",
  "policyId",
  "version",
  "assistantId",
  "displayName",
  "enabled",
  "defaultDecision",
  "allowedScopes",
  "deniedScopes",
  "allowedMemoryTypes",
  "deniedMemoryTypes",
  "sensitivityCeiling",
  "allowedPurposes",
  "deniedPurposes",
  "maxItems",
  "tokenBudget",
  "requirePreview",
  "writeMode",
  "createdAt",
  "updatedAt",
] as const;
const POLICY_ROOT_OPTIONAL = ["defaultProjectId", "expiresAt"] as const;
const VALIDITY_KEYS = [
  "validFrom",
  "validTo",
  "expiresAt",
  "lastReviewedAt",
  "reviewAfter",
] as const;
const RELATION_KEYS = [
  "supersedes",
  "supersededBy",
  "contradicts",
  "duplicates",
  "derivedFrom",
  "related",
] as const;
const SAFE_RESOURCE_ID = /^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/;
const CANONICAL_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const LOWER_HEX_64 = /^[0-9a-f]{64}$/;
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

type JsonObject = Record<string, unknown>;

function objectAt(value: unknown, field: string): JsonObject {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new SchemaError(field, "must be an object");
  try {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null)
      throw new SchemaError(field, "must be a plain data object");
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== "string")
        throw new SchemaError(field, "must not contain symbol fields");
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (
        descriptor === undefined ||
        !descriptor.enumerable ||
        "get" in descriptor ||
        "set" in descriptor
      )
        throw new SchemaError(field, "must contain only data fields");
    }
  } catch (error) {
    if (error instanceof SchemaError) throw error;
    throw new SchemaError(field, "must be a plain data object");
  }
  return value as JsonObject;
}

function exactKeys(
  value: JsonObject,
  required: readonly string[],
  optional: readonly string[],
  field: string,
): void {
  const allowed = new Set([...required, ...optional]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key))
      throw new SchemaError(field, "contains an unknown field");
  }
  for (const key of required) {
    if (!Object.hasOwn(value, key))
      throw new SchemaError(field, "is missing a required field");
  }
}

function hasUnpairedSurrogate(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    const unit = value.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      index++;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return true;
    }
  }
  return false;
}

function boundedText(
  value: unknown,
  field: string,
  maxBytes: number,
  allowEmpty = true,
): string {
  if (
    typeof value !== "string" ||
    (!allowEmpty && value.length === 0) ||
    value.includes("\0") ||
    hasUnpairedSurrogate(value) ||
    new TextEncoder().encode(value).byteLength > maxBytes
  )
    throw new SchemaError(field, "must be bounded UTF-8 text");
  return value;
}

function safeResourceId(value: unknown, field: string, max = 128): string {
  const id = boundedText(value, field, max, false);
  const lower = id.toLowerCase();
  if (
    !SAFE_RESOURCE_ID.test(id) ||
    RESERVED_NAMES.has(lower) ||
    /^(?:com|lpt)[1-9]$/.test(lower) ||
    lower.startsWith("tmp") ||
    lower.startsWith("temp") ||
    lower.endsWith("tmp") ||
    lower.endsWith("temp")
  )
    throw new SchemaError(field, "must be a safe resource identifier");
  return id;
}

function canonicalIso(value: unknown, field: string): string {
  const iso = boundedText(value, field, 32, false);
  const milliseconds = Date.parse(iso);
  if (
    !CANONICAL_ISO.test(iso) ||
    !Number.isFinite(milliseconds) ||
    new Date(milliseconds).toISOString() !== iso
  )
    throw new SchemaError(field, "must be a canonical finite ISO timestamp");
  return iso;
}

const OWNER_OPERATIONAL_ACTIVITY_KINDS = [
  "portable_export",
  "portable_import",
  "backup_artifact",
  "isolated_restore",
  "owner_memory_mutation",
  "owner_assistant_mutation",
  "operational_event",
] as const;
const OWNER_ACTIVITY_RECEIPT_OPERATIONS = [
  "search",
  "preview",
  "deliver",
  "read_handoff",
] as const;
const OWNER_ACTIVITY_MUTATION_OPERATIONS = [
  "create",
  "update",
  "supersede",
  "expire",
  "delete",
  "enable",
  "disable",
  "set_expiry",
  "rotate_credential",
] as const;

function isOperationalActivityKind(value: unknown): boolean {
  return (OWNER_OPERATIONAL_ACTIVITY_KINDS as readonly string[]).includes(
    value as string,
  );
}

function activityFilters(value: unknown, field: string): void {
  const root = objectAt(value, field);
  exactKeys(
    root,
    [],
    [
      "kind",
      "includeOperational",
      "assistantId",
      "operation",
      "mutationOperation",
      "eventType",
      "projectId",
      "policyVersion",
      "from",
      "to",
      "limit",
      "cursor",
    ],
    field,
  );
  if (
    root.kind !== undefined &&
    root.kind !== "receipt" &&
    root.kind !== "audit_event" &&
    !isOperationalActivityKind(root.kind)
  )
    throw new SchemaError(field, "has invalid kind");
  if (
    root.includeOperational !== undefined &&
    typeof root.includeOperational !== "boolean"
  )
    throw new SchemaError(field, "has invalid operational selector");
  if (root.mutationOperation !== undefined)
    member(
      root.mutationOperation,
      OWNER_ACTIVITY_MUTATION_OPERATIONS,
      `${field}.mutationOperation`,
    );
  const selectsOperational =
    root.includeOperational === true || isOperationalActivityKind(root.kind);
  if (root.mutationOperation !== undefined && !selectsOperational)
    throw new SchemaError(field, "has an unselected mutation operation");
  if (
    root.includeOperational === false &&
    (isOperationalActivityKind(root.kind) ||
      root.mutationOperation !== undefined)
  )
    throw new SchemaError(field, "has incompatible operational selector");
  if (root.assistantId !== undefined)
    auditIdentifier(root.assistantId, `${field}.assistantId`);
  if (root.operation !== undefined)
    member(
      root.operation,
      OWNER_ACTIVITY_RECEIPT_OPERATIONS,
      `${field}.operation`,
    );
  if (root.eventType !== undefined)
    auditIdentifier(root.eventType, `${field}.eventType`);
  if (root.projectId !== undefined)
    safeResourceId(root.projectId, `${field}.projectId`);
  if (root.policyVersion !== undefined)
    positiveInteger(
      root.policyVersion,
      `${field}.policyVersion`,
      2_147_483_647,
    );
  if (root.from !== undefined) canonicalIso(root.from, `${field}.from`);
  if (root.to !== undefined) canonicalIso(root.to, `${field}.to`);
  if (
    typeof root.from === "string" &&
    typeof root.to === "string" &&
    root.from > root.to
  )
    throw new SchemaError(field, "has reversed dates");
  if (root.limit !== undefined)
    positiveInteger(root.limit, `${field}.limit`, 100);
  if (root.cursor !== undefined)
    boundedText(root.cursor, `${field}.cursor`, 512, false);
}

export function validateOwnerActivityFilters(
  value: unknown,
): asserts value is OwnerActivityFilters {
  activityFilters(value, "activityFilters");
}

function activity(value: unknown, field: string, detail = false): void {
  const root = objectAt(value, field);
  if (root.kind === "receipt") {
    exactKeys(
      root,
      [
        "kind",
        "id",
        "timestamp",
        "assistantId",
        "operation",
        "declaredPurpose",
        "policyId",
        "policyVersion",
        "vaultRevision",
        "returnedCount",
        "redactedCount",
        "omittedCount",
        "payloadHash",
        "estimatedTokens",
        "durationMs",
      ],
      detail
        ? [
            "projectId",
            "outcome",
            "returnedRefs",
            "redactedMemoryIds",
            "omittedReasonCounts",
            "queryHash",
          ]
        : ["projectId", "outcome"],
      field,
    );
    auditIdentifier(root.id, `${field}.id`);
    canonicalIso(root.timestamp, `${field}.timestamp`);
    auditIdentifier(root.assistantId, `${field}.assistantId`);
    if (
      !["search", "preview", "deliver", "read_handoff"].includes(
        root.operation as string,
      )
    )
      throw new SchemaError(field, "has invalid operation");
    boundedText(root.declaredPurpose, `${field}.declaredPurpose`, 256, false);
    if (root.projectId !== undefined)
      safeResourceId(root.projectId, `${field}.projectId`);
    auditIdentifier(root.policyId, `${field}.policyId`);
    positiveInteger(
      root.policyVersion,
      `${field}.policyVersion`,
      2_147_483_647,
    );
    boundedText(root.vaultRevision, `${field}.vaultRevision`, 16, false);
    for (const key of [
      "returnedCount",
      "redactedCount",
      "omittedCount",
      "estimatedTokens",
      "durationMs",
    ])
      nonNegativeInteger(root[key], `${field}.${key}`, 2_147_483_647);
    if (
      typeof root.payloadHash !== "string" ||
      !LOWER_HEX_64.test(root.payloadHash)
    )
      throw new SchemaError(field, "has invalid hash");
    if (
      root.outcome !== undefined &&
      !["useful", "not_useful", "incorrect", "unknown"].includes(
        root.outcome as string,
      )
    )
      throw new SchemaError(field, "has invalid outcome");
    if (detail) {
      if (
        root.returnedRefs === undefined ||
        root.redactedMemoryIds === undefined ||
        root.omittedReasonCounts === undefined
      )
        throw new SchemaError(field, "is missing receipt detail metadata");
      {
        const refs = arrayAt(
          root.returnedRefs,
          `${field}.returnedRefs`,
          10_000,
        );
        if (refs.length !== root.returnedCount)
          throw new SchemaError(field, "has inconsistent returned refs");
        for (const [index, ref] of refs.entries()) {
          const item = objectAt(ref, `${field}.returnedRefs[${index}]`);
          exactKeys(
            item,
            ["memoryId", "version"],
            [],
            `${field}.returnedRefs[${index}]`,
          );
          safeResourceId(
            item.memoryId,
            `${field}.returnedRefs[${index}].memoryId`,
          );
          positiveInteger(
            item.version,
            `${field}.returnedRefs[${index}].version`,
            2_147_483_647,
          );
        }
      }
      resourceIdArray(
        root.redactedMemoryIds,
        `${field}.redactedMemoryIds`,
        10_000,
      );
      if ((root.redactedMemoryIds as unknown[]).length !== root.redactedCount)
        throw new SchemaError(field, "has inconsistent redacted ids");
      validateOmittedReasonCounts(root.omittedReasonCounts);
      if (
        Object.values(
          root.omittedReasonCounts as Record<string, number>,
        ).reduce((total, value) => total + value, 0) !== root.omittedCount
      )
        throw new SchemaError(field, "has inconsistent omitted reasons");
      if (
        root.queryHash !== undefined &&
        (typeof root.queryHash !== "string" ||
          !LOWER_HEX_64.test(root.queryHash))
      )
        throw new SchemaError(field, "has invalid query hash");
    }
  } else if (root.kind === "audit_event") {
    exactKeys(
      root,
      ["kind", "id", "timestamp", "eventType", "actor"],
      [
        "assistantId",
        "operation",
        "logicalTargetKind",
        "logicalTargetId",
        "status",
        "version",
        "hash",
        "durationMs",
        "counts",
        "booleans",
        "decision",
        "decisionNotePresent",
        "originalCanonicalHash",
        "targetMemoryId",
        "mutationId",
      ],
      field,
    );
    if (typeof root.id !== "string" || !LOWER_HEX_64.test(root.id))
      throw new SchemaError(field, "has invalid id");
    canonicalIso(root.timestamp, `${field}.timestamp`);
    auditIdentifier(root.eventType, `${field}.eventType`);
    if (root.actor !== "owner" && root.actor !== "assistant")
      throw new SchemaError(field, "has invalid actor");
    for (const key of [
      "assistantId",
      "operation",
      "logicalTargetKind",
      "logicalTargetId",
      "status",
    ])
      if (root[key] !== undefined)
        boundedText(root[key], `${field}.${key}`, 128, false);
    if (root.version !== undefined)
      positiveInteger(root.version, `${field}.version`, 2_147_483_647);
    if (root.durationMs !== undefined)
      nonNegativeInteger(root.durationMs, `${field}.durationMs`, 2_147_483_647);
    if (
      root.hash !== undefined &&
      (typeof root.hash !== "string" || !LOWER_HEX_64.test(root.hash))
    )
      throw new SchemaError(field, "has invalid hash");
    if (
      root.decision !== undefined &&
      !["approve", "edit_and_approve", "reject", "merge"].includes(
        root.decision as string,
      )
    )
      throw new SchemaError(field, "has invalid decision");
    if (
      root.decisionNotePresent !== undefined &&
      typeof root.decisionNotePresent !== "boolean"
    )
      throw new SchemaError(field, "has invalid decision note marker");
    if (
      root.originalCanonicalHash !== undefined &&
      (typeof root.originalCanonicalHash !== "string" ||
        !LOWER_HEX_64.test(root.originalCanonicalHash))
    )
      throw new SchemaError(field, "has invalid original hash");
    if (root.targetMemoryId !== undefined)
      safeResourceId(root.targetMemoryId, `${field}.targetMemoryId`);
    if (root.mutationId !== undefined)
      auditIdentifier(root.mutationId, `${field}.mutationId`);
    for (const key of ["counts", "booleans"])
      if (root[key] !== undefined) {
        const nested = objectAt(root[key], `${field}.${key}`);
        if (Object.keys(nested).length > 16)
          throw new SchemaError(field, "has too many metadata fields");
        for (const [name, entry] of Object.entries(nested)) {
          auditIdentifier(name, `${field}.${key}`);
          if (key === "counts")
            nonNegativeInteger(entry, `${field}.${key}.${name}`, 2_147_483_647);
          else if (typeof entry !== "boolean")
            throw new SchemaError(field, "has invalid boolean metadata");
        }
      }
    validateActivityEventShape(root, field);
  } else throw new SchemaError(field, "has invalid activity kind");
}

function validateActivityEventShape(root: JsonObject, field: string): void {
  const event = root.eventType;
  const allowed: Record<string, readonly string[]> = {
    quarantine: [],
    propose: [
      "assistantId",
      "operation",
      "status",
      "logicalTargetKind",
      "logicalTargetId",
      "counts",
      "durationMs",
    ],
    owner_memory_mutation: [
      "operation",
      "logicalTargetKind",
      "logicalTargetId",
      "mutationId",
      "targetMemoryId",
      "version",
      "hash",
    ],
    proposal_decision: [
      "operation",
      "status",
      "logicalTargetKind",
      "logicalTargetId",
      "decision",
      "decisionNotePresent",
      "counts",
      "targetMemoryId",
      "version",
      "hash",
      "booleans",
      "originalCanonicalHash",
    ],
    durable_upsert: ["logicalTargetKind", "logicalTargetId", "version", "hash"],
    delete_memory: ["logicalTargetKind", "logicalTargetId", "booleans"],
    create_policy: ["assistantId"],
    index_rebuild: ["counts"],
    owner_assistant_mutation: [
      "assistantId",
      "operation",
      "logicalTargetKind",
      "logicalTargetId",
      "mutationId",
    ],
  };
  const base = new Set([
    "kind",
    "id",
    "timestamp",
    "eventType",
    "actor",
    ...(allowed[event as string] ?? []),
  ]);
  if (Object.keys(root).some((key) => !base.has(key)))
    throw new SchemaError(field, "has cross-event metadata");
  const require = (...keys: string[]): void => {
    for (const key of keys)
      if (!Object.hasOwn(root, key))
        throw new SchemaError(field, "is missing event metadata");
  };
  const onlyCounts = (...keys: string[]): void => {
    const counts = objectAt(root.counts, `${field}.counts`);
    exactKeys(counts, keys, [], `${field}.counts`);
  };
  const onlyBooleans = (...keys: string[]): void => {
    const booleans = objectAt(root.booleans, `${field}.booleans`);
    exactKeys(booleans, keys, [], `${field}.booleans`);
  };
  if (event === "quarantine") {
    if (root.actor !== "owner")
      throw new SchemaError(field, "has invalid quarantine actor");
    return;
  }
  if (event === "propose") {
    require("assistantId", "operation", "status", "logicalTargetKind", "logicalTargetId", "counts", "durationMs");
    if (
      root.actor !== "assistant" ||
      root.logicalTargetKind !== "proposal" ||
      root.status !== "pending" ||
      !["create", "update", "supersede", "expire", "delete_request"].includes(
        root.operation as string,
      )
    )
      throw new SchemaError(field, "has invalid proposal projection");
    onlyCounts("duplicates", "conflicts");
    return;
  }
  if (event === "owner_memory_mutation") {
    require("operation", "logicalTargetKind", "logicalTargetId", "mutationId", "version", "hash");
    if (
      root.actor !== "owner" ||
      root.logicalTargetKind !== "memory" ||
      !["create", "update", "supersede", "expire"].includes(
        root.operation as string,
      )
    )
      throw new SchemaError(field, "has invalid mutation projection");
    if (
      ["create", "update"].includes(root.operation as string) &&
      Object.hasOwn(root, "targetMemoryId")
    )
      throw new SchemaError(field, "has unexpected mutation target");
    if (
      ["supersede", "expire"].includes(root.operation as string) &&
      !Object.hasOwn(root, "targetMemoryId")
    )
      throw new SchemaError(field, "is missing mutation target");
    if (
      root.operation === "expire" &&
      root.targetMemoryId !== root.logicalTargetId
    )
      throw new SchemaError(field, "has incoherent expiry target");
    return;
  }
  if (event === "proposal_decision") {
    require("operation", "status", "logicalTargetKind", "logicalTargetId", "decision", "decisionNotePresent");
    if (
      root.actor !== "owner" ||
      root.logicalTargetKind !== "proposal" ||
      !["create", "update", "supersede", "expire", "delete_request"].includes(
        root.operation as string,
      ) ||
      !["approved", "edited_and_approved", "rejected", "merged"].includes(
        root.status as string,
      )
    )
      throw new SchemaError(field, "has invalid decision projection");
    const expectedStatus: Record<string, string> = {
      approve: "approved",
      edit_and_approve: "edited_and_approved",
      reject: "rejected",
      merge: "merged",
    };
    if (root.status !== expectedStatus[root.decision as string])
      throw new SchemaError(field, "has incoherent decision status");
    const effects = [
      "targetMemoryId",
      "version",
      "hash",
      "booleans",
      "counts",
      "originalCanonicalHash",
    ].filter((key) => Object.hasOwn(root, key));
    if (root.decision === "reject" && effects.length > 0)
      throw new SchemaError(field, "has rejected decision effects");
    if (root.decision !== "reject" && root.operation === "delete_request") {
      require("targetMemoryId", "booleans");
      if (
        Object.hasOwn(root, "version") ||
        Object.hasOwn(root, "hash") ||
        Object.hasOwn(root, "counts") ||
        !isDeletionMarker(root.booleans)
      )
        throw new SchemaError(field, "has incoherent deletion decision");
    }
    if (root.decision !== "reject" && root.operation !== "delete_request") {
      require("targetMemoryId", "version", "hash");
      if (Object.hasOwn(root, "booleans"))
        throw new SchemaError(field, "has incoherent application decision");
    }
    if (root.counts !== undefined) {
      if (root.decision !== "merge")
        throw new SchemaError(field, "has incoherent duplicate count");
      onlyCounts("duplicateIds");
    }
    if (root.booleans !== undefined) onlyBooleans("deleted");
    if (
      root.decision === "merge" &&
      ((root.operation !== "create" && root.operation !== "update") ||
        !Object.hasOwn(root, "counts") ||
        (objectAt(root.counts, `${field}.counts`).duplicateIds as number) < 1)
    )
      throw new SchemaError(field, "has incoherent merge decision");
    if (
      root.originalCanonicalHash !== undefined &&
      root.decision !== "edit_and_approve"
    )
      throw new SchemaError(field, "has incoherent edit hash");
    return;
  }
  if (event === "durable_upsert") {
    require("logicalTargetKind", "logicalTargetId", "version", "hash");
    if (root.actor !== "owner" || root.logicalTargetKind !== "memory")
      throw new SchemaError(field, "has invalid upsert projection");
    return;
  }
  if (event === "delete_memory") {
    require("logicalTargetKind", "logicalTargetId", "booleans");
    if (root.actor !== "owner" || root.logicalTargetKind !== "memory")
      throw new SchemaError(field, "has invalid deletion projection");
    onlyBooleans(
      "tombstoned",
      "alreadyTombstoned",
      "removedCanonical",
      "indexPurged",
      "cleanupPending",
    );
    return;
  }
  if (event === "create_policy") {
    require("assistantId");
    if (root.actor !== "owner")
      throw new SchemaError(field, "has invalid policy projection");
    return;
  }
  if (event === "index_rebuild") {
    require("counts");
    if (root.actor !== "owner")
      throw new SchemaError(field, "has invalid rebuild projection");
    onlyCounts("entries");
    return;
  }
  if (event === "owner_assistant_mutation") {
    require("assistantId", "operation", "logicalTargetKind", "logicalTargetId", "mutationId");
    if (
      root.actor !== "owner" ||
      root.logicalTargetKind !== "mutation" ||
      ![
        "create",
        "update",
        "enable",
        "disable",
        "set_expiry",
        "rotate_credential",
      ].includes(root.operation as string)
    )
      throw new SchemaError(field, "has invalid assistant mutation projection");
    return;
  }
  throw new SchemaError(field, "has unsupported event type");
}

function isDeletionMarker(value: unknown): boolean {
  const row = objectAt(value, "decision.booleans");
  return Object.keys(row).length === 1 && row.deleted === true;
}

export function validateOwnerActivityListResult(
  value: unknown,
): asserts value is OwnerActivityListResult {
  const root = objectAt(value, "activityList");
  exactKeys(
    root,
    [
      "kind",
      "schema",
      "vaultId",
      "vaultRevision",
      "normalizedFilters",
      "activities",
    ],
    ["nextCursor"],
    "activityList",
  );
  if (
    root.kind !== "owner_activity_list" ||
    root.schema !== "memori-owner-activity-list/1"
  )
    throw new SchemaError("activityList", "has invalid envelope");
  safeResourceId(root.vaultId, "activityList.vaultId");
  boundedText(root.vaultRevision, "activityList.vaultRevision", 16, false);
  activityFilters(root.normalizedFilters, "activityList.normalizedFilters");
  const filters = root.normalizedFilters as JsonObject;
  if (
    filters.includeOperational === true ||
    isOperationalActivityKind(filters.kind)
  )
    throw new SchemaError(
      "activityList.normalizedFilters",
      "must select legacy activity",
    );
  const rows = arrayAt(root.activities, "activityList.activities", 100);
  const ids = new Set<string>();
  for (const [index, row] of rows.entries()) {
    activity(row, `activityList.activities[${index}]`);
    const id = (row as Record<string, unknown>).id as string;
    if (ids.has(id))
      throw new SchemaError("activityList.activities", "has duplicate ids");
    ids.add(id);
  }
  if (root.nextCursor !== undefined)
    boundedText(root.nextCursor, "activityList.nextCursor", 512, false);
  serializedBytes(root, "activityList", MAX_OWNER_ACTIVITY_RESPONSE_BYTES);
}

const PORTABLE_TRANSACTION_ID = /^ptx_[0-9a-f]{32}$/;
const MEMORY_MUTATION_RETAINED_STATUSES = [
  "committed",
  "committed_with_index_rebuild_required",
] as const;
const MEMORY_MUTATION_DELETE_STATUSES = [
  "committed",
  "cleanup_pending",
] as const;
const ISOLATED_RESTORE_STATUSES = [
  "unknown",
  "pending",
  "complete",
  "cleanup_pending",
  "unavailable",
] as const;

function lowerHex64(value: unknown, field: string): void {
  if (typeof value !== "string" || !LOWER_HEX_64.test(value))
    throw new SchemaError(field, "must be lowercase hex sha256");
}

function operationalMemoryMutation(row: JsonObject, field: string): void {
  const common = [
    "kind",
    "id",
    "mutationId",
    "operation",
    "status",
    "appliedAt",
    "memoryId",
  ];
  const operation = row.operation;
  if (operation === "create")
    exactKeys(row, [...common, "version", "contentHash"], [], field);
  else if (
    operation === "update" ||
    operation === "expire" ||
    operation === "supersede"
  )
    exactKeys(
      row,
      [...common, "targetMemoryId", "version", "contentHash"],
      [],
      field,
    );
  else if (operation === "delete")
    exactKeys(row, [...common, "targetMemoryId", "deleted"], [], field);
  else throw new SchemaError(field, "has invalid mutation operation");
  member(
    row.status,
    operation === "delete"
      ? MEMORY_MUTATION_DELETE_STATUSES
      : MEMORY_MUTATION_RETAINED_STATUSES,
    `${field}.status`,
  );
  safeResourceId(row.id, `${field}.id`, 128);
  safeResourceId(row.mutationId, `${field}.mutationId`, 128);
  if (row.id !== row.mutationId)
    throw new SchemaError(field, "has incoherent mutation identity");
  safeResourceId(row.memoryId, `${field}.memoryId`, 128);
  canonicalIso(row.appliedAt, `${field}.appliedAt`);
  if (operation === "create") {
    positiveInteger(row.version, `${field}.version`, 2_147_483_647);
    lowerHex64(row.contentHash, `${field}.contentHash`);
  } else if (
    operation === "update" ||
    operation === "expire" ||
    operation === "supersede"
  ) {
    safeResourceId(row.targetMemoryId, `${field}.targetMemoryId`, 128);
    positiveInteger(row.version, `${field}.version`, 2_147_483_647);
    lowerHex64(row.contentHash, `${field}.contentHash`);
    if (operation === "supersede") {
      if (row.targetMemoryId === row.memoryId)
        throw new SchemaError(field, "must supersede a distinct memory");
    } else if (row.targetMemoryId !== row.memoryId)
      throw new SchemaError(field, "has incoherent mutation target");
  } else {
    if (row.targetMemoryId !== row.memoryId)
      throw new SchemaError(field, "has incoherent deletion target");
    if (row.deleted !== true)
      throw new SchemaError(field, "must mark the deletion");
  }
}

function operationalAssistantMutation(row: JsonObject, field: string): void {
  const common = [
    "kind",
    "id",
    "mutationId",
    "assistantId",
    "operation",
    "status",
    "policyVersion",
    "appliedAt",
  ];
  const operation = row.operation;
  if (
    operation === "create" ||
    operation === "enable" ||
    operation === "disable"
  )
    exactKeys(row, common, [], field);
  else if (operation === "update" || operation === "set_expiry")
    exactKeys(row, common, ["expiresAt"], field);
  else if (operation === "rotate_credential")
    exactKeys(row, [...common, "credentialRotated"], [], field);
  else throw new SchemaError(field, "has invalid assistant mutation operation");
  if (row.status !== "committed")
    throw new SchemaError(field, "must be committed");
  safeResourceId(row.id, `${field}.id`, 128);
  safeResourceId(row.mutationId, `${field}.mutationId`, 128);
  if (row.id !== row.mutationId)
    throw new SchemaError(field, "has incoherent mutation identity");
  safeResourceId(row.assistantId, `${field}.assistantId`, 64);
  positiveInteger(row.policyVersion, `${field}.policyVersion`, 2_147_483_647);
  canonicalIso(row.appliedAt, `${field}.appliedAt`);
  if (
    (operation === "update" || operation === "set_expiry") &&
    Object.hasOwn(row, "expiresAt")
  )
    canonicalIso(row.expiresAt, `${field}.expiresAt`);
  if (operation === "rotate_credential" && row.credentialRotated !== true)
    throw new SchemaError(field, "must mark the rotation");
}

function operationalActivity(value: unknown, field: string): void {
  const row = objectAt(value, field);
  if (row.kind === "operational_event") {
    const common = [
      "kind",
      "id",
      "observedAt",
      "operationKind",
      "operationId",
      "state",
    ];
    if (row.operationKind === "portable_export")
      exactKeys(row, [...common, "planHash", "outputHash"], [], field);
    else if (row.operationKind === "portable_import")
      exactKeys(row, [...common, "transactionId", "planHash"], [], field);
    else if (row.operationKind === "backup_artifact")
      exactKeys(
        row,
        [...common, "artifactId", "fileHash", "sourceRevision", "byteLength"],
        [],
        field,
      );
    else if (row.operationKind === "isolated_restore")
      exactKeys(
        row,
        [
          ...common,
          "planHash",
          "restorePlanHash",
          "fileHash",
          "sourceRevision",
        ],
        [],
        field,
      );
    else throw new SchemaError(field, "has invalid operational event kind");
    lowerHex64(row.id, `${field}.id`);
    lowerHex64(row.operationId, `${field}.operationId`);
    canonicalIso(row.observedAt, `${field}.observedAt`);
    if (row.operationKind === "portable_export") {
      if (row.state !== "published")
        throw new SchemaError(field, "has invalid export state");
      lowerHex64(row.planHash, `${field}.planHash`);
      lowerHex64(row.outputHash, `${field}.outputHash`);
    } else if (row.operationKind === "portable_import") {
      member(row.state, ["committed", "cleanup_pending"], `${field}.state`);
      if (
        typeof row.transactionId !== "string" ||
        !PORTABLE_TRANSACTION_ID.test(row.transactionId)
      )
        throw new SchemaError(field, "has invalid transaction identifier");
      lowerHex64(row.planHash, `${field}.planHash`);
    } else if (row.operationKind === "backup_artifact") {
      if (row.state !== "published")
        throw new SchemaError(field, "has invalid artifact state");
      lowerHex64(row.artifactId, `${field}.artifactId`);
      if (row.operationId !== row.artifactId)
        throw new SchemaError(field, "has incoherent artifact identity");
      lowerHex64(row.fileHash, `${field}.fileHash`);
      nonNegativeInteger(
        row.sourceRevision,
        `${field}.sourceRevision`,
        2_147_483_647,
      );
      positiveInteger(row.byteLength, `${field}.byteLength`, 67_108_864);
    } else {
      member(row.state, ["complete", "cleanup_pending"], `${field}.state`);
      lowerHex64(row.planHash, `${field}.planHash`);
      if (row.operationId !== row.planHash)
        throw new SchemaError(field, "has incoherent restore identity");
      lowerHex64(row.restorePlanHash, `${field}.restorePlanHash`);
      lowerHex64(row.fileHash, `${field}.fileHash`);
      nonNegativeInteger(
        row.sourceRevision,
        `${field}.sourceRevision`,
        2_147_483_647,
      );
    }
  } else if (row.kind === "portable_export") {
    exactKeys(
      row,
      ["kind", "id", "state", "planHash", "outputHash", "preparedAt"],
      [],
      field,
    );
    if (row.state !== "recorded_attempt")
      throw new SchemaError(field, "has invalid export state");
    lowerHex64(row.id, `${field}.id`);
    lowerHex64(row.planHash, `${field}.planHash`);
    lowerHex64(row.outputHash, `${field}.outputHash`);
    canonicalIso(row.preparedAt, `${field}.preparedAt`);
  } else if (row.kind === "portable_import") {
    if (row.state === "pending")
      exactKeys(
        row,
        [
          "kind",
          "id",
          "transactionId",
          "planHash",
          "state",
          "preparedAt",
          "admittedAt",
        ],
        [],
        field,
      );
    else if (row.state === "committed" || row.state === "cleanup_pending")
      exactKeys(
        row,
        [
          "kind",
          "id",
          "transactionId",
          "planHash",
          "state",
          "preparedAt",
          "admittedAt",
          "committedAt",
        ],
        [],
        field,
      );
    else if (row.state === "compacted_outcome")
      exactKeys(
        row,
        ["kind", "id", "transactionId", "planHash", "state"],
        [],
        field,
      );
    else throw new SchemaError(field, "has invalid import state");
    lowerHex64(row.id, `${field}.id`);
    if (
      typeof row.transactionId !== "string" ||
      !PORTABLE_TRANSACTION_ID.test(row.transactionId)
    )
      throw new SchemaError(field, "has invalid transaction identifier");
    lowerHex64(row.planHash, `${field}.planHash`);
    if (row.state !== "compacted_outcome") {
      canonicalIso(row.preparedAt, `${field}.preparedAt`);
      canonicalIso(row.admittedAt, `${field}.admittedAt`);
      if (row.state !== "pending")
        canonicalIso(row.committedAt, `${field}.committedAt`);
    }
  } else if (row.kind === "backup_artifact") {
    exactKeys(
      row,
      [
        "kind",
        "id",
        "filenameHash",
        "fileHash",
        "vaultId",
        "sourceRevision",
        "byteLength",
      ],
      [],
      field,
    );
    lowerHex64(row.id, `${field}.id`);
    lowerHex64(row.filenameHash, `${field}.filenameHash`);
    lowerHex64(row.fileHash, `${field}.fileHash`);
    safeResourceId(row.vaultId, `${field}.vaultId`, 128);
    nonNegativeInteger(
      row.sourceRevision,
      `${field}.sourceRevision`,
      2_147_483_647,
    );
    positiveInteger(row.byteLength, `${field}.byteLength`, 67_108_864);
  } else if (row.kind === "isolated_restore") {
    exactKeys(
      row,
      [
        "kind",
        "id",
        "planHash",
        "restorePlanHash",
        "fileHash",
        "sourceRevision",
        "recordCount",
        "policyCount",
        "tombstoneCount",
        "status",
      ],
      [],
      field,
    );
    lowerHex64(row.id, `${field}.id`);
    lowerHex64(row.planHash, `${field}.planHash`);
    lowerHex64(row.restorePlanHash, `${field}.restorePlanHash`);
    lowerHex64(row.fileHash, `${field}.fileHash`);
    nonNegativeInteger(
      row.sourceRevision,
      `${field}.sourceRevision`,
      2_147_483_647,
    );
    nonNegativeInteger(row.recordCount, `${field}.recordCount`, 10_000);
    nonNegativeInteger(row.policyCount, `${field}.policyCount`, 1_024);
    nonNegativeInteger(row.tombstoneCount, `${field}.tombstoneCount`, 10_000);
    member(row.status, ISOLATED_RESTORE_STATUSES, `${field}.status`);
  } else if (row.kind === "owner_memory_mutation")
    operationalMemoryMutation(row, field);
  else if (row.kind === "owner_assistant_mutation")
    operationalAssistantMutation(row, field);
  else throw new SchemaError(field, "has invalid operational kind");
}

function activityCoverageV2(value: unknown, field: string): void {
  const coverage = objectAt(value, field);
  exactKeys(
    coverage,
    [
      "historicalComplete",
      "receipts",
      "auditEvents",
      "portableExport",
      "portableImport",
      "backupArtifact",
      "isolatedRestore",
      "ownerMemoryMutation",
      "ownerAssistantMutation",
    ],
    [],
    field,
  );
  if (coverage.historicalComplete !== false)
    throw new SchemaError(field, "cannot claim complete history");
  for (const source of ["receipts", "auditEvents"]) {
    const log = objectAt(coverage[source], `${field}.${source}`);
    exactKeys(
      log,
      ["scope", "capturedCount", "entryLimit", "byteLimit"],
      [],
      `${field}.${source}`,
    );
    if (log.scope !== "full_bounded_log")
      throw new SchemaError(`${field}.${source}`, "has invalid log scope");
    nonNegativeInteger(
      log.capturedCount,
      `${field}.${source}.capturedCount`,
      10_000,
    );
    if (log.entryLimit !== 10_000 || log.byteLimit !== 8_388_608)
      throw new SchemaError(`${field}.${source}`, "has invalid log bounds");
  }
  const portableExport = objectAt(
    coverage.portableExport,
    `${field}.portableExport`,
  );
  exactKeys(portableExport, ["scope", "limit"], [], `${field}.portableExport`);
  if (
    portableExport.scope !== "recent_recorded_attempts" ||
    portableExport.limit !== 32
  )
    throw new SchemaError(`${field}.portableExport`, "is invalid");
  const portableImport = objectAt(
    coverage.portableImport,
    `${field}.portableImport`,
  );
  exactKeys(
    portableImport,
    ["scope", "recentLimit", "pendingLimit"],
    [],
    `${field}.portableImport`,
  );
  if (
    portableImport.scope !== "current_journal_plus_recent_checkpoint" ||
    portableImport.recentLimit !== 32 ||
    portableImport.pendingLimit !== 1
  )
    throw new SchemaError(`${field}.portableImport`, "is invalid");
  const backupArtifact = objectAt(
    coverage.backupArtifact,
    `${field}.backupArtifact`,
  );
  exactKeys(
    backupArtifact,
    ["scope", "directory", "artifactLimit", "aggregateByteLimit"],
    [],
    `${field}.backupArtifact`,
  );
  if (
    backupArtifact.scope !== "current_artifacts" ||
    (backupArtifact.directory !== "present" &&
      backupArtifact.directory !== "absent") ||
    backupArtifact.artifactLimit !== 32 ||
    backupArtifact.aggregateByteLimit !== 67_108_864
  )
    throw new SchemaError(`${field}.backupArtifact`, "is invalid");
  const isolatedRestore = objectAt(
    coverage.isolatedRestore,
    `${field}.isolatedRestore`,
  );
  if (isolatedRestore.scope === "unavailable")
    exactKeys(isolatedRestore, ["scope"], [], `${field}.isolatedRestore`);
  else if (isolatedRestore.scope === "current_prepared_registry") {
    exactKeys(
      isolatedRestore,
      ["scope", "registry", "planLimit", "statuses"],
      [],
      `${field}.isolatedRestore`,
    );
    if (
      (isolatedRestore.registry !== "present" &&
        isolatedRestore.registry !== "absent") ||
      isolatedRestore.planLimit !== 32 ||
      isolatedRestore.statuses !== "current_configured_destination_proof"
    )
      throw new SchemaError(`${field}.isolatedRestore`, "is invalid");
  } else throw new SchemaError(`${field}.isolatedRestore`, "has invalid scope");
  for (const source of ["ownerMemoryMutation", "ownerAssistantMutation"]) {
    const mutation = objectAt(coverage[source], `${field}.${source}`);
    exactKeys(mutation, ["scope", "limit"], [], `${field}.${source}`);
    if (mutation.scope !== "recent_durable_outcomes" || mutation.limit !== 32)
      throw new SchemaError(`${field}.${source}`, "is invalid");
  }
}

export function validateOwnerOperationalActivityListResult(
  value: unknown,
): asserts value is OwnerOperationalActivityListResult {
  const root = objectAt(value, "activityList");
  exactKeys(
    root,
    [
      "kind",
      "schema",
      "vaultId",
      "vaultRevision",
      "normalizedFilters",
      "coverage",
      "activities",
    ],
    ["nextCursor"],
    "activityList",
  );
  if (
    root.kind !== "owner_activity_list" ||
    root.schema !== "memori-owner-activity-list/2"
  )
    throw new SchemaError("activityList", "has invalid envelope");
  safeResourceId(root.vaultId, "activityList.vaultId");
  boundedText(root.vaultRevision, "activityList.vaultRevision", 16, false);
  const filters = objectAt(
    root.normalizedFilters,
    "activityList.normalizedFilters",
  );
  activityFilters(filters, "activityList.normalizedFilters");
  if (
    filters.includeOperational !== true &&
    !isOperationalActivityKind(filters.kind)
  )
    throw new SchemaError(
      "activityList.normalizedFilters",
      "must select operational activity",
    );
  activityCoverageV2(root.coverage, "activityList.coverage");
  const ids = new Set<string>();
  const counts = new Map<string, number>();
  for (const [index, row] of arrayAt(
    root.activities,
    "activityList.activities",
    100,
  ).entries()) {
    const kind = (row as JsonObject).kind;
    if (kind === "receipt" || kind === "audit_event")
      activity(row, `activityList.activities[${index}]`);
    else operationalActivity(row, `activityList.activities[${index}]`);
    const id = `${kind}:${String((row as JsonObject).id)}`;
    if (ids.has(id))
      throw new SchemaError("activityList.activities", "has duplicate ids");
    ids.add(id);
    const source =
      kind === "audit_event" || kind === "operational_event"
        ? "audit_physical"
        : kind === "portable_import"
          ? (row as JsonObject).state === "pending"
            ? "import_pending"
            : "import_completed"
          : String(kind);
    counts.set(source, (counts.get(source) ?? 0) + 1);
  }
  const coverage = root.coverage as JsonObject;
  const receiptCoverage = coverage.receipts as JsonObject;
  const eventCoverage = coverage.auditEvents as JsonObject;
  const backupCoverage = coverage.backupArtifact as JsonObject;
  const restoreCoverage = coverage.isolatedRestore as JsonObject;
  const limits: Array<[string, number]> = [
    ["receipt", receiptCoverage.capturedCount as number],
    ["audit_physical", eventCoverage.capturedCount as number],
    ["portable_export", 32],
    ["import_pending", 1],
    ["import_completed", 32],
    ["backup_artifact", backupCoverage.directory === "absent" ? 0 : 32],
    [
      "isolated_restore",
      restoreCoverage.scope === "unavailable" ||
      restoreCoverage.registry === "absent"
        ? 0
        : 32,
    ],
    ["owner_memory_mutation", 32],
    ["owner_assistant_mutation", 32],
  ];
  if (limits.some(([source, limit]) => (counts.get(source) ?? 0) > limit))
    throw new SchemaError("activityList.activities", "exceeds source coverage");
  if (root.nextCursor !== undefined)
    boundedText(root.nextCursor, "activityList.nextCursor", 512, false);
  serializedBytes(root, "activityList", MAX_OWNER_ACTIVITY_RESPONSE_BYTES);
}

export function validateOwnerOperationalActivityDetailResult(
  value: unknown,
): asserts value is OwnerOperationalActivityDetailResult {
  const root = objectAt(value, "activityDetail");
  exactKeys(
    root,
    ["kind", "schema", "vaultId", "vaultRevision", "activity"],
    [],
    "activityDetail",
  );
  if (
    root.kind !== "owner_activity_detail" ||
    root.schema !== "memori-owner-activity-detail/2"
  )
    throw new SchemaError("activityDetail", "has invalid envelope");
  safeResourceId(root.vaultId, "activityDetail.vaultId");
  boundedText(root.vaultRevision, "activityDetail.vaultRevision", 16, false);
  operationalActivity(root.activity, "activityDetail.activity");
  serializedBytes(root, "activityDetail", MAX_OWNER_ACTIVITY_RESPONSE_BYTES);
}

export function validateOwnerActivityDetailResult(
  value: unknown,
): asserts value is OwnerActivityDetailResult {
  const root = objectAt(value, "activityDetail");
  exactKeys(
    root,
    ["kind", "schema", "vaultId", "vaultRevision", "activity"],
    [],
    "activityDetail",
  );
  if (
    root.kind !== "owner_activity_detail" ||
    root.schema !== "memori-owner-activity-detail/1"
  )
    throw new SchemaError("activityDetail", "has invalid envelope");
  safeResourceId(root.vaultId, "activityDetail.vaultId");
  boundedText(root.vaultRevision, "activityDetail.vaultRevision", 16, false);
  activity(root.activity, "activityDetail.activity", true);
  serializedBytes(root, "activityDetail", MAX_OWNER_ACTIVITY_RESPONSE_BYTES);
}

function finiteUnit(value: unknown, field: string): void {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > 1
  )
    throw new SchemaError(field, "must be a finite number in [0,1]");
}

function positiveInteger(value: unknown, field: string, max: number): void {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > max
  )
    throw new SchemaError(field, "must be a bounded positive integer");
}

function nonNegativeInteger(value: unknown, field: string, max: number): void {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > max
  )
    throw new SchemaError(field, "must be a bounded non-negative integer");
}

function member(
  value: unknown,
  values: readonly string[],
  field: string,
): string {
  if (typeof value !== "string" || !values.includes(value))
    throw new SchemaError(field, "must be a known enum value");
  return value;
}

function arrayAt(value: unknown, field: string, max: number): unknown[] {
  if (!Array.isArray(value))
    throw new SchemaError(field, "must be a bounded array");
  try {
    if (
      Object.getPrototypeOf(value) !== Array.prototype ||
      !Number.isSafeInteger(value.length) ||
      value.length > max
    )
      throw new SchemaError(field, "must be a bounded data array");
    const keys = Reflect.ownKeys(value);
    if (keys.length !== value.length + 1)
      throw new SchemaError(field, "must be a dense data array");
    for (const key of keys) {
      if (key === "length") continue;
      if (
        typeof key !== "string" ||
        !/^(?:0|[1-9]\d*)$/.test(key) ||
        Number(key) >= value.length
      )
        throw new SchemaError(field, "must not contain extra array fields");
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (
        descriptor === undefined ||
        !descriptor.enumerable ||
        "get" in descriptor ||
        "set" in descriptor
      )
        throw new SchemaError(field, "must contain only array data fields");
    }
  } catch (error) {
    if (error instanceof SchemaError) throw error;
    throw new SchemaError(field, "must be a bounded data array");
  }
  return value;
}

function textArray(
  value: unknown,
  field: string,
  maxItems: number,
  maxBytes: number,
): void {
  const seen = new Set<string>();
  for (const [index, item] of arrayAt(value, field, maxItems).entries()) {
    const text = boundedText(item, `${field}[${index}]`, maxBytes, false);
    if (seen.has(text))
      throw new SchemaError(field, "must not contain duplicate values");
    seen.add(text);
  }
}

function resourceIdArray(
  value: unknown,
  field: string,
  maxItems: number,
): void {
  const seen = new Set<string>();
  for (const [index, item] of arrayAt(value, field, maxItems).entries()) {
    const id = safeResourceId(item, `${field}[${index}]`);
    if (seen.has(id))
      throw new SchemaError(field, "must not contain duplicate identifiers");
    seen.add(id);
  }
}

function optionalCanonicalIso(
  root: JsonObject,
  key: string,
  field: string,
): void {
  if (Object.hasOwn(root, key)) canonicalIso(root[key], field);
}

function validateScope(value: unknown, field: string): void {
  const scope = objectAt(value, field);
  exactKeys(scope, ["kind"], ["id", "label"], field);
  const kind = member(scope.kind, SCOPE_KINDS, `${field}.kind`);
  const hasId = Object.hasOwn(scope, "id");
  if (kind === "global" && hasId)
    throw new SchemaError(`${field}.id`, "must be absent for global scope");
  if (kind !== "global" && !hasId)
    throw new SchemaError(`${field}.id`, "is required for non-global scope");
  if (hasId) safeResourceId(scope.id, `${field}.id`, 128);
  if (Object.hasOwn(scope, "label"))
    boundedText(scope.label, `${field}.label`, 256, false);
}

function validateProvenance(value: unknown): void {
  for (const [index, entry] of arrayAt(value, "provenance", 256).entries()) {
    const field = `provenance[${index}]`;
    const provenance = objectAt(entry, field);
    exactKeys(
      provenance,
      ["sourceType", "observedAt"],
      [
        "assistantId",
        "sessionId",
        "conversationId",
        "sourcePath",
        "sourceExcerpt",
        "sourceHash",
      ],
      field,
    );
    member(provenance.sourceType, PROVENANCE_SOURCES, `${field}.sourceType`);
    canonicalIso(provenance.observedAt, `${field}.observedAt`);
    for (const key of ["assistantId", "sessionId", "conversationId"] as const) {
      if (Object.hasOwn(provenance, key))
        safeResourceId(provenance[key], `${field}.${key}`, 256);
    }
    if (Object.hasOwn(provenance, "sourcePath"))
      boundedText(provenance.sourcePath, `${field}.sourcePath`, 4096, false);
    if (Object.hasOwn(provenance, "sourceExcerpt"))
      boundedText(provenance.sourceExcerpt, `${field}.sourceExcerpt`, 8000);
    if (
      Object.hasOwn(provenance, "sourceHash") &&
      (typeof provenance.sourceHash !== "string" ||
        !LOWER_HEX_64.test(provenance.sourceHash))
    )
      throw new SchemaError(`${field}.sourceHash`, "must be lowercase SHA-256");
  }
}

function validateValidity(value: unknown): void {
  const validity = objectAt(value, "validity");
  exactKeys(validity, [], VALIDITY_KEYS, "validity");
  for (const key of VALIDITY_KEYS)
    optionalCanonicalIso(validity, key, `validity.${key}`);
}

function validateSharing(value: unknown): void {
  const sharing = objectAt(value, "sharing");
  exactKeys(
    sharing,
    [
      "defaultDecision",
      "allowedAssistantIds",
      "deniedAssistantIds",
      "allowedPurposes",
      "deniedPurposes",
      "allowedProjectIds",
    ],
    [],
    "sharing",
  );
  member(sharing.defaultDecision, ["deny", "allow"], "sharing.defaultDecision");
  resourceIdArray(
    sharing.allowedAssistantIds,
    "sharing.allowedAssistantIds",
    1024,
  );
  resourceIdArray(
    sharing.deniedAssistantIds,
    "sharing.deniedAssistantIds",
    1024,
  );
  textArray(sharing.allowedPurposes, "sharing.allowedPurposes", 1024, 256);
  textArray(sharing.deniedPurposes, "sharing.deniedPurposes", 1024, 256);
  resourceIdArray(sharing.allowedProjectIds, "sharing.allowedProjectIds", 1024);
}

function validateRelations(value: unknown): void {
  const relations = objectAt(value, "relations");
  exactKeys(relations, RELATION_KEYS, [], "relations");
  for (const key of RELATION_KEYS)
    resourceIdArray(relations[key], `relations.${key}`, 4096);
}

function validateProposalCandidate(value: unknown): void {
  const candidate = objectAt(value, "candidate");
  exactKeys(
    candidate,
    ["canonicalText"],
    ["title", "type", "scope", "sensitivity", "tags"],
    "candidate",
  );
  boundedText(
    candidate.canonicalText,
    "candidate.canonicalText",
    32_000,
    false,
  );
  if (Object.hasOwn(candidate, "title"))
    boundedText(candidate.title, "candidate.title", 512);
  if (Object.hasOwn(candidate, "type"))
    member(candidate.type, MEMORY_TYPES, "candidate.type");
  if (Object.hasOwn(candidate, "scope"))
    validateScope(candidate.scope, "candidate.scope");
  if (Object.hasOwn(candidate, "sensitivity"))
    member(candidate.sensitivity, SENSITIVITIES, "candidate.sensitivity");
  if (Object.hasOwn(candidate, "tags"))
    textArray(candidate.tags, "candidate.tags", 256, 128);
}

function validateProposalSource(value: unknown): void {
  const source = objectAt(value, "source");
  exactKeys(
    source,
    ["assistantId", "createdAt"],
    ["sessionId", "excerpt", "sourceHash"],
    "source",
  );
  if (source.assistantId !== "owner")
    safeResourceId(source.assistantId, "source.assistantId", 64);
  if (Object.hasOwn(source, "sessionId"))
    safeResourceId(source.sessionId, "source.sessionId", 256);
  if (Object.hasOwn(source, "excerpt"))
    boundedText(source.excerpt, "source.excerpt", 8_000);
  if (
    Object.hasOwn(source, "sourceHash") &&
    (typeof source.sourceHash !== "string" ||
      !LOWER_HEX_64.test(source.sourceHash))
  )
    throw new SchemaError("source.sourceHash", "must be lowercase SHA-256");
  canonicalIso(source.createdAt, "source.createdAt");
}

/** Strict exact validation for persisted, owner-reviewed MemoryProposalV1 DTOs. */
export function validateMemoryProposal(
  value: unknown,
): asserts value is MemoryProposalV1 {
  const proposal = objectAt(value, "proposal");
  exactKeys(
    proposal,
    PROPOSAL_ROOT_REQUIRED,
    PROPOSAL_ROOT_OPTIONAL,
    "proposal",
  );
  if (proposal.schemaVersion !== 1)
    throw new SchemaError("proposal.schemaVersion", "must be 1");
  safeResourceId(proposal.id, "proposal.id");
  const operation = member(
    proposal.operation,
    PROPOSAL_OPERATIONS,
    "proposal.operation",
  );
  const hasTarget = Object.hasOwn(proposal, "targetMemoryId");
  if (operation === "create" && hasTarget)
    throw new SchemaError(
      "proposal.targetMemoryId",
      "must be absent for create proposals",
    );
  if (operation !== "create" && !hasTarget)
    throw new SchemaError(
      "proposal.targetMemoryId",
      "is required for non-create proposals",
    );
  if (hasTarget)
    safeResourceId(proposal.targetMemoryId, "proposal.targetMemoryId");
  validateProposalCandidate(proposal.candidate);
  boundedText(proposal.rationale, "proposal.rationale", 8_000, false);
  finiteUnit(proposal.confidence, "proposal.confidence");
  validateProposalSource(proposal.source);
  resourceIdArray(
    proposal.duplicateCandidateIds,
    "proposal.duplicateCandidateIds",
    256,
  );
  resourceIdArray(
    proposal.conflictCandidateIds,
    "proposal.conflictCandidateIds",
    256,
  );
  textArray(proposal.sensitivityFlags, "proposal.sensitivityFlags", 64, 256);
  const status = member(proposal.status, PROPOSAL_STATUSES, "proposal.status");
  const hasDecisionAt = Object.hasOwn(proposal, "decidedAt");
  const hasDecisionNote = Object.hasOwn(proposal, "decisionNote");
  if (status === "pending") {
    if (hasDecisionAt || hasDecisionNote)
      throw new SchemaError(
        "proposal.status",
        "pending proposals must not contain a decision",
      );
  } else {
    if (!hasDecisionAt)
      throw new SchemaError(
        "proposal.decidedAt",
        "is required for decided proposals",
      );
    canonicalIso(proposal.decidedAt, "proposal.decidedAt");
    if (hasDecisionNote)
      boundedText(proposal.decisionNote, "proposal.decisionNote", 4_000, false);
  }

  let serialized: string;
  try {
    serialized = JSON.stringify(proposal);
  } catch {
    throw new SchemaError("proposal", "must be serializable JSON data");
  }
  if (Buffer.byteLength(serialized, "utf8") > MAX_MEMORY_PROPOSAL_BYTES)
    throw new SchemaError(
      "proposal",
      "exceeds the maximum serialized byte length",
    );
}

/** Strict exact structural validation for the persisted MemoryRecordV1 DTO. */
export function validateMemoryRecord(
  value: unknown,
): asserts value is MemoryRecordV1 {
  const record = objectAt(value, "record");
  exactKeys(record, MEMORY_ROOT_KEYS, [], "record");
  if (record.schemaVersion !== 1)
    throw new SchemaError("schemaVersion", "must be 1");
  safeResourceId(record.id, "id");
  safeResourceId(record.vaultId, "vaultId");
  boundedText(record.title, "title", 512, false);
  boundedText(record.canonicalText, "canonicalText", 32_000, false);
  member(record.type, MEMORY_TYPES, "type");
  member(record.status, MEMORY_STATUSES, "status");
  validateScope(record.scope, "scope");
  textArray(record.tags, "tags", 256, 128);
  member(record.sensitivity, SENSITIVITIES, "sensitivity");
  textArray(record.sensitivityReasons, "sensitivityReasons", 64, 256);
  finiteUnit(record.importance, "importance");
  finiteUnit(record.confidence, "confidence");
  member(record.verification, VERIFICATION_STATES, "verification");
  validateProvenance(record.provenance);
  validateValidity(record.validity);
  validateSharing(record.sharing);
  validateRelations(record.relations);
  if (
    typeof record.contentHash !== "string" ||
    !LOWER_HEX_64.test(record.contentHash)
  )
    throw new SchemaError("contentHash", "must be lowercase SHA-256");
  positiveInteger(record.version, "version", 2_147_483_647);
  canonicalIso(record.createdAt, "createdAt");
  canonicalIso(record.updatedAt, "updatedAt");
  member(record.createdBy, CREATED_BY, "createdBy");

  if (
    (record.verification === "imported" ||
      record.verification === "inferred") &&
    SENSITIVITY_RANK[record.sensitivity as Sensitivity] <
      SENSITIVITY_RANK.private
  )
    throw new SchemaError(
      "sensitivity",
      "imported/inferred records must be at least private until reviewed",
    );

  let serialized: string;
  try {
    serialized = JSON.stringify(record);
  } catch {
    throw new SchemaError("record", "must be serializable JSON data");
  }
  if (Buffer.byteLength(serialized, "utf8") > MAX_MEMORY_RECORD_BYTES)
    throw new SchemaError(
      "record",
      "exceeds the maximum serialized byte length",
    );
}

/** Verify the canonical complete-record hash after structural validation. */
export function verifyMemoryRecordHash(record: MemoryRecordV1): void {
  if (contentHashOf(record) !== record.contentHash)
    throw new SchemaError("contentHash", "does not match the canonical record");
}

function validatePolicyScopeArray(value: unknown, field: string): void {
  const seen = new Set<string>();
  for (const [index, entry] of arrayAt(value, field, 256).entries()) {
    const itemField = `${field}[${index}]`;
    const scope = objectAt(entry, itemField);
    exactKeys(scope, ["kind"], ["id"], itemField);
    const kind = member(scope.kind, SCOPE_KINDS, `${itemField}.kind`);
    const id = Object.hasOwn(scope, "id")
      ? safeResourceId(scope.id, `${itemField}.id`)
      : "";
    const key = `${kind}\0${id}`;
    if (seen.has(key))
      throw new SchemaError(field, "must not contain duplicate scopes");
    seen.add(key);
  }
}

function validateMemoryTypeArray(value: unknown, field: string): void {
  const seen = new Set<string>();
  for (const [index, entry] of arrayAt(value, field, 256).entries()) {
    const item = member(entry, MEMORY_TYPES, `${field}[${index}]`);
    if (seen.has(item))
      throw new SchemaError(field, "must not contain duplicate memory types");
    seen.add(item);
  }
}

/** Strict exact validator for persisted AssistantPolicyV1 files. */
export function validateAssistantPolicy(
  value: unknown,
): asserts value is AssistantPolicyV1 {
  const policy = objectAt(value, "policy");
  exactKeys(policy, POLICY_ROOT_REQUIRED, POLICY_ROOT_OPTIONAL, "policy");
  if (policy.schemaVersion !== 1)
    throw new SchemaError("schemaVersion", "must be 1");
  safeResourceId(policy.policyId, "policyId");
  positiveInteger(policy.version, "version", 2_147_483_647);
  safeResourceId(policy.assistantId, "assistantId", 64);
  boundedText(policy.displayName, "displayName", 256, false);
  if (typeof policy.enabled !== "boolean")
    throw new SchemaError("enabled", "must be boolean");
  if (policy.defaultDecision !== "deny")
    throw new SchemaError("defaultDecision", "must be deny");
  validatePolicyScopeArray(policy.allowedScopes, "allowedScopes");
  validatePolicyScopeArray(policy.deniedScopes, "deniedScopes");
  validateMemoryTypeArray(policy.allowedMemoryTypes, "allowedMemoryTypes");
  validateMemoryTypeArray(policy.deniedMemoryTypes, "deniedMemoryTypes");
  member(policy.sensitivityCeiling, SENSITIVITIES, "sensitivityCeiling");
  textArray(policy.allowedPurposes, "allowedPurposes", 256, 256);
  textArray(policy.deniedPurposes, "deniedPurposes", 256, 256);
  if (Object.hasOwn(policy, "defaultProjectId"))
    safeResourceId(policy.defaultProjectId, "defaultProjectId");
  positiveInteger(policy.maxItems, "maxItems", 1000);
  positiveInteger(policy.tokenBudget, "tokenBudget", 20_000);
  if (typeof policy.requirePreview !== "boolean")
    throw new SchemaError("requirePreview", "must be boolean");
  if (policy.writeMode !== "propose-only")
    throw new SchemaError("writeMode", "must be propose-only");
  if (Object.hasOwn(policy, "expiresAt"))
    canonicalIso(policy.expiresAt, "expiresAt");
  canonicalIso(policy.createdAt, "createdAt");
  canonicalIso(policy.updatedAt, "updatedAt");

  let serialized: string;
  try {
    serialized = JSON.stringify(policy);
  } catch {
    throw new SchemaError("policy", "must be serializable JSON data");
  }
  if (Buffer.byteLength(serialized, "utf8") > MAX_ASSISTANT_POLICY_BYTES)
    throw new SchemaError(
      "policy",
      "exceeds the maximum serialized byte length",
    );
}

/** Strict vault identity validation for projection and recovery boundaries. */
export function validateVaultManifest(
  value: unknown,
): asserts value is VaultManifest {
  const manifest = objectAt(value, "manifest");
  exactKeys(
    manifest,
    [
      "schemaVersion",
      "vaultId",
      "createdAt",
      "updatedAt",
      "indexRevision",
      "capabilities",
    ],
    ["lastCleanShutdown"],
    "manifest",
  );
  if (manifest.schemaVersion !== 1)
    throw new SchemaError("manifest.schemaVersion", "must be 1");
  safeResourceId(manifest.vaultId, "manifest.vaultId");
  canonicalIso(manifest.createdAt, "manifest.createdAt");
  canonicalIso(manifest.updatedAt, "manifest.updatedAt");
  if (Object.hasOwn(manifest, "lastCleanShutdown"))
    canonicalIso(manifest.lastCleanShutdown, "manifest.lastCleanShutdown");
  nonNegativeInteger(
    manifest.indexRevision,
    "manifest.indexRevision",
    2_147_483_647,
  );
  textArray(manifest.capabilities, "manifest.capabilities", 256, 128);
}

const ACCESS_RECEIPT_REQUIRED = [
  "schemaVersion",
  "id",
  "timestamp",
  "assistantId",
  "operation",
  "declaredPurpose",
  "policyId",
  "policyVersion",
  "vaultRevision",
  "returnedMemoryIds",
  "returnedVersions",
  "redactedMemoryIds",
  "omittedReasonCounts",
  "payloadHash",
  "estimatedTokens",
  "durationMs",
] as const;
const ACCESS_RECEIPT_OPTIONAL = ["projectId", "queryHash", "outcome"] as const;
const ACCESS_OPERATIONS = [
  "search",
  "preview",
  "deliver",
  "read_handoff",
] as const;
const ACCESS_OUTCOMES = [
  "useful",
  "not_useful",
  "incorrect",
  "unknown",
] as const;
const ACCESS_OMISSION_REASONS = new Set([
  "invalid_policy",
  "invalid_record",
  "assistant_disabled",
  "policy_expired",
  "scope_denied",
  "type_denied",
  "sensitivity_denied",
  "purpose_denied",
  "record_inactive",
  "record_expired",
  "record_override_denied",
  "handoff_reference_unavailable",
  "handoff_not_authorized",
  "handoff_not_deliverable",
  "no_active_handoff",
]);

function auditIdentifier(value: unknown, field: string): string {
  const identifier = boundedText(value, field, 128, false);
  if (!/^[A-Za-z0-9_](?:[A-Za-z0-9_-]{0,126}[A-Za-z0-9_])?$/.test(identifier))
    throw new SchemaError(field, "must be a bounded audit identifier");
  return identifier;
}

function validateOmittedReasonCounts(value: unknown): void {
  const counts = objectAt(value, "omittedReasonCounts");
  const keys = Object.keys(counts);
  if (keys.length > ACCESS_OMISSION_REASONS.size)
    throw new SchemaError("omittedReasonCounts", "contains too many reasons");
  for (const key of keys) {
    if (!ACCESS_OMISSION_REASONS.has(key))
      throw new SchemaError(
        "omittedReasonCounts.key",
        "must be a supported omission reason",
      );
    nonNegativeInteger(
      counts[key],
      `omittedReasonCounts.${key}`,
      2_147_483_647,
    );
  }
}

/** Strict exact validator for persisted access-receipt audit rows. */
export function validateAccessReceipt(
  value: unknown,
): asserts value is AccessReceiptV1 {
  const receipt = objectAt(value, "receipt");
  exactKeys(
    receipt,
    ACCESS_RECEIPT_REQUIRED,
    ACCESS_RECEIPT_OPTIONAL,
    "receipt",
  );
  if (receipt.schemaVersion !== 1)
    throw new SchemaError("receipt.schemaVersion", "must be 1");
  auditIdentifier(receipt.id, "receipt.id");
  canonicalIso(receipt.timestamp, "receipt.timestamp");
  auditIdentifier(receipt.assistantId, "receipt.assistantId");
  member(receipt.operation, ACCESS_OPERATIONS, "receipt.operation");
  boundedText(receipt.declaredPurpose, "receipt.declaredPurpose", 256, false);
  if (Object.hasOwn(receipt, "projectId"))
    safeResourceId(receipt.projectId, "receipt.projectId");
  if (
    Object.hasOwn(receipt, "queryHash") &&
    (typeof receipt.queryHash !== "string" ||
      !LOWER_HEX_64.test(receipt.queryHash))
  )
    throw new SchemaError("receipt.queryHash", "must be a lowercase SHA-256");
  auditIdentifier(receipt.policyId, "receipt.policyId");
  positiveInteger(
    receipt.policyVersion,
    "receipt.policyVersion",
    2_147_483_647,
  );
  if (
    (receipt.assistantId === "owner" &&
      (receipt.policyId !== "__owner__" || receipt.policyVersion !== 1)) ||
    (receipt.assistantId !== "owner" && receipt.policyId === "__owner__")
  )
    throw new SchemaError(
      "receipt.policyId",
      "does not match the receipt authority",
    );
  if (
    typeof receipt.vaultRevision !== "string" ||
    !/^(?:0|[1-9]\d{0,9})$/.test(receipt.vaultRevision) ||
    Number(receipt.vaultRevision) > 2_147_483_647
  )
    throw new SchemaError(
      "receipt.vaultRevision",
      "must be a bounded decimal revision",
    );
  resourceIdArray(
    receipt.returnedMemoryIds,
    "receipt.returnedMemoryIds",
    10_000,
  );
  const returnedVersions = arrayAt(
    receipt.returnedVersions,
    "receipt.returnedVersions",
    10_000,
  );
  for (const [index, version] of returnedVersions.entries())
    positiveInteger(
      version,
      `receipt.returnedVersions[${index}]`,
      2_147_483_647,
    );
  if (
    returnedVersions.length !== (receipt.returnedMemoryIds as unknown[]).length
  )
    throw new SchemaError(
      "receipt.returnedVersions",
      "must correspond to returned memory identifiers",
    );
  resourceIdArray(
    receipt.redactedMemoryIds,
    "receipt.redactedMemoryIds",
    10_000,
  );
  const returned = new Set(receipt.returnedMemoryIds as string[]);
  if ((receipt.redactedMemoryIds as string[]).some((id) => returned.has(id)))
    throw new SchemaError(
      "receipt.redactedMemoryIds",
      "must not overlap returned memory identifiers",
    );
  validateOmittedReasonCounts(receipt.omittedReasonCounts);
  if (
    typeof receipt.payloadHash !== "string" ||
    !LOWER_HEX_64.test(receipt.payloadHash)
  )
    throw new SchemaError("receipt.payloadHash", "must be a lowercase SHA-256");
  nonNegativeInteger(
    receipt.estimatedTokens,
    "receipt.estimatedTokens",
    2_147_483_647,
  );
  nonNegativeInteger(receipt.durationMs, "receipt.durationMs", 2_147_483_647);
  if (Object.hasOwn(receipt, "outcome"))
    member(receipt.outcome, ACCESS_OUTCOMES, "receipt.outcome");

  let serialized: string;
  try {
    serialized = JSON.stringify(receipt);
  } catch {
    throw new SchemaError("receipt", "must be serializable JSON data");
  }
  if (Buffer.byteLength(serialized, "utf8") > MAX_ACCESS_RECEIPT_BYTES)
    throw new SchemaError("receipt", "exceeds the maximum byte length");
}

// Sensitivity may only ever increase across a record's lifecycle.
export function assertSensitivityNotLowered(
  current: Sensitivity,
  proposed: Sensitivity,
): void {
  member(current, SENSITIVITIES, "sensitivity.current");
  member(proposed, SENSITIVITIES, "sensitivity.proposed");
  if (SENSITIVITY_RANK[proposed] < SENSITIVITY_RANK[current])
    throw new SchemaError(
      "sensitivity",
      `cannot lower from "${current}" to "${proposed}"; corrections outrank inference`,
    );
}

/** Exposed for defense-in-depth callers that need runtime enum membership. */
export function isKnownMemoryType(value: unknown): value is MemoryType {
  return (
    typeof value === "string" && MEMORY_TYPES.includes(value as MemoryType)
  );
}

const OWNER_MUTATION_OPERATIONS = [
  "create",
  "update",
  "supersede",
  "expire",
  "delete",
] as const;

const OWNER_MUTATION_STATUS_VALUES = [
  "pending",
  "committed",
  "committed_with_index_rebuild_required",
  "rejected",
  "conflict",
  "cleanup_pending",
  "outcome_unknown",
] as const;

const CREATE_MEMORY_OPTIONAL = [
  "scope",
  "tags",
  "sensitivity",
  "sensitivityReasons",
  "importance",
  "confidence",
  "validity",
  "sharing",
  "sourceNote",
] as const;

const UPDATE_PATCH_OPTIONAL = [
  "title",
  "canonicalText",
  "type",
  "scope",
  "tags",
  "sensitivity",
  "sensitivityReasons",
  "importance",
  "confidence",
  "validity",
  "sharing",
] as const;

function rejectPresentUndefined(
  value: JsonObject,
  optional: readonly string[],
  field: string,
): void {
  for (const key of optional) {
    if (Object.hasOwn(value, key) && value[key] === undefined) {
      throw new SchemaError(
        `${field}.${key}`,
        "must not be undefined when present",
      );
    }
  }
}

export function validateOwnerMemoryCreateRequest(
  value: unknown,
): asserts value is OwnerMemoryCreateRequest {
  const root = objectAt(value, "createRequest");
  exactKeys(
    root,
    ["mutationId", "title", "canonicalText", "type"],
    CREATE_MEMORY_OPTIONAL,
    "createRequest",
  );
  rejectPresentUndefined(root, CREATE_MEMORY_OPTIONAL, "createRequest");

  safeResourceId(root.mutationId, "createRequest.mutationId", 128);
  boundedText(root.title, "createRequest.title", 512, false);
  boundedText(root.canonicalText, "createRequest.canonicalText", 32_000, false);
  member(root.type, MEMORY_TYPES, "createRequest.type");

  if (Object.hasOwn(root, "scope")) {
    validateScope(root.scope, "createRequest.scope");
  }
  if (Object.hasOwn(root, "tags")) {
    const tags = arrayAt(root.tags, "createRequest.tags", 128);
    const seen = new Set<string>();
    for (const [index, tag] of tags.entries()) {
      const parsedTag = boundedText(
        tag,
        `createRequest.tags[${index}]`,
        128,
        false,
      );
      if (seen.has(parsedTag)) {
        throw new SchemaError(
          `createRequest.tags[${index}]`,
          "must not contain duplicate tags",
        );
      }
      seen.add(parsedTag);
    }
  }
  if (Object.hasOwn(root, "sensitivity")) {
    member(root.sensitivity, SENSITIVITIES, "createRequest.sensitivity");
  }
  if (Object.hasOwn(root, "sensitivityReasons")) {
    textArray(
      root.sensitivityReasons,
      "createRequest.sensitivityReasons",
      64,
      512,
    );
  }
  if (Object.hasOwn(root, "importance")) {
    finiteUnit(root.importance, "createRequest.importance");
  }
  if (Object.hasOwn(root, "confidence")) {
    finiteUnit(root.confidence, "createRequest.confidence");
  }
  if (Object.hasOwn(root, "validity")) {
    const validity = objectAt(root.validity, "createRequest.validity");
    exactKeys(validity, [], VALIDITY_KEYS, "createRequest.validity");
    rejectPresentUndefined(validity, VALIDITY_KEYS, "createRequest.validity");
    for (const key of VALIDITY_KEYS) {
      optionalCanonicalIso(validity, key, `createRequest.validity.${key}`);
    }
  }
  if (Object.hasOwn(root, "sharing")) {
    validateSharing(root.sharing);
  }
  if (Object.hasOwn(root, "sourceNote")) {
    boundedText(root.sourceNote, "createRequest.sourceNote", 4_000, false);
  }

  let serialized: string;
  try {
    serialized = JSON.stringify(root);
  } catch {
    throw new SchemaError("createRequest", "must be serializable JSON data");
  }
  if (Buffer.byteLength(serialized, "utf8") > MAX_MEMORY_RECORD_BYTES) {
    throw new SchemaError("createRequest", "exceeds maximum byte length");
  }
}

export function validateOwnerMemoryMutationRequest(
  value: unknown,
): asserts value is OwnerMemoryMutationRequest {
  const root = objectAt(value, "mutationRequest");
  if (!Object.hasOwn(root, "operation")) {
    throw new SchemaError(
      "mutationRequest.operation",
      "is missing a required field",
    );
  }
  member(
    root.operation,
    ["update", "supersede", "expire", "delete"],
    "mutationRequest.operation",
  );
  safeResourceId(root.mutationId, "mutationRequest.mutationId", 128);

  if (root.operation === "update") {
    exactKeys(
      root,
      ["operation", "mutationId", "expectedVersion", "patch"],
      ["editNote"],
      "mutationRequest",
    );
    rejectPresentUndefined(root, ["editNote"], "mutationRequest");
    positiveInteger(
      root.expectedVersion,
      "mutationRequest.expectedVersion",
      2_147_483_647,
    );
    const patch = objectAt(root.patch, "mutationRequest.patch");
    exactKeys(patch, [], UPDATE_PATCH_OPTIONAL, "mutationRequest.patch");
    rejectPresentUndefined(
      patch,
      UPDATE_PATCH_OPTIONAL,
      "mutationRequest.patch",
    );
    if (Object.keys(patch).length === 0)
      throw new SchemaError("mutationRequest.patch", "must not be empty");

    if (Object.hasOwn(patch, "title"))
      boundedText(patch.title, "mutationRequest.patch.title", 512, false);
    if (Object.hasOwn(patch, "canonicalText"))
      boundedText(
        patch.canonicalText,
        "mutationRequest.patch.canonicalText",
        32_000,
        false,
      );
    if (Object.hasOwn(patch, "type"))
      member(patch.type, MEMORY_TYPES, "mutationRequest.patch.type");
    if (Object.hasOwn(patch, "scope"))
      validateScope(patch.scope, "mutationRequest.patch.scope");
    if (Object.hasOwn(patch, "tags")) {
      const tags = arrayAt(patch.tags, "mutationRequest.patch.tags", 128);
      const seen = new Set<string>();
      for (const [index, tag] of tags.entries()) {
        const parsed = boundedText(
          tag,
          `mutationRequest.patch.tags[${index}]`,
          128,
          false,
        );
        if (seen.has(parsed))
          throw new SchemaError(
            `mutationRequest.patch.tags[${index}]`,
            "must not contain duplicate tags",
          );
        seen.add(parsed);
      }
    }
    if (Object.hasOwn(patch, "sensitivity"))
      member(
        patch.sensitivity,
        SENSITIVITIES,
        "mutationRequest.patch.sensitivity",
      );
    if (Object.hasOwn(patch, "sensitivityReasons"))
      textArray(
        patch.sensitivityReasons,
        "mutationRequest.patch.sensitivityReasons",
        64,
        512,
      );
    if (Object.hasOwn(patch, "importance"))
      finiteUnit(patch.importance, "mutationRequest.patch.importance");
    if (Object.hasOwn(patch, "confidence"))
      finiteUnit(patch.confidence, "mutationRequest.patch.confidence");
    if (Object.hasOwn(patch, "validity")) {
      const validity = objectAt(
        patch.validity,
        "mutationRequest.patch.validity",
      );
      exactKeys(validity, [], VALIDITY_KEYS, "mutationRequest.patch.validity");
      rejectPresentUndefined(
        validity,
        VALIDITY_KEYS,
        "mutationRequest.patch.validity",
      );
      for (const key of VALIDITY_KEYS)
        optionalCanonicalIso(
          validity,
          key,
          `mutationRequest.patch.validity.${key}`,
        );
    }
    if (Object.hasOwn(patch, "sharing")) {
      validateSharing(patch.sharing);
    }
    if (Object.hasOwn(root, "editNote")) {
      boundedText(root.editNote, "mutationRequest.editNote", 4_000, false);
    }
  } else if (root.operation === "supersede") {
    exactKeys(
      root,
      ["operation", "mutationId", "expectedVersion", "replacement"],
      ["supersedeNote"],
      "mutationRequest",
    );
    rejectPresentUndefined(root, ["supersedeNote"], "mutationRequest");
    positiveInteger(
      root.expectedVersion,
      "mutationRequest.expectedVersion",
      2_147_483_647,
    );
    const replacement = objectAt(
      root.replacement,
      "mutationRequest.replacement",
    );
    exactKeys(
      replacement,
      ["title", "canonicalText", "type"],
      CREATE_MEMORY_OPTIONAL.filter((k) => k !== "sourceNote"),
      "mutationRequest.replacement",
    );
    rejectPresentUndefined(
      replacement,
      CREATE_MEMORY_OPTIONAL.filter((k) => k !== "sourceNote"),
      "mutationRequest.replacement",
    );
    boundedText(
      replacement.title,
      "mutationRequest.replacement.title",
      512,
      false,
    );
    boundedText(
      replacement.canonicalText,
      "mutationRequest.replacement.canonicalText",
      32_000,
      false,
    );
    member(replacement.type, MEMORY_TYPES, "mutationRequest.replacement.type");
    if (Object.hasOwn(replacement, "scope"))
      validateScope(replacement.scope, "mutationRequest.replacement.scope");
    if (Object.hasOwn(replacement, "tags")) {
      const tags = arrayAt(
        replacement.tags,
        "mutationRequest.replacement.tags",
        128,
      );
      const seen = new Set<string>();
      for (const [index, tag] of tags.entries()) {
        const parsed = boundedText(
          tag,
          `mutationRequest.replacement.tags[${index}]`,
          128,
          false,
        );
        if (seen.has(parsed))
          throw new SchemaError(
            `mutationRequest.replacement.tags[${index}]`,
            "must not contain duplicate tags",
          );
        seen.add(parsed);
      }
    }
    if (Object.hasOwn(replacement, "sensitivity"))
      member(
        replacement.sensitivity,
        SENSITIVITIES,
        "mutationRequest.replacement.sensitivity",
      );
    if (Object.hasOwn(replacement, "sensitivityReasons"))
      textArray(
        replacement.sensitivityReasons,
        "mutationRequest.replacement.sensitivityReasons",
        64,
        512,
      );
    if (Object.hasOwn(replacement, "importance"))
      finiteUnit(
        replacement.importance,
        "mutationRequest.replacement.importance",
      );
    if (Object.hasOwn(replacement, "confidence"))
      finiteUnit(
        replacement.confidence,
        "mutationRequest.replacement.confidence",
      );
    if (Object.hasOwn(replacement, "validity")) {
      const validity = objectAt(
        replacement.validity,
        "mutationRequest.replacement.validity",
      );
      exactKeys(
        validity,
        [],
        VALIDITY_KEYS,
        "mutationRequest.replacement.validity",
      );
      rejectPresentUndefined(
        validity,
        VALIDITY_KEYS,
        "mutationRequest.replacement.validity",
      );
      for (const key of VALIDITY_KEYS)
        optionalCanonicalIso(
          validity,
          key,
          `mutationRequest.replacement.validity.${key}`,
        );
    }
    if (Object.hasOwn(replacement, "sharing")) {
      validateSharing(replacement.sharing);
    }
    if (Object.hasOwn(root, "supersedeNote"))
      boundedText(
        root.supersedeNote,
        "mutationRequest.supersedeNote",
        4_000,
        false,
      );
  } else if (root.operation === "expire") {
    exactKeys(
      root,
      ["operation", "mutationId", "expectedVersion"],
      ["expiresAt", "expireNote"],
      "mutationRequest",
    );
    rejectPresentUndefined(
      root,
      ["expiresAt", "expireNote"],
      "mutationRequest",
    );
    positiveInteger(
      root.expectedVersion,
      "mutationRequest.expectedVersion",
      2_147_483_647,
    );
    if (Object.hasOwn(root, "expiresAt"))
      canonicalIso(root.expiresAt, "mutationRequest.expiresAt");
    if (Object.hasOwn(root, "expireNote"))
      boundedText(root.expireNote, "mutationRequest.expireNote", 4_000, false);
  } else {
    // delete
    exactKeys(
      root,
      ["operation", "mutationId", "reason"],
      ["expectedVersion"],
      "mutationRequest",
    );
    rejectPresentUndefined(root, ["expectedVersion"], "mutationRequest");
    if (Object.hasOwn(root, "expectedVersion"))
      positiveInteger(
        root.expectedVersion,
        "mutationRequest.expectedVersion",
        2_147_483_647,
      );
    boundedText(root.reason, "mutationRequest.reason", 8_000, false);
  }

  let serialized: string;
  try {
    serialized = JSON.stringify(root);
  } catch {
    throw new SchemaError("mutationRequest", "must be serializable JSON data");
  }
  if (Buffer.byteLength(serialized, "utf8") > MAX_MEMORY_RECORD_BYTES) {
    throw new SchemaError("mutationRequest", "exceeds maximum byte length");
  }
}

export function validateOwnerMemoryMutationResult(
  value: unknown,
): asserts value is OwnerMemoryMutationResult {
  const root = objectAt(value, "mutationResult");
  exactKeys(
    root,
    [
      "kind",
      "schema",
      "vaultId",
      "vaultRevision",
      "mutationId",
      "operation",
      "status",
      "replay",
      "appliedAt",
    ],
    ["targetMemoryId", "memoryId", "version", "contentHash", "deleted"],
    "mutationResult",
  );
  rejectPresentUndefined(
    root,
    ["targetMemoryId", "memoryId", "version", "contentHash", "deleted"],
    "mutationResult",
  );
  if (root.kind !== "owner_memory_mutation")
    throw new SchemaError(
      "mutationResult.kind",
      "must be owner_memory_mutation",
    );
  if (root.schema !== "memori-owner-memory-mutation/1")
    throw new SchemaError(
      "mutationResult.schema",
      "must be memori-owner-memory-mutation/1",
    );
  safeResourceId(root.vaultId, "mutationResult.vaultId", 128);
  boundedText(root.vaultRevision, "mutationResult.vaultRevision", 128, false);
  safeResourceId(root.mutationId, "mutationResult.mutationId", 128);
  member(root.operation, OWNER_MUTATION_OPERATIONS, "mutationResult.operation");
  member(root.status, OWNER_MUTATION_STATUS_VALUES, "mutationResult.status");
  if (typeof root.replay !== "boolean")
    throw new SchemaError("mutationResult.replay", "must be a boolean");
  canonicalIso(root.appliedAt, "mutationResult.appliedAt");

  if (Object.hasOwn(root, "targetMemoryId"))
    safeResourceId(root.targetMemoryId, "mutationResult.targetMemoryId", 128);
  if (Object.hasOwn(root, "memoryId"))
    safeResourceId(root.memoryId, "mutationResult.memoryId", 128);
  if (Object.hasOwn(root, "version"))
    positiveInteger(root.version, "mutationResult.version", 2_147_483_647);
  if (Object.hasOwn(root, "contentHash")) {
    if (
      typeof root.contentHash !== "string" ||
      !LOWER_HEX_64.test(root.contentHash)
    )
      throw new SchemaError(
        "mutationResult.contentHash",
        "must be lowercase hex sha256",
      );
  }
  if (Object.hasOwn(root, "deleted")) {
    if (typeof root.deleted !== "boolean")
      throw new SchemaError("mutationResult.deleted", "must be a boolean");
  }
}

export function validateOwnerMemoryMutationStatusResult(
  value: unknown,
): asserts value is OwnerMemoryMutationStatusResult {
  const root = objectAt(value, "mutationStatusResult");
  exactKeys(
    root,
    [
      "kind",
      "schema",
      "vaultId",
      "vaultRevision",
      "mutationId",
      "operation",
      "status",
    ],
    [
      "targetMemoryId",
      "memoryId",
      "version",
      "contentHash",
      "appliedAt",
      "deleted",
    ],
    "mutationStatusResult",
  );
  rejectPresentUndefined(
    root,
    [
      "targetMemoryId",
      "memoryId",
      "version",
      "contentHash",
      "appliedAt",
      "deleted",
    ],
    "mutationStatusResult",
  );
  if (root.kind !== "owner_memory_mutation_status")
    throw new SchemaError(
      "mutationStatusResult.kind",
      "must be owner_memory_mutation_status",
    );
  if (root.schema !== "memori-owner-memory-mutation-status/1")
    throw new SchemaError(
      "mutationStatusResult.schema",
      "must be memori-owner-memory-mutation-status/1",
    );
  safeResourceId(root.vaultId, "mutationStatusResult.vaultId", 128);
  boundedText(
    root.vaultRevision,
    "mutationStatusResult.vaultRevision",
    128,
    false,
  );
  safeResourceId(root.mutationId, "mutationStatusResult.mutationId", 128);
  member(
    root.operation,
    OWNER_MUTATION_OPERATIONS,
    "mutationStatusResult.operation",
  );
  member(
    root.status,
    OWNER_MUTATION_STATUS_VALUES,
    "mutationStatusResult.status",
  );

  if (Object.hasOwn(root, "targetMemoryId"))
    safeResourceId(
      root.targetMemoryId,
      "mutationStatusResult.targetMemoryId",
      128,
    );
  if (Object.hasOwn(root, "memoryId"))
    safeResourceId(root.memoryId, "mutationStatusResult.memoryId", 128);
  if (Object.hasOwn(root, "version"))
    positiveInteger(
      root.version,
      "mutationStatusResult.version",
      2_147_483_647,
    );
  if (Object.hasOwn(root, "contentHash")) {
    if (
      typeof root.contentHash !== "string" ||
      !LOWER_HEX_64.test(root.contentHash)
    )
      throw new SchemaError(
        "mutationStatusResult.contentHash",
        "must be lowercase hex sha256",
      );
  }
  if (Object.hasOwn(root, "appliedAt"))
    canonicalIso(root.appliedAt, "mutationStatusResult.appliedAt");
  if (Object.hasOwn(root, "deleted")) {
    if (typeof root.deleted !== "boolean")
      throw new SchemaError(
        "mutationStatusResult.deleted",
        "must be a boolean",
      );
  }
}

export function validateOwnerMemoryHistoryRequest(
  value: unknown,
): asserts value is OwnerMemoryHistoryRequest {
  if (value === undefined) return;
  const root = objectAt(value, "historyRequest");
  exactKeys(root, [], ["limit", "cursor"], "historyRequest");
  rejectPresentUndefined(root, ["limit", "cursor"], "historyRequest");
  if (Object.hasOwn(root, "limit"))
    positiveInteger(root.limit, "historyRequest.limit", 100);
  if (Object.hasOwn(root, "cursor"))
    positiveInteger(root.cursor, "historyRequest.cursor", 2_147_483_647);
}

export function validateOwnerMemoryHistoryResult(
  value: unknown,
): asserts value is OwnerMemoryHistoryResult {
  const root = objectAt(value, "historyResult");
  exactKeys(
    root,
    [
      "kind",
      "schema",
      "vaultId",
      "vaultRevision",
      "memoryId",
      "total",
      "truncated",
      "versions",
      "contentIncluded",
    ],
    ["nextCursor"],
    "historyResult",
  );
  rejectPresentUndefined(root, ["nextCursor"], "historyResult");

  if (root.kind !== "owner_memory_history")
    throw new SchemaError("historyResult.kind", "must be owner_memory_history");
  if (root.schema !== "memori-owner-memory-history/1")
    throw new SchemaError(
      "historyResult.schema",
      "must be memori-owner-memory-history/1",
    );
  safeResourceId(root.vaultId, "historyResult.vaultId", 128);
  boundedText(root.vaultRevision, "historyResult.vaultRevision", 128, false);
  safeResourceId(root.memoryId, "historyResult.memoryId", 128);
  nonNegativeInteger(root.total, "historyResult.total", 2_147_483_647);
  if (typeof root.truncated !== "boolean")
    throw new SchemaError("historyResult.truncated", "must be a boolean");
  if (root.contentIncluded !== false)
    throw new SchemaError("historyResult.contentIncluded", "must be false");
  if (Object.hasOwn(root, "nextCursor"))
    positiveInteger(root.nextCursor, "historyResult.nextCursor", 2_147_483_647);

  const versions = arrayAt(root.versions, "historyResult.versions", 1024);
  const seenVersions = new Set<number>();
  let prevVersion: number | undefined;

  for (const [index, item] of versions.entries()) {
    const field = `historyResult.versions[${index}]`;
    const v = objectAt(item, field);
    exactKeys(
      v,
      [
        "version",
        "status",
        "title",
        "scope",
        "sensitivity",
        "updatedAt",
        "contentHash",
        "provenanceType",
        "supersedes",
        "supersededBy",
        "isCurrent",
      ],
      [],
      field,
    );
    positiveInteger(v.version, `${field}.version`, 2_147_483_647);
    const verNum = v.version as number;
    if (seenVersions.has(verNum))
      throw new SchemaError(`${field}.version`, "must be unique");
    seenVersions.add(verNum);

    if (prevVersion !== undefined && verNum >= prevVersion)
      throw new SchemaError(`${field}.version`, "must be in descending order");
    prevVersion = verNum;

    member(v.status, MEMORY_STATUSES, `${field}.status`);
    boundedText(v.title, `${field}.title`, 512, false);
    validateScope(v.scope, `${field}.scope`);
    member(v.sensitivity, SENSITIVITIES, `${field}.sensitivity`);
    canonicalIso(v.updatedAt, `${field}.updatedAt`);
    if (typeof v.contentHash !== "string" || !LOWER_HEX_64.test(v.contentHash))
      throw new SchemaError(
        `${field}.contentHash`,
        "must be a lowercase hex SHA-256",
      );
    boundedText(v.provenanceType, `${field}.provenanceType`, 64, false);
    resourceIdArray(v.supersedes, `${field}.supersedes`, 1024);
    resourceIdArray(v.supersededBy, `${field}.supersededBy`, 1024);
    if (typeof v.isCurrent !== "boolean")
      throw new SchemaError(`${field}.isCurrent`, "must be a boolean");
  }

  let serialized: string;
  try {
    serialized = JSON.stringify(root);
  } catch {
    throw new SchemaError("historyResult", "must be serializable JSON data");
  }
  if (Buffer.byteLength(serialized, "utf8") > 256 * 1024)
    throw new SchemaError("historyResult", "exceeds maximum byte length");
}

// ---- Owner handoff read validators (C1B-OWNER-HANDOFF-READ-SCHEMA) -------

export const MAX_OWNER_HANDOFF_LIST_BYTES = 512 * 1024;
export const MAX_OWNER_HANDOFF_DETAIL_BYTES = 512 * 1024;
export const MAX_OWNER_HANDOFF_HISTORY_BYTES = 512 * 1024;
export const MAX_OWNER_HANDOFF_VERSION_BYTES = 512 * 1024;
export const MAX_OWNER_HANDOFF_REQUEST_BYTES = 4 * 1024;

const OWNER_HANDOFF_STATUSES = [
  "draft",
  "approved",
  "consumed",
  "superseded",
  "expired",
] as const;
const HANDOFF_LIST_REQUEST_OPTIONAL = [
  "query",
  "status",
  "projectId",
  "limit",
  "cursor",
] as const;
const OPAQUE_ASCII_CURSOR = /^[\x21-\x7e]{1,512}$/;

// Handoff capsule titles are bounded by UTF-16 code units in the owning
// capsule validator. Keep summary/history projections semantically identical;
// their enclosing response validators still enforce UTF-8 byte caps.
function ownerHandoffTitle(value: unknown, field: string): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 512 ||
    value.includes("\0")
  )
    throw new SchemaError(field, "must be a bounded string");
  return value;
}

/** Server-issued pagination token; opaque, bounded, printable ASCII only. */
function opaqueCursor(value: unknown, field: string): string {
  const cursor = boundedText(value, field, 512, false);
  if (!OPAQUE_ASCII_CURSOR.test(cursor))
    throw new SchemaError(field, "must be bounded printable ASCII");
  return cursor;
}

function nextCursorIffTruncated(
  root: JsonObject,
  field: string,
  truncated: boolean,
): void {
  if (truncated && !Object.hasOwn(root, "nextCursor"))
    throw new SchemaError(
      `${field}.nextCursor`,
      "must be present when truncated",
    );
  if (!truncated && Object.hasOwn(root, "nextCursor"))
    throw new SchemaError(
      `${field}.nextCursor`,
      "must be absent when not truncated",
    );
}

export function validateOwnerHandoffListRequest(
  value: unknown,
): asserts value is OwnerHandoffListRequest {
  const root = objectAt(value, "handoffListRequest");
  exactKeys(root, [], HANDOFF_LIST_REQUEST_OPTIONAL, "handoffListRequest");
  rejectPresentUndefined(
    root,
    HANDOFF_LIST_REQUEST_OPTIONAL,
    "handoffListRequest",
  );
  if (Object.hasOwn(root, "query"))
    boundedText(root.query, "handoffListRequest.query", 256, false);
  if (Object.hasOwn(root, "status"))
    member(root.status, OWNER_HANDOFF_STATUSES, "handoffListRequest.status");
  if (Object.hasOwn(root, "projectId"))
    safeResourceId(root.projectId, "handoffListRequest.projectId", 128);
  if (Object.hasOwn(root, "limit"))
    positiveInteger(root.limit, "handoffListRequest.limit", 100);
  if (Object.hasOwn(root, "cursor"))
    opaqueCursor(root.cursor, "handoffListRequest.cursor");
  serializedBytes(root, "handoffListRequest", MAX_OWNER_HANDOFF_REQUEST_BYTES);
}

/** Validate one list summary row and return its ordering identity. */
function ownerHandoffSummary(
  value: unknown,
  field: string,
): { id: string; version: number } {
  const summary = objectAt(value, field);
  exactKeys(
    summary,
    [
      "id",
      "version",
      "projectId",
      "title",
      "status",
      "tokenBudget",
      "createdAt",
      "updatedAt",
      "contentHash",
    ],
    ["targetAssistantId", "expiresAt"],
    field,
  );
  rejectPresentUndefined(summary, ["targetAssistantId", "expiresAt"], field);
  const id = safeResourceId(summary.id, `${field}.id`);
  positiveInteger(summary.version, `${field}.version`, Number.MAX_SAFE_INTEGER);
  safeResourceId(summary.projectId, `${field}.projectId`, 128);
  ownerHandoffTitle(summary.title, `${field}.title`);
  member(summary.status, OWNER_HANDOFF_STATUSES, `${field}.status`);
  positiveInteger(summary.tokenBudget, `${field}.tokenBudget`, 20_000);
  canonicalIso(summary.createdAt, `${field}.createdAt`);
  canonicalIso(summary.updatedAt, `${field}.updatedAt`);
  if (
    typeof summary.contentHash !== "string" ||
    !LOWER_HEX_64.test(summary.contentHash)
  )
    throw new SchemaError(
      `${field}.contentHash`,
      "must be lowercase hex sha256",
    );
  if (Object.hasOwn(summary, "targetAssistantId"))
    safeResourceId(summary.targetAssistantId, `${field}.targetAssistantId`, 64);
  if (Object.hasOwn(summary, "expiresAt"))
    canonicalIso(summary.expiresAt, `${field}.expiresAt`);
  return { id, version: summary.version as number };
}

export function validateOwnerHandoffListResult(
  value: unknown,
): asserts value is OwnerHandoffListResult {
  const root = objectAt(value, "handoffListResult");
  exactKeys(
    root,
    [
      "kind",
      "schema",
      "vaultId",
      "vaultRevision",
      "total",
      "truncated",
      "contentIncluded",
      "handoffs",
    ],
    ["nextCursor"],
    "handoffListResult",
  );
  rejectPresentUndefined(root, ["nextCursor"], "handoffListResult");
  if (root.kind !== "owner_handoff_list")
    throw new SchemaError(
      "handoffListResult.kind",
      "must be owner_handoff_list",
    );
  if (root.schema !== "memori-owner-handoffs/1")
    throw new SchemaError(
      "handoffListResult.schema",
      "must be memori-owner-handoffs/1",
    );
  safeResourceId(root.vaultId, "handoffListResult.vaultId", 128);
  boundedText(
    root.vaultRevision,
    "handoffListResult.vaultRevision",
    128,
    false,
  );
  nonNegativeInteger(root.total, "handoffListResult.total", 2_147_483_647);
  if (typeof root.truncated !== "boolean")
    throw new SchemaError("handoffListResult.truncated", "must be a boolean");
  if (root.contentIncluded !== false)
    throw new SchemaError("handoffListResult.contentIncluded", "must be false");
  const rows = arrayAt(root.handoffs, "handoffListResult.handoffs", 100);
  let previousId = "";
  for (const [index, entry] of rows.entries()) {
    const summary = ownerHandoffSummary(
      entry,
      `handoffListResult.handoffs[${index}]`,
    );
    if (index > 0 && !(previousId < summary.id))
      throw new SchemaError(
        `handoffListResult.handoffs[${index}]`,
        "must be ordered by ascending handoff id",
      );
    previousId = summary.id;
  }
  if (
    rows.length > (root.total as number) ||
    (root.truncated &&
      (rows.length === 0 || rows.length >= (root.total as number)))
  )
    throw new SchemaError(
      "handoffListResult.truncated",
      "must reflect unshown handoffs",
    );
  nextCursorIffTruncated(root, "handoffListResult", root.truncated === true);
  if (Object.hasOwn(root, "nextCursor"))
    opaqueCursor(root.nextCursor, "handoffListResult.nextCursor");
  serializedBytes(root, "handoffListResult", MAX_OWNER_HANDOFF_LIST_BYTES);
}

export function validateOwnerHandoffDetailResult(
  value: unknown,
): asserts value is OwnerHandoffDetailResult {
  const root = objectAt(value, "handoffDetailResult");
  exactKeys(
    root,
    [
      "kind",
      "schema",
      "vaultId",
      "vaultRevision",
      "handoff",
      "contentIncluded",
    ],
    [],
    "handoffDetailResult",
  );
  if (root.kind !== "owner_handoff_detail")
    throw new SchemaError(
      "handoffDetailResult.kind",
      "must be owner_handoff_detail",
    );
  if (root.schema !== "memori-owner-handoff-detail/1")
    throw new SchemaError(
      "handoffDetailResult.schema",
      "must be memori-owner-handoff-detail/1",
    );
  safeResourceId(root.vaultId, "handoffDetailResult.vaultId", 128);
  boundedText(
    root.vaultRevision,
    "handoffDetailResult.vaultRevision",
    128,
    false,
  );
  try {
    validateHandoffCapsule(root.handoff);
  } catch {
    throw new SchemaError(
      "handoffDetailResult.handoff",
      "must be a valid handoff capsule",
    );
  }
  if (root.contentIncluded !== true)
    throw new SchemaError(
      "handoffDetailResult.contentIncluded",
      "must be true",
    );
  serializedBytes(root, "handoffDetailResult", MAX_OWNER_HANDOFF_DETAIL_BYTES);
}

export function validateOwnerHandoffHistoryRequest(
  value: unknown,
): asserts value is OwnerHandoffHistoryRequest {
  const root = objectAt(value, "handoffHistoryRequest");
  exactKeys(root, [], ["limit", "cursor"], "handoffHistoryRequest");
  rejectPresentUndefined(root, ["limit", "cursor"], "handoffHistoryRequest");
  if (Object.hasOwn(root, "limit"))
    positiveInteger(root.limit, "handoffHistoryRequest.limit", 100);
  if (Object.hasOwn(root, "cursor"))
    opaqueCursor(root.cursor, "handoffHistoryRequest.cursor");
  serializedBytes(
    root,
    "handoffHistoryRequest",
    MAX_OWNER_HANDOFF_REQUEST_BYTES,
  );
}

export function validateOwnerHandoffHistoryResult(
  value: unknown,
): asserts value is OwnerHandoffHistoryResult {
  const root = objectAt(value, "handoffHistoryResult");
  exactKeys(
    root,
    [
      "kind",
      "schema",
      "vaultId",
      "vaultRevision",
      "handoffId",
      "currentVersion",
      "earliestRetainedVersion",
      "continuity",
      "total",
      "truncated",
      "versions",
      "contentIncluded",
    ],
    ["nextCursor"],
    "handoffHistoryResult",
  );
  rejectPresentUndefined(root, ["nextCursor"], "handoffHistoryResult");
  if (root.kind !== "owner_handoff_history")
    throw new SchemaError(
      "handoffHistoryResult.kind",
      "must be owner_handoff_history",
    );
  if (root.schema !== "memori-owner-handoff-history/1")
    throw new SchemaError(
      "handoffHistoryResult.schema",
      "must be memori-owner-handoff-history/1",
    );
  safeResourceId(root.vaultId, "handoffHistoryResult.vaultId", 128);
  boundedText(
    root.vaultRevision,
    "handoffHistoryResult.vaultRevision",
    128,
    false,
  );
  safeResourceId(root.handoffId, "handoffHistoryResult.handoffId", 128);
  positiveInteger(
    root.currentVersion,
    "handoffHistoryResult.currentVersion",
    Number.MAX_SAFE_INTEGER,
  );
  positiveInteger(
    root.earliestRetainedVersion,
    "handoffHistoryResult.earliestRetainedVersion",
    Number.MAX_SAFE_INTEGER,
  );
  const currentVersion = root.currentVersion as number;
  const earliestRetained = root.earliestRetainedVersion as number;
  if (earliestRetained > currentVersion)
    throw new SchemaError(
      "handoffHistoryResult.earliestRetainedVersion",
      "must not exceed currentVersion",
    );
  if (root.continuity !== "contiguous_from_earliest_retained")
    throw new SchemaError(
      "handoffHistoryResult.continuity",
      "must be contiguous_from_earliest_retained",
    );
  nonNegativeInteger(root.total, "handoffHistoryResult.total", 2_147_483_647);
  if (typeof root.truncated !== "boolean")
    throw new SchemaError(
      "handoffHistoryResult.truncated",
      "must be a boolean",
    );
  if (root.contentIncluded !== false)
    throw new SchemaError(
      "handoffHistoryResult.contentIncluded",
      "must be false",
    );
  const retainedSpan = currentVersion - earliestRetained + 1;
  if ((root.total as number) !== retainedSpan)
    throw new SchemaError(
      "handoffHistoryResult.total",
      "must match the contiguous retained span including current",
    );

  const versions = arrayAt(root.versions, "handoffHistoryResult.versions", 100);
  if (versions.length === 0)
    throw new SchemaError(
      "handoffHistoryResult.versions",
      "must include the current version",
    );
  const seen = new Set<number>();
  let previousVersion: number | undefined;
  let firstVersion = 0;
  let currentMarked = false;
  for (const [index, item] of versions.entries()) {
    const field = `handoffHistoryResult.versions[${index}]`;
    const v = objectAt(item, field);
    exactKeys(
      v,
      ["version", "status", "title", "updatedAt", "contentHash", "isCurrent"],
      [],
      field,
    );
    positiveInteger(v.version, `${field}.version`, Number.MAX_SAFE_INTEGER);
    const version = v.version as number;
    if (seen.has(version))
      throw new SchemaError(`${field}.version`, "must be unique");
    seen.add(version);
    if (previousVersion !== undefined && version !== previousVersion - 1)
      throw new SchemaError(
        `${field}.version`,
        "must be contiguous descending versions",
      );
    previousVersion = version;
    if (index === 0) firstVersion = version;
    if (version < earliestRetained || version > currentVersion)
      throw new SchemaError(
        `${field}.version`,
        "must lie within the retained span",
      );
    member(v.status, OWNER_HANDOFF_STATUSES, `${field}.status`);
    ownerHandoffTitle(v.title, `${field}.title`);
    canonicalIso(v.updatedAt, `${field}.updatedAt`);
    if (typeof v.contentHash !== "string" || !LOWER_HEX_64.test(v.contentHash))
      throw new SchemaError(
        `${field}.contentHash`,
        "must be lowercase hex sha256",
      );
    if (typeof v.isCurrent !== "boolean")
      throw new SchemaError(`${field}.isCurrent`, "must be a boolean");
    if (v.isCurrent) {
      if (index !== 0)
        throw new SchemaError(
          `${field}.isCurrent`,
          "must only mark the first row",
        );
      if (version !== currentVersion)
        throw new SchemaError(
          `${field}.isCurrent`,
          "must mark the current version",
        );
      currentMarked = true;
    }
  }
  if (firstVersion === currentVersion && !currentMarked)
    throw new SchemaError(
      "handoffHistoryResult.versions[0].isCurrent",
      "must mark the current version when included",
    );
  if (root.truncated !== (previousVersion as number) > earliestRetained)
    throw new SchemaError(
      "handoffHistoryResult.truncated",
      "must reflect unshown versions",
    );
  nextCursorIffTruncated(root, "handoffHistoryResult", root.truncated === true);
  if (Object.hasOwn(root, "nextCursor"))
    opaqueCursor(root.nextCursor, "handoffHistoryResult.nextCursor");
  serializedBytes(
    root,
    "handoffHistoryResult",
    MAX_OWNER_HANDOFF_HISTORY_BYTES,
  );
}

export function validateOwnerHandoffVersionResult(
  value: unknown,
): asserts value is OwnerHandoffVersionResult {
  const root = objectAt(value, "handoffVersionResult");
  exactKeys(
    root,
    [
      "kind",
      "schema",
      "vaultId",
      "vaultRevision",
      "handoffId",
      "version",
      "handoff",
      "contentIncluded",
    ],
    [],
    "handoffVersionResult",
  );
  if (root.kind !== "owner_handoff_version")
    throw new SchemaError(
      "handoffVersionResult.kind",
      "must be owner_handoff_version",
    );
  if (root.schema !== "memori-owner-handoff-version/1")
    throw new SchemaError(
      "handoffVersionResult.schema",
      "must be memori-owner-handoff-version/1",
    );
  safeResourceId(root.vaultId, "handoffVersionResult.vaultId", 128);
  boundedText(
    root.vaultRevision,
    "handoffVersionResult.vaultRevision",
    128,
    false,
  );
  safeResourceId(root.handoffId, "handoffVersionResult.handoffId", 128);
  positiveInteger(
    root.version,
    "handoffVersionResult.version",
    Number.MAX_SAFE_INTEGER,
  );
  let capsule: HandoffCapsuleV1;
  try {
    capsule = validateHandoffCapsule(root.handoff);
  } catch {
    throw new SchemaError(
      "handoffVersionResult.handoff",
      "must be a valid handoff capsule",
    );
  }
  if (capsule.id !== root.handoffId || capsule.version !== root.version)
    throw new SchemaError(
      "handoffVersionResult.handoff",
      "must match the requested handoff identity and version",
    );
  if (root.contentIncluded !== true)
    throw new SchemaError(
      "handoffVersionResult.contentIncluded",
      "must be true",
    );
  serializedBytes(
    root,
    "handoffVersionResult",
    MAX_OWNER_HANDOFF_VERSION_BYTES,
  );
}

// ---- Owner assistant profile validators (P0-POLICY-UI-A) -----------------

const OWNER_ASSISTANT_OPERATIONS = [
  "create",
  "update",
  "enable",
  "disable",
  "set_expiry",
  "rotate_credential",
] as const;
const OWNER_ASSISTANT_STATUS_VALUES = [
  "pending",
  "committed",
  "rejected",
  "conflict",
  "outcome_unknown",
] as const;
const OWNER_ASSISTANT_CLASSIFICATIONS = [
  "success",
  "daemon_unreachable",
  "credential_invalid",
  "identity_mismatch",
  "disabled",
  "expired",
  "mcp_start_failed",
  "protocol_failed",
  "timeout",
] as const;

export const MAX_OWNER_ASSISTANT_LIST_BYTES = 512 * 1024;
export const MAX_OWNER_ASSISTANT_DETAIL_BYTES = 256 * 1024;
export const MAX_OWNER_ASSISTANT_MUTATION_BYTES = 64 * 1024;
export const MAX_OWNER_ASSISTANT_STATUS_BYTES = 64 * 1024;
export const MAX_OWNER_ASSISTANT_CONFIG_BYTES = 64 * 1024;
export const MAX_OWNER_ASSISTANT_CONNECTION_BYTES = 64 * 1024;
export const MAX_OWNER_ASSISTANT_SIMULATION_BYTES = 512 * 1024;
export const MAX_OWNER_ASSISTANT_CREATE_REQUEST_BYTES = 64 * 1024;
export const MAX_OWNER_ASSISTANT_MUTATION_REQUEST_BYTES = 64 * 1024;
export const MAX_OWNER_ASSISTANT_SIMULATION_REQUEST_BYTES = 16 * 1024;

const ASSISTANT_CREATE_OPTIONAL = [
  "enabled",
  "sensitivityCeiling",
  "allowedScopes",
  "allowedProjectIds",
  "defaultProjectId",
  "allowedMemoryTypes",
  "allowedPurposes",
  "tokenBudget",
  "maxItems",
  "requirePreview",
  "expiresAt",
] as const;
const ASSISTANT_PATCH_OPTIONAL = [
  "displayName",
  "enabled",
  "sensitivityCeiling",
  "allowedScopes",
  "allowedProjectIds",
  "defaultProjectId",
  "allowedMemoryTypes",
  "allowedPurposes",
  "tokenBudget",
  "maxItems",
  "requirePreview",
  "expiresAt",
] as const;

function validateAssistantPolicyScopeArray(
  value: unknown,
  field: string,
): void {
  validatePolicyScopeArray(value, field);
}

function assistantProfileSummary(
  value: unknown,
  field: string,
): OwnerAssistantProfileSummary {
  const row = objectAt(value, field);
  exactKeys(
    row,
    [
      "assistantId",
      "displayName",
      "enabled",
      "expired",
      "policyId",
      "policyVersion",
      "sensitivityCeiling",
      "allowedScopeCount",
      "allowedMemoryTypeCount",
      "allowedPurposeCount",
      "hasDefaultProject",
      "tokenBudget",
      "maxItems",
      "requirePreview",
      "credentialPresent",
      "configurationAvailable",
      "contentIncluded",
    ],
    ["expiresAt"],
    field,
  );
  rejectPresentUndefined(row, ["expiresAt"], field);
  safeResourceId(row.assistantId, `${field}.assistantId`, 64);
  boundedText(row.displayName, `${field}.displayName`, 256, false);
  for (const key of [
    "enabled",
    "expired",
    "hasDefaultProject",
    "requirePreview",
    "credentialPresent",
    "configurationAvailable",
    "contentIncluded",
  ] as const) {
    if (typeof row[key] !== "boolean")
      throw new SchemaError(`${field}.${key}`, "must be a boolean");
  }
  if (row.contentIncluded !== false)
    throw new SchemaError(`${field}.contentIncluded`, "must be false");
  safeResourceId(row.policyId, `${field}.policyId`, 128);
  positiveInteger(row.policyVersion, `${field}.policyVersion`, 2_147_483_647);
  member(row.sensitivityCeiling, SENSITIVITIES, `${field}.sensitivityCeiling`);
  nonNegativeInteger(row.allowedScopeCount, `${field}.allowedScopeCount`, 4096);
  nonNegativeInteger(
    row.allowedMemoryTypeCount,
    `${field}.allowedMemoryTypeCount`,
    64,
  );
  nonNegativeInteger(
    row.allowedPurposeCount,
    `${field}.allowedPurposeCount`,
    4096,
  );
  positiveInteger(row.tokenBudget, `${field}.tokenBudget`, 20_000);
  positiveInteger(row.maxItems, `${field}.maxItems`, 1000);
  if (Object.hasOwn(row, "expiresAt"))
    canonicalIso(row.expiresAt, `${field}.expiresAt`);
  return row as unknown as OwnerAssistantProfileSummary;
}

function boundedCountTable(
  value: unknown,
  field: string,
  maxKeys: number,
  maxCount: number,
): void {
  const table = objectAt(value, field);
  const keys = Object.keys(table);
  if (keys.length > maxKeys)
    throw new SchemaError(field, "must be a bounded table");
  for (const key of keys) {
    boundedText(key, `${field} key`, 64, false);
    nonNegativeInteger(
      (table as Record<string, unknown>)[key],
      `${field}.${key}`,
      maxCount,
    );
  }
}

function serializedBytes(
  value: unknown,
  field: string,
  maxBytes: number,
): void {
  let serialized: string;
  try {
    serialized = JSON.stringify(value);
  } catch {
    throw new SchemaError(field, "must be serializable JSON data");
  }
  if (Buffer.byteLength(serialized, "utf8") > maxBytes)
    throw new SchemaError(field, "exceeds maximum byte length");
}

export function validateOwnerAssistantProfileCreateRequest(
  value: unknown,
): asserts value is OwnerAssistantProfileCreateRequest {
  const root = objectAt(value, "createRequest");
  exactKeys(
    root,
    ["mutationId", "assistantId", "displayName"],
    ASSISTANT_CREATE_OPTIONAL,
    "createRequest",
  );
  rejectPresentUndefined(root, ASSISTANT_CREATE_OPTIONAL, "createRequest");
  safeResourceId(root.mutationId, "createRequest.mutationId", 128);
  safeResourceId(root.assistantId, "createRequest.assistantId", 64);
  boundedText(root.displayName, "createRequest.displayName", 256, false);
  if (Object.hasOwn(root, "enabled") && typeof root.enabled !== "boolean")
    throw new SchemaError("createRequest.enabled", "must be a boolean");
  if (Object.hasOwn(root, "sensitivityCeiling"))
    member(
      root.sensitivityCeiling,
      SENSITIVITIES,
      "createRequest.sensitivityCeiling",
    );
  if (Object.hasOwn(root, "allowedScopes"))
    validateAssistantPolicyScopeArray(
      root.allowedScopes,
      "createRequest.allowedScopes",
    );
  if (Object.hasOwn(root, "allowedProjectIds"))
    resourceIdArray(
      root.allowedProjectIds,
      "createRequest.allowedProjectIds",
      256,
    );
  if (Object.hasOwn(root, "defaultProjectId"))
    safeResourceId(
      root.defaultProjectId,
      "createRequest.defaultProjectId",
      128,
    );
  if (Object.hasOwn(root, "allowedMemoryTypes"))
    validateMemoryTypeArray(
      root.allowedMemoryTypes,
      "createRequest.allowedMemoryTypes",
    );
  if (Object.hasOwn(root, "allowedPurposes"))
    textArray(root.allowedPurposes, "createRequest.allowedPurposes", 256, 256);
  if (Object.hasOwn(root, "tokenBudget"))
    positiveInteger(root.tokenBudget, "createRequest.tokenBudget", 20_000);
  if (Object.hasOwn(root, "maxItems"))
    positiveInteger(root.maxItems, "createRequest.maxItems", 1000);
  if (
    Object.hasOwn(root, "requirePreview") &&
    typeof root.requirePreview !== "boolean"
  )
    throw new SchemaError("createRequest.requirePreview", "must be a boolean");
  if (Object.hasOwn(root, "expiresAt"))
    canonicalIso(root.expiresAt, "createRequest.expiresAt");
  // Scope convenience lists are exclusive: a request either names scopes or
  // expands project ids, never both at once.
  if (
    Object.hasOwn(root, "allowedScopes") &&
    (root.allowedScopes as unknown[]).length > 0 &&
    Object.hasOwn(root, "allowedProjectIds") &&
    (root.allowedProjectIds as unknown[]).length > 0
  )
    throw new SchemaError(
      "createRequest.allowedScopes",
      "allowedScopes and allowedProjectIds are mutually exclusive",
    );
  serializedBytes(
    root,
    "createRequest",
    MAX_OWNER_ASSISTANT_CREATE_REQUEST_BYTES,
  );
}

function validateAssistantPatchObject(patch: JsonObject, field: string): void {
  exactKeys(patch, [], ASSISTANT_PATCH_OPTIONAL, field);
  rejectPresentUndefined(patch, ASSISTANT_PATCH_OPTIONAL, field);
  if (Object.keys(patch).length === 0)
    throw new SchemaError(field, "must not be empty");
  if (Object.hasOwn(patch, "displayName"))
    boundedText(patch.displayName, `${field}.displayName`, 256, false);
  if (Object.hasOwn(patch, "enabled") && typeof patch.enabled !== "boolean")
    throw new SchemaError(`${field}.enabled`, "must be a boolean");
  if (Object.hasOwn(patch, "sensitivityCeiling"))
    member(
      patch.sensitivityCeiling,
      SENSITIVITIES,
      `${field}.sensitivityCeiling`,
    );
  if (Object.hasOwn(patch, "allowedScopes"))
    validateAssistantPolicyScopeArray(
      patch.allowedScopes,
      `${field}.allowedScopes`,
    );
  if (Object.hasOwn(patch, "allowedProjectIds"))
    resourceIdArray(patch.allowedProjectIds, `${field}.allowedProjectIds`, 256);
  if (Object.hasOwn(patch, "defaultProjectId")) {
    if (patch.defaultProjectId !== null)
      safeResourceId(patch.defaultProjectId, `${field}.defaultProjectId`, 128);
  }
  if (Object.hasOwn(patch, "allowedMemoryTypes"))
    validateMemoryTypeArray(
      patch.allowedMemoryTypes,
      `${field}.allowedMemoryTypes`,
    );
  if (Object.hasOwn(patch, "allowedPurposes"))
    textArray(patch.allowedPurposes, `${field}.allowedPurposes`, 256, 256);
  if (Object.hasOwn(patch, "tokenBudget"))
    positiveInteger(patch.tokenBudget, `${field}.tokenBudget`, 20_000);
  if (Object.hasOwn(patch, "maxItems"))
    positiveInteger(patch.maxItems, `${field}.maxItems`, 1000);
  if (
    Object.hasOwn(patch, "requirePreview") &&
    typeof patch.requirePreview !== "boolean"
  )
    throw new SchemaError(`${field}.requirePreview`, "must be a boolean");
  if (Object.hasOwn(patch, "expiresAt")) {
    if (patch.expiresAt !== null)
      canonicalIso(patch.expiresAt, `${field}.expiresAt`);
  }
}

export function validateOwnerAssistantProfileMutationRequest(
  value: unknown,
): asserts value is OwnerAssistantProfileMutationRequest {
  const root = objectAt(value, "mutationRequest");
  if (!Object.hasOwn(root, "operation"))
    throw new SchemaError(
      "mutationRequest.operation",
      "is missing a required field",
    );
  member(
    root.operation,
    ["update", "enable", "disable", "set_expiry", "rotate_credential"],
    "mutationRequest.operation",
  );
  safeResourceId(root.mutationId, "mutationRequest.mutationId", 128);
  if (root.operation === "update") {
    exactKeys(
      root,
      ["operation", "mutationId", "expectedPolicyVersion", "patch"],
      [],
      "mutationRequest",
    );
    positiveInteger(
      root.expectedPolicyVersion,
      "mutationRequest.expectedPolicyVersion",
      2_147_483_647,
    );
    validateAssistantPatchObject(
      objectAt(root.patch, "mutationRequest.patch"),
      "mutationRequest.patch",
    );
  } else if (root.operation === "set_expiry") {
    exactKeys(
      root,
      ["operation", "mutationId", "expectedPolicyVersion", "expiresAt"],
      [],
      "mutationRequest",
    );
    positiveInteger(
      root.expectedPolicyVersion,
      "mutationRequest.expectedPolicyVersion",
      2_147_483_647,
    );
    if (root.expiresAt !== null)
      canonicalIso(root.expiresAt, "mutationRequest.expiresAt");
  } else {
    exactKeys(
      root,
      ["operation", "mutationId", "expectedPolicyVersion"],
      [],
      "mutationRequest",
    );
    positiveInteger(
      root.expectedPolicyVersion,
      "mutationRequest.expectedPolicyVersion",
      2_147_483_647,
    );
  }
  serializedBytes(
    root,
    "mutationRequest",
    MAX_OWNER_ASSISTANT_MUTATION_REQUEST_BYTES,
  );
}

function validateAssistantMutationOutcomeShape(
  value: unknown,
  field: string,
  withReplay: boolean,
): void {
  const root = objectAt(value, field);
  exactKeys(
    root,
    withReplay
      ? [
          "kind",
          "schema",
          "vaultId",
          "vaultRevision",
          "mutationId",
          "assistantId",
          "operation",
          "status",
          "replay",
          "appliedAt",
        ]
      : [
          "kind",
          "schema",
          "vaultId",
          "vaultRevision",
          "mutationId",
          "assistantId",
          "operation",
          "status",
        ],
    withReplay
      ? ["policyVersion", "credentialRotated", "expiresAt"]
      : ["policyVersion", "credentialRotated", "expiresAt", "appliedAt"],
    field,
  );
  rejectPresentUndefined(
    root,
    withReplay
      ? ["policyVersion", "credentialRotated", "expiresAt"]
      : ["policyVersion", "credentialRotated", "expiresAt", "appliedAt"],
    field,
  );
  if (withReplay) {
    if (typeof root.replay !== "boolean")
      throw new SchemaError(`${field}.replay`, "must be a boolean");
    canonicalIso(root.appliedAt, `${field}.appliedAt`);
  } else if (Object.hasOwn(root, "appliedAt"))
    canonicalIso(root.appliedAt, `${field}.appliedAt`);
  safeResourceId(root.vaultId, `${field}.vaultId`, 128);
  boundedText(root.vaultRevision, `${field}.vaultRevision`, 128, false);
  safeResourceId(root.mutationId, `${field}.mutationId`, 128);
  safeResourceId(root.assistantId, `${field}.assistantId`, 64);
  member(root.operation, OWNER_ASSISTANT_OPERATIONS, `${field}.operation`);
  member(root.status, OWNER_ASSISTANT_STATUS_VALUES, `${field}.status`);
  if (Object.hasOwn(root, "policyVersion"))
    positiveInteger(
      root.policyVersion,
      `${field}.policyVersion`,
      2_147_483_647,
    );
  if (Object.hasOwn(root, "credentialRotated")) {
    if (typeof root.credentialRotated !== "boolean")
      throw new SchemaError(`${field}.credentialRotated`, "must be a boolean");
  }
  if (Object.hasOwn(root, "expiresAt"))
    canonicalIso(root.expiresAt, `${field}.expiresAt`);
  serializedBytes(
    root,
    field,
    withReplay
      ? MAX_OWNER_ASSISTANT_MUTATION_BYTES
      : MAX_OWNER_ASSISTANT_STATUS_BYTES,
  );
}

export function validateOwnerAssistantProfileMutationResult(
  value: unknown,
): asserts value is OwnerAssistantProfileMutationResult {
  validateAssistantMutationOutcomeShape(value, "mutationResult", true);
  const root = value as Record<string, unknown>;
  if (root.kind !== "owner_assistant_mutation")
    throw new SchemaError(
      "mutationResult.kind",
      "must be owner_assistant_mutation",
    );
  if (root.schema !== "memori-owner-assistant-mutation/1")
    throw new SchemaError(
      "mutationResult.schema",
      "must be memori-owner-assistant-mutation/1",
    );
}

export function validateOwnerAssistantProfileMutationStatusResult(
  value: unknown,
): asserts value is OwnerAssistantProfileMutationStatusResult {
  validateAssistantMutationOutcomeShape(value, "mutationStatusResult", false);
  const root = value as Record<string, unknown>;
  if (root.kind !== "owner_assistant_mutation_status")
    throw new SchemaError(
      "mutationStatusResult.kind",
      "must be owner_assistant_mutation_status",
    );
  if (root.schema !== "memori-owner-assistant-mutation-status/1")
    throw new SchemaError(
      "mutationStatusResult.schema",
      "must be memori-owner-assistant-mutation-status/1",
    );
}

export function validateOwnerAssistantProfileListResult(
  value: unknown,
): asserts value is OwnerAssistantProfileListResult {
  const root = objectAt(value, "listResult");
  exactKeys(
    root,
    [
      "kind",
      "schema",
      "vaultId",
      "vaultRevision",
      "total",
      "truncated",
      "contentIncluded",
      "profiles",
    ],
    [],
    "listResult",
  );
  if (root.kind !== "owner_assistant_profiles")
    throw new SchemaError(
      "listResult.kind",
      "must be owner_assistant_profiles",
    );
  if (root.schema !== "memori-owner-assistants/1")
    throw new SchemaError(
      "listResult.schema",
      "must be memori-owner-assistants/1",
    );
  safeResourceId(root.vaultId, "listResult.vaultId", 128);
  boundedText(root.vaultRevision, "listResult.vaultRevision", 128, false);
  nonNegativeInteger(root.total, "listResult.total", 100_000);
  if (typeof root.truncated !== "boolean")
    throw new SchemaError("listResult.truncated", "must be a boolean");
  if (root.contentIncluded !== false)
    throw new SchemaError("listResult.contentIncluded", "must be false");
  const profiles = arrayAt(root.profiles, "listResult.profiles", 512);
  let previousId = "";
  for (const [index, entry] of profiles.entries()) {
    const summary = assistantProfileSummary(
      entry,
      `listResult.profiles[${index}]`,
    );
    if (index > 0 && !(previousId < summary.assistantId))
      throw new SchemaError(
        `listResult.profiles[${index}]`,
        "must be ordered by assistant id",
      );
    previousId = summary.assistantId;
  }
  serializedBytes(root, "listResult", MAX_OWNER_ASSISTANT_LIST_BYTES);
}

export function validateOwnerAssistantProfileDetailResult(
  value: unknown,
): asserts value is OwnerAssistantProfileDetailResult {
  const root = objectAt(value, "detailResult");
  exactKeys(
    root,
    [
      "kind",
      "schema",
      "vaultId",
      "vaultRevision",
      "assistantId",
      "policy",
      "expired",
      "credentialPresent",
      "configurationAvailable",
      "contentIncluded",
    ],
    [],
    "detailResult",
  );
  if (root.kind !== "owner_assistant_profile_detail")
    throw new SchemaError(
      "detailResult.kind",
      "must be owner_assistant_profile_detail",
    );
  if (root.schema !== "memori-owner-assistant-detail/1")
    throw new SchemaError(
      "detailResult.schema",
      "must be memori-owner-assistant-detail/1",
    );
  safeResourceId(root.vaultId, "detailResult.vaultId", 128);
  boundedText(root.vaultRevision, "detailResult.vaultRevision", 128, false);
  safeResourceId(root.assistantId, "detailResult.assistantId", 64);
  try {
    validateAssistantPolicy(root.policy);
  } catch {
    throw new SchemaError("detailResult.policy", "must be a valid policy");
  }
  const policy = root.policy as AssistantPolicyV1;
  if (policy.assistantId !== root.assistantId)
    throw new SchemaError(
      "detailResult.assistantId",
      "must match the policy identity",
    );
  for (const key of [
    "expired",
    "credentialPresent",
    "configurationAvailable",
  ] as const) {
    if (typeof root[key] !== "boolean")
      throw new SchemaError(`detailResult.${key}`, "must be a boolean");
  }
  if (root.contentIncluded !== true)
    throw new SchemaError("detailResult.contentIncluded", "must be true");
  serializedBytes(root, "detailResult", MAX_OWNER_ASSISTANT_DETAIL_BYTES);
}

export function validateOwnerAssistantConfigResult(
  value: unknown,
): asserts value is OwnerAssistantConfigResult {
  const root = objectAt(value, "configResult");
  exactKeys(
    root,
    ["kind", "schema", "assistantId", "tokenFile", "generic", "qwen"],
    [],
    "configResult",
  );
  if (root.kind !== "owner_assistant_config")
    throw new SchemaError(
      "configResult.kind",
      "must be owner_assistant_config",
    );
  if (root.schema !== "memori-owner-assistant-config/1")
    throw new SchemaError(
      "configResult.schema",
      "must be memori-owner-assistant-config/1",
    );
  safeResourceId(root.assistantId, "configResult.assistantId", 64);
  const tokenFile = boundedText(
    root.tokenFile,
    "configResult.tokenFile",
    1024,
    false,
  );

  const descriptor = (value: unknown, field: string): void => {
    const d = objectAt(value, field);
    exactKeys(d, ["command", "args", "env"], [], field);
    boundedText(d.command, `${field}.command`, 1024, false);
    const args = arrayAt(d.args, `${field}.args`, 64);
    for (const [index, arg] of args.entries())
      boundedText(arg, `${field}.args[${index}]`, 1024, false);
    const env = objectAt(d.env, `${field}.env`);
    exactKeys(
      env,
      ["MEMORI_ASSISTANT_ID", "MEMORI_DAEMON_URL", "MEMORI_TOKEN_FILE"],
      [],
      `${field}.env`,
    );
    safeResourceId(
      env.MEMORI_ASSISTANT_ID,
      `${field}.env.MEMORI_ASSISTANT_ID`,
      64,
    );
    boundedText(
      env.MEMORI_DAEMON_URL,
      `${field}.env.MEMORI_DAEMON_URL`,
      2048,
      false,
    );
    const envTokenFile = boundedText(
      env.MEMORI_TOKEN_FILE,
      `${field}.env.MEMORI_TOKEN_FILE`,
      1024,
      false,
    );
    if (envTokenFile !== tokenFile)
      throw new SchemaError(
        `${field}.env.MEMORI_TOKEN_FILE`,
        "must reference the managed credential file",
      );
    if (env.MEMORI_ASSISTANT_ID !== root.assistantId)
      throw new SchemaError(
        `${field}.env.MEMORI_ASSISTANT_ID`,
        "must match the configured assistant",
      );
  };
  descriptor(root.generic, "configResult.generic");
  const qwen = objectAt(root.qwen, "configResult.qwen");
  exactKeys(qwen, ["mcpServers"], [], "configResult.qwen");
  const servers = objectAt(qwen.mcpServers, "configResult.qwen.mcpServers");
  exactKeys(servers, ["memori"], [], "configResult.qwen.mcpServers");
  descriptor(servers.memori, "configResult.qwen.mcpServers.memori");
  serializedBytes(root, "configResult", MAX_OWNER_ASSISTANT_CONFIG_BYTES);
}

export function validateOwnerAssistantConnectionTestResult(
  value: unknown,
): asserts value is OwnerAssistantConnectionTestResult {
  const root = objectAt(value, "connectionResult");
  exactKeys(
    root,
    ["kind", "schema", "assistantId", "classification", "checks", "durationMs"],
    ["observedToolCount"],
    "connectionResult",
  );
  rejectPresentUndefined(root, ["observedToolCount"], "connectionResult");
  if (root.kind !== "owner_assistant_connection_test")
    throw new SchemaError(
      "connectionResult.kind",
      "must be owner_assistant_connection_test",
    );
  if (root.schema !== "memori-owner-assistant-connection-test/1")
    throw new SchemaError(
      "connectionResult.schema",
      "must be memori-owner-assistant-connection-test/1",
    );
  safeResourceId(root.assistantId, "connectionResult.assistantId", 64);
  member(
    root.classification,
    OWNER_ASSISTANT_CLASSIFICATIONS,
    "connectionResult.classification",
  );
  const checks = objectAt(root.checks, "connectionResult.checks");
  exactKeys(
    checks,
    [
      "daemonReachable",
      "profilePresent",
      "profileEnabled",
      "profileUnexpired",
      "credentialReadable",
      "credentialAccepted",
      "identityMatched",
      "mcpStarted",
      "initializeOk",
      "toolSurfaceOk",
      "cleanShutdown",
    ],
    [],
    "connectionResult.checks",
  );
  for (const key of Object.keys(checks)) {
    if (typeof (checks as Record<string, unknown>)[key] !== "boolean")
      throw new SchemaError(
        `connectionResult.checks.${key}`,
        "must be a boolean",
      );
  }
  if (Object.hasOwn(root, "observedToolCount"))
    nonNegativeInteger(
      root.observedToolCount,
      "connectionResult.observedToolCount",
      64,
    );
  nonNegativeInteger(root.durationMs, "connectionResult.durationMs", 3_600_000);
  serializedBytes(
    root,
    "connectionResult",
    MAX_OWNER_ASSISTANT_CONNECTION_BYTES,
  );
}

export function validateOwnerAssistantKnowledgeSimulationRequest(
  value: unknown,
): asserts value is OwnerAssistantKnowledgeSimulationRequest {
  const root = objectAt(value, "simulationRequest");
  exactKeys(
    root,
    [],
    ["query", "purpose", "projectId", "tokenBudget", "includeActiveHandoff"],
    "simulationRequest",
  );
  rejectPresentUndefined(
    root,
    ["query", "purpose", "projectId", "tokenBudget", "includeActiveHandoff"],
    "simulationRequest",
  );
  if (Object.hasOwn(root, "query"))
    boundedText(root.query, "simulationRequest.query", 8_000, false);
  if (Object.hasOwn(root, "purpose"))
    boundedText(root.purpose, "simulationRequest.purpose", 256, false);
  if (Object.hasOwn(root, "projectId"))
    safeResourceId(root.projectId, "simulationRequest.projectId", 128);
  if (Object.hasOwn(root, "tokenBudget"))
    positiveInteger(root.tokenBudget, "simulationRequest.tokenBudget", 20_000);
  if (
    Object.hasOwn(root, "includeActiveHandoff") &&
    typeof root.includeActiveHandoff !== "boolean"
  )
    throw new SchemaError(
      "simulationRequest.includeActiveHandoff",
      "must be a boolean",
    );
  serializedBytes(
    root,
    "simulationRequest",
    MAX_OWNER_ASSISTANT_SIMULATION_REQUEST_BYTES,
  );
}

export function validateOwnerAssistantContextPreviewRequest(
  value: unknown,
): asserts value is OwnerAssistantContextPreviewRequest {
  validateOwnerAssistantKnowledgeSimulationRequest(value);
}

export function validateOwnerAssistantContextPreviewResult(
  value: unknown,
): asserts value is OwnerAssistantContextPreviewResult {
  const root = objectAt(value, "contextPreviewResult");
  exactKeys(
    root,
    [
      "kind",
      "schema",
      "assistantId",
      "policyId",
      "policyVersion",
      "policyTokenBudget",
      "effectiveTokenBudget",
      "maxItems",
      "utf8Bytes",
      "truncated",
      "omittedReasonCounts",
      "passport",
      "contentIncluded",
    ],
    [
      "effectiveQuery",
      "effectivePurpose",
      "effectiveProjectId",
      "requestedTokenBudget",
      "activeHandoffId",
    ],
    "contextPreviewResult",
  );
  rejectPresentUndefined(
    root,
    [
      "effectiveQuery",
      "effectivePurpose",
      "effectiveProjectId",
      "requestedTokenBudget",
      "activeHandoffId",
    ],
    "contextPreviewResult",
  );
  if (
    root.kind !== "owner_assistant_context_preview" ||
    root.schema !== "memori-owner-assistant-context-preview/1" ||
    root.contentIncluded !== true
  )
    throw new SchemaError(
      "contextPreviewResult",
      "has an invalid discriminator",
    );
  safeResourceId(root.assistantId, "contextPreviewResult.assistantId", 64);
  safeResourceId(root.policyId, "contextPreviewResult.policyId", 128);
  positiveInteger(
    root.policyVersion,
    "contextPreviewResult.policyVersion",
    2_147_483_647,
  );
  positiveInteger(
    root.policyTokenBudget,
    "contextPreviewResult.policyTokenBudget",
    20_000,
  );
  positiveInteger(
    root.effectiveTokenBudget,
    "contextPreviewResult.effectiveTokenBudget",
    20_000,
  );
  positiveInteger(root.maxItems, "contextPreviewResult.maxItems", 1_000);
  nonNegativeInteger(root.utf8Bytes, "contextPreviewResult.utf8Bytes", 40_000);
  if (typeof root.truncated !== "boolean")
    throw new SchemaError(
      "contextPreviewResult.truncated",
      "must be a boolean",
    );
  if (Object.hasOwn(root, "requestedTokenBudget"))
    positiveInteger(
      root.requestedTokenBudget,
      "contextPreviewResult.requestedTokenBudget",
      20_000,
    );
  if (Object.hasOwn(root, "effectiveQuery"))
    boundedText(
      root.effectiveQuery,
      "contextPreviewResult.effectiveQuery",
      8_000,
      false,
    );
  if (Object.hasOwn(root, "effectivePurpose"))
    boundedText(
      root.effectivePurpose,
      "contextPreviewResult.effectivePurpose",
      256,
      false,
    );
  if (Object.hasOwn(root, "effectiveProjectId"))
    safeResourceId(
      root.effectiveProjectId,
      "contextPreviewResult.effectiveProjectId",
      128,
    );
  if (Object.hasOwn(root, "activeHandoffId"))
    safeResourceId(
      root.activeHandoffId,
      "contextPreviewResult.activeHandoffId",
      128,
    );
  const omissions = objectAt(
    root.omittedReasonCounts,
    "contextPreviewResult.omittedReasonCounts",
  );
  if (Object.keys(omissions).length > 64)
    throw new SchemaError(
      "contextPreviewResult.omittedReasonCounts",
      "has too many entries",
    );
  for (const [reason, count] of Object.entries(omissions)) {
    boundedText(
      reason,
      `contextPreviewResult.omittedReasonCounts.${reason}`,
      64,
      false,
    );
    nonNegativeInteger(
      count,
      `contextPreviewResult.omittedReasonCounts.${reason}`,
      1_000_000,
    );
  }
  const passport = objectAt(root.passport, "contextPreviewResult.passport");
  exactKeys(
    passport,
    [
      "markdown",
      "items",
      "omittedMemoryIds",
      "estimatedTokens",
      "budgetExceeded",
      "payloadHash",
      "structure",
    ],
    [],
    "contextPreviewResult.passport",
  );
  const markdown = boundedText(
    passport.markdown,
    "contextPreviewResult.passport.markdown",
    40_000,
    true,
  );
  if (new TextEncoder().encode(markdown).byteLength !== root.utf8Bytes)
    throw new SchemaError(
      "contextPreviewResult.utf8Bytes",
      "must match exact Markdown UTF-8 bytes",
    );
  const sections = [
    "Boundaries and corrections",
    "Active project state",
    "Preferences relevant to this task",
    "Current handoff",
    "Supporting context",
  ];
  const passportItems = arrayAt(
    passport.items,
    "contextPreviewResult.passport.items",
    1_001,
  );
  const itemByRef = new Map<string, { section: string; text: string }>();
  let memoryItems = 0;
  for (const [index, value] of passportItems.entries()) {
    const item = objectAt(
      value,
      `contextPreviewResult.passport.items[${index}]`,
    );
    exactKeys(
      item,
      ["ref", "section", "text"],
      [],
      `contextPreviewResult.passport.items[${index}]`,
    );
    const ref = boundedText(
      item.ref,
      `contextPreviewResult.passport.items[${index}].ref`,
      160,
      false,
    );
    const memory =
      /^mem:([A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?)@v([1-9][0-9]*)$/.exec(
        ref,
      );
    const handoff =
      /^handoff:([A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?)@v([1-9][0-9]*)$/.exec(
        ref,
      );
    if (memory === null && handoff === null)
      throw new SchemaError(
        `contextPreviewResult.passport.items[${index}].ref`,
        "must be a safe memory or handoff reference",
      );
    if (memory !== null) {
      safeResourceId(
        memory[1],
        `contextPreviewResult.passport.items[${index}].ref`,
        128,
      );
      memoryItems++;
    } else if (handoff !== null) {
      safeResourceId(
        handoff![1],
        `contextPreviewResult.passport.items[${index}].ref`,
        128,
      );
    }
    const section = member(
      item.section,
      sections,
      `contextPreviewResult.passport.items[${index}].section`,
    );
    const text = boundedText(
      item.text,
      `contextPreviewResult.passport.items[${index}].text`,
      40_000,
      false,
    );
    if (!markdown.includes(text) || itemByRef.has(ref))
      throw new SchemaError(
        `contextPreviewResult.passport.items[${index}]`,
        "must be unique and appear in Markdown",
      );
    itemByRef.set(ref, { section, text });
  }
  if (
    memoryItems > (root.maxItems as number) ||
    passportItems.length > (root.maxItems as number) + 1
  )
    throw new SchemaError(
      "contextPreviewResult.passport.items",
      "exceeds the assistant item cap",
    );
  const omittedIds = arrayAt(
    passport.omittedMemoryIds,
    "contextPreviewResult.passport.omittedMemoryIds",
    1_001,
  );
  const omitted = new Set<string>();
  for (const [index, value] of omittedIds.entries()) {
    const id = boundedText(
      value,
      `contextPreviewResult.passport.omittedMemoryIds[${index}]`,
      136,
      false,
    );
    const candidate = id.startsWith("handoff:")
      ? id.slice("handoff:".length)
      : id;
    safeResourceId(
      candidate,
      `contextPreviewResult.passport.omittedMemoryIds[${index}]`,
      128,
    );
    if (omitted.has(id))
      throw new SchemaError(
        `contextPreviewResult.passport.omittedMemoryIds[${index}]`,
        "must be unique",
      );
    omitted.add(id);
  }
  nonNegativeInteger(
    passport.estimatedTokens,
    "contextPreviewResult.passport.estimatedTokens",
    100_000_000,
  );
  if (
    (passport.estimatedTokens as number) > (root.effectiveTokenBudget as number)
  )
    throw new SchemaError(
      "contextPreviewResult.passport.estimatedTokens",
      "must not exceed the effective token budget",
    );
  if (
    typeof passport.budgetExceeded !== "boolean" ||
    typeof passport.payloadHash !== "string" ||
    !/^[0-9a-f]{64}$/.test(passport.payloadHash)
  )
    throw new SchemaError("contextPreviewResult.passport", "is invalid");
  const expectedBudget = Math.min(
    Object.hasOwn(root, "requestedTokenBudget")
      ? (root.requestedTokenBudget as number)
      : (root.policyTokenBudget as number),
    root.policyTokenBudget as number,
  );
  if (root.effectiveTokenBudget !== expectedBudget)
    throw new SchemaError(
      "contextPreviewResult.effectiveTokenBudget",
      "must be the policy-clamped requested budget",
    );
  const structure = objectAt(
    passport.structure,
    "contextPreviewResult.passport.structure",
  );
  exactKeys(
    structure,
    [
      "purpose",
      "projectId",
      "vaultRevision",
      "policyId",
      "policyVersion",
      "sections",
      "items",
      "omittedMemoryIds",
    ],
    [],
    "contextPreviewResult.passport.structure",
  );
  if (
    structure.purpose !== (root.effectivePurpose ?? "general") ||
    structure.projectId !== (root.effectiveProjectId ?? null) ||
    structure.policyId !== root.policyId ||
    structure.policyVersion !== root.policyVersion
  )
    throw new SchemaError(
      "contextPreviewResult.passport.structure",
      "must agree with effective preview metadata",
    );
  boundedText(
    structure.vaultRevision,
    "contextPreviewResult.passport.structure.vaultRevision",
    128,
    false,
  );
  const structuredSections = objectAt(
    structure.sections,
    "contextPreviewResult.passport.structure.sections",
  );
  const expectedSectionTexts = new Map<string, string[]>();
  for (const item of itemByRef.values()) {
    const texts = expectedSectionTexts.get(item.section) ?? [];
    texts.push(item.text);
    expectedSectionTexts.set(item.section, texts);
  }
  if (Object.keys(structuredSections).length !== expectedSectionTexts.size)
    throw new SchemaError(
      "contextPreviewResult.passport.structure.sections",
      "must exactly represent Passport sections",
    );
  for (const key of Object.keys(structuredSections)) {
    if (!sections.includes(key))
      throw new SchemaError(
        "contextPreviewResult.passport.structure.sections",
        "contains an unknown section",
      );
    const values = arrayAt(
      structuredSections[key],
      `contextPreviewResult.passport.structure.sections.${key}`,
      1_001,
    );
    for (const [index, text] of values.entries())
      boundedText(
        text,
        `contextPreviewResult.passport.structure.sections.${key}[${index}]`,
        40_000,
        false,
      );
    const expected = expectedSectionTexts.get(key);
    if (
      expected === undefined ||
      expected.length !== values.length ||
      expected.some((text, index) => text !== values[index])
    )
      throw new SchemaError(
        `contextPreviewResult.passport.structure.sections.${key}`,
        "must match Passport item text and order",
      );
  }
  const structuredItems = arrayAt(
    structure.items,
    "contextPreviewResult.passport.structure.items",
    1_001,
  );
  if (structuredItems.length !== passportItems.length)
    throw new SchemaError(
      "contextPreviewResult.passport.structure.items",
      "must match Passport items",
    );
  for (const [index, value] of structuredItems.entries()) {
    const item = objectAt(
      value,
      `contextPreviewResult.passport.structure.items[${index}]`,
    );
    exactKeys(
      item,
      ["ref", "section", "explanation"],
      [],
      `contextPreviewResult.passport.structure.items[${index}]`,
    );
    const passportItem = passportItems[index] as Record<string, unknown>;
    const paired = itemByRef.get(item.ref as string);
    if (
      paired === undefined ||
      item.ref !== passportItem.ref ||
      paired.section !== item.section
    )
      throw new SchemaError(
        `contextPreviewResult.passport.structure.items[${index}]`,
        "must match a Passport item",
      );
    const sectionValues = structuredSections[item.section as string];
    if (!Array.isArray(sectionValues) || !sectionValues.includes(paired.text))
      throw new SchemaError(
        `contextPreviewResult.passport.structure.items[${index}]`,
        "must appear in its structured section",
      );
    const explanation = objectAt(
      item.explanation,
      `contextPreviewResult.passport.structure.items[${index}].explanation`,
    );
    exactKeys(
      explanation,
      [
        "memoryId",
        "version",
        "section",
        "rationale",
        "score",
        "sensitivity",
        "verification",
        "stale",
        "conflict",
      ],
      [],
      `contextPreviewResult.passport.structure.items[${index}].explanation`,
    );
    safeResourceId(
      explanation.memoryId,
      `contextPreviewResult.passport.structure.items[${index}].explanation.memoryId`,
      128,
    );
    positiveInteger(
      explanation.version,
      `contextPreviewResult.passport.structure.items[${index}].explanation.version`,
      2_147_483_647,
    );
    const reference =
      /^(?:mem|handoff):([A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?)@v([1-9][0-9]*)$/.exec(
        item.ref as string,
      );
    if (
      reference === null ||
      explanation.memoryId !== reference[1] ||
      explanation.version !== Number(reference[2])
    )
      throw new SchemaError(
        `contextPreviewResult.passport.structure.items[${index}].explanation`,
        "must bind the referenced item identity and version",
      );
    if (explanation.section !== item.section)
      throw new SchemaError(
        `contextPreviewResult.passport.structure.items[${index}].explanation.section`,
        "must match the item section",
      );
    boundedText(
      explanation.rationale,
      `contextPreviewResult.passport.structure.items[${index}].explanation.rationale`,
      512,
      false,
    );
    if (
      typeof explanation.score !== "number" ||
      !Number.isFinite(explanation.score)
    )
      throw new SchemaError(
        `contextPreviewResult.passport.structure.items[${index}].explanation.score`,
        "must be finite",
      );
    member(
      explanation.sensitivity,
      SENSITIVITIES,
      `contextPreviewResult.passport.structure.items[${index}].explanation.sensitivity`,
    );
    member(
      explanation.verification,
      VERIFICATIONS,
      `contextPreviewResult.passport.structure.items[${index}].explanation.verification`,
    );
    if (
      typeof explanation.stale !== "boolean" ||
      typeof explanation.conflict !== "boolean"
    )
      throw new SchemaError(
        `contextPreviewResult.passport.structure.items[${index}].explanation`,
        "must contain boolean flags",
      );
  }
  const structuredOmitted = arrayAt(
    structure.omittedMemoryIds,
    "contextPreviewResult.passport.structure.omittedMemoryIds",
    1_001,
  );
  if (
    structuredOmitted.length !== omittedIds.length ||
    structuredOmitted.some((id, index) => id !== omittedIds[index])
  )
    throw new SchemaError(
      "contextPreviewResult.passport.structure.omittedMemoryIds",
      "must match Passport omissions",
    );
  serializedBytes(
    root,
    "contextPreviewResult",
    MAX_OWNER_ASSISTANT_SIMULATION_BYTES,
  );
}

export function validateOwnerAssistantKnowledgeSimulationResult(
  value: unknown,
): asserts value is OwnerAssistantKnowledgeSimulationResult {
  const root = objectAt(value, "simulationResult");
  exactKeys(
    root,
    [
      "kind",
      "schema",
      "assistantId",
      "policyId",
      "policyVersion",
      "selected",
      "selectedCount",
      "estimatedTokens",
      "effectiveTokenBudget",
      "maxItems",
      "truncated",
      "omittedReasonCounts",
      "payloadHash",
      "contentIncluded",
    ],
    [
      "effectiveQuery",
      "effectivePurpose",
      "effectiveProjectId",
      "activeHandoffId",
    ],
    "simulationResult",
  );
  rejectPresentUndefined(
    root,
    [
      "effectiveQuery",
      "effectivePurpose",
      "effectiveProjectId",
      "activeHandoffId",
    ],
    "simulationResult",
  );
  if (root.kind !== "owner_assistant_knowledge_simulation")
    throw new SchemaError(
      "simulationResult.kind",
      "must be owner_assistant_knowledge_simulation",
    );
  if (root.schema !== "memori-owner-assistant-knowledge-simulation/1")
    throw new SchemaError(
      "simulationResult.schema",
      "must be memori-owner-assistant-knowledge-simulation/1",
    );
  safeResourceId(root.assistantId, "simulationResult.assistantId", 64);
  safeResourceId(root.policyId, "simulationResult.policyId", 128);
  positiveInteger(
    root.policyVersion,
    "simulationResult.policyVersion",
    2_147_483_647,
  );
  if (Object.hasOwn(root, "effectiveQuery"))
    boundedText(
      root.effectiveQuery,
      "simulationResult.effectiveQuery",
      8_000,
      false,
    );
  if (Object.hasOwn(root, "effectivePurpose"))
    boundedText(
      root.effectivePurpose,
      "simulationResult.effectivePurpose",
      256,
      false,
    );
  if (Object.hasOwn(root, "effectiveProjectId"))
    safeResourceId(
      root.effectiveProjectId,
      "simulationResult.effectiveProjectId",
      128,
    );
  const selected = arrayAt(root.selected, "simulationResult.selected", 1024);
  for (const [index, entry] of selected.entries()) {
    const item = objectAt(entry, `simulationResult.selected[${index}]`);
    exactKeys(
      item,
      ["memoryId", "version", "title", "type", "sensitivity"],
      [],
      `simulationResult.selected[${index}]`,
    );
    safeResourceId(
      item.memoryId,
      `simulationResult.selected[${index}].memoryId`,
      128,
    );
    positiveInteger(
      item.version,
      `simulationResult.selected[${index}].version`,
      2_147_483_647,
    );
    boundedText(
      item.title,
      `simulationResult.selected[${index}].title`,
      512,
      false,
    );
    member(item.type, MEMORY_TYPES, `simulationResult.selected[${index}].type`);
    member(
      item.sensitivity,
      SENSITIVITIES,
      `simulationResult.selected[${index}].sensitivity`,
    );
  }
  nonNegativeInteger(
    root.selectedCount,
    "simulationResult.selectedCount",
    1024,
  );
  if (root.selectedCount !== selected.length)
    throw new SchemaError(
      "simulationResult.selectedCount",
      "must match the selected item count",
    );
  nonNegativeInteger(
    root.estimatedTokens,
    "simulationResult.estimatedTokens",
    100_000_000,
  );
  positiveInteger(
    root.effectiveTokenBudget,
    "simulationResult.effectiveTokenBudget",
    20_000,
  );
  positiveInteger(root.maxItems, "simulationResult.maxItems", 1000);
  if (typeof root.truncated !== "boolean")
    throw new SchemaError("simulationResult.truncated", "must be a boolean");
  boundedCountTable(
    root.omittedReasonCounts,
    "simulationResult.omittedReasonCounts",
    64,
    1_000_000,
  );
  if (
    typeof root.payloadHash !== "string" ||
    !LOWER_HEX_64.test(root.payloadHash)
  )
    throw new SchemaError(
      "simulationResult.payloadHash",
      "must be lowercase hex sha256",
    );
  if (Object.hasOwn(root, "activeHandoffId"))
    safeResourceId(
      root.activeHandoffId,
      "simulationResult.activeHandoffId",
      128,
    );
  if (root.contentIncluded !== false)
    throw new SchemaError("simulationResult.contentIncluded", "must be false");
  serializedBytes(
    root,
    "simulationResult",
    MAX_OWNER_ASSISTANT_SIMULATION_BYTES,
  );
}
