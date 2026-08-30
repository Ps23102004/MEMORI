import { canonicalHash } from "./hashing.ts";
import { SchemaError } from "./validate.ts";
import type { HandoffCapsuleV1, OpenTask } from "./types.ts";

export const MAX_HANDOFF_CAPSULE_BYTES = 256 * 1024;
export const MAX_HANDOFF_REFERENCES = 4096;
export const MAX_HANDOFF_COLLECTION_ITEMS = 512;
export const MAX_HANDOFF_TOKEN_BUDGET = 20_000;

const ROOT_REQUIRED = [
  "schemaVersion",
  "id",
  "version",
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
  "status",
  "createdAt",
  "updatedAt",
] as const;
const ROOT_OPTIONAL = [
  "sourceAssistantId",
  "targetAssistantId",
  "expiresAt",
] as const;
const STATUSES = [
  "draft",
  "approved",
  "consumed",
  "superseded",
  "expired",
] as const;
const TASK_STATUSES = ["todo", "doing", "blocked"] as const;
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

type JsonObject = Record<string, unknown>;
type HandoffPayload = Omit<HandoffCapsuleV1, "contentHash">;

function objectAt(value: unknown, field: string): JsonObject {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new SchemaError(field, "must be an object");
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
  )
    throw new SchemaError(field, "must be a bounded string");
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
  )
    throw new SchemaError(field, "must be a safe resource identifier");
  return id;
}

function canonicalIso(value: unknown, field: string): string {
  const iso = boundedString(value, field, 32, false);
  const milliseconds = Date.parse(iso);
  if (
    !CANONICAL_ISO.test(iso) ||
    !Number.isFinite(milliseconds) ||
    new Date(milliseconds).toISOString() !== iso
  )
    throw new SchemaError(field, "must be a canonical finite ISO timestamp");
  return iso;
}

function boundedInteger(value: unknown, field: string, max: number): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > max
  )
    throw new SchemaError(field, "must be a bounded positive integer");
  return value;
}

function arrayAt(value: unknown, field: string, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max)
    throw new SchemaError(field, "must be a bounded array");
  return value;
}

function stringArray(
  value: unknown,
  field: string,
  maxItems: number,
  maxString: number,
): string[] {
  return arrayAt(value, field, maxItems).map((entry, index) =>
    boundedString(entry, `${field}[${index}]`, maxString),
  );
}

function resourceIdArray(value: unknown, field: string): string[] {
  const result = arrayAt(value, field, MAX_HANDOFF_REFERENCES).map(
    (entry, index) => safeResourceId(entry, `${field}[${index}]`),
  );
  if (new Set(result).size !== result.length)
    throw new SchemaError(field, "must not contain duplicate references");
  return result;
}

function optionalString(
  value: JsonObject,
  key: string,
  field: string,
  max: number,
): string | undefined {
  if (!Object.hasOwn(value, key)) return undefined;
  return boundedString(value[key], field, max, false);
}

function safeRelativePath(value: unknown, field: string): string {
  const candidate = boundedString(value, field, 4096, false);
  if (
    candidate.startsWith("/") ||
    candidate.startsWith("~") ||
    candidate.includes("\\") ||
    candidate.includes("%") ||
    /[\u0000-\u001f\u007f]/.test(candidate) ||
    !/^[A-Za-z0-9._ /-]+$/.test(candidate)
  )
    throw new SchemaError(field, "must be a safe relative path");
  const segments = candidate.split("/");
  if (
    segments.some(
      (segment) =>
        segment === "" ||
        segment === "." ||
        segment === ".." ||
        segment.endsWith(".") ||
        segment.endsWith(" "),
    )
  )
    throw new SchemaError(field, "must be a safe relative path");
  for (const segment of segments) {
    const base = segment.split(".")[0]?.toLowerCase() ?? "";
    if (RESERVED_NAMES.has(base) || /^(?:com|lpt)[1-9]$/.test(base))
      throw new SchemaError(field, "must be a safe relative path");
  }
  return candidate;
}

function parseDecisions(value: unknown): HandoffCapsuleV1["decisions"] {
  return arrayAt(value, "decisions", MAX_HANDOFF_COLLECTION_ITEMS).map(
    (entry, index) => {
      const field = `decisions[${index}]`;
      const decision = objectAt(entry, field);
      exactKeys(decision, ["decision", "memoryIds"], ["rationale"], field);
      const rationale = optionalString(
        decision,
        "rationale",
        `${field}.rationale`,
        8000,
      );
      return {
        decision: boundedString(decision.decision, `${field}.decision`, 8000),
        ...(rationale !== undefined ? { rationale } : {}),
        memoryIds: resourceIdArray(decision.memoryIds, `${field}.memoryIds`),
      };
    },
  );
}

function parseTasks(value: unknown): OpenTask[] {
  return arrayAt(value, "openTasks", MAX_HANDOFF_COLLECTION_ITEMS).map(
    (entry, index) => {
      const field = `openTasks[${index}]`;
      const task = objectAt(entry, field);
      exactKeys(task, ["text", "status"], ["owner"], field);
      if (
        typeof task.status !== "string" ||
        !(TASK_STATUSES as readonly string[]).includes(task.status)
      )
        throw new SchemaError(`${field}.status`, "must be a known task status");
      const owner = optionalString(task, "owner", `${field}.owner`, 256);
      return {
        text: boundedString(task.text, `${field}.text`, 4000),
        status: task.status as OpenTask["status"],
        ...(owner !== undefined ? { owner } : {}),
      };
    },
  );
}

function parseRelevantFiles(value: unknown): HandoffCapsuleV1["relevantFiles"] {
  return arrayAt(value, "relevantFiles", MAX_HANDOFF_COLLECTION_ITEMS).map(
    (entry, index) => {
      const field = `relevantFiles[${index}]`;
      const file = objectAt(entry, field);
      exactKeys(file, ["path", "contentIncluded"], ["note"], field);
      if (file.contentIncluded !== false)
        throw new SchemaError(`${field}.contentIncluded`, "must be false");
      const note = optionalString(file, "note", `${field}.note`, 4000);
      return {
        path: safeRelativePath(file.path, `${field}.path`),
        ...(note !== undefined ? { note } : {}),
        contentIncluded: false as const,
      };
    },
  );
}

function assertSerializedSize(value: unknown): void {
  let serialized: string;
  try {
    serialized = JSON.stringify(value);
  } catch {
    throw new SchemaError("handoff", "must be serializable");
  }
  if (
    serialized === undefined ||
    new TextEncoder().encode(serialized).byteLength > MAX_HANDOFF_CAPSULE_BYTES
  )
    throw new SchemaError("handoff", "exceeds the byte limit");
}

function parsePayload(
  value: unknown,
  includeHash: boolean,
): {
  payload: HandoffPayload;
  contentHash?: string;
} {
  assertSerializedSize(value);
  const root = objectAt(value, "handoff");
  exactKeys(
    root,
    includeHash ? [...ROOT_REQUIRED, "contentHash"] : ROOT_REQUIRED,
    ROOT_OPTIONAL,
    "handoff",
  );
  if (root.schemaVersion !== 1)
    throw new SchemaError("schemaVersion", "must be 1");
  if (
    typeof root.status !== "string" ||
    !(STATUSES as readonly string[]).includes(root.status)
  )
    throw new SchemaError("status", "must be a known handoff status");

  const sourceAssistantId = Object.hasOwn(root, "sourceAssistantId")
    ? safeResourceId(root.sourceAssistantId, "sourceAssistantId", 64)
    : undefined;
  const targetAssistantId = Object.hasOwn(root, "targetAssistantId")
    ? safeResourceId(root.targetAssistantId, "targetAssistantId", 64)
    : undefined;
  const expiresAt = Object.hasOwn(root, "expiresAt")
    ? canonicalIso(root.expiresAt, "expiresAt")
    : undefined;

  const payload: HandoffPayload = {
    schemaVersion: 1,
    id: safeResourceId(root.id, "id"),
    version: boundedInteger(root.version, "version", Number.MAX_SAFE_INTEGER),
    projectId: safeResourceId(root.projectId, "projectId"),
    title: boundedString(root.title, "title", 512, false),
    ...(sourceAssistantId !== undefined ? { sourceAssistantId } : {}),
    ...(targetAssistantId !== undefined ? { targetAssistantId } : {}),
    goal: boundedString(root.goal, "goal", 8000),
    currentState: boundedString(root.currentState, "currentState", 16_000),
    completed: stringArray(
      root.completed,
      "completed",
      MAX_HANDOFF_COLLECTION_ITEMS,
      4000,
    ),
    decisions: parseDecisions(root.decisions),
    openTasks: parseTasks(root.openTasks),
    blockers: stringArray(
      root.blockers,
      "blockers",
      MAX_HANDOFF_COLLECTION_ITEMS,
      4000,
    ),
    constraints: stringArray(
      root.constraints,
      "constraints",
      MAX_HANDOFF_COLLECTION_ITEMS,
      4000,
    ),
    failedApproaches: stringArray(
      root.failedApproaches,
      "failedApproaches",
      MAX_HANDOFF_COLLECTION_ITEMS,
      4000,
    ),
    relevantFiles: parseRelevantFiles(root.relevantFiles),
    nextRecommendedAction: boundedString(
      root.nextRecommendedAction,
      "nextRecommendedAction",
      4000,
    ),
    memoryIds: resourceIdArray(root.memoryIds, "memoryIds"),
    tokenBudget: boundedInteger(
      root.tokenBudget,
      "tokenBudget",
      MAX_HANDOFF_TOKEN_BUDGET,
    ),
    status: root.status as HandoffCapsuleV1["status"],
    ...(expiresAt !== undefined ? { expiresAt } : {}),
    createdAt: canonicalIso(root.createdAt, "createdAt"),
    updatedAt: canonicalIso(root.updatedAt, "updatedAt"),
  };
  const contentHash = includeHash
    ? boundedString(root.contentHash, "contentHash", 64, false)
    : undefined;
  return { payload, ...(contentHash !== undefined ? { contentHash } : {}) };
}

/** Hash a handoff payload. Call validation first for untrusted values. */
export function handoffCapsuleContentHash(cap: unknown): string {
  const source = objectAt(cap, "handoff");
  const { contentHash: _contentHash, ...payload } = source;
  void _contentHash;
  return canonicalHash(payload);
}

/** Strictly validate and return a canonical hash-free handoff payload. */
export function validateHandoffCapsulePayload(value: unknown): HandoffPayload {
  return parsePayload(value, false).payload;
}

/** Strictly validate a persisted capsule, including its recomputed content hash. */
export function validateHandoffCapsule(value: unknown): HandoffCapsuleV1 {
  const parsed = parsePayload(value, true);
  if (
    parsed.contentHash === undefined ||
    !/^[a-f0-9]{64}$/.test(parsed.contentHash) ||
    parsed.contentHash !== handoffCapsuleContentHash(parsed.payload)
  )
    throw new SchemaError(
      "contentHash",
      "does not match the canonical payload",
    );
  return { ...parsed.payload, contentHash: parsed.contentHash };
}
