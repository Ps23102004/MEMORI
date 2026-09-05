import * as fs from "node:fs";
import * as path from "node:path";
import { TextDecoder } from "node:util";
import {
  canonicalHash,
  portableImportOperationIdentity,
  validateAccessReceipt,
  type AccessReceiptV1,
  type MemoryRecordV1,
} from "@memori/schema";

export const MAX_AUDIT_LOG_FILE_BYTES = 8 * 1024 * 1024;
export const MAX_AUDIT_LOG_LINE_BYTES = 256 * 1024;
// An accepted 8,000-byte reason can expand to 48,000 JSON bytes when every
// character needs a \u00XX escape; retain headroom for the fixed fields.
export const MAX_TOMBSTONE_LOG_LINE_BYTES = 64 * 1024;
export const MAX_AUDIT_LOG_ENTRIES = 10_000;
const MAX_TOMBSTONE_REASON_BYTES = 8_000;
const POSIX_MODES = process.platform !== "win32";
const DIRECTORY_MODE = 0o700;
const FILE_MODE = 0o600;
const CANONICAL_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const LOWER_HEX_64 = /^[0-9a-f]{64}$/;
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

export interface AppendOnlyLog<T = Record<string, unknown>> {
  append(entry: T): Promise<void>;
  readAll(): Promise<T[]>;
  count(): number;
  path: string;
}

export type Tombstone = {
  schemaVersion: 1;
  id: string;
  targetId: string;
  kind: "memory" | "handoff";
  reason: string;
  deletedAt: string;
  contentHashAtDelete?: string;
};

export type BackupAuditEventV1 =
  | {
      event: "quarantine";
      reason: "invalid_record";
      at: string;
      kind: "memory_record";
    }
  | {
      event: "propose";
      at: string;
      assistantId: string;
      proposalId: string;
      operation:
        "create" | "update" | "supersede" | "expire" | "delete_request";
      status: "pending";
      duplicates: number;
      conflicts: number;
      durationMs: number;
    }
  | {
      event: "durable_upsert";
      at: string;
      memoryId: string;
      version: number;
      contentHash: string;
    }
  | {
      event: "delete_memory";
      at: string;
      memoryId: string;
      tombstoned: boolean;
      alreadyTombstoned: boolean;
      removedCanonical: boolean;
      indexPurged: boolean;
      cleanupPending: boolean;
    }
  | {
      event: "create_policy";
      at: string;
      assistantId: string;
    }
  | {
      event: "index_rebuild";
      at: string;
      entries: number;
    }
  | {
      event: "owner_memory_mutation";
      mutationId: string;
      operation: "create" | "update";
      memoryId: string;
      version: number;
      contentHash: string;
      at: string;
    }
  | {
      event: "owner_memory_mutation";
      mutationId: string;
      operation: "supersede" | "expire";
      targetMemoryId: string;
      memoryId: string;
      version: number;
      contentHash: string;
      at: string;
    }
  | {
      event: "proposal_decision";
      at: string;
      proposalId: string;
      decision: "approve" | "edit_and_approve" | "reject" | "merge";
      operation:
        "create" | "update" | "supersede" | "expire" | "delete_request";
      status: "approved" | "edited_and_approved" | "rejected" | "merged";
      decisionNotePresent: boolean;
      memoryId?: string;
      version?: number;
      contentHash?: string;
      deleted?: true;
      duplicateIds?: string[];
      originalCanonicalHash?: string;
    }
  | {
      event: "owner_assistant_mutation";
      mutationId: string;
      operation:
        | "create"
        | "update"
        | "enable"
        | "disable"
        | "set_expiry"
        | "rotate_credential";
      assistantId: string;
      at: string;
    }
  | OwnerOperationalTransitionV1;

export type OwnerOperationalTransitionKind =
  | "portable_export"
  | "portable_import"
  | "backup_artifact"
  | "isolated_restore";

/** Closed durable transition evidence. It intentionally contains no locations or content. */
export type OwnerOperationalTransitionV1 =
  | {
      event: "owner_operational_transition";
      transitionId: string;
      operationKind: "portable_export";
      operationId: string;
      state: "published";
      at: string;
      planHash: string;
      outputHash: string;
    }
  | {
      event: "owner_operational_transition";
      transitionId: string;
      operationKind: "portable_import";
      operationId: string;
      state: "committed" | "cleanup_pending";
      at: string;
      transactionId: string;
      planHash: string;
    }
  | {
      event: "owner_operational_transition";
      transitionId: string;
      operationKind: "backup_artifact";
      operationId: string;
      state: "published";
      at: string;
      artifactId: string;
      fileHash: string;
      sourceRevision: number;
      byteLength: number;
    }
  | {
      event: "owner_operational_transition";
      transitionId: string;
      operationKind: "isolated_restore";
      operationId: string;
      state: "complete" | "cleanup_pending";
      at: string;
      planHash: string;
      restorePlanHash: string;
      fileHash: string;
      sourceRevision: number;
    };

interface LogConfig<T> {
  maxLineBytes: number;
  validate(value: unknown): T;
  idOf?: (entry: T) => string;
  authoritativeKey?: (entry: T) => string;
}

interface DirectoryHandle {
  descriptor: number;
  stats: fs.Stats;
}

interface FileHandle {
  descriptor: number;
  stats: fs.Stats;
}

interface ParsedLog<T> {
  entries: T[];
  committedBytes: number;
  fileBytes: number;
  committedEntryCount: number;
  rowIds: ReadonlySet<string>;
  authoritativeKeys: ReadonlySet<string>;
}

function fail(message: string): never {
  throw new Error(`audit log ${message}`);
}

function errorCode(error: unknown): string | undefined {
  if (error === null || typeof error !== "object" || !("code" in error))
    return undefined;
  return typeof error.code === "string" ? error.code : undefined;
}

function sameFile(
  left: { dev: number; ino: number },
  right: { dev: number; ino: number },
): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

/** Capability gate kept explicit so unsupported platforms fail closed. */
export function requireAuditNoFollowFlag(flag: number | undefined): number {
  if (typeof flag !== "number" || flag === 0)
    fail("requires no-follow filesystem support");
  return flag;
}

function noFollowFlag(): number {
  return requireAuditNoFollowFlag(fs.constants.O_NOFOLLOW);
}

function plainObject(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    fail("row must be a plain object");
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null)
    fail("row must be a plain object");
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string") fail("row must use string fields");
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (
      descriptor === undefined ||
      !descriptor.enumerable ||
      "get" in descriptor ||
      "set" in descriptor
    )
      fail("row must contain only data fields");
  }
  return value as Record<string, unknown>;
}

function safeResourceId(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 128)
    fail("contains an invalid identifier");
  const lower = value.toLowerCase();
  if (
    !SAFE_RESOURCE_ID.test(value) ||
    RESERVED_NAMES.has(lower) ||
    /^(?:com|lpt)[1-9]$/.test(lower) ||
    lower.startsWith("tmp") ||
    lower.startsWith("temp") ||
    lower.endsWith("tmp") ||
    lower.endsWith("temp")
  )
    fail("contains an invalid identifier");
  return value;
}

function boundedReason(value: unknown): string {
  let hasUnpairedSurrogate = false;
  if (typeof value === "string") {
    for (let index = 0; index < value.length; index++) {
      const unit = value.charCodeAt(index);
      if (unit >= 0xd800 && unit <= 0xdbff) {
        const next = value.charCodeAt(index + 1);
        if (!(next >= 0xdc00 && next <= 0xdfff)) {
          hasUnpairedSurrogate = true;
          break;
        }
        index++;
      } else if (unit >= 0xdc00 && unit <= 0xdfff) {
        hasUnpairedSurrogate = true;
        break;
      }
    }
  }
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.includes("\0") ||
    hasUnpairedSurrogate ||
    Buffer.byteLength(value, "utf8") > MAX_TOMBSTONE_REASON_BYTES
  )
    fail("contains an invalid reason");
  return value;
}

function canonicalIso(value: unknown): string {
  if (typeof value !== "string" || !CANONICAL_ISO.test(value))
    fail("contains an invalid timestamp");
  const milliseconds = Date.parse(value);
  if (
    !Number.isFinite(milliseconds) ||
    new Date(milliseconds).toISOString() !== value
  )
    fail("contains an invalid timestamp");
  return value;
}

export function validateTombstone(value: unknown): Tombstone {
  const row = plainObject(value);
  const allowed = new Set([
    "schemaVersion",
    "id",
    "targetId",
    "kind",
    "reason",
    "deletedAt",
    "contentHashAtDelete",
  ]);
  for (const key of Object.keys(row)) {
    if (!allowed.has(key)) fail("row contains an unknown field");
  }
  for (const required of [
    "schemaVersion",
    "id",
    "targetId",
    "kind",
    "reason",
    "deletedAt",
  ]) {
    if (!Object.hasOwn(row, required)) fail("row is missing a required field");
  }
  if (row.schemaVersion !== 1) fail("contains an invalid schema version");
  const id = safeResourceId(row.id);
  const targetId = safeResourceId(row.targetId);
  if (row.kind !== "memory" && row.kind !== "handoff")
    fail("contains an invalid kind");
  const reason = boundedReason(row.reason);
  const deletedAt = canonicalIso(row.deletedAt);
  const contentHashAtDelete = row.contentHashAtDelete;
  if (
    contentHashAtDelete !== undefined &&
    (typeof contentHashAtDelete !== "string" ||
      !LOWER_HEX_64.test(contentHashAtDelete))
  )
    fail("contains an invalid content hash");
  return {
    schemaVersion: 1,
    id,
    targetId,
    kind: row.kind,
    reason,
    deletedAt,
    ...(contentHashAtDelete === undefined ? {} : { contentHashAtDelete }),
  };
}

function exactEventKeys(
  row: Record<string, unknown>,
  keys: readonly string[],
): void {
  const allowed = new Set(keys);
  for (const key of Object.keys(row)) {
    if (!allowed.has(key)) fail("event contains an unknown field");
  }
  for (const key of keys) {
    if (!Object.hasOwn(row, key)) fail("event is missing a required field");
  }
}

function auditIdentifier(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 128 ||
    !/^[A-Za-z0-9_](?:[A-Za-z0-9_-]{0,126}[A-Za-z0-9_])?$/.test(value)
  )
    fail("event contains an invalid identifier");
  return value;
}

function eventCount(value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > 2_147_483_647
  )
    fail("event contains an invalid count");
  return value;
}

function eventBoolean(value: unknown): boolean {
  if (typeof value !== "boolean") fail("event contains an invalid boolean");
  return value;
}

/** Exact required fields plus a closed set of operation-dependent optionals. */
function exactEventKeysWithOptional(
  row: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[],
): void {
  const allowed = new Set([...required, ...optional]);
  for (const key of Object.keys(row)) {
    if (!allowed.has(key)) fail("event contains an unknown field");
  }
  for (const key of required) {
    if (!Object.hasOwn(row, key)) fail("event is missing a required field");
  }
}

function memberOf(value: unknown, values: readonly string[]): boolean {
  return typeof value === "string" && values.includes(value);
}

/** Decision-to-status mapping mirrored from the authority decision lifecycle. */
const PROPOSAL_DECISION_STATUS = {
  approve: "approved",
  edit_and_approve: "edited_and_approved",
  reject: "rejected",
  merge: "merged",
} as const;

const PROPOSAL_DECISIONS = [
  "approve",
  "edit_and_approve",
  "reject",
  "merge",
] as const;

const PROPOSAL_OPERATIONS = [
  "create",
  "update",
  "supersede",
  "expire",
  "delete_request",
] as const;

// Mirrors the schema bound on proposal duplicate candidate identifiers.
const MAX_PROPOSAL_DUPLICATE_IDS = 256;

function eventContentHash(value: unknown): string {
  if (typeof value !== "string" || !LOWER_HEX_64.test(value))
    fail("event contains an invalid content hash");
  return value;
}

function operationalHash(value: unknown): string {
  if (typeof value !== "string" || !LOWER_HEX_64.test(value))
    fail("event contains an invalid operational hash");
  return value;
}

function operationalState(
  operationKind: unknown,
  state: unknown,
): OwnerOperationalTransitionV1["state"] {
  if (
    (operationKind === "portable_export" ||
      operationKind === "backup_artifact") &&
    state === "published"
  )
    return state;
  if (
    operationKind === "portable_import" &&
    (state === "committed" || state === "cleanup_pending")
  )
    return state;
  if (
    operationKind === "isolated_restore" &&
    (state === "complete" || state === "cleanup_pending")
  )
    return state;
  fail("event contains an invalid operational state");
}

/** Stable identity for a single observed durable operation state. */
export function ownerOperationalTransitionId(input: {
  operationKind: OwnerOperationalTransitionKind;
  operationId: string;
  state: OwnerOperationalTransitionV1["state"];
}): string {
  const operationKind = input.operationKind;
  if (
    operationKind !== "portable_export" &&
    operationKind !== "portable_import" &&
    operationKind !== "backup_artifact" &&
    operationKind !== "isolated_restore"
  )
    fail("event contains an invalid operational kind");
  const operationId = operationalHash(input.operationId);
  const state = operationalState(operationKind, input.state);
  return canonicalHash({
    domain: "memori/operational-transition/1",
    operationKind,
    operationId,
    state,
  });
}

function operationalTransition(
  row: Record<string, unknown>,
): OwnerOperationalTransitionV1 {
  const operationKind = row.operationKind;
  if (
    operationKind !== "portable_export" &&
    operationKind !== "portable_import" &&
    operationKind !== "backup_artifact" &&
    operationKind !== "isolated_restore"
  )
    fail("event contains an invalid operational kind");
  const state = operationalState(operationKind, row.state);
  const operationId = operationalHash(row.operationId);
  const transitionId = operationalHash(row.transitionId);
  if (
    transitionId !==
    ownerOperationalTransitionId({ operationKind, operationId, state })
  )
    fail("event contains an invalid operational transition id");
  const common = {
    event: "owner_operational_transition" as const,
    transitionId,
    operationKind,
    operationId,
    state,
    at: canonicalIso(row.at),
  };
  if (operationKind === "portable_export") {
    exactEventKeys(row, [
      "event",
      "transitionId",
      "operationKind",
      "operationId",
      "state",
      "at",
      "planHash",
      "outputHash",
    ]);
    return {
      ...common,
      operationKind,
      state: "published",
      planHash: operationalHash(row.planHash),
      outputHash: operationalHash(row.outputHash),
    };
  }
  if (operationKind === "portable_import") {
    exactEventKeys(row, [
      "event",
      "transitionId",
      "operationKind",
      "operationId",
      "state",
      "at",
      "transactionId",
      "planHash",
    ]);
    if (
      typeof row.transactionId !== "string" ||
      !/^ptx_[0-9a-f]{32}$/.test(row.transactionId)
    )
      fail("event contains an invalid transaction identifier");
    if (operationId !== portableImportOperationIdentity(row.transactionId))
      fail("event contains an incoherent import identity");
    return {
      ...common,
      operationKind,
      state: state as "committed" | "cleanup_pending",
      transactionId: row.transactionId,
      planHash: operationalHash(row.planHash),
    };
  }
  if (operationKind === "backup_artifact") {
    exactEventKeys(row, [
      "event",
      "transitionId",
      "operationKind",
      "operationId",
      "state",
      "at",
      "artifactId",
      "fileHash",
      "sourceRevision",
      "byteLength",
    ]);
    const artifactId = operationalHash(row.artifactId);
    if (operationId !== artifactId)
      fail("event contains an incoherent artifact identity");
    return {
      ...common,
      operationKind,
      state: "published",
      artifactId,
      fileHash: operationalHash(row.fileHash),
      sourceRevision: eventCount(row.sourceRevision),
      byteLength: (() => {
        const byteLength = eventCount(row.byteLength);
        if (byteLength === 0 || byteLength > 67_108_864)
          fail("event contains an invalid byte length");
        return byteLength;
      })(),
    };
  }
  exactEventKeys(row, [
    "event",
    "transitionId",
    "operationKind",
    "operationId",
    "state",
    "at",
    "planHash",
    "restorePlanHash",
    "fileHash",
    "sourceRevision",
  ]);
  const planHash = operationalHash(row.planHash);
  if (operationId !== planHash)
    fail("event contains an incoherent restore identity");
  return {
    ...common,
    operationKind: "isolated_restore",
    state: state as "complete" | "cleanup_pending",
    planHash,
    restorePlanHash: operationalHash(row.restorePlanHash),
    fileHash: operationalHash(row.fileHash),
    sourceRevision: eventCount(row.sourceRevision),
  };
}

function eventPositiveVersion(value: unknown): number {
  const version = eventCount(value);
  if (version === 0) fail("event contains an invalid version");
  return version;
}

function eventDuplicateIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0)
    fail("event contains an invalid duplicate list");
  const ids = new Set<string>();
  for (const entry of value) {
    const id = safeResourceId(entry);
    if (ids.has(id)) fail("event contains an invalid duplicate list");
    ids.add(id);
  }
  if (ids.size > MAX_PROPOSAL_DUPLICATE_IDS)
    fail("event contains an invalid duplicate list");
  return [...ids];
}

/** Exact supported event union used as backup/restore audit authority. */
export function validateBackupAuditEvent(value: unknown): BackupAuditEventV1 {
  const row = plainObject(value);
  const event = row.event;
  if (event === "owner_operational_transition")
    return operationalTransition(row);
  if (event === "quarantine") {
    exactEventKeys(row, ["event", "reason", "at", "kind"]);
    if (row.reason !== "invalid_record" || row.kind !== "memory_record")
      fail("event contains an invalid quarantine value");
    return {
      event,
      reason: "invalid_record",
      at: canonicalIso(row.at),
      kind: "memory_record",
    };
  }
  if (event === "propose") {
    exactEventKeys(row, [
      "event",
      "at",
      "assistantId",
      "proposalId",
      "operation",
      "status",
      "duplicates",
      "conflicts",
      "durationMs",
    ]);
    if (
      !["create", "update", "supersede", "expire", "delete_request"].includes(
        row.operation as string,
      ) ||
      row.status !== "pending"
    )
      fail("event contains an invalid proposal value");
    return {
      event,
      at: canonicalIso(row.at),
      assistantId: auditIdentifier(row.assistantId),
      proposalId: auditIdentifier(row.proposalId),
      operation: row.operation as
        "create" | "update" | "supersede" | "expire" | "delete_request",
      status: "pending",
      duplicates: eventCount(row.duplicates),
      conflicts: eventCount(row.conflicts),
      durationMs: eventCount(row.durationMs),
    };
  }
  if (event === "durable_upsert") {
    exactEventKeys(row, ["event", "at", "memoryId", "version", "contentHash"]);
    if (
      typeof row.contentHash !== "string" ||
      !LOWER_HEX_64.test(row.contentHash) ||
      eventCount(row.version) === 0
    )
      fail("event contains an invalid durable-upsert value");
    return {
      event,
      at: canonicalIso(row.at),
      memoryId: safeResourceId(row.memoryId),
      version: row.version as number,
      contentHash: row.contentHash,
    };
  }
  if (event === "delete_memory") {
    exactEventKeys(row, [
      "event",
      "at",
      "memoryId",
      "tombstoned",
      "alreadyTombstoned",
      "removedCanonical",
      "indexPurged",
      "cleanupPending",
    ]);
    const tombstoned = eventBoolean(row.tombstoned);
    const alreadyTombstoned = eventBoolean(row.alreadyTombstoned);
    if (tombstoned === alreadyTombstoned)
      fail("event contains an impossible deletion state");
    return {
      event,
      at: canonicalIso(row.at),
      memoryId: safeResourceId(row.memoryId),
      tombstoned,
      alreadyTombstoned,
      removedCanonical: eventBoolean(row.removedCanonical),
      indexPurged: eventBoolean(row.indexPurged),
      cleanupPending: eventBoolean(row.cleanupPending),
    };
  }
  if (event === "create_policy") {
    exactEventKeys(row, ["event", "at", "assistantId"]);
    return {
      event,
      at: canonicalIso(row.at),
      assistantId: auditIdentifier(row.assistantId),
    };
  }
  if (event === "index_rebuild") {
    exactEventKeys(row, ["event", "at", "entries"]);
    return {
      event,
      at: canonicalIso(row.at),
      entries: eventCount(row.entries),
    };
  }
  if (event === "owner_memory_mutation") {
    // The authority emits targetMemoryId only for supersede and expire.
    const targeted =
      row.operation === "supersede" || row.operation === "expire";
    if (!memberOf(row.operation, ["create", "update", "supersede", "expire"]))
      fail("event contains an invalid owner mutation operation");
    exactEventKeys(
      row,
      targeted
        ? [
            "event",
            "mutationId",
            "operation",
            "targetMemoryId",
            "memoryId",
            "version",
            "contentHash",
            "at",
          ]
        : [
            "event",
            "mutationId",
            "operation",
            "memoryId",
            "version",
            "contentHash",
            "at",
          ],
    );
    // Expiry rewrites the same record, so the target and mutated IDs match;
    // only supersede names a fresh replacement identifier.
    if (row.operation === "expire" && row.memoryId !== row.targetMemoryId)
      fail("event contains an incoherent expiry identity");
    return targeted
      ? {
          event,
          mutationId: safeResourceId(row.mutationId),
          operation: row.operation as "supersede" | "expire",
          targetMemoryId: safeResourceId(row.targetMemoryId),
          memoryId: safeResourceId(row.memoryId),
          version: eventPositiveVersion(row.version),
          contentHash: eventContentHash(row.contentHash),
          at: canonicalIso(row.at),
        }
      : {
          event,
          mutationId: safeResourceId(row.mutationId),
          operation: row.operation as "create" | "update",
          memoryId: safeResourceId(row.memoryId),
          version: eventPositiveVersion(row.version),
          contentHash: eventContentHash(row.contentHash),
          at: canonicalIso(row.at),
        };
  }
  if (event === "proposal_decision") {
    exactEventKeysWithOptional(
      row,
      [
        "event",
        "at",
        "proposalId",
        "decision",
        "operation",
        "status",
        "decisionNotePresent",
      ],
      [
        "memoryId",
        "version",
        "contentHash",
        "deleted",
        "duplicateIds",
        "originalCanonicalHash",
      ],
    );
    if (
      !memberOf(row.decision, PROPOSAL_DECISIONS) ||
      !memberOf(row.operation, PROPOSAL_OPERATIONS)
    )
      fail("event contains an invalid proposal decision value");
    if (
      row.status !==
      PROPOSAL_DECISION_STATUS[
        row.decision as keyof typeof PROPOSAL_DECISION_STATUS
      ]
    )
      fail("event contains an incoherent proposal decision status");
    const applied = [
      "memoryId",
      "version",
      "contentHash",
      "deleted",
      "duplicateIds",
      "originalCanonicalHash",
    ].filter((key) => Object.hasOwn(row, key));
    if (row.decision === "reject") {
      // Rejected proposals never reach the apply branches.
      if (applied.length > 0)
        fail("event contains an unapplied proposal decision effect");
      return {
        event,
        at: canonicalIso(row.at),
        proposalId: auditIdentifier(row.proposalId),
        decision: row.decision as "reject",
        operation: row.operation as (typeof PROPOSAL_OPERATIONS)[number],
        status: "rejected",
        decisionNotePresent: eventBoolean(row.decisionNotePresent),
      };
    }
    const hasMemoryId = Object.hasOwn(row, "memoryId");
    const hasVersion = Object.hasOwn(row, "version");
    const hasContentHash = Object.hasOwn(row, "contentHash");
    const hasDeleted = Object.hasOwn(row, "deleted");
    const hasDuplicates = Object.hasOwn(row, "duplicateIds");
    const hasOriginalHash = Object.hasOwn(row, "originalCanonicalHash");
    // Only delete_request deletion reports the target without a new version.
    if (row.operation === "delete_request") {
      if (!hasMemoryId || !hasDeleted || hasVersion || hasContentHash)
        fail("event contains an incoherent proposal deletion effect");
      if (row.deleted !== true)
        fail("event contains an invalid proposal deletion effect");
      if (hasDuplicates)
        fail("event contains an incoherent proposal deletion effect");
    } else if (!hasMemoryId || !hasVersion || !hasContentHash || hasDeleted)
      fail("event contains an incoherent proposal application group");
    // Merges are the only decision that reports linked duplicate identifiers.
    if (hasDuplicates && row.decision !== "merge")
      fail("event contains an incoherent proposal duplicate report");
    if (
      hasDuplicates &&
      row.operation !== "create" &&
      row.operation !== "update"
    )
      fail("event contains an incoherent proposal duplicate report");
    // The authority offers merge only for create/update proposals that already
    // carry at least one duplicate candidate, so the report is always present.
    if (row.decision === "merge") {
      if (row.operation !== "create" && row.operation !== "update")
        fail("event contains an incoherent proposal merge operation");
      if (!hasDuplicates)
        fail("event contains an incoherent proposal merge report");
    }
    // Only an edited approval can record the superseded candidate hash.
    if (hasOriginalHash && row.decision !== "edit_and_approve")
      fail("event contains an incoherent proposal edit hash");
    return {
      event,
      at: canonicalIso(row.at),
      proposalId: auditIdentifier(row.proposalId),
      decision: row.decision as (typeof PROPOSAL_DECISIONS)[number],
      operation: row.operation as (typeof PROPOSAL_OPERATIONS)[number],
      status:
        PROPOSAL_DECISION_STATUS[
          row.decision as keyof typeof PROPOSAL_DECISION_STATUS
        ],
      decisionNotePresent: eventBoolean(row.decisionNotePresent),
      ...(hasMemoryId ? { memoryId: safeResourceId(row.memoryId) } : {}),
      ...(hasVersion ? { version: eventPositiveVersion(row.version) } : {}),
      ...(hasContentHash
        ? { contentHash: eventContentHash(row.contentHash) }
        : {}),
      ...(hasDeleted ? { deleted: true } : {}),
      ...(hasDuplicates
        ? { duplicateIds: eventDuplicateIds(row.duplicateIds) }
        : {}),
      ...(hasOriginalHash
        ? { originalCanonicalHash: eventContentHash(row.originalCanonicalHash) }
        : {}),
    };
  }
  if (event === "owner_assistant_mutation") {
    exactEventKeys(row, [
      "event",
      "mutationId",
      "operation",
      "assistantId",
      "at",
    ]);
    if (
      !memberOf(row.operation, [
        "create",
        "update",
        "enable",
        "disable",
        "set_expiry",
        "rotate_credential",
      ])
    )
      fail("event contains an invalid assistant mutation operation");
    return {
      event,
      mutationId: safeResourceId(row.mutationId),
      operation: row.operation as
        | "create"
        | "update"
        | "enable"
        | "disable"
        | "set_expiry"
        | "rotate_credential",
      assistantId: auditIdentifier(row.assistantId),
      at: canonicalIso(row.at),
    };
  }
  fail("event contains an unsupported kind");
}

function validateGenericRow(value: unknown): Record<string, unknown> {
  return plainObject(value);
}

function tightenMode(descriptor: number, expected: number): void {
  if (!POSIX_MODES) return;
  fs.fchmodSync(descriptor, expected);
  if ((fs.fstatSync(descriptor).mode & 0o7777) !== expected)
    fail("permissions are unsafe");
}

function secureDirectory(
  directory: string,
  create: boolean,
): DirectoryHandle | undefined {
  if (create) {
    try {
      fs.mkdirSync(directory, { mode: DIRECTORY_MODE });
    } catch (error) {
      if (errorCode(error) !== "EEXIST") throw error;
    }
  }
  let before: fs.Stats;
  try {
    before = fs.lstatSync(directory);
  } catch (error) {
    if (!create && errorCode(error) === "ENOENT") return undefined;
    throw error;
  }
  if (before.isSymbolicLink() || !before.isDirectory())
    fail("directory is invalid");
  const descriptor = fs.openSync(
    directory,
    fs.constants.O_RDONLY | noFollowFlag() | (fs.constants.O_DIRECTORY ?? 0),
  );
  try {
    const opened = fs.fstatSync(descriptor);
    if (!opened.isDirectory() || !sameFile(before, opened))
      fail("directory changed");
    tightenMode(descriptor, DIRECTORY_MODE);
    return { descriptor, stats: fs.fstatSync(descriptor) };
  } catch (error) {
    fs.closeSync(descriptor);
    throw error;
  }
}

function assertDirectoryIdentity(directory: string, expected: fs.Stats): void {
  const current = fs.lstatSync(directory);
  if (
    current.isSymbolicLink() ||
    !current.isDirectory() ||
    !sameFile(current, expected)
  )
    fail("directory changed");
}

function openExistingFile(filePath: string): FileHandle | undefined {
  let before: fs.Stats;
  try {
    before = fs.lstatSync(filePath);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return undefined;
    throw error;
  }
  if (before.isSymbolicLink() || !before.isFile()) fail("file is invalid");
  const descriptor = fs.openSync(
    filePath,
    fs.constants.O_RDWR | noFollowFlag(),
  );
  try {
    const opened = fs.fstatSync(descriptor);
    if (!opened.isFile() || !sameFile(before, opened)) fail("file changed");
    tightenMode(descriptor, FILE_MODE);
    return { descriptor, stats: fs.fstatSync(descriptor) };
  } catch (error) {
    fs.closeSync(descriptor);
    throw error;
  }
}

function openFileForAppend(filePath: string): FileHandle {
  const existing = openExistingFile(filePath);
  if (existing !== undefined) return existing;
  try {
    const descriptor = fs.openSync(
      filePath,
      fs.constants.O_RDWR |
        fs.constants.O_CREAT |
        fs.constants.O_EXCL |
        noFollowFlag(),
      FILE_MODE,
    );
    try {
      const opened = fs.fstatSync(descriptor);
      if (!opened.isFile()) fail("file is invalid");
      tightenMode(descriptor, FILE_MODE);
      return { descriptor, stats: fs.fstatSync(descriptor) };
    } catch (error) {
      fs.closeSync(descriptor);
      throw error;
    }
  } catch (error) {
    if (errorCode(error) !== "EEXIST") throw error;
    const raced = openExistingFile(filePath);
    if (raced === undefined) fail("file changed");
    return raced;
  }
}

function assertFileIdentity(filePath: string, expected: fs.Stats): void {
  const current = fs.lstatSync(filePath);
  if (
    current.isSymbolicLink() ||
    !current.isFile() ||
    !sameFile(current, expected)
  )
    fail("file changed");
}

function readBoundedBytes(descriptor: number, expected: fs.Stats): Buffer {
  if (expected.size > MAX_AUDIT_LOG_FILE_BYTES) fail("exceeds file byte limit");
  const bytes = Buffer.alloc(expected.size);
  let offset = 0;
  while (offset < bytes.length) {
    const read = fs.readSync(
      descriptor,
      bytes,
      offset,
      bytes.length - offset,
      offset,
    );
    if (read === 0) break;
    offset += read;
  }
  const final = fs.fstatSync(descriptor);
  if (
    offset !== bytes.length ||
    final.size !== expected.size ||
    !sameFile(final, expected)
  )
    fail("changed while reading");
  return bytes;
}

function parseLog<T>(bytes: Buffer, config: LogConfig<T>): ParsedLog<T> {
  const entries: T[] = [];
  const ids = new Set<string>();
  const authoritativeKeys = new Set<string>();
  let committedBytes = 0;
  let committedEntryCount = 0;
  let lineStart = 0;
  for (let index = 0; index < bytes.length; index++) {
    if (bytes[index] !== 0x0a) continue;
    const lineBytes = bytes.subarray(lineStart, index);
    if (lineBytes.length === 0 || lineBytes.length > config.maxLineBytes)
      fail("contains an invalid committed line");
    let line: string;
    try {
      line = new TextDecoder("utf-8", { fatal: true }).decode(lineBytes);
    } catch {
      fail("contains invalid UTF-8");
    }
    if (line.trim().length === 0) fail("contains a blank committed line");
    let decoded: unknown;
    try {
      decoded = JSON.parse(line) as unknown;
    } catch {
      fail("contains malformed JSON");
    }
    const entry = config.validate(decoded);
    committedEntryCount++;
    if (committedEntryCount > MAX_AUDIT_LOG_ENTRIES)
      fail("exceeds entry limit");
    if (config.idOf !== undefined) {
      const id = config.idOf(entry);
      if (ids.has(id)) fail("contains a duplicate row identifier");
      ids.add(id);
    }
    const key = config.authoritativeKey?.(entry);
    if (key === undefined || !authoritativeKeys.has(key)) {
      entries.push(entry);
      if (key !== undefined) authoritativeKeys.add(key);
    }
    committedBytes = index + 1;
    lineStart = index + 1;
  }
  const trailingBytes = bytes.length - committedBytes;
  if (trailingBytes > config.maxLineBytes)
    fail("contains an oversized uncommitted tail");
  return {
    entries,
    committedBytes,
    fileBytes: bytes.length,
    committedEntryCount,
    rowIds: ids,
    authoritativeKeys,
  };
}

function serializeEntry<T>(entry: T, config: LogConfig<T>): Buffer {
  config.validate(entry);
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(entry);
  } catch {
    fail("row cannot be serialized");
  }
  if (serialized === undefined) fail("row cannot be serialized");
  const bytes = Buffer.from(serialized, "utf8");
  if (bytes.length === 0 || bytes.length > config.maxLineBytes)
    fail("row exceeds line byte limit");
  return Buffer.concat([bytes, Buffer.from("\n")]);
}

function readLog<T>(filePath: string, config: LogConfig<T>): ParsedLog<T> {
  const directory = secureDirectory(path.dirname(filePath), false);
  if (directory === undefined)
    return {
      entries: [],
      committedBytes: 0,
      fileBytes: 0,
      committedEntryCount: 0,
      rowIds: new Set(),
      authoritativeKeys: new Set(),
    };
  try {
    const file = openExistingFile(filePath);
    if (file === undefined)
      return {
        entries: [],
        committedBytes: 0,
        fileBytes: 0,
        committedEntryCount: 0,
        rowIds: new Set(),
        authoritativeKeys: new Set(),
      };
    try {
      assertDirectoryIdentity(path.dirname(filePath), directory.stats);
      assertFileIdentity(filePath, file.stats);
      return parseLog(readBoundedBytes(file.descriptor, file.stats), config);
    } finally {
      fs.closeSync(file.descriptor);
    }
  } finally {
    fs.closeSync(directory.descriptor);
  }
}

function writeAll(descriptor: number, bytes: Buffer, position: number): void {
  let offset = 0;
  while (offset < bytes.length) {
    const written = fs.writeSync(
      descriptor,
      bytes,
      offset,
      bytes.length - offset,
      position + offset,
    );
    if (written <= 0) fail("write did not complete");
    offset += written;
  }
}

function appendLog<T>(filePath: string, entry: T, config: LogConfig<T>): void {
  const serialized = serializeEntry(entry, config);
  const directory = secureDirectory(path.dirname(filePath), true);
  if (directory === undefined) fail("directory is unavailable");
  try {
    const file = openFileForAppend(filePath);
    try {
      assertDirectoryIdentity(path.dirname(filePath), directory.stats);
      assertFileIdentity(filePath, file.stats);
      const state = parseLog(
        readBoundedBytes(file.descriptor, file.stats),
        config,
      );
      if (state.fileBytes !== state.committedBytes) {
        fs.ftruncateSync(file.descriptor, state.committedBytes);
        fs.fsyncSync(file.descriptor);
      }
      const incomingId = config.idOf?.(entry);
      if (incomingId !== undefined && state.rowIds.has(incomingId))
        fail("would append a duplicate row identifier");
      const incomingKey = config.authoritativeKey?.(entry);
      if (incomingKey !== undefined && state.authoritativeKeys.has(incomingKey))
        return;
      if (state.committedEntryCount >= MAX_AUDIT_LOG_ENTRIES)
        fail("exceeds entry limit");
      if (state.committedBytes + serialized.length > MAX_AUDIT_LOG_FILE_BYTES)
        fail("exceeds file byte limit");
      assertDirectoryIdentity(path.dirname(filePath), directory.stats);
      assertFileIdentity(filePath, file.stats);
      const preAppendSize = state.committedBytes;
      try {
        writeAll(file.descriptor, serialized, preAppendSize);
        const final = fs.fstatSync(file.descriptor);
        if (final.size !== preAppendSize + serialized.length)
          fail("write did not commit exactly");
        fs.fsyncSync(file.descriptor);
      } catch (error) {
        try {
          fs.ftruncateSync(file.descriptor, preAppendSize);
          fs.fsyncSync(file.descriptor);
        } catch {
          // The original write failure remains authoritative.
        }
        throw error;
      }
      assertDirectoryIdentity(path.dirname(filePath), directory.stats);
      fs.fsyncSync(directory.descriptor);
    } finally {
      fs.closeSync(file.descriptor);
    }
  } finally {
    fs.closeSync(directory.descriptor);
  }
}

function boundedJsonlLog<T>(
  vaultDir: string,
  subdir: "audit" | "backups" | "quarantine",
  filename: string,
  config: LogConfig<T>,
): AppendOnlyLog<T> {
  const filePath = path.join(vaultDir, subdir, filename);
  return {
    path: filePath,
    async append(entry: T): Promise<void> {
      appendLog(filePath, entry, config);
    },
    async readAll(): Promise<T[]> {
      return readLog(filePath, config).entries;
    },
    count(): number {
      return readLog(filePath, config).committedEntryCount;
    },
  };
}

/** Bounded generic JSON-object log retained for existing internal consumers. */
export function jsonlLog<T = Record<string, unknown>>(
  vaultDir: string,
  subdir: "audit" | "backups" | "quarantine",
  filename: string,
): AppendOnlyLog<T> {
  return boundedJsonlLog(vaultDir, subdir, filename, {
    maxLineBytes: MAX_AUDIT_LOG_LINE_BYTES,
    validate(value): T {
      return validateGenericRow(value) as T;
    },
  });
}

export function tombstoneLog(vaultDir: string): AppendOnlyLog<Tombstone> {
  return boundedJsonlLog(vaultDir, "audit", "tombstones.jsonl", {
    maxLineBytes: MAX_TOMBSTONE_LOG_LINE_BYTES,
    validate: validateTombstone,
    idOf: (entry) => entry.id,
    authoritativeKey: (entry) => `${entry.kind}:${entry.targetId}`,
  });
}

export function receiptLog(vaultDir: string): AppendOnlyLog<AccessReceiptV1> {
  return boundedJsonlLog(vaultDir, "audit", "receipts.jsonl", {
    maxLineBytes: MAX_AUDIT_LOG_LINE_BYTES,
    validate(value): AccessReceiptV1 {
      validateAccessReceipt(value);
      return value;
    },
    idOf: (entry) => entry.id,
  });
}

export function eventLog(
  vaultDir: string,
): AppendOnlyLog<Record<string, unknown>> {
  return boundedJsonlLog(vaultDir, "audit", "events.jsonl", {
    maxLineBytes: MAX_AUDIT_LOG_LINE_BYTES,
    validate: validateGenericRow,
  });
}

export function mutationLog(
  vaultDir: string,
): AppendOnlyLog<Record<string, unknown>> {
  return boundedJsonlLog(vaultDir, "audit", "mutations.jsonl", {
    maxLineBytes: MAX_AUDIT_LOG_LINE_BYTES,
    validate: validateGenericRow,
  });
}

export function isTombstoned(
  tombstones: Tombstone[],
  target: string,
  kind: "memory" | "handoff",
): boolean {
  return tombstones.some((t) => t.targetId === target && t.kind === kind);
}

export function receiptsForMemory(
  receipts: AccessReceiptV1[],
  memoryId: string,
): AccessReceiptV1[] {
  return receipts.filter(
    (r) =>
      r.returnedMemoryIds.includes(memoryId) ||
      r.redactedMemoryIds.includes(memoryId),
  );
}

export function versionReceipt(
  rec: MemoryRecordV1,
): Pick<MemoryRecordV1, "id" | "version" | "contentHash"> {
  return { id: rec.id, version: rec.version, contentHash: rec.contentHash };
}
