import { SchemaError } from "./validate.ts";
import { validateHandoffCapsulePayload } from "./handoff.ts";
import {
  MAX_OWNER_HANDOFF_PAYLOAD_BYTES,
  OWNER_HANDOFF_MUTATION_SCHEMA,
  OWNER_HANDOFF_MUTATION_STATUS_SCHEMA,
} from "./owner-handoff-mutation-types.ts";
import type {
  OwnerHandoffDraft,
  OwnerHandoffCreateRequest,
  OwnerHandoffMutateRequest,
  OwnerHandoffMutationResult,
  OwnerHandoffMutationStatusResult,
  OwnerHandoffMutationRecord,
} from "./owner-handoff-mutation-types.ts";

export * from "./owner-handoff-mutation-types.ts";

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

const SERVER_OWNED_FIELDS = [
  "schemaVersion",
  "id",
  "version",
  "status",
  "contentHash",
  "createdAt",
  "updatedAt",
] as const;

const DRAFT_REQUIRED = [
  "projectId",
  "title",
  "goal",
  "currentState",
  "completed",
  "decisions",
  "openTasks",
  "blockers",
  "constraints",
  "failedApproaches",
  "relevantFiles",
  "nextRecommendedAction",
  "memoryIds",
  "tokenBudget",
] as const;

const DRAFT_OPTIONAL = [
  "sourceAssistantId",
  "targetAssistantId",
  "expiresAt",
] as const;

const CREATE_REQUEST_REQUIRED = ["mutationId", "draft"] as const;

const MUTATE_REVISE_REQUIRED = [
  "mutationId",
  "operation",
  "expectedVersion",
  "expectedContentHash",
  "draft",
] as const;

const MUTATE_APPROVE_REQUIRED = [
  "mutationId",
  "operation",
  "expectedVersion",
  "expectedContentHash",
] as const;

const MUTATION_RESULT_REQUIRED = [
  "kind",
  "schema",
  "vaultId",
  "vaultRevision",
  "mutationId",
  "operation",
  "status",
  "handoffId",
  "version",
  "contentHash",
  "appliedAt",
  "replay",
] as const;

const MUTATION_STATUS_RESULT_REQUIRED = [
  "kind",
  "schema",
  "vaultId",
  "vaultRevision",
  "mutationId",
  "operation",
  "status",
  "handoffId",
  "version",
  "contentHash",
  "appliedAt",
] as const;

const MUTATION_RECORD_REQUIRED = [
  "mutationId",
  "requestHash",
  "operation",
  "status",
  "handoffId",
  "version",
  "contentHash",
  "appliedAt",
] as const;

function objectAt(value: unknown, field: string): JsonObject {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.prototype.toString.call(value) !== "[object Object]"
  ) {
    throw new SchemaError(field, "must be an object");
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
      throw new SchemaError(field, "contains an unknown field");
    }
    if (value[key] === undefined) {
      throw new SchemaError(key, "must not be undefined");
    }
  }
  for (const key of required) {
    if (!Object.hasOwn(value, key)) {
      throw new SchemaError(field, "is missing a required field");
    }
  }
}

function assertPayloadSize(value: unknown, field: string): void {
  let serialized: string;
  try {
    serialized = JSON.stringify(value);
  } catch {
    throw new SchemaError(field, "must be serializable JSON");
  }
  if (
    serialized === undefined ||
    new TextEncoder().encode(serialized).byteLength >
      MAX_OWNER_HANDOFF_PAYLOAD_BYTES
  ) {
    throw new SchemaError(field, "exceeds maximum allowed size of 512KiB");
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
    throw new SchemaError(field, "must be a bounded string");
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
    throw new SchemaError(field, "must be a safe resource identifier");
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
    throw new SchemaError(field, "must be a canonical finite ISO timestamp");
  }
  return iso;
}

function canonicalVaultRevision(value: unknown, field: string): string {
  if (typeof value !== "string" || !CANONICAL_DECIMAL.test(value)) {
    throw new SchemaError(
      field,
      "must be a canonical nonnegative safe decimal string",
    );
  }
  const num = Number(value);
  if (!Number.isSafeInteger(num) || num < 0 || String(num) !== value) {
    throw new SchemaError(
      field,
      "must be a canonical nonnegative safe decimal string",
    );
  }
  return value;
}

function boundedInteger(value: unknown, field: string, max: number): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > max
  ) {
    throw new SchemaError(field, "must be a bounded positive integer");
  }
  return value;
}

function lowercaseHash64(value: unknown, field: string): string {
  if (typeof value !== "string" || !HASH_LOWERCASE_64.test(value)) {
    throw new SchemaError(field, "must be a 64-character lowercase hex hash");
  }
  return value;
}

export function validateOwnerHandoffDraft(value: unknown): OwnerHandoffDraft {
  assertPayloadSize(value, "draft");
  const root = objectAt(value, "draft");

  for (const key of SERVER_OWNED_FIELDS) {
    if (Object.hasOwn(root, key)) {
      throw new SchemaError(key, "server-owned field not allowed in draft");
    }
  }

  exactKeys(root, DRAFT_REQUIRED, DRAFT_OPTIONAL, "draft");

  const syntheticCapsule: Record<string, unknown> = {
    ...root,
    schemaVersion: 1,
    id: "canonical-synthetic-id",
    version: 1,
    status: "draft",
    createdAt: "1970-01-01T00:00:00.000Z",
    updatedAt: "1970-01-01T00:00:00.000Z",
  };

  const payload = validateHandoffCapsulePayload(syntheticCapsule);

  const {
    schemaVersion: _schemaVersion,
    id: _id,
    version: _version,
    status: _status,
    createdAt: _createdAt,
    updatedAt: _updatedAt,
    ...draft
  } = payload;

  return draft;
}

export function validateOwnerHandoffCreateRequest(
  value: unknown,
): OwnerHandoffCreateRequest {
  assertPayloadSize(value, "createRequest");
  const root = objectAt(value, "createRequest");
  exactKeys(root, CREATE_REQUEST_REQUIRED, [], "createRequest");

  const mutationId = safeResourceId(root.mutationId, "mutationId", 128);
  const draft = validateOwnerHandoffDraft(root.draft);

  return {
    mutationId,
    draft,
  };
}

export function validateOwnerHandoffMutateRequest(
  value: unknown,
): OwnerHandoffMutateRequest {
  assertPayloadSize(value, "mutateRequest");
  const root = objectAt(value, "mutateRequest");

  if (!Object.hasOwn(root, "operation") || typeof root.operation !== "string") {
    throw new SchemaError("operation", "must be 'revise' or 'approve'");
  }

  if (root.operation === "revise") {
    exactKeys(root, MUTATE_REVISE_REQUIRED, [], "mutateRequest");
    const mutationId = safeResourceId(root.mutationId, "mutationId", 128);
    const expectedVersion = boundedInteger(
      root.expectedVersion,
      "expectedVersion",
      Number.MAX_SAFE_INTEGER,
    );
    const expectedContentHash = lowercaseHash64(
      root.expectedContentHash,
      "expectedContentHash",
    );
    const draft = validateOwnerHandoffDraft(root.draft);

    return {
      mutationId,
      operation: "revise",
      expectedVersion,
      expectedContentHash,
      draft,
    };
  }

  if (root.operation === "approve") {
    exactKeys(root, MUTATE_APPROVE_REQUIRED, [], "mutateRequest");
    const mutationId = safeResourceId(root.mutationId, "mutationId", 128);
    const expectedVersion = boundedInteger(
      root.expectedVersion,
      "expectedVersion",
      Number.MAX_SAFE_INTEGER,
    );
    const expectedContentHash = lowercaseHash64(
      root.expectedContentHash,
      "expectedContentHash",
    );

    return {
      mutationId,
      operation: "approve",
      expectedVersion,
      expectedContentHash,
    };
  }

  throw new SchemaError("operation", "must be 'revise' or 'approve'");
}

export function validateOwnerHandoffMutationResult(
  value: unknown,
): OwnerHandoffMutationResult {
  assertPayloadSize(value, "mutationResult");
  const root = objectAt(value, "mutationResult");
  exactKeys(root, MUTATION_RESULT_REQUIRED, [], "mutationResult");

  if (root.kind !== "owner_handoff_mutation") {
    throw new SchemaError("kind", "must be 'owner_handoff_mutation'");
  }
  if (root.schema !== OWNER_HANDOFF_MUTATION_SCHEMA) {
    throw new SchemaError(
      "schema",
      `must be '${OWNER_HANDOFF_MUTATION_SCHEMA}'`,
    );
  }

  const vaultId = boundedString(root.vaultId, "vaultId", 128, false);
  const vaultRevision = canonicalVaultRevision(
    root.vaultRevision,
    "vaultRevision",
  );
  const mutationId = safeResourceId(root.mutationId, "mutationId", 128);

  if (
    root.operation !== "create" &&
    root.operation !== "revise" &&
    root.operation !== "approve"
  ) {
    throw new SchemaError(
      "operation",
      "must be 'create', 'revise', or 'approve'",
    );
  }
  const operation = root.operation;

  if (root.status !== "committed") {
    throw new SchemaError("status", "must be 'committed'");
  }

  const handoffId = safeResourceId(root.handoffId, "handoffId", 128);
  const version = boundedInteger(
    root.version,
    "version",
    Number.MAX_SAFE_INTEGER,
  );
  const contentHash = lowercaseHash64(root.contentHash, "contentHash");
  const appliedAt = canonicalIso(root.appliedAt, "appliedAt");

  if (typeof root.replay !== "boolean") {
    throw new SchemaError("replay", "must be a boolean");
  }
  const replay = root.replay;

  return {
    kind: "owner_handoff_mutation",
    schema: OWNER_HANDOFF_MUTATION_SCHEMA,
    vaultId,
    vaultRevision,
    mutationId,
    operation,
    status: "committed",
    handoffId,
    version,
    contentHash,
    appliedAt,
    replay,
  };
}

export function validateOwnerHandoffMutationStatusResult(
  value: unknown,
): OwnerHandoffMutationStatusResult {
  assertPayloadSize(value, "mutationStatusResult");
  const root = objectAt(value, "mutationStatusResult");
  exactKeys(root, MUTATION_STATUS_RESULT_REQUIRED, [], "mutationStatusResult");

  if (root.kind !== "owner_handoff_mutation_status") {
    throw new SchemaError("kind", "must be 'owner_handoff_mutation_status'");
  }
  if (root.schema !== OWNER_HANDOFF_MUTATION_STATUS_SCHEMA) {
    throw new SchemaError(
      "schema",
      `must be '${OWNER_HANDOFF_MUTATION_STATUS_SCHEMA}'`,
    );
  }

  const vaultId = boundedString(root.vaultId, "vaultId", 128, false);
  const vaultRevision = canonicalVaultRevision(
    root.vaultRevision,
    "vaultRevision",
  );
  const mutationId = safeResourceId(root.mutationId, "mutationId", 128);

  if (
    root.operation !== "create" &&
    root.operation !== "revise" &&
    root.operation !== "approve"
  ) {
    throw new SchemaError(
      "operation",
      "must be 'create', 'revise', or 'approve'",
    );
  }
  const operation = root.operation;

  if (root.status !== "committed") {
    throw new SchemaError("status", "must be 'committed'");
  }

  const handoffId = safeResourceId(root.handoffId, "handoffId", 128);
  const version = boundedInteger(
    root.version,
    "version",
    Number.MAX_SAFE_INTEGER,
  );
  const contentHash = lowercaseHash64(root.contentHash, "contentHash");
  const appliedAt = canonicalIso(root.appliedAt, "appliedAt");

  return {
    kind: "owner_handoff_mutation_status",
    schema: OWNER_HANDOFF_MUTATION_STATUS_SCHEMA,
    vaultId,
    vaultRevision,
    mutationId,
    operation,
    status: "committed",
    handoffId,
    version,
    contentHash,
    appliedAt,
  };
}

export function validateOwnerHandoffMutationRecord(
  value: unknown,
): OwnerHandoffMutationRecord {
  assertPayloadSize(value, "mutationRecord");
  const root = objectAt(value, "mutationRecord");
  exactKeys(root, MUTATION_RECORD_REQUIRED, [], "mutationRecord");

  const mutationId = safeResourceId(root.mutationId, "mutationId", 128);
  const requestHash = lowercaseHash64(root.requestHash, "requestHash");

  if (
    root.operation !== "create" &&
    root.operation !== "revise" &&
    root.operation !== "approve"
  ) {
    throw new SchemaError(
      "operation",
      "must be 'create', 'revise', or 'approve'",
    );
  }
  const operation = root.operation;

  if (root.status !== "committed") {
    throw new SchemaError("status", "must be 'committed'");
  }

  const handoffId = safeResourceId(root.handoffId, "handoffId", 128);
  const version = boundedInteger(
    root.version,
    "version",
    Number.MAX_SAFE_INTEGER,
  );
  const contentHash = lowercaseHash64(root.contentHash, "contentHash");
  const appliedAt = canonicalIso(root.appliedAt, "appliedAt");

  return {
    mutationId,
    requestHash,
    operation,
    status: "committed",
    handoffId,
    version,
    contentHash,
    appliedAt,
  };
}
