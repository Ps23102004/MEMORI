/**
 * Canonical in-memory portable object contract.
 *
 * The `.mem` support below is one internal regular-file container. It does not
 * implement an archive, extraction, vault mutation, encryption, or official
 * Portable Memory conformance.
 */
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  MAX_MEMORY_RECORD_BYTES,
  validateMemoryRecord,
  verifyMemoryRecordHash,
  type MemoryRecordV1,
} from "@memori/schema";
import { validateTombstone, type Tombstone } from "@memori/audit";

export const MEMBUNDLE_SCHEMA_VERSION = "memori-portable/0.2";

const CHECKSUM_KEYS = [
  "manifest.json",
  "records.jsonl",
  "tombstones.jsonl",
] as const;
const ENVELOPE_KEYS = [
  "schema",
  "exportedAt",
  "vaultId",
  "manifest",
  "records",
  "tombstones",
  "checksums",
  "ext",
  "encryption",
] as const;
const MANIFEST_KEYS = [
  "schemaVersion",
  "vaultId",
  "recordCount",
  "tombstoneIds",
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

export const SAFETY = Object.freeze({
  maxRecordBytes: MAX_MEMORY_RECORD_BYTES,
  maxRecords: 10_000,
  maxTombstones: 10_000,
  maxTombstoneBytes: 64 * 1024,
  maxExtBytes: 256 * 1024,
  maxAggregateBytes: 64 * 1024 * 1024,
  maxJsonDepth: 64,
  maxJsonNodes: 250_000,
  maxJsonContainerEntries: 100_000,
} as const);

type JsonPrimitive = null | boolean | number | string;
type JsonValue = JsonPrimitive | JsonValue[] | JsonObject;
type JsonObject = { [key: string]: JsonValue };
type DataObject = Record<string, unknown>;

export interface MemBundle {
  schema: typeof MEMBUNDLE_SCHEMA_VERSION;
  exportedAt: string;
  vaultId: string;
  manifest: {
    schemaVersion: 2;
    vaultId: string;
    recordCount: number;
    tombstoneIds: string[];
  };
  records: MemoryRecordV1[];
  tombstones: Tombstone[];
  checksums: {
    "manifest.json": string;
    "records.jsonl": string;
    "tombstones.jsonl": string;
  };
  ext: Record<string, unknown>;
  encryption: "plaintext";
}

export class BundleValidationError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(`[bundle:${code}] ${message}`);
    this.name = "BundleValidationError";
    this.code = code;
  }
}

interface CloneBudget {
  nodes: number;
}

interface AggregateBudget {
  bytes: number;
}

interface ComponentDigests {
  checksums: MemBundle["checksums"];
  aggregateBytes: number;
}

function boundary<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (error instanceof BundleValidationError) throw error;
    throw new BundleValidationError(
      "invalid_json",
      "portable input is not canonical JSON data",
    );
  }
}

function invalid(code: string, message: string): never {
  throw new BundleValidationError(code, message);
}

function ordinal(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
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

function ownDataObject(value: unknown, code: string): DataObject {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    invalid(code, "must be a plain data object");
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null)
    invalid(code, "must be a plain data object");
  const keys = Reflect.ownKeys(value);
  if (keys.length > SAFETY.maxJsonContainerEntries)
    invalid(code, "contains too many fields");
  for (const key of keys) {
    if (typeof key !== "string") invalid(code, "contains a symbol field");
    if (hasUnpairedSurrogate(key))
      invalid(code, "contains an invalid Unicode field name");
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (
      descriptor === undefined ||
      !descriptor.enumerable ||
      !("value" in descriptor)
    )
      invalid(code, "must contain only enumerable data fields");
  }
  return value as DataObject;
}

function ownDenseArray(
  value: unknown,
  code: string,
  maxLength: number,
): unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype)
    invalid(code, "must be a plain array");
  if (value.length > maxLength) invalid(code, "contains too many entries");
  const ownKeys = Reflect.ownKeys(value);
  if (ownKeys.some((key) => typeof key === "symbol"))
    invalid(code, "contains a symbol field");
  const stringKeys = ownKeys.filter(
    (key): key is string => typeof key === "string" && key !== "length",
  );
  if (stringKeys.length !== value.length)
    invalid(code, "must not be sparse or contain extra fields");
  for (let index = 0; index < value.length; index++) {
    const key = String(index);
    if (stringKeys[index] !== key)
      invalid(code, "must not be sparse or contain extra fields");
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (
      descriptor === undefined ||
      !descriptor.enumerable ||
      !("value" in descriptor)
    )
      invalid(code, "must contain only enumerable data entries");
  }
  return value;
}

function exactKeys(
  object: DataObject,
  required: readonly string[],
  optional: readonly string[] = [],
  code = "invalid_shape",
): void {
  const allowed = new Set([...required, ...optional]);
  for (const key of Object.keys(object)) {
    if (!allowed.has(key)) invalid(code, "contains an unknown field");
  }
  for (const key of required) {
    if (!Object.hasOwn(object, key)) invalid(code, "is missing a field");
  }
}

function cloneJson(
  value: unknown,
  code: string,
  depth = 0,
  ancestors = new Set<object>(),
  budget: CloneBudget = { nodes: 0 },
): JsonValue {
  budget.nodes++;
  if (budget.nodes > SAFETY.maxJsonNodes)
    invalid(code, "contains too many JSON values");
  if (depth > SAFETY.maxJsonDepth) invalid(code, "is nested too deeply");
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) invalid(code, "contains a non-finite number");
    return Object.is(value, -0) ? 0 : value;
  }
  if (typeof value === "string") {
    if (hasUnpairedSurrogate(value))
      invalid(code, "contains invalid Unicode text");
    return value;
  }
  if (typeof value !== "object") invalid(code, "contains a non-JSON value");
  if (ancestors.has(value)) invalid(code, "contains a cycle");
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      const source = ownDenseArray(value, code, SAFETY.maxJsonContainerEntries);
      const result: JsonValue[] = [];
      for (const entry of source)
        result.push(cloneJson(entry, code, depth + 1, ancestors, budget));
      return result;
    }
    const source = ownDataObject(value, code);
    const result: JsonObject = {};
    for (const key of Object.keys(source).sort(ordinal)) {
      Object.defineProperty(result, key, {
        configurable: true,
        enumerable: true,
        writable: true,
        value: cloneJson(source[key], code, depth + 1, ancestors, budget),
      });
    }
    return result;
  } finally {
    ancestors.delete(value);
  }
}

function canonicalJson(value: JsonValue): string {
  if (value === null) return "null";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" || typeof value === "boolean")
    return JSON.stringify(value);
  if (Array.isArray(value))
    return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  return `{${Object.keys(value)
    .sort(ordinal)
    .map(
      (key) =>
        `${JSON.stringify(key)}:${canonicalJson(value[key] as JsonValue)}`,
    )
    .join(",")}}`;
}

function quotedStringBytes(value: string, limit: number): number {
  let bytes = 2;
  for (let index = 0; index < value.length && bytes <= limit; index++) {
    const unit = value.charCodeAt(index);
    if (unit === 0x22 || unit === 0x5c) bytes += 2;
    else if (
      unit === 0x08 ||
      unit === 0x09 ||
      unit === 0x0a ||
      unit === 0x0c ||
      unit === 0x0d
    )
      bytes += 2;
    else if (unit <= 0x1f) bytes += 6;
    else if (unit <= 0x7f) bytes += 1;
    else if (unit <= 0x7ff) bytes += 2;
    else if (unit >= 0xd800 && unit <= 0xdbff) {
      bytes += 4;
      index++;
    } else bytes += 3;
  }
  return bytes;
}

function canonicalByteLength(value: JsonValue, limit: number): number {
  if (value === null) return 4;
  if (typeof value === "string") return quotedStringBytes(value, limit);
  if (typeof value === "boolean") return value ? 4 : 5;
  if (typeof value === "number")
    return Buffer.byteLength(JSON.stringify(value));
  let bytes = 2;
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length && bytes <= limit; index++) {
      if (index > 0) bytes++;
      bytes += canonicalByteLength(value[index] as JsonValue, limit - bytes);
    }
    return bytes;
  }
  const keys = Object.keys(value).sort(ordinal);
  for (let index = 0; index < keys.length && bytes <= limit; index++) {
    if (index > 0) bytes++;
    const key = keys[index] as string;
    bytes += quotedStringBytes(key, limit - bytes) + 1;
    if (bytes <= limit)
      bytes += canonicalByteLength(value[key] as JsonValue, limit - bytes);
  }
  return bytes;
}

function chargeAggregate(
  value: unknown,
  budget: AggregateBudget | undefined,
  finalLf: boolean,
): void {
  if (budget === undefined) return;
  const canonical = canonicalJson(value as JsonValue);
  budget.bytes += Buffer.byteLength(canonical, "utf8") + (finalLf ? 1 : 0);
  if (budget.bytes > SAFETY.maxAggregateBytes)
    invalid("bundle_too_large", "bundle exceeds aggregate byte limit");
}

function safeVaultId(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 128 ||
    hasUnpairedSurrogate(value)
  )
    invalid("invalid_vault", "vault identifier is invalid");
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
    invalid("invalid_vault", "vault identifier is invalid");
  return value;
}

function canonicalIso(value: unknown): string {
  if (typeof value !== "string" || !CANONICAL_ISO.test(value))
    invalid("invalid_date", "export timestamp is invalid");
  const milliseconds = Date.parse(value);
  if (
    !Number.isFinite(milliseconds) ||
    new Date(milliseconds).toISOString() !== value
  )
    invalid("invalid_date", "export timestamp is invalid");
  return value;
}

function normalizeRecord(value: unknown, vaultId: string): MemoryRecordV1 {
  const normalized = cloneJson(value, "invalid_record");
  try {
    validateMemoryRecord(normalized);
    verifyMemoryRecordHash(normalized);
  } catch {
    invalid("invalid_record", "record is invalid");
  }
  if (normalized.vaultId !== vaultId)
    invalid("vault_mismatch", "record vault does not match bundle vault");
  const bytes = Buffer.byteLength(
    canonicalJson(normalized as unknown as JsonValue),
    "utf8",
  );
  if (bytes > SAFETY.maxRecordBytes)
    invalid("record_too_large", "record exceeds byte limit");
  return normalized;
}

function normalizeTombstone(value: unknown, memoryOnly: boolean): Tombstone {
  const normalized = cloneJson(value, "invalid_tombstone");
  let tombstone: Tombstone;
  try {
    tombstone = validateTombstone(normalized);
  } catch {
    invalid("invalid_tombstone", "tombstone is invalid");
  }
  if (memoryOnly && tombstone.kind !== "memory")
    invalid("invalid_tombstone", "portable tombstones must target memory");
  const bytes = Buffer.byteLength(
    canonicalJson(tombstone as unknown as JsonValue),
    "utf8",
  );
  if (bytes > SAFETY.maxTombstoneBytes)
    invalid("tombstone_too_large", "tombstone exceeds byte limit");
  return tombstone;
}

function normalizeRecords(
  source: unknown,
  vaultId: string,
  requireActive: boolean,
  aggregate?: AggregateBudget,
): MemoryRecordV1[] {
  const values = ownDenseArray(source, "invalid_records", SAFETY.maxRecords);
  const records: MemoryRecordV1[] = [];
  const ids = new Set<string>();
  for (const value of values) {
    const record = normalizeRecord(value, vaultId);
    if (ids.has(record.id))
      invalid("duplicate_record", "record identifiers must be unique");
    ids.add(record.id);
    if (requireActive && record.status !== "active")
      invalid("invalid_record_status", "bundle records must be active");
    chargeAggregate(record, aggregate, true);
    records.push(record);
  }
  return records.sort((left, right) => ordinal(left.id, right.id));
}

function normalizeExportRecords(
  source: unknown,
  vaultId: string,
  tombstoned: ReadonlySet<string>,
  aggregate: AggregateBudget,
): MemoryRecordV1[] {
  const values = ownDenseArray(source, "invalid_records", SAFETY.maxRecords);
  const records: MemoryRecordV1[] = [];
  const ids = new Set<string>();
  for (const value of values) {
    const record = normalizeRecord(value, vaultId);
    if (ids.has(record.id))
      invalid("duplicate_record", "record identifiers must be unique");
    ids.add(record.id);
    if (record.status === "active" && !tombstoned.has(record.id)) {
      chargeAggregate(record, aggregate, true);
      records.push(record);
    }
  }
  return records.sort((left, right) => ordinal(left.id, right.id));
}

function tombstoneKey(tombstone: Tombstone): string {
  return `${tombstone.kind}\0${tombstone.targetId}`;
}

function normalizeTombstones(
  source: unknown,
  memoryOnly: boolean,
  aggregate?: AggregateBudget,
): Tombstone[] {
  const values = ownDenseArray(
    source,
    "invalid_tombstones",
    SAFETY.maxTombstones,
  );
  const tombstones: Tombstone[] = [];
  const ids = new Set<string>();
  const targets = new Set<string>();
  for (const value of values) {
    const tombstone = normalizeTombstone(value, memoryOnly);
    const key = tombstoneKey(tombstone);
    if (ids.has(tombstone.id))
      invalid("duplicate_tombstone", "tombstone identifiers must be unique");
    if (targets.has(key))
      invalid("duplicate_tombstone", "tombstone targets must be unique");
    ids.add(tombstone.id);
    targets.add(key);
    chargeAggregate(tombstone, aggregate, true);
    tombstones.push(tombstone);
  }
  return tombstones.sort(
    (left, right) =>
      ordinal(left.targetId, right.targetId) || ordinal(left.id, right.id),
  );
}

function normalizeExt(
  value: unknown,
  aggregate?: AggregateBudget,
): Record<string, unknown> {
  const normalized = cloneJson(value, "invalid_ext");
  if (
    normalized === null ||
    typeof normalized !== "object" ||
    Array.isArray(normalized)
  )
    invalid("invalid_ext", "extension data must be an object");
  const bytes = canonicalByteLength(normalized, SAFETY.maxExtBytes);
  if (bytes > SAFETY.maxExtBytes)
    invalid("ext_too_large", "extension data exceeds byte limit");
  if (aggregate !== undefined) {
    aggregate.bytes += bytes;
    if (aggregate.bytes > SAFETY.maxAggregateBytes)
      invalid("bundle_too_large", "bundle exceeds aggregate byte limit");
  }
  return normalized;
}

function metadataComponent(bundle: {
  schema: typeof MEMBUNDLE_SCHEMA_VERSION;
  exportedAt: string;
  vaultId: string;
  manifest: MemBundle["manifest"];
  ext: Record<string, unknown>;
  encryption: "plaintext";
}): JsonValue {
  return cloneJson(
    {
      schema: bundle.schema,
      exportedAt: bundle.exportedAt,
      vaultId: bundle.vaultId,
      manifest: bundle.manifest,
      ext: bundle.ext,
      encryption: bundle.encryption,
    },
    "invalid_manifest",
  );
}

function rowDigest(
  rows: readonly (MemoryRecordV1 | Tombstone)[],
  perRowLimit: number,
  code: string,
): { digest: string; bytes: number } {
  const hash = createHash("sha256");
  let bytes = 0;
  for (const row of rows) {
    const canonical = canonicalJson(row as unknown as JsonValue);
    const rowBytes = Buffer.byteLength(canonical, "utf8");
    if (rowBytes > perRowLimit) invalid(code, "row exceeds byte limit");
    hash.update(canonical, "utf8");
    hash.update("\n", "utf8");
    bytes += rowBytes + 1;
    if (bytes > SAFETY.maxAggregateBytes)
      invalid("bundle_too_large", "bundle exceeds aggregate byte limit");
  }
  return { digest: hash.digest("hex"), bytes };
}

function componentDigests(input: {
  schema: typeof MEMBUNDLE_SCHEMA_VERSION;
  exportedAt: string;
  vaultId: string;
  manifest: MemBundle["manifest"];
  records: readonly MemoryRecordV1[];
  tombstones: readonly Tombstone[];
  ext: Record<string, unknown>;
  encryption: "plaintext";
}): ComponentDigests {
  const metadata = canonicalJson(metadataComponent(input));
  const metadataBytes = Buffer.byteLength(metadata, "utf8");
  const records = rowDigest(
    input.records,
    SAFETY.maxRecordBytes,
    "record_too_large",
  );
  const tombstones = rowDigest(
    input.tombstones,
    SAFETY.maxTombstoneBytes,
    "tombstone_too_large",
  );
  const aggregateBytes = metadataBytes + records.bytes + tombstones.bytes;
  if (aggregateBytes > SAFETY.maxAggregateBytes)
    invalid("bundle_too_large", "bundle exceeds aggregate byte limit");
  return {
    aggregateBytes,
    checksums: {
      "manifest.json": createHash("sha256")
        .update(metadata, "utf8")
        .digest("hex"),
      "records.jsonl": records.digest,
      "tombstones.jsonl": tombstones.digest,
    },
  };
}

function normalizedManifest(
  value: unknown,
  vaultId: string,
  records: readonly MemoryRecordV1[],
  tombstones: readonly Tombstone[],
): MemBundle["manifest"] {
  const source = ownDataObject(value, "invalid_manifest");
  exactKeys(source, MANIFEST_KEYS, [], "invalid_manifest");
  if (source.schemaVersion !== 2)
    invalid("invalid_manifest", "manifest version must be 2");
  if (safeVaultId(source.vaultId) !== vaultId)
    invalid("vault_mismatch", "manifest vault does not match bundle vault");
  if (
    typeof source.recordCount !== "number" ||
    !Number.isSafeInteger(source.recordCount) ||
    source.recordCount < 0 ||
    source.recordCount > SAFETY.maxRecords ||
    source.recordCount !== records.length
  )
    invalid("invalid_manifest", "manifest record count is invalid");
  const ids = ownDenseArray(
    source.tombstoneIds,
    "invalid_manifest",
    SAFETY.maxTombstones,
  );
  const expected = tombstones.map((tombstone) => tombstone.id);
  if (
    ids.length !== expected.length ||
    ids.some((id, index) => id !== expected[index])
  )
    invalid("invalid_manifest", "manifest tombstone order is invalid");
  return {
    schemaVersion: 2,
    vaultId,
    recordCount: records.length,
    tombstoneIds: [...expected],
  };
}

function normalizedChecksums(value: unknown): MemBundle["checksums"] {
  const source = ownDataObject(value, "invalid_checksums");
  exactKeys(source, CHECKSUM_KEYS, [], "invalid_checksums");
  const manifest = source["manifest.json"];
  const records = source["records.jsonl"];
  const tombstones = source["tombstones.jsonl"];
  if (
    typeof manifest !== "string" ||
    !LOWER_HEX_64.test(manifest) ||
    typeof records !== "string" ||
    !LOWER_HEX_64.test(records) ||
    typeof tombstones !== "string" ||
    !LOWER_HEX_64.test(tombstones)
  )
    invalid("invalid_checksums", "checksum is invalid");
  return {
    "manifest.json": manifest,
    "records.jsonl": records,
    "tombstones.jsonl": tombstones,
  };
}

function assertChecksums(
  actual: MemBundle["checksums"],
  expected: MemBundle["checksums"],
): void {
  for (const key of CHECKSUM_KEYS) {
    if (actual[key] !== expected[key])
      invalid("checksum_mismatch", "bundle checksum does not match");
  }
}

function assembleBundle(input: {
  exportedAt: string;
  vaultId: string;
  records: MemoryRecordV1[];
  tombstones: Tombstone[];
  ext: Record<string, unknown>;
}): MemBundle {
  const manifest: MemBundle["manifest"] = {
    schemaVersion: 2,
    vaultId: input.vaultId,
    recordCount: input.records.length,
    tombstoneIds: input.tombstones.map((tombstone) => tombstone.id),
  };
  const metadata = {
    schema: MEMBUNDLE_SCHEMA_VERSION as typeof MEMBUNDLE_SCHEMA_VERSION,
    exportedAt: input.exportedAt,
    vaultId: input.vaultId,
    manifest,
    records: input.records,
    tombstones: input.tombstones,
    ext: input.ext,
    encryption: "plaintext" as const,
  };
  return { ...metadata, checksums: componentDigests(metadata).checksums };
}

function exportBundleInternal(params: {
  vaultId: string;
  records: MemoryRecordV1[];
  tombstones: Tombstone[];
  exportedAt: string;
  ext?: Record<string, unknown>;
}): MemBundle {
  const source = ownDataObject(params, "invalid_export");
  exactKeys(
    source,
    ["vaultId", "records", "tombstones", "exportedAt"],
    ["ext"],
    "invalid_export",
  );
  const vaultId = safeVaultId(source.vaultId);
  const exportedAt = canonicalIso(source.exportedAt);
  const aggregate = { bytes: 0 };
  const tombstones = normalizeTombstones(source.tombstones, true, aggregate);
  const tombstoned = new Set(tombstones.map((tombstone) => tombstone.targetId));
  // Every source record is validated before status filtering, while omitted
  // records are not retained in a second aggregate allocation.
  const records = normalizeExportRecords(
    source.records,
    vaultId,
    tombstoned,
    aggregate,
  );
  const ext = normalizeExt(
    source.ext === undefined ? {} : source.ext,
    aggregate,
  );
  return assembleBundle({ exportedAt, vaultId, records, tombstones, ext });
}

export function exportBundle(params: {
  vaultId: string;
  records: MemoryRecordV1[];
  tombstones: Tombstone[];
  exportedAt: string;
  ext?: Record<string, unknown>;
}): MemBundle {
  return boundary(() => exportBundleInternal(params));
}

/** Validate and return a fresh, canonical, input-independent bundle. */
function validateBundleInternal(value: unknown): MemBundle {
  const source = ownDataObject(value, "invalid_envelope");
  exactKeys(source, ENVELOPE_KEYS, [], "invalid_envelope");
  if (source.schema !== MEMBUNDLE_SCHEMA_VERSION)
    invalid("schema_mismatch", "portable schema is unsupported");
  if (source.encryption !== "plaintext")
    invalid("unsupported_encryption", "portable encryption is unsupported");
  const vaultId = safeVaultId(source.vaultId);
  const exportedAt = canonicalIso(source.exportedAt);
  const aggregate = { bytes: 0 };
  const records = normalizeRecords(source.records, vaultId, true, aggregate);
  const tombstones = normalizeTombstones(source.tombstones, true, aggregate);
  const tombstoned = new Set(tombstones.map((tombstone) => tombstone.targetId));
  if (records.some((record) => tombstoned.has(record.id)))
    invalid("record_tombstone_conflict", "bundle contradicts its tombstones");
  const ext = normalizeExt(source.ext, aggregate);
  const manifest = normalizedManifest(
    source.manifest,
    vaultId,
    records,
    tombstones,
  );
  const actualChecksums = normalizedChecksums(source.checksums);
  const normalized = {
    schema: MEMBUNDLE_SCHEMA_VERSION as typeof MEMBUNDLE_SCHEMA_VERSION,
    exportedAt,
    vaultId,
    manifest,
    records,
    tombstones,
    ext,
    encryption: "plaintext" as const,
  };
  const expectedChecksums = componentDigests(normalized).checksums;
  assertChecksums(actualChecksums, expectedChecksums);
  return { ...normalized, checksums: { ...expectedChecksums } };
}

export function validateBundle(value: unknown): MemBundle {
  return boundary(() => validateBundleInternal(value));
}

function stableMergedTombstones(tombstones: Tombstone[]): Tombstone[] {
  return tombstones.sort(
    (left, right) =>
      ordinal(left.kind, right.kind) ||
      ordinal(left.targetId, right.targetId) ||
      ordinal(left.id, right.id),
  );
}

/**
 * Pure, deterministic merge. Local tombstone metadata wins for a repeated
 * kind+target authority key; memory tombstones suppress records.
 */
function mergeBundleIntoInternal(
  existing: MemoryRecordV1[],
  existingTombstones: Tombstone[],
  value: unknown,
): { merged: MemoryRecordV1[]; tombstones: Tombstone[] } {
  const bundle = validateBundle(value);
  const localAggregate = { bytes: 0 };
  const localRecords = normalizeRecords(
    existing,
    bundle.vaultId,
    true,
    localAggregate,
  );
  const localTombstones = normalizeTombstones(
    existingTombstones,
    false,
    localAggregate,
  );

  const tombstonesByKey = new Map<string, Tombstone>();
  const tombstoneIdKeys = new Map<string, string>();
  for (const tombstone of localTombstones) {
    const key = tombstoneKey(tombstone);
    tombstonesByKey.set(key, tombstone);
    tombstoneIdKeys.set(tombstone.id, key);
  }
  for (const tombstone of bundle.tombstones) {
    const key = tombstoneKey(tombstone);
    const priorIdKey = tombstoneIdKeys.get(tombstone.id);
    if (priorIdKey !== undefined && priorIdKey !== key)
      invalid("tombstone_id_conflict", "tombstone identifier is ambiguous");
    if (tombstonesByKey.has(key)) continue;
    tombstonesByKey.set(key, tombstone);
    tombstoneIdKeys.set(tombstone.id, key);
  }
  const tombstones = stableMergedTombstones([...tombstonesByKey.values()]);
  const deletedMemoryIds = new Set(
    tombstones
      .filter((tombstone) => tombstone.kind === "memory")
      .map((tombstone) => tombstone.targetId),
  );

  const recordsById = new Map<string, MemoryRecordV1>();
  for (const record of localRecords) {
    if (!deletedMemoryIds.has(record.id)) recordsById.set(record.id, record);
  }
  for (const record of bundle.records) {
    if (deletedMemoryIds.has(record.id)) continue;
    const prior = recordsById.get(record.id);
    if (prior === undefined || record.version > prior.version) {
      recordsById.set(record.id, record);
      continue;
    }
    if (
      record.version === prior.version &&
      record.contentHash !== prior.contentHash
    )
      invalid("record_version_conflict", "record version is ambiguous");
  }
  const merged = [...recordsById.values()].sort((left, right) =>
    ordinal(left.id, right.id),
  );
  const outputAggregate = { bytes: 0 };
  return {
    merged: normalizeRecords(merged, bundle.vaultId, true, outputAggregate),
    tombstones: normalizeTombstones(tombstones, false, outputAggregate),
  };
}

export function mergeBundleInto(
  existing: MemoryRecordV1[],
  existingTombstones: Tombstone[],
  value: unknown,
): { merged: MemoryRecordV1[]; tombstones: Tombstone[] } {
  return boundary(() =>
    mergeBundleIntoInternal(existing, existingTombstones, value),
  );
}

/** Internal, non-official regular-file container for the canonical object bundle. */
export const MEM_FILE_MAGIC = "MEMORI\r\n";
const MEM_FILE_HEADER_BYTES = 32;
const MEM_FILE_VERSION = 1;
const MEM_FILE_CONFORMANCE = "internal/non-official";

export const MEM_FILE_SAFETY = Object.freeze({
  headerBytes: MEM_FILE_HEADER_BYTES,
  maxManifestBytes: 2 * 1024 * 1024,
  maxRecordRowBytes: SAFETY.maxRecordBytes,
  maxTombstoneRowBytes: SAFETY.maxTombstoneBytes,
  maxFileBytes: SAFETY.maxAggregateBytes + 64 * 1024,
  maxPathCodeUnits: 4096,
} as const);

export class MemFileError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(`[mem-file:${code}] ${message}`);
    this.name = "MemFileError";
    this.code = code;
  }
}

interface FileIdentity {
  dev: bigint;
  ino: bigint;
  size: bigint;
  mtimeNs: bigint;
  ctimeNs: bigint;
}

interface TargetIdentity {
  kind: "absent" | "file" | "link";
  dev?: bigint;
  ino?: bigint;
}

function memFileInvalid(code: string, message: string): never {
  throw new MemFileError(code, message);
}

function memFileBoundary<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (error instanceof MemFileError) throw error;
    if (error instanceof BundleValidationError)
      memFileInvalid("invalid_bundle", "portable file bundle is invalid");
    memFileInvalid("io_failure", "portable file operation failed");
  }
}

function canonicalRows(rows: readonly (MemoryRecordV1 | Tombstone)[]): Buffer {
  if (rows.length === 0) return Buffer.alloc(0);
  const parts: string[] = [];
  for (const row of rows)
    parts.push(`${canonicalJson(row as unknown as JsonValue)}\n`);
  return Buffer.from(parts.join(""), "utf8");
}

function physicalManifest(bundle: MemBundle): Buffer {
  const value = cloneJson(
    {
      schema: bundle.schema,
      exportedAt: bundle.exportedAt,
      vaultId: bundle.vaultId,
      manifest: bundle.manifest,
      checksums: bundle.checksums,
      ext: bundle.ext,
      encryption: bundle.encryption,
      conformance: MEM_FILE_CONFORMANCE,
    },
    "invalid_manifest",
  );
  return Buffer.from(`${canonicalJson(value)}\n`, "utf8");
}

function serializeMemFileInternal(value: unknown): Uint8Array {
  const bundle = validateBundle(value);
  const payloads = [
    physicalManifest(bundle),
    canonicalRows(bundle.records),
    canonicalRows(bundle.tombstones),
  ] as const;
  if (payloads[0].byteLength > MEM_FILE_SAFETY.maxManifestBytes)
    memFileInvalid("manifest_too_large", "portable file manifest is too large");
  const header = Buffer.alloc(MEM_FILE_HEADER_BYTES);
  header.write(MEM_FILE_MAGIC, 0, "ascii");
  header.writeUInt16BE(MEM_FILE_VERSION, 8);
  header.writeUInt16BE(0, 10);
  header.writeUInt32BE(MEM_FILE_HEADER_BYTES, 12);
  header.writeUInt32BE(payloads[0].byteLength, 16);
  header.writeUInt32BE(payloads[1].byteLength, 20);
  header.writeUInt32BE(payloads[2].byteLength, 24);
  header.writeUInt32BE(0, 28);
  const total =
    MEM_FILE_HEADER_BYTES +
    payloads.reduce((sum, payload) => sum + payload.byteLength, 0);
  if (total > MEM_FILE_SAFETY.maxFileBytes)
    memFileInvalid("file_too_large", "portable file exceeds its byte limit");
  const output = Buffer.concat([header, ...payloads], total);
  const isolated = new Uint8Array(output.byteLength);
  isolated.set(output);
  return isolated;
}

export function serializeMemFile(value: unknown): Uint8Array {
  return memFileBoundary(() => serializeMemFileInternal(value));
}

function exactByteInput(value: unknown): Buffer {
  if (Buffer.isBuffer(value)) {
    if (Object.getPrototypeOf(value) !== Buffer.prototype)
      memFileInvalid("invalid_input", "portable file input must be bytes");
  } else if (
    !(value instanceof Uint8Array) ||
    Object.getPrototypeOf(value) !== Uint8Array.prototype
  ) {
    memFileInvalid("invalid_input", "portable file input must be bytes");
  }
  if (value.byteLength > MEM_FILE_SAFETY.maxFileBytes)
    memFileInvalid("file_too_large", "portable file exceeds its byte limit");
  return Buffer.from(value);
}

function bytesEqualAscii(
  bytes: Buffer,
  offset: number,
  expected: string,
): boolean {
  if (offset + expected.length > bytes.byteLength) return false;
  for (let index = 0; index < expected.length; index++) {
    if (bytes[offset + index] !== expected.charCodeAt(index)) return false;
  }
  return true;
}

function decodeFatal(bytes: Buffer, code: string): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    memFileInvalid(code, "portable file text encoding is invalid");
  }
}

function parseJson(bytes: Buffer, code: string): unknown {
  const text = decodeFatal(bytes, code);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    memFileInvalid(code, "portable file JSON is invalid");
  }
}

function parseManifestPayload(bytes: Buffer): DataObject {
  if (bytes.byteLength === 0 || bytes[bytes.byteLength - 1] !== 0x0a)
    memFileInvalid("invalid_manifest", "portable file manifest is invalid");
  const parsed = parseJson(
    bytes.subarray(0, bytes.byteLength - 1),
    "invalid_manifest",
  );
  let manifest: DataObject;
  try {
    manifest = ownDataObject(parsed, "invalid_manifest");
    exactKeys(
      manifest,
      [
        "schema",
        "exportedAt",
        "vaultId",
        "manifest",
        "checksums",
        "ext",
        "encryption",
        "conformance",
      ],
      [],
      "invalid_manifest",
    );
  } catch {
    memFileInvalid("invalid_manifest", "portable file manifest is invalid");
  }
  if (manifest.conformance !== MEM_FILE_CONFORMANCE)
    memFileInvalid("invalid_manifest", "portable file manifest is invalid");
  return manifest;
}

function parseJsonLines(
  bytes: Buffer,
  rowLimit: number,
  countLimit: number,
  code: string,
): unknown[] {
  if (bytes.byteLength === 0) return [];
  if (bytes[bytes.byteLength - 1] !== 0x0a)
    memFileInvalid(code, "portable file JSONL is invalid");
  const rows: unknown[] = [];
  let start = 0;
  for (let index = 0; index < bytes.byteLength; index++) {
    if (bytes[index] !== 0x0a) continue;
    const length = index - start;
    if (length === 0 || length > rowLimit)
      memFileInvalid(code, "portable file JSONL row is invalid");
    if (rows.length >= countLimit)
      memFileInvalid(code, "portable file contains too many rows");
    rows.push(parseJson(bytes.subarray(start, index), code));
    start = index + 1;
  }
  return rows;
}

function parseMemFileBytesInternal(value: unknown): MemBundle {
  const bytes = exactByteInput(value);
  if (bytes.byteLength < MEM_FILE_HEADER_BYTES)
    memFileInvalid("invalid_framing", "portable file framing is invalid");
  if (!bytesEqualAscii(bytes, 0, MEM_FILE_MAGIC))
    memFileInvalid("invalid_magic", "portable file magic is invalid");
  if (
    bytes.readUInt16BE(8) !== MEM_FILE_VERSION ||
    bytes.readUInt16BE(10) !== 0 ||
    bytes.readUInt32BE(12) !== MEM_FILE_HEADER_BYTES ||
    bytes.readUInt32BE(28) !== 0
  )
    memFileInvalid("invalid_framing", "portable file header is invalid");
  const manifestLength = bytes.readUInt32BE(16);
  const recordsLength = bytes.readUInt32BE(20);
  const tombstonesLength = bytes.readUInt32BE(24);
  if (
    manifestLength > MEM_FILE_SAFETY.maxManifestBytes ||
    recordsLength > SAFETY.maxAggregateBytes ||
    tombstonesLength > SAFETY.maxAggregateBytes ||
    MEM_FILE_HEADER_BYTES +
      manifestLength +
      recordsLength +
      tombstonesLength !==
      bytes.byteLength
  )
    memFileInvalid(
      "invalid_framing",
      "portable file section lengths are invalid",
    );
  let offset = MEM_FILE_HEADER_BYTES;
  const manifestBytes = bytes.subarray(offset, offset + manifestLength);
  offset += manifestLength;
  const recordBytes = bytes.subarray(offset, offset + recordsLength);
  offset += recordsLength;
  const tombstoneBytes = bytes.subarray(offset, offset + tombstonesLength);

  const manifest = parseManifestPayload(manifestBytes);
  const records = parseJsonLines(
    recordBytes,
    MEM_FILE_SAFETY.maxRecordRowBytes,
    SAFETY.maxRecords,
    "invalid_records",
  );
  const tombstones = parseJsonLines(
    tombstoneBytes,
    MEM_FILE_SAFETY.maxTombstoneRowBytes,
    SAFETY.maxTombstones,
    "invalid_tombstones",
  );
  let normalized: MemBundle;
  try {
    normalized = validateBundle({
      schema: manifest.schema,
      exportedAt: manifest.exportedAt,
      vaultId: manifest.vaultId,
      manifest: manifest.manifest,
      records,
      tombstones,
      checksums: manifest.checksums,
      ext: manifest.ext,
      encryption: manifest.encryption,
    });
  } catch {
    memFileInvalid("invalid_bundle", "portable file bundle is invalid");
  }
  const canonical = Buffer.from(serializeMemFileInternal(normalized));
  if (!canonical.equals(bytes))
    memFileInvalid(
      "noncanonical_file",
      "portable file encoding is noncanonical",
    );
  return normalized;
}

export function parseMemFileBytes(value: unknown): MemBundle {
  return memFileBoundary(() => parseMemFileBytesInternal(value));
}

function requireNoFollow(): number {
  const value = fs.constants.O_NOFOLLOW;
  if (typeof value !== "number" || value === 0)
    memFileInvalid(
      "unsupported_platform",
      "secure no-follow I/O is unavailable",
    );
  return value;
}

function requireDirectoryFlag(): number {
  const value = fs.constants.O_DIRECTORY;
  if (typeof value !== "number" || value === 0)
    memFileInvalid(
      "unsupported_platform",
      "secure directory I/O is unavailable",
    );
  return value;
}

function validateDirectoryPath(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > MEM_FILE_SAFETY.maxPathCodeUnits ||
    value.includes("\0") ||
    hasUnpairedSurrogate(value)
  )
    memFileInvalid("invalid_path", "portable file directory is invalid");
  return value;
}

function validateMemFilename(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    Buffer.byteLength(value, "utf8") > 255 ||
    value !== path.basename(value) ||
    path.isAbsolute(value) ||
    value.includes("/") ||
    value.includes("\\") ||
    /[:<>"|?*]/.test(value) ||
    value === "." ||
    value === ".." ||
    /[\u0000-\u001f\u007f]/.test(value) ||
    hasUnpairedSurrogate(value) ||
    !value.endsWith(".mem")
  )
    memFileInvalid("invalid_path", "portable file name is invalid");
  const stem = value.slice(0, -4);
  const deviceStem = stem.split(".")[0]?.toLowerCase() ?? "";
  if (
    stem.length === 0 ||
    /[. ]$/.test(stem) ||
    new Set(["con", "prn", "aux", "nul", "clock$"]).has(deviceStem) ||
    /^(?:com|lpt)[1-9]$/.test(deviceStem)
  )
    memFileInvalid("invalid_path", "portable file name is invalid");
  return value;
}

function fileIdentity(stats: fs.BigIntStats): FileIdentity {
  return {
    dev: stats.dev,
    ino: stats.ino,
    size: stats.size,
    mtimeNs: stats.mtimeNs,
    ctimeNs: stats.ctimeNs,
  };
}

function sameIdentity(left: FileIdentity, right: FileIdentity): boolean {
  return (
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.size === right.size &&
    left.mtimeNs === right.mtimeNs &&
    left.ctimeNs === right.ctimeNs
  );
}

function closeDescriptorChecked(descriptor: number): void {
  try {
    fs.closeSync(descriptor);
    return;
  } catch {
    try {
      fs.closeSync(descriptor);
    } catch {
      // The bounded retry is best effort; the operation still fails closed.
    }
    memFileInvalid("close_failed", "portable file descriptor close failed");
  }
}

function closeDescriptorCleanup(descriptor: number): void {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.closeSync(descriptor);
      return;
    } catch {
      // Preserve the primary error and make only a bounded cleanup attempt.
    }
  }
}

function readMemFileInternal(directory: string, filename: string): MemBundle {
  const noFollow = requireNoFollow();
  const directoryFlag = requireDirectoryFlag();
  const filePath = path.join(directory, filename);
  let parentDescriptor: number | undefined;
  let fileDescriptor: number | undefined;
  try {
    const parentIdentity = directoryIdentity(
      fs.lstatSync(directory, { bigint: true }),
    );
    parentDescriptor = fs.openSync(
      directory,
      fs.constants.O_RDONLY | directoryFlag | noFollow,
    );
    assertDirectoryStable(directory, parentDescriptor, parentIdentity);
    const beforeStats = fs.lstatSync(filePath, { bigint: true });
    if (!beforeStats.isFile() || beforeStats.isSymbolicLink())
      memFileInvalid(
        "invalid_file_type",
        "portable input must be a regular file",
      );
    const before = fileIdentity(beforeStats);
    if (before.size > BigInt(MEM_FILE_SAFETY.maxFileBytes))
      memFileInvalid("file_too_large", "portable file exceeds its byte limit");
    fileDescriptor = fs.openSync(filePath, fs.constants.O_RDONLY | noFollow);
    const openedStats = fs.fstatSync(fileDescriptor, { bigint: true });
    if (
      !openedStats.isFile() ||
      !sameIdentity(before, fileIdentity(openedStats))
    )
      memFileInvalid("file_changed", "portable file changed during access");
    const bytes = Buffer.alloc(Number(before.size));
    let offset = 0;
    while (offset < bytes.byteLength) {
      const remaining = bytes.byteLength - offset;
      const count = fs.readSync(
        fileDescriptor,
        bytes,
        offset,
        remaining,
        offset,
      );
      if (!Number.isSafeInteger(count) || count <= 0 || count > remaining)
        memFileInvalid("file_changed", "portable file changed during access");
      offset += count;
    }
    const afterDescriptor = fileIdentity(
      fs.fstatSync(fileDescriptor, { bigint: true }),
    );
    const afterPathStats = fs.lstatSync(filePath, { bigint: true });
    if (
      !afterPathStats.isFile() ||
      afterPathStats.isSymbolicLink() ||
      !sameIdentity(before, afterDescriptor) ||
      !sameIdentity(before, fileIdentity(afterPathStats))
    )
      memFileInvalid("file_changed", "portable file changed during access");
    assertDirectoryStable(directory, parentDescriptor, parentIdentity);
    const result = parseMemFileBytesInternal(bytes);
    const completedFileDescriptor = fileDescriptor;
    fileDescriptor = undefined;
    closeDescriptorChecked(completedFileDescriptor);
    const completedParentDescriptor = parentDescriptor;
    parentDescriptor = undefined;
    closeDescriptorChecked(completedParentDescriptor);
    return result;
  } finally {
    if (fileDescriptor !== undefined) closeDescriptorCleanup(fileDescriptor);
    if (parentDescriptor !== undefined)
      closeDescriptorCleanup(parentDescriptor);
  }
}

export function readMemFile(directory: string, filename: string): MemBundle {
  return memFileBoundary(() =>
    readMemFileInternal(
      validateDirectoryPath(directory),
      validateMemFilename(filename),
    ),
  );
}

function directoryIdentity(stats: fs.BigIntStats): FileIdentity {
  if (!stats.isDirectory() || stats.isSymbolicLink())
    memFileInvalid("invalid_parent", "portable file parent is invalid");
  return fileIdentity(stats);
}

function assertDirectoryStable(
  parentPath: string,
  descriptor: number,
  expected: FileIdentity,
): void {
  const pathStats = fs.lstatSync(parentPath, { bigint: true });
  const descriptorStats = fs.fstatSync(descriptor, { bigint: true });
  if (
    !pathStats.isDirectory() ||
    pathStats.isSymbolicLink() ||
    !descriptorStats.isDirectory() ||
    expected.dev !== pathStats.dev ||
    expected.ino !== pathStats.ino ||
    expected.dev !== descriptorStats.dev ||
    expected.ino !== descriptorStats.ino
  )
    memFileInvalid("parent_changed", "portable file parent changed");
}

function inspectTarget(filePath: string): TargetIdentity {
  try {
    const stats = fs.lstatSync(filePath, { bigint: true });
    if (!stats.isFile() && !stats.isSymbolicLink())
      memFileInvalid("invalid_target", "portable file target is invalid");
    return {
      kind: stats.isSymbolicLink() ? "link" : "file",
      dev: stats.dev,
      ino: stats.ino,
    };
  } catch (error) {
    if (
      error !== null &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ENOENT"
    )
      return { kind: "absent" };
    throw error;
  }
}

function sameTarget(left: TargetIdentity, right: TargetIdentity): boolean {
  return (
    left.kind === right.kind &&
    (left.kind === "absent" ||
      (left.dev === right.dev && left.ino === right.ino))
  );
}

function writeAll(descriptor: number, bytes: Buffer): void {
  let offset = 0;
  while (offset < bytes.byteLength) {
    const remaining = bytes.byteLength - offset;
    const count = fs.writeSync(descriptor, bytes, offset, remaining, offset);
    if (!Number.isSafeInteger(count) || count <= 0 || count > remaining)
      memFileInvalid("write_failed", "portable file write failed");
    offset += count;
  }
}

function verifyExactRegularFile(
  filePath: string,
  expectedOwner: FileIdentity,
  expectedBytes: Buffer,
  noFollow: number,
): FileIdentity {
  let descriptor: number | undefined;
  try {
    const beforeStats = fs.lstatSync(filePath, { bigint: true });
    if (
      !beforeStats.isFile() ||
      beforeStats.isSymbolicLink() ||
      beforeStats.dev !== expectedOwner.dev ||
      beforeStats.ino !== expectedOwner.ino ||
      beforeStats.size !== BigInt(expectedBytes.byteLength)
    )
      memFileInvalid("publish_failed", "portable file publication failed");
    const before = fileIdentity(beforeStats);
    descriptor = fs.openSync(filePath, fs.constants.O_RDONLY | noFollow);
    const openedStats = fs.fstatSync(descriptor, { bigint: true });
    if (
      !openedStats.isFile() ||
      !sameIdentity(before, fileIdentity(openedStats))
    )
      memFileInvalid("publish_failed", "portable file publication failed");
    const bytes = Buffer.alloc(expectedBytes.byteLength);
    let offset = 0;
    while (offset < bytes.byteLength) {
      const remaining = bytes.byteLength - offset;
      const count = fs.readSync(descriptor, bytes, offset, remaining, offset);
      if (!Number.isSafeInteger(count) || count <= 0 || count > remaining)
        memFileInvalid("publish_failed", "portable file publication failed");
      offset += count;
    }
    const afterDescriptor = fileIdentity(
      fs.fstatSync(descriptor, { bigint: true }),
    );
    const afterPathStats = fs.lstatSync(filePath, { bigint: true });
    if (
      !afterPathStats.isFile() ||
      afterPathStats.isSymbolicLink() ||
      !sameIdentity(before, afterDescriptor) ||
      !sameIdentity(before, fileIdentity(afterPathStats)) ||
      !bytes.equals(expectedBytes)
    )
      memFileInvalid("publish_failed", "portable file publication failed");
    const completedDescriptor = descriptor;
    descriptor = undefined;
    closeDescriptorChecked(completedDescriptor);
    return afterDescriptor;
  } finally {
    if (descriptor !== undefined) closeDescriptorCleanup(descriptor);
  }
}

function cleanupExactTemp(
  tempPath: string,
  expected: FileIdentity,
  parentPath: string,
  parentDescriptor: number,
  parentIdentity: FileIdentity,
): void {
  try {
    assertDirectoryStable(parentPath, parentDescriptor, parentIdentity);
    const current = fs.lstatSync(tempPath, { bigint: true });
    if (
      current.isFile() &&
      !current.isSymbolicLink() &&
      current.dev === expected.dev &&
      current.ino === expected.ino
    )
      fs.unlinkSync(tempPath);
  } catch {
    // Never follow or remove a replacement chosen by another actor.
  }
}

function cleanupExactPublishedTarget(
  targetPath: string,
  expected: TargetIdentity,
  parentPath: string,
  parentDescriptor: number,
  parentIdentity: FileIdentity,
): void {
  try {
    assertDirectoryStable(parentPath, parentDescriptor, parentIdentity);
    const current = fs.lstatSync(targetPath, { bigint: true });
    const kind = current.isSymbolicLink()
      ? "link"
      : current.isFile()
        ? "file"
        : undefined;
    if (
      kind === expected.kind &&
      current.dev === expected.dev &&
      current.ino === expected.ino
    ) {
      fs.unlinkSync(targetPath);
      fs.fsyncSync(parentDescriptor);
    }
  } catch {
    // Never follow or remove a replacement chosen by another actor.
  }
}

function rollbackWithReopenedParent(
  parentPath: string,
  parentIdentity: FileIdentity,
  directoryFlag: number,
  noFollow: number,
  targetPath: string,
  targetIdentity: TargetIdentity,
  tempPath: string | undefined,
  tempIdentity: FileIdentity | undefined,
): void {
  let descriptor: number | undefined;
  try {
    const current = directoryIdentity(
      fs.lstatSync(parentPath, { bigint: true }),
    );
    if (
      current.dev !== parentIdentity.dev ||
      current.ino !== parentIdentity.ino
    )
      return;
    descriptor = fs.openSync(
      parentPath,
      fs.constants.O_RDONLY | directoryFlag | noFollow,
    );
    assertDirectoryStable(parentPath, descriptor, parentIdentity);
    cleanupExactPublishedTarget(
      targetPath,
      targetIdentity,
      parentPath,
      descriptor,
      parentIdentity,
    );
    if (tempPath !== undefined && tempIdentity !== undefined)
      cleanupExactTemp(
        tempPath,
        tempIdentity,
        parentPath,
        descriptor,
        parentIdentity,
      );
  } catch {
    // A changed or unavailable parent is never adopted for rollback.
  } finally {
    if (descriptor !== undefined) closeDescriptorCleanup(descriptor);
  }
}

function writeMemFileExclusiveInternal(
  directory: string,
  filename: string,
  value: unknown,
): void {
  const serialized = Buffer.from(serializeMemFileInternal(value));
  const parentPath = validateDirectoryPath(directory);
  const targetPath = path.join(parentPath, validateMemFilename(filename));
  const noFollow = requireNoFollow();
  const directoryFlag = requireDirectoryFlag();
  let parentDescriptor: number | undefined;
  let originalParentIdentity: FileIdentity | undefined;
  let tempDescriptor: number | undefined;
  let tempPath: string | undefined;
  let tempIdentity: FileIdentity | undefined;
  let linkedTarget = false;
  let linkedTargetIdentity: TargetIdentity | undefined;
  let published = false;
  try {
    const parentStats = fs.lstatSync(parentPath, { bigint: true });
    const parentIdentity = directoryIdentity(parentStats);
    originalParentIdentity = parentIdentity;
    parentDescriptor = fs.openSync(
      parentPath,
      fs.constants.O_RDONLY | directoryFlag | noFollow,
    );
    assertDirectoryStable(parentPath, parentDescriptor, parentIdentity);
    const initialTarget = inspectTarget(targetPath);
    if (initialTarget.kind !== "absent")
      memFileInvalid("target_exists", "portable file target already exists");
    tempPath = path.join(
      parentPath,
      `.memori-${process.pid}-${randomBytes(12).toString("hex")}.tmp`,
    );
    tempDescriptor = fs.openSync(
      tempPath,
      fs.constants.O_WRONLY |
        fs.constants.O_CREAT |
        fs.constants.O_EXCL |
        noFollow,
      0o600,
    );
    const openedTempStats = fs.fstatSync(tempDescriptor, { bigint: true });
    if (!openedTempStats.isFile())
      memFileInvalid("write_failed", "portable file write failed");
    tempIdentity = fileIdentity(openedTempStats);
    if (process.platform !== "win32") fs.fchmodSync(tempDescriptor, 0o600);
    writeAll(tempDescriptor, serialized);
    const completeTempStats = fs.fstatSync(tempDescriptor, { bigint: true });
    if (
      !completeTempStats.isFile() ||
      completeTempStats.dev !== tempIdentity.dev ||
      completeTempStats.ino !== tempIdentity.ino ||
      completeTempStats.size !== BigInt(serialized.byteLength) ||
      (process.platform !== "win32" &&
        (completeTempStats.mode & 0o777n) !== 0o600n)
    )
      memFileInvalid("write_failed", "portable file write failed");
    fs.fsyncSync(tempDescriptor);
    const syncedTempStats = fs.fstatSync(tempDescriptor, { bigint: true });
    if (
      !syncedTempStats.isFile() ||
      syncedTempStats.dev !== tempIdentity.dev ||
      syncedTempStats.ino !== tempIdentity.ino ||
      syncedTempStats.size !== BigInt(serialized.byteLength) ||
      (process.platform !== "win32" &&
        (syncedTempStats.mode & 0o777n) !== 0o600n)
    )
      memFileInvalid("write_failed", "portable file write failed");
    tempIdentity = fileIdentity(syncedTempStats);
    const completedTempDescriptor = tempDescriptor;
    tempDescriptor = undefined;
    closeDescriptorChecked(completedTempDescriptor);
    assertDirectoryStable(parentPath, parentDescriptor, parentIdentity);
    const finalTarget = inspectTarget(targetPath);
    if (!sameTarget(initialTarget, finalTarget))
      memFileInvalid("target_changed", "portable file target changed");
    const finalTempPathStats = fs.lstatSync(tempPath, { bigint: true });
    if (
      !finalTempPathStats.isFile() ||
      finalTempPathStats.isSymbolicLink() ||
      !sameIdentity(tempIdentity, fileIdentity(finalTempPathStats))
    )
      memFileInvalid("temp_changed", "portable file temporary changed");
    fs.linkSync(tempPath, targetPath);
    linkedTarget = true;
    linkedTargetIdentity = {
      kind: "file",
      dev: tempIdentity.dev,
      ino: tempIdentity.ino,
    };
    fs.fsyncSync(parentDescriptor);
    assertDirectoryStable(parentPath, parentDescriptor, parentIdentity);
    const linkedTempIdentity = verifyExactRegularFile(
      tempPath,
      tempIdentity,
      serialized,
      noFollow,
    );
    const linkedFileIdentity = verifyExactRegularFile(
      targetPath,
      tempIdentity,
      serialized,
      noFollow,
    );
    if (!sameIdentity(linkedTempIdentity, linkedFileIdentity))
      memFileInvalid("publish_failed", "portable file publication failed");
    fs.unlinkSync(tempPath);
    const postUnlinkIdentity = verifyExactRegularFile(
      targetPath,
      tempIdentity,
      serialized,
      noFollow,
    );
    fs.fsyncSync(parentDescriptor);
    assertDirectoryStable(parentPath, parentDescriptor, parentIdentity);
    const publishedIdentity = verifyExactRegularFile(
      targetPath,
      tempIdentity,
      serialized,
      noFollow,
    );
    if (!sameIdentity(postUnlinkIdentity, publishedIdentity))
      memFileInvalid("publish_failed", "portable file publication failed");
    const completedParentDescriptor = parentDescriptor;
    parentDescriptor = undefined;
    try {
      closeDescriptorChecked(completedParentDescriptor);
    } catch (error) {
      rollbackWithReopenedParent(
        parentPath,
        parentIdentity,
        directoryFlag,
        noFollow,
        targetPath,
        linkedTargetIdentity,
        tempPath,
        tempIdentity,
      );
      linkedTarget = false;
      throw error;
    }
    published = true;
    linkedTarget = false;
  } finally {
    if (tempDescriptor !== undefined) closeDescriptorCleanup(tempDescriptor);
    if (
      !published &&
      linkedTarget &&
      linkedTargetIdentity !== undefined &&
      parentDescriptor !== undefined &&
      originalParentIdentity !== undefined
    ) {
      cleanupExactPublishedTarget(
        targetPath,
        linkedTargetIdentity,
        parentPath,
        parentDescriptor,
        originalParentIdentity,
      );
    }
    if (
      !published &&
      tempPath !== undefined &&
      tempIdentity !== undefined &&
      parentDescriptor !== undefined &&
      originalParentIdentity !== undefined
    ) {
      cleanupExactTemp(
        tempPath,
        tempIdentity,
        parentPath,
        parentDescriptor,
        originalParentIdentity,
      );
    }
    if (parentDescriptor !== undefined)
      closeDescriptorCleanup(parentDescriptor);
  }
}

export function writeMemFileExclusive(
  directory: string,
  filename: string,
  value: unknown,
): void {
  memFileBoundary(() =>
    writeMemFileExclusiveInternal(directory, filename, value),
  );
}
