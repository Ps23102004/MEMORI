import { createHash } from "node:crypto";
import { TextDecoder } from "node:util";
import {
  validateAssistantPolicy,
  validateAccessReceipt,
  validateMemoryRecord,
  validateVaultManifest,
  validateHandoffCapsule,
  MAX_HANDOFF_CAPSULE_BYTES,
  verifyMemoryRecordHash,
  type AssistantPolicyV1,
  type AccessReceiptV1,
  type MemoryRecordV1,
  type VaultManifest,
  type HandoffCapsuleV1,
} from "@memori/schema";
import {
  validateBackupAuditEvent,
  validateTombstone,
  type BackupAuditEventV1,
  type Tombstone,
} from "@memori/audit";

export const BACKUP_SCHEMA_VERSION = "memori-backup/1";
export const BACKUP_FILE_MAGIC = "MEMBKUP\n";
export const BACKUP_FILE_HEADER_BYTES = 48;

const COMPONENTS = [
  "manifest.json",
  "records.jsonl",
  "policies.jsonl",
  "tombstones.jsonl",
  "receipts.jsonl",
  "events.jsonl",
] as const;

type BackupComponent = (typeof COMPONENTS)[number];
type JsonPrimitive = null | boolean | number | string;
type JsonValue = JsonPrimitive | JsonValue[] | JsonObject;
type JsonObject = { [key: string]: JsonValue };
type DataObject = Record<string, unknown>;

export const BACKUP_SAFETY = Object.freeze({
  maxRecords: 10_000,
  maxPolicies: 1_024,
  maxTombstones: 10_000,
  maxReceipts: 10_000,
  maxEvents: 10_000,
  maxAuditRowBytes: 256 * 1024,
  maxManifestBytes: 1024 * 1024,
  maxRecordsBytes: 64 * 1024 * 1024,
  maxPoliciesBytes: 16 * 1024 * 1024,
  maxTombstonesBytes: 8 * 1024 * 1024,
  maxReceiptsBytes: 8 * 1024 * 1024,
  maxEventsBytes: 8 * 1024 * 1024,
  maxAggregateBytes: 64 * 1024 * 1024,
  maxFileBytes: 64 * 1024 * 1024,
  maxJsonDepth: 64,
  maxJsonNodes: 500_000,
  maxJsonContainerEntries: 100_000,
} as const);

export interface BackupCountsV1 {
  records: number;
  policies: number;
  tombstones: number;
  receipts: number;
  events: number;
}

export interface BackupManifestV1 {
  schemaVersion: 1;
  vaultId: string;
  source: VaultManifest;
  counts: BackupCountsV1;
  components: BackupComponent[];
}

export interface BackupAuditV1 {
  receipts: AccessReceiptV1[];
  events: BackupAuditEventV1[];
}

export interface BackupChecksumsV1 {
  "manifest.json": string;
  "records.jsonl": string;
  "policies.jsonl": string;
  "tombstones.jsonl": string;
  "receipts.jsonl": string;
  "events.jsonl": string;
}

export interface BackupBundleV1 {
  schema: typeof BACKUP_SCHEMA_VERSION;
  manifest: BackupManifestV1;
  records: MemoryRecordV1[];
  policies: AssistantPolicyV1[];
  tombstones: Tombstone[];
  audit: BackupAuditV1;
  checksums: BackupChecksumsV1;
  encryption: "plaintext";
}

export interface BackupInputV1 {
  manifest: VaultManifest;
  records: readonly MemoryRecordV1[];
  policies: readonly AssistantPolicyV1[];
  tombstones: readonly Tombstone[];
  audit: {
    receipts: readonly AccessReceiptV1[];
    events: readonly BackupAuditEventV1[];
  };
}

export class BackupValidationError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(`backup[${code}]: ${message}`);
    this.name = "BackupValidationError";
    this.code = code;
  }
}

interface CloneBudget {
  nodes: number;
}

interface ComponentState {
  checksums: BackupChecksumsV1;
  aggregateBytes: number;
}

interface AggregateBudget {
  bytes: number;
}

interface ComponentBudget {
  bytes: number;
  maxBytes: number;
  maxRowBytes: number;
}

function invalid(code: string, message: string): never {
  throw new BackupValidationError(code, message);
}

function boundary<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (error instanceof BackupValidationError) throw error;
    invalid("invalid_json", "backup input is not canonical JSON data");
  }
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
  if (keys.length > BACKUP_SAFETY.maxJsonContainerEntries)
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
  const keys = Reflect.ownKeys(value);
  if (keys.some((key) => typeof key === "symbol"))
    invalid(code, "contains a symbol field");
  const entries = keys.filter(
    (key): key is string => typeof key === "string" && key !== "length",
  );
  if (entries.length !== value.length)
    invalid(code, "must not be sparse or contain extra fields");
  for (let index = 0; index < value.length; index++) {
    const key = String(index);
    if (entries[index] !== key)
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
  value: DataObject,
  required: readonly string[],
  code: string,
): void {
  const allowed = new Set(required);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) invalid(code, "contains an unknown field");
  }
  for (const key of required) {
    if (!Object.hasOwn(value, key)) invalid(code, "is missing a field");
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
  if (budget.nodes > BACKUP_SAFETY.maxJsonNodes)
    invalid(code, "contains too many JSON values");
  if (depth > BACKUP_SAFETY.maxJsonDepth) invalid(code, "is nested too deeply");
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) invalid(code, "contains a non-finite number");
    return Object.is(value, -0) ? 0 : value;
  }
  if (typeof value === "string") {
    if (hasUnpairedSurrogate(value)) invalid(code, "contains invalid Unicode");
    return value;
  }
  if (typeof value !== "object") invalid(code, "contains a non-JSON value");
  if (ancestors.has(value)) invalid(code, "contains a cycle");
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      const source = ownDenseArray(
        value,
        code,
        BACKUP_SAFETY.maxJsonContainerEntries,
      );
      return source.map((entry) =>
        cloneJson(entry, code, depth + 1, ancestors, budget),
      );
    }
    const source = ownDataObject(value, code);
    const output: JsonObject = {};
    for (const key of Object.keys(source).sort(ordinal)) {
      Object.defineProperty(output, key, {
        configurable: true,
        enumerable: true,
        writable: true,
        value: cloneJson(source[key], code, depth + 1, ancestors, budget),
      });
    }
    return output;
  } finally {
    ancestors.delete(value);
  }
}

function canonicalJson(value: unknown, code: string): string {
  return JSON.stringify(cloneJson(value, code));
}

function jsonStringByteLength(
  value: string,
  code: string,
  remaining: number,
): number {
  let bytes = 2;
  if (bytes > remaining) invalid(code, "contains an oversized row");
  for (let index = 0; index < value.length; index++) {
    const unit = value.charCodeAt(index);
    if (
      unit === 0x22 ||
      unit === 0x5c ||
      unit === 0x08 ||
      unit === 0x09 ||
      unit === 0x0a ||
      unit === 0x0c ||
      unit === 0x0d
    )
      bytes += 2;
    else if (unit < 0x20) bytes += 6;
    else if (unit < 0x80) bytes += 1;
    else if (unit < 0x800) bytes += 2;
    else if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff))
        invalid(code, "contains invalid Unicode");
      bytes += 4;
      index++;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      invalid(code, "contains invalid Unicode");
    } else bytes += 3;
    if (bytes > remaining) invalid(code, "contains an oversized row");
  }
  return bytes;
}

function canonicalByteLength(
  value: unknown,
  code: string,
  maxBytes: number,
  depth = 0,
  ancestors = new Set<object>(),
  budget: CloneBudget = { nodes: 0 },
): number {
  budget.nodes++;
  if (budget.nodes > BACKUP_SAFETY.maxJsonNodes)
    invalid(code, "contains too many JSON values");
  if (depth > BACKUP_SAFETY.maxJsonDepth) invalid(code, "is nested too deeply");
  if (value === null) {
    if (maxBytes < 4) invalid(code, "contains an oversized row");
    return 4;
  }
  if (typeof value === "boolean") {
    const bytes = value ? 4 : 5;
    if (bytes > maxBytes) invalid(code, "contains an oversized row");
    return bytes;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) invalid(code, "contains a non-finite number");
    const bytes = JSON.stringify(Object.is(value, -0) ? 0 : value).length;
    if (bytes > maxBytes) invalid(code, "contains an oversized row");
    return bytes;
  }
  if (typeof value === "string")
    return jsonStringByteLength(value, code, maxBytes);
  if (typeof value !== "object") invalid(code, "contains a non-JSON value");
  if (ancestors.has(value)) invalid(code, "contains a cycle");
  ancestors.add(value);
  let bytes = 2;
  try {
    if (Array.isArray(value)) {
      const source = ownDenseArray(
        value,
        code,
        BACKUP_SAFETY.maxJsonContainerEntries,
      );
      for (const [index, entry] of source.entries()) {
        if (index > 0) bytes++;
        if (bytes > maxBytes) invalid(code, "contains an oversized row");
        bytes += canonicalByteLength(
          entry,
          code,
          maxBytes - bytes,
          depth + 1,
          ancestors,
          budget,
        );
      }
    } else {
      const source = ownDataObject(value, code);
      for (const [index, key] of Object.keys(source).sort(ordinal).entries()) {
        if (index > 0) bytes++;
        if (bytes > maxBytes) invalid(code, "contains an oversized row");
        bytes += jsonStringByteLength(key, code, maxBytes - bytes) + 1;
        if (bytes > maxBytes) invalid(code, "contains an oversized row");
        bytes += canonicalByteLength(
          source[key],
          code,
          maxBytes - bytes,
          depth + 1,
          ancestors,
          budget,
        );
      }
    }
  } finally {
    ancestors.delete(value);
  }
  if (bytes > maxBytes) invalid(code, "contains an oversized row");
  return bytes;
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function jsonBytes(value: unknown, code: string): Buffer {
  return Buffer.from(`${canonicalJson(value, code)}\n`, "utf8");
}

function jsonlBytes(values: readonly unknown[], code: string): Buffer {
  const rows: Buffer[] = [];
  let total = 0;
  for (const value of values) {
    const row = jsonBytes(value, code);
    total += row.byteLength;
    if (total > BACKUP_SAFETY.maxAggregateBytes)
      invalid("aggregate_limit", "backup components exceed the byte limit");
    rows.push(row);
  }
  return Buffer.concat(rows, total);
}

function canonicalClone<T>(value: T, code: string): T {
  return cloneJson(value, code) as T;
}

function chargeCanonicalRow(
  value: unknown,
  code: string,
  aggregate: AggregateBudget,
  component: ComponentBudget,
): void {
  const bytes = canonicalByteLength(value, code, component.maxRowBytes) + 1;
  if (
    !Number.isSafeInteger(bytes) ||
    aggregate.bytes > BACKUP_SAFETY.maxAggregateBytes - bytes
  )
    invalid("aggregate_limit", "backup components exceed the byte limit");
  aggregate.bytes += bytes;
  if (component.bytes > component.maxBytes - bytes)
    invalid("component_limit", "backup component exceeds the byte limit");
  component.bytes += bytes;
}

function assertCanonicalRowBound(
  value: unknown,
  code: string,
  maxRowBytes: number,
): void {
  canonicalByteLength(value, code, maxRowBytes);
}

function componentBudget(
  maxBytes: number,
  maxRowBytes: number,
): ComponentBudget {
  return { bytes: 0, maxBytes, maxRowBytes };
}

function placeholderChecksums(): BackupChecksumsV1 {
  return {
    "manifest.json": "0".repeat(64),
    "records.jsonl": "0".repeat(64),
    "policies.jsonl": "0".repeat(64),
    "tombstones.jsonl": "0".repeat(64),
    "receipts.jsonl": "0".repeat(64),
    "events.jsonl": "0".repeat(64),
  };
}

function chargePhysicalManifest(
  manifest: BackupManifestV1,
  budget: AggregateBudget,
): void {
  const physical = {
    schema: BACKUP_SCHEMA_VERSION,
    manifest,
    checksums: placeholderChecksums(),
    encryption: "plaintext",
  };
  const bytes =
    canonicalByteLength(
      physical,
      "invalid_manifest",
      BACKUP_SAFETY.maxManifestBytes - 1,
    ) + 1;
  if (budget.bytes > BACKUP_SAFETY.maxAggregateBytes - bytes)
    invalid("aggregate_limit", "backup components exceed the byte limit");
  budget.bytes += bytes;
}

function normalizeVaultManifest(value: unknown): VaultManifest {
  try {
    validateVaultManifest(value);
  } catch {
    invalid("invalid_manifest", "vault manifest is invalid");
  }
  return canonicalClone(value, "invalid_manifest") as VaultManifest;
}

function normalizeRecords(
  value: unknown,
  vaultId: string,
  budget: AggregateBudget,
): MemoryRecordV1[] {
  const source = ownDenseArray(
    value,
    "invalid_records",
    BACKUP_SAFETY.maxRecords,
  );
  const component = componentBudget(BACKUP_SAFETY.maxRecordsBytes, 512 * 1024);
  const ids = new Set<string>();
  const records = source.map((entry) => {
    assertCanonicalRowBound(entry, "invalid_records", component.maxRowBytes);
    try {
      validateMemoryRecord(entry);
      verifyMemoryRecordHash(entry);
    } catch {
      invalid("invalid_records", "memory records are invalid");
    }
    if (entry.vaultId !== vaultId || ids.has(entry.id))
      invalid("invalid_records", "memory record identity is invalid");
    chargeCanonicalRow(entry, "invalid_records", budget, component);
    ids.add(entry.id);
    return canonicalClone(entry, "invalid_records") as MemoryRecordV1;
  });
  records.sort((left, right) => ordinal(left.id, right.id));
  return records;
}

function normalizePolicies(
  value: unknown,
  budget: AggregateBudget,
): AssistantPolicyV1[] {
  const source = ownDenseArray(
    value,
    "invalid_policies",
    BACKUP_SAFETY.maxPolicies,
  );
  const component = componentBudget(BACKUP_SAFETY.maxPoliciesBytes, 256 * 1024);
  const assistantIds = new Set<string>();
  const policyIds = new Set<string>();
  const policies = source.map((entry) => {
    assertCanonicalRowBound(entry, "invalid_policies", component.maxRowBytes);
    try {
      validateAssistantPolicy(entry);
    } catch {
      invalid("invalid_policies", "assistant policies are invalid");
    }
    if (assistantIds.has(entry.assistantId) || policyIds.has(entry.policyId))
      invalid("invalid_policies", "assistant policy identity is invalid");
    chargeCanonicalRow(entry, "invalid_policies", budget, component);
    assistantIds.add(entry.assistantId);
    policyIds.add(entry.policyId);
    return canonicalClone(entry, "invalid_policies") as AssistantPolicyV1;
  });
  policies.sort(
    (left, right) =>
      ordinal(left.assistantId, right.assistantId) ||
      ordinal(left.policyId, right.policyId),
  );
  return policies;
}

function normalizeTombstones(
  value: unknown,
  budget: AggregateBudget,
): Tombstone[] {
  const source = ownDenseArray(
    value,
    "invalid_tombstones",
    BACKUP_SAFETY.maxTombstones,
  );
  const component = componentBudget(
    BACKUP_SAFETY.maxTombstonesBytes,
    64 * 1024,
  );
  const ids = new Set<string>();
  return source.map((entry) => {
    assertCanonicalRowBound(entry, "invalid_tombstones", component.maxRowBytes);
    let tombstone: Tombstone;
    try {
      tombstone = validateTombstone(entry);
    } catch {
      invalid("invalid_tombstones", "tombstones are invalid");
    }
    if (ids.has(tombstone.id))
      invalid("invalid_tombstones", "tombstone identity is ambiguous");
    chargeCanonicalRow(tombstone, "invalid_tombstones", budget, component);
    ids.add(tombstone.id);
    return canonicalClone(tombstone, "invalid_tombstones") as Tombstone;
  });
}

function normalizeReceipts(
  value: unknown,
  maxVaultRevision: number,
  budget: AggregateBudget,
): AccessReceiptV1[] {
  const source = ownDenseArray(
    value,
    "invalid_receipts",
    BACKUP_SAFETY.maxReceipts,
  );
  const component = componentBudget(
    BACKUP_SAFETY.maxReceiptsBytes,
    BACKUP_SAFETY.maxAuditRowBytes,
  );
  const ids = new Set<string>();
  return source.map((entry) => {
    assertCanonicalRowBound(entry, "invalid_receipts", component.maxRowBytes);
    try {
      validateAccessReceipt(entry);
    } catch {
      invalid("invalid_receipts", "access receipts are invalid");
    }
    if (ids.has(entry.id) || Number(entry.vaultRevision) > maxVaultRevision)
      invalid("invalid_receipts", "access receipt authority is invalid");
    chargeCanonicalRow(entry, "invalid_receipts", budget, component);
    ids.add(entry.id);
    return canonicalClone(entry, "invalid_receipts") as AccessReceiptV1;
  });
}

function normalizeEvents(
  value: unknown,
  budget: AggregateBudget,
): BackupAuditEventV1[] {
  const source = ownDenseArray(
    value,
    "invalid_events",
    BACKUP_SAFETY.maxEvents,
  );
  const component = componentBudget(
    BACKUP_SAFETY.maxEventsBytes,
    BACKUP_SAFETY.maxAuditRowBytes,
  );
  return source.map((entry) => {
    assertCanonicalRowBound(entry, "invalid_events", component.maxRowBytes);
    let event: BackupAuditEventV1;
    try {
      event = validateBackupAuditEvent(entry);
    } catch {
      invalid("invalid_events", "audit events are invalid");
    }
    chargeCanonicalRow(event, "invalid_events", budget, component);
    return canonicalClone(event, "invalid_events") as BackupAuditEventV1;
  });
}

function normalizeAudit(
  value: unknown,
  maxVaultRevision: number,
  budget: AggregateBudget,
): BackupAuditV1 {
  const audit = ownDataObject(value, "invalid_audit");
  exactKeys(audit, ["receipts", "events"], "invalid_audit");
  return {
    receipts: normalizeReceipts(audit.receipts, maxVaultRevision, budget),
    events: normalizeEvents(audit.events, budget),
  };
}

function auditLengths(value: unknown): { receipts: number; events: number } {
  const audit = ownDataObject(value, "invalid_audit");
  exactKeys(audit, ["receipts", "events"], "invalid_audit");
  return {
    receipts: ownDenseArray(
      audit.receipts,
      "invalid_receipts",
      BACKUP_SAFETY.maxReceipts,
    ).length,
    events: ownDenseArray(
      audit.events,
      "invalid_events",
      BACKUP_SAFETY.maxEvents,
    ).length,
  };
}

function countsFor(
  records: readonly MemoryRecordV1[],
  policies: readonly AssistantPolicyV1[],
  tombstones: readonly Tombstone[],
  audit: BackupAuditV1,
): BackupCountsV1 {
  return {
    records: records.length,
    policies: policies.length,
    tombstones: tombstones.length,
    receipts: audit.receipts.length,
    events: audit.events.length,
  };
}

function makeManifest(
  source: VaultManifest,
  counts: BackupCountsV1,
): BackupManifestV1 {
  return {
    schemaVersion: 1,
    vaultId: source.vaultId,
    source,
    counts,
    components: [...COMPONENTS],
  };
}

function componentState(input: {
  manifest: BackupManifestV1;
  records: readonly MemoryRecordV1[];
  policies: readonly AssistantPolicyV1[];
  tombstones: readonly Tombstone[];
  audit: BackupAuditV1;
}): ComponentState {
  const manifestAuthority = jsonBytes(
    {
      schema: BACKUP_SCHEMA_VERSION,
      manifest: input.manifest,
      encryption: "plaintext",
    },
    "invalid_manifest",
  );
  const components = {
    "records.jsonl": jsonlBytes(input.records, "invalid_records"),
    "policies.jsonl": jsonlBytes(input.policies, "invalid_policies"),
    "tombstones.jsonl": jsonlBytes(input.tombstones, "invalid_tombstones"),
    "receipts.jsonl": jsonlBytes(input.audit.receipts, "invalid_receipts"),
    "events.jsonl": jsonlBytes(input.audit.events, "invalid_events"),
  };
  const checksums: BackupChecksumsV1 = {
    "manifest.json": sha256(manifestAuthority),
    "records.jsonl": sha256(components["records.jsonl"]),
    "policies.jsonl": sha256(components["policies.jsonl"]),
    "tombstones.jsonl": sha256(components["tombstones.jsonl"]),
    "receipts.jsonl": sha256(components["receipts.jsonl"]),
    "events.jsonl": sha256(components["events.jsonl"]),
  };
  const physicalManifest = jsonBytes(
    {
      schema: BACKUP_SCHEMA_VERSION,
      manifest: input.manifest,
      checksums,
      encryption: "plaintext",
    },
    "invalid_manifest",
  );
  let aggregateBytes = BACKUP_FILE_HEADER_BYTES + physicalManifest.byteLength;
  for (const component of Object.values(components))
    aggregateBytes += component.byteLength;
  if (aggregateBytes > BACKUP_SAFETY.maxAggregateBytes)
    invalid("aggregate_limit", "backup components exceed the byte limit");
  return { checksums, aggregateBytes };
}

function normalizeCounts(value: unknown): BackupCountsV1 {
  const counts = ownDataObject(value, "invalid_manifest");
  exactKeys(
    counts,
    ["records", "policies", "tombstones", "receipts", "events"],
    "invalid_manifest",
  );
  const result = {} as Record<keyof BackupCountsV1, number>;
  for (const key of [
    "records",
    "policies",
    "tombstones",
    "receipts",
    "events",
  ] as const) {
    const count = counts[key];
    if (
      typeof count !== "number" ||
      !Number.isSafeInteger(count) ||
      count < 0 ||
      count > 10_000
    )
      invalid("invalid_manifest", "backup counts are invalid");
    result[key] = count;
  }
  return result as BackupCountsV1;
}

function normalizeComponents(value: unknown): BackupComponent[] {
  const components = ownDenseArray(
    value,
    "invalid_manifest",
    COMPONENTS.length,
  );
  if (
    components.length !== COMPONENTS.length ||
    components.some((entry, index) => entry !== COMPONENTS[index])
  )
    invalid("invalid_manifest", "backup component order is invalid");
  return [...COMPONENTS];
}

function normalizeBackupManifest(value: unknown): BackupManifestV1 {
  const manifest = ownDataObject(value, "invalid_manifest");
  exactKeys(
    manifest,
    ["schemaVersion", "vaultId", "source", "counts", "components"],
    "invalid_manifest",
  );
  if (manifest.schemaVersion !== 1)
    invalid("invalid_manifest", "backup manifest version is invalid");
  const source = normalizeVaultManifest(manifest.source);
  if (manifest.vaultId !== source.vaultId)
    invalid("invalid_manifest", "backup vault identity is invalid");
  return {
    schemaVersion: 1,
    vaultId: source.vaultId,
    source,
    counts: normalizeCounts(manifest.counts),
    components: normalizeComponents(manifest.components),
  };
}

function normalizeChecksums(value: unknown): BackupChecksumsV1 {
  const checksums = ownDataObject(value, "invalid_checksums");
  exactKeys(checksums, COMPONENTS, "invalid_checksums");
  const result = {} as Record<BackupComponent, string>;
  for (const name of COMPONENTS) {
    const digest = checksums[name];
    if (typeof digest !== "string" || !/^[0-9a-f]{64}$/.test(digest))
      invalid("invalid_checksums", "backup checksums are invalid");
    result[name] = digest;
  }
  return result as BackupChecksumsV1;
}

function sameJson(left: unknown, right: unknown): boolean {
  return (
    canonicalJson(left, "invalid_json") === canonicalJson(right, "invalid_json")
  );
}

function assemble(input: BackupInputV1): BackupBundleV1 {
  const budget: AggregateBudget = { bytes: BACKUP_FILE_HEADER_BYTES };
  const source = normalizeVaultManifest(input.manifest);
  const allRecords = normalizeRecords(input.records, source.vaultId, budget);
  const policies = normalizePolicies(input.policies, budget);
  const tombstones = normalizeTombstones(input.tombstones, budget);
  const deleted = new Set(
    tombstones
      .filter((tombstone) => tombstone.kind === "memory")
      .map((tombstone) => tombstone.targetId),
  );
  const records = allRecords.filter((record) => !deleted.has(record.id));
  const lengths = auditLengths(input.audit);
  const manifest = makeManifest(source, {
    records: records.length,
    policies: policies.length,
    tombstones: tombstones.length,
    receipts: lengths.receipts,
    events: lengths.events,
  });
  chargePhysicalManifest(manifest, budget);
  const audit = normalizeAudit(input.audit, source.indexRevision, budget);
  const { checksums } = componentState({
    manifest,
    records,
    policies,
    tombstones,
    audit,
  });
  return {
    schema: BACKUP_SCHEMA_VERSION,
    manifest,
    records,
    policies,
    tombstones,
    audit,
    checksums,
    encryption: "plaintext",
  };
}

/** Build a fresh, deterministic backup of canonical authority state. */
export function createBackupBundle(input: BackupInputV1): BackupBundleV1 {
  return boundary(() => {
    const root = ownDataObject(input, "invalid_shape");
    exactKeys(
      root,
      ["manifest", "records", "policies", "tombstones", "audit"],
      "invalid_shape",
    );
    return assemble(input);
  });
}

/** Strictly validate, normalize, and checksum an untrusted backup object. */
export function validateBackupBundle(value: unknown): BackupBundleV1 {
  return boundary(() => {
    const root = ownDataObject(value, "invalid_shape");
    exactKeys(
      root,
      [
        "schema",
        "manifest",
        "records",
        "policies",
        "tombstones",
        "audit",
        "checksums",
        "encryption",
      ],
      "invalid_shape",
    );
    if (root.schema !== BACKUP_SCHEMA_VERSION)
      invalid("invalid_schema", "backup schema is unsupported");
    if (root.encryption !== "plaintext")
      invalid("invalid_encryption", "backup encryption marker is invalid");
    const manifest = normalizeBackupManifest(root.manifest);
    const budget: AggregateBudget = { bytes: BACKUP_FILE_HEADER_BYTES };
    chargePhysicalManifest(manifest, budget);
    const records = normalizeRecords(root.records, manifest.vaultId, budget);
    const policies = normalizePolicies(root.policies, budget);
    const tombstones = normalizeTombstones(root.tombstones, budget);
    const deleted = new Set(
      tombstones
        .filter((tombstone) => tombstone.kind === "memory")
        .map((tombstone) => tombstone.targetId),
    );
    if (records.some((record) => deleted.has(record.id)))
      invalid("invalid_records", "backup contains a tombstoned memory record");
    const audit = normalizeAudit(
      root.audit,
      manifest.source.indexRevision,
      budget,
    );
    const expectedManifest = makeManifest(
      manifest.source,
      countsFor(records, policies, tombstones, audit),
    );
    if (!sameJson(manifest, expectedManifest))
      invalid(
        "invalid_manifest",
        "backup manifest does not match its contents",
      );
    const suppliedChecksums = normalizeChecksums(root.checksums);
    const state = componentState({
      manifest: expectedManifest,
      records,
      policies,
      tombstones,
      audit,
    });
    if (!sameJson(suppliedChecksums, state.checksums))
      invalid(
        "invalid_checksums",
        "backup checksum does not match its contents",
      );
    return {
      schema: BACKUP_SCHEMA_VERSION,
      manifest: expectedManifest,
      records,
      policies,
      tombstones,
      audit,
      checksums: state.checksums,
      encryption: "plaintext",
    };
  });
}

function physicalSections(backup: BackupBundleV1): Buffer[] {
  return [
    jsonBytes(
      {
        schema: backup.schema,
        manifest: backup.manifest,
        checksums: backup.checksums,
        encryption: backup.encryption,
      },
      "invalid_manifest",
    ),
    jsonlBytes(backup.records, "invalid_records"),
    jsonlBytes(backup.policies, "invalid_policies"),
    jsonlBytes(backup.tombstones, "invalid_tombstones"),
    jsonlBytes(backup.audit.receipts, "invalid_receipts"),
    jsonlBytes(backup.audit.events, "invalid_events"),
  ];
}

function assertPhysicalSectionLimits(sections: readonly Buffer[]): void {
  const limits = [
    BACKUP_SAFETY.maxManifestBytes,
    BACKUP_SAFETY.maxRecordsBytes,
    BACKUP_SAFETY.maxPoliciesBytes,
    BACKUP_SAFETY.maxTombstonesBytes,
    BACKUP_SAFETY.maxReceiptsBytes,
    BACKUP_SAFETY.maxEventsBytes,
  ] as const;
  if (
    sections.length !== limits.length ||
    sections.some(
      (section, index) =>
        section.byteLength > limits[index]! || section.byteLength > 0xffffffff,
    )
  )
    invalid("file_limit", "backup section exceeds the byte limit");
}

/** Canonical fixed-framing regular-file bytes. This is not an archive. */
export function serializeBackupFile(value: unknown): Uint8Array {
  return boundary(() => {
    const backup = validateBackupBundle(value);
    const sections = physicalSections(backup);
    assertPhysicalSectionLimits(sections);
    const total = sections.reduce(
      (sum, section) => sum + section.byteLength,
      BACKUP_FILE_HEADER_BYTES,
    );
    if (!Number.isSafeInteger(total) || total > BACKUP_SAFETY.maxFileBytes)
      invalid("file_limit", "backup file exceeds the byte limit");
    const header = Buffer.alloc(BACKUP_FILE_HEADER_BYTES);
    header.write(BACKUP_FILE_MAGIC, 0, "ascii");
    header.writeUInt16BE(1, 8);
    header.writeUInt16BE(0, 10);
    header.writeUInt32BE(BACKUP_FILE_HEADER_BYTES, 12);
    for (let index = 0; index < sections.length; index++)
      header.writeUInt32BE(sections[index]!.byteLength, 16 + index * 4);
    const bytes = Buffer.concat([header, ...sections], total);
    if (bytes.byteLength > BACKUP_SAFETY.maxFileBytes)
      invalid("file_limit", "backup file exceeds the byte limit");
    return Uint8Array.from(bytes);
  });
}

function exactInputBytes(value: unknown): Buffer {
  if (
    !Buffer.isBuffer(value) &&
    !(
      value instanceof Uint8Array &&
      Object.getPrototypeOf(value) === Uint8Array.prototype
    )
  )
    invalid("invalid_file", "backup file bytes are invalid");
  const source = value as Uint8Array;
  if (source.byteLength === 0 || source.byteLength > BACKUP_SAFETY.maxFileBytes)
    invalid("file_limit", "backup file exceeds the byte limit");
  return Buffer.from(source);
}

function decodeJson(bytes: Buffer, code: string): unknown {
  if (bytes.byteLength === 0 || bytes.at(-1) !== 0x0a)
    invalid(code, "backup section framing is invalid");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    invalid(code, "backup section contains invalid UTF-8");
  }
  try {
    return JSON.parse(text.slice(0, -1)) as unknown;
  } catch {
    invalid(code, "backup section contains malformed JSON");
  }
}

function decodeJsonl(
  bytes: Buffer,
  code: string,
  maxRows: number,
  maxRowBytes: number,
): unknown[] {
  if (bytes.byteLength === 0) return [];
  if (bytes.at(-1) !== 0x0a) invalid(code, "backup section framing is invalid");
  const rows: unknown[] = [];
  let start = 0;
  for (let index = 0; index < bytes.byteLength; index++) {
    if (bytes[index] !== 0x0a) continue;
    const line = bytes.subarray(start, index);
    if (line.byteLength === 0 || line.byteLength > maxRowBytes)
      invalid(code, "backup section contains an invalid row");
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(line);
    } catch {
      invalid(code, "backup section contains invalid UTF-8");
    }
    try {
      rows.push(JSON.parse(text) as unknown);
    } catch {
      invalid(code, "backup section contains malformed JSON");
    }
    if (rows.length > maxRows)
      invalid(code, "backup section contains too many rows");
    start = index + 1;
  }
  return rows;
}

function framedSections(bytes: Buffer): Buffer[] {
  if (bytes.byteLength < BACKUP_FILE_HEADER_BYTES)
    invalid("invalid_file", "backup file framing is invalid");
  if (
    bytes.subarray(0, 8).toString("ascii") !== BACKUP_FILE_MAGIC ||
    bytes.readUInt16BE(8) !== 1 ||
    bytes.readUInt16BE(10) !== 0 ||
    bytes.readUInt32BE(12) !== BACKUP_FILE_HEADER_BYTES ||
    bytes.subarray(40, 48).some((value) => value !== 0)
  )
    invalid("invalid_file", "backup file framing is invalid");
  const sections: Buffer[] = [];
  let offset = BACKUP_FILE_HEADER_BYTES;
  for (let index = 0; index < COMPONENTS.length; index++) {
    const length = bytes.readUInt32BE(16 + index * 4);
    const end = offset + length;
    if (!Number.isSafeInteger(end) || end > bytes.byteLength)
      invalid("invalid_file", "backup file framing is invalid");
    sections.push(bytes.subarray(offset, end));
    offset = end;
  }
  if (offset !== bytes.byteLength)
    invalid("invalid_file", "backup file framing is invalid");
  assertPhysicalSectionLimits(sections);
  return sections;
}

/** Parse only exact canonical fixed-framing fatal-UTF8 bytes. */
export function parseBackupFile(value: unknown): BackupBundleV1 {
  return boundary(() => {
    const bytes = exactInputBytes(value);
    const sections = framedSections(bytes);
    const physical = ownDataObject(
      decodeJson(sections[0]!, "invalid_manifest"),
      "invalid_manifest",
    );
    exactKeys(
      physical,
      ["schema", "manifest", "checksums", "encryption"],
      "invalid_manifest",
    );
    const backup = validateBackupBundle({
      schema: physical.schema,
      manifest: physical.manifest,
      records: decodeJsonl(
        sections[1]!,
        "invalid_records",
        BACKUP_SAFETY.maxRecords,
        512 * 1024,
      ),
      policies: decodeJsonl(
        sections[2]!,
        "invalid_policies",
        BACKUP_SAFETY.maxPolicies,
        256 * 1024,
      ),
      tombstones: decodeJsonl(
        sections[3]!,
        "invalid_tombstones",
        BACKUP_SAFETY.maxTombstones,
        64 * 1024,
      ),
      audit: {
        receipts: decodeJsonl(
          sections[4]!,
          "invalid_receipts",
          BACKUP_SAFETY.maxReceipts,
          BACKUP_SAFETY.maxAuditRowBytes,
        ),
        events: decodeJsonl(
          sections[5]!,
          "invalid_events",
          BACKUP_SAFETY.maxEvents,
          BACKUP_SAFETY.maxAuditRowBytes,
        ),
      },
      checksums: physical.checksums,
      encryption: physical.encryption,
    });
    const canonical = Buffer.from(serializeBackupFile(backup));
    if (!bytes.equals(canonical))
      invalid("invalid_file", "backup file is not canonical");
    return backup;
  });
}

/** Stable content hash of the complete canonical backup bytes. */
export function backupFileHash(value: unknown): string {
  return sha256(serializeBackupFile(value));
}

// V2 is deliberately a separate pure API until D1c teaches storage and
// isolated restore how to consume it. Keeping the V1 entry points unchanged
// prevents an unreviewed union from changing existing restore behavior.
export const BACKUP_SCHEMA_VERSION_V2 = "memori-backup/2";
const V2_COMPONENTS = [
  "manifest.json",
  "records.jsonl",
  "policies.jsonl",
  "tombstones.jsonl",
  "receipts.jsonl",
  "events.jsonl",
  "handoffs.jsonl",
  "handoff-history.jsonl",
] as const;
type BackupComponentV2 = (typeof V2_COMPONENTS)[number];
const MAX_HANDOFF_ROWS = 1024;
const MAX_HANDOFF_COMPONENT_BYTES = 8 * 1024 * 1024 + MAX_HANDOFF_ROWS;

export interface BackupCountsV2 extends BackupCountsV1 {
  handoffs: number;
  handoffHistory: number;
}

export interface BackupManifestV2 {
  schemaVersion: 2;
  vaultId: string;
  source: VaultManifest;
  counts: BackupCountsV2;
  components: BackupComponentV2[];
}

export type BackupChecksumsV2 = Record<BackupComponentV2, string>;

export interface BackupBundleV2 {
  schema: typeof BACKUP_SCHEMA_VERSION_V2;
  manifest: BackupManifestV2;
  records: MemoryRecordV1[];
  policies: AssistantPolicyV1[];
  tombstones: Tombstone[];
  audit: BackupAuditV1;
  handoffs: HandoffCapsuleV1[];
  handoffHistory: HandoffCapsuleV1[];
  checksums: BackupChecksumsV2;
  encryption: "plaintext";
}

export interface BackupInputV2 extends BackupInputV1 {
  handoffs: readonly HandoffCapsuleV1[];
  handoffHistory: readonly HandoffCapsuleV1[];
}

function normalizeHandoffs(
  value: unknown,
  code: string,
  budget: AggregateBudget,
): HandoffCapsuleV1[] {
  const source = ownDenseArray(value, code, MAX_HANDOFF_ROWS);
  const component = componentBudget(
    MAX_HANDOFF_COMPONENT_BYTES,
    MAX_HANDOFF_CAPSULE_BYTES,
  );
  const result: HandoffCapsuleV1[] = [];
  for (const candidate of source) {
    assertCanonicalRowBound(candidate, code, MAX_HANDOFF_CAPSULE_BYTES);
    let capsule: HandoffCapsuleV1;
    try {
      capsule = validateHandoffCapsule(candidate);
    } catch {
      invalid(code, "handoff capsule is invalid");
    }
    chargeCanonicalRow(capsule, code, budget, component);
    result.push(canonicalClone(capsule, code) as HandoffCapsuleV1);
  }
  return result;
}

function compareHandoff(
  left: HandoffCapsuleV1,
  right: HandoffCapsuleV1,
): number {
  return ordinal(left.id, right.id) || left.version - right.version;
}

function validateHandoffTopology(
  currentValue: unknown,
  historyValue: unknown,
  tombstones: readonly Tombstone[],
  budget: AggregateBudget,
): { handoffs: HandoffCapsuleV1[]; handoffHistory: HandoffCapsuleV1[] } {
  const handoffs = normalizeHandoffs(
    currentValue,
    "invalid_handoffs",
    budget,
  ).sort((left, right) => ordinal(left.id, right.id));
  const handoffHistory = normalizeHandoffs(
    historyValue,
    "invalid_handoff_history",
    budget,
  ).sort(compareHandoff);
  const deleted = new Set(
    tombstones
      .filter((tombstone) => tombstone.kind === "handoff")
      .map((tombstone) => tombstone.targetId),
  );
  const current = new Map<string, HandoffCapsuleV1>();
  for (const capsule of handoffs) {
    if (current.has(capsule.id) || deleted.has(capsule.id))
      invalid("invalid_handoffs", "handoff identity is invalid");
    current.set(capsule.id, capsule);
  }
  let previous: HandoffCapsuleV1 | undefined;
  let expected: number | undefined;
  for (const capsule of handoffHistory) {
    const present = current.get(capsule.id);
    if (present === undefined || deleted.has(capsule.id))
      invalid("invalid_handoff_history", "handoff history identity is invalid");
    if (
      previous !== undefined &&
      previous.id === capsule.id &&
      previous.version === capsule.version
    )
      invalid("invalid_handoff_history", "handoff history is duplicated");
    if (previous === undefined || previous.id !== capsule.id)
      expected = capsule.version;
    if (
      expected === undefined ||
      capsule.version !== expected ||
      capsule.version >= present.version
    )
      invalid("invalid_handoff_history", "handoff history is not contiguous");
    expected += 1;
    previous = capsule;
  }
  for (const capsule of handoffs) {
    const rows = handoffHistory.filter((row) => row.id === capsule.id);
    if (rows.length > 0 && rows.at(-1)!.version !== capsule.version - 1)
      invalid("invalid_handoff_history", "handoff history is not contiguous");
  }
  return { handoffs, handoffHistory };
}

function v2Manifest(
  source: VaultManifest,
  counts: BackupCountsV2,
): BackupManifestV2 {
  return {
    schemaVersion: 2,
    vaultId: source.vaultId,
    source,
    counts,
    components: [...V2_COMPONENTS],
  };
}

function v2Checksums(
  input: Omit<BackupBundleV2, "checksums">,
): BackupChecksumsV2 {
  const manifest = jsonBytes(
    {
      schema: BACKUP_SCHEMA_VERSION_V2,
      manifest: input.manifest,
      encryption: "plaintext",
    },
    "invalid_manifest",
  );
  const sections: Record<
    Exclude<BackupComponentV2, "manifest.json">,
    Buffer
  > = {
    "records.jsonl": jsonlBytes(input.records, "invalid_records"),
    "policies.jsonl": jsonlBytes(input.policies, "invalid_policies"),
    "tombstones.jsonl": jsonlBytes(input.tombstones, "invalid_tombstones"),
    "receipts.jsonl": jsonlBytes(input.audit.receipts, "invalid_receipts"),
    "events.jsonl": jsonlBytes(input.audit.events, "invalid_events"),
    "handoffs.jsonl": jsonlBytes(input.handoffs, "invalid_handoffs"),
    "handoff-history.jsonl": jsonlBytes(
      input.handoffHistory,
      "invalid_handoff_history",
    ),
  };
  return Object.fromEntries(
    V2_COMPONENTS.map((name) => [
      name,
      sha256(name === "manifest.json" ? manifest : sections[name]),
    ]),
  ) as BackupChecksumsV2;
}

function v2Bundle(input: BackupInputV2): BackupBundleV2 {
  const budget: AggregateBudget = { bytes: BACKUP_FILE_HEADER_BYTES };
  const source = normalizeVaultManifest(input.manifest);
  const records = normalizeRecords(input.records, source.vaultId, budget);
  const policies = normalizePolicies(input.policies, budget);
  const tombstones = normalizeTombstones(input.tombstones, budget);
  const activeRecords = records.filter(
    (record) =>
      !tombstones.some((t) => t.kind === "memory" && t.targetId === record.id),
  );
  const audit = normalizeAudit(input.audit, source.indexRevision, budget);
  const topology = validateHandoffTopology(
    input.handoffs,
    input.handoffHistory,
    tombstones,
    budget,
  );
  const manifest = v2Manifest(source, {
    ...countsFor(activeRecords, policies, tombstones, audit),
    handoffs: topology.handoffs.length,
    handoffHistory: topology.handoffHistory.length,
  });
  const base: Omit<BackupBundleV2, "checksums"> = {
    schema: BACKUP_SCHEMA_VERSION_V2,
    manifest,
    records: activeRecords,
    policies,
    tombstones,
    audit,
    handoffs: topology.handoffs,
    handoffHistory: topology.handoffHistory,
    encryption: "plaintext" as const,
  };
  const checksums = v2Checksums(base);
  return { ...base, checksums };
}

/** Build a canonical pure V2 bundle. Storage/restore integration is D1c. */
export function createBackupBundleV2(input: BackupInputV2): BackupBundleV2 {
  return boundary(() => {
    const root = ownDataObject(input, "invalid_shape");
    exactKeys(
      root,
      [
        "manifest",
        "records",
        "policies",
        "tombstones",
        "audit",
        "handoffs",
        "handoffHistory",
      ],
      "invalid_shape",
    );
    return v2Bundle(input);
  });
}

function normalizeV2Manifest(value: unknown): BackupManifestV2 {
  const manifest = ownDataObject(value, "invalid_manifest");
  exactKeys(
    manifest,
    ["schemaVersion", "vaultId", "source", "counts", "components"],
    "invalid_manifest",
  );
  if (manifest.schemaVersion !== 2)
    invalid("invalid_manifest", "backup manifest version is invalid");
  const source = normalizeVaultManifest(manifest.source);
  if (manifest.vaultId !== source.vaultId)
    invalid("invalid_manifest", "backup vault identity is invalid");
  const counts = ownDataObject(manifest.counts, "invalid_manifest");
  exactKeys(
    counts,
    [
      "records",
      "policies",
      "tombstones",
      "receipts",
      "events",
      "handoffs",
      "handoffHistory",
    ],
    "invalid_manifest",
  );
  const result = {} as Record<keyof BackupCountsV2, number>;
  for (const key of Object.keys(counts) as Array<keyof BackupCountsV2>) {
    const count = counts[key];
    const maximum =
      key === "handoffs" || key === "handoffHistory"
        ? MAX_HANDOFF_ROWS
        : 10_000;
    if (
      !Number.isSafeInteger(count) ||
      typeof count !== "number" ||
      count < 0 ||
      count > maximum
    )
      invalid("invalid_manifest", "backup counts are invalid");
    result[key] = count;
  }
  if (
    !Array.isArray(manifest.components) ||
    manifest.components.length !== V2_COMPONENTS.length ||
    manifest.components.some((entry, index) => entry !== V2_COMPONENTS[index])
  )
    invalid("invalid_manifest", "backup component order is invalid");
  return {
    schemaVersion: 2,
    vaultId: source.vaultId,
    source,
    counts: result as BackupCountsV2,
    components: [...V2_COMPONENTS],
  };
}

/** Strictly validate and normalize an untrusted V2 backup object. */
export function validateBackupBundleV2(value: unknown): BackupBundleV2 {
  return boundary(() => {
    const root = ownDataObject(value, "invalid_shape");
    exactKeys(
      root,
      [
        "schema",
        "manifest",
        "records",
        "policies",
        "tombstones",
        "audit",
        "handoffs",
        "handoffHistory",
        "checksums",
        "encryption",
      ],
      "invalid_shape",
    );
    if (
      root.schema !== BACKUP_SCHEMA_VERSION_V2 ||
      root.encryption !== "plaintext"
    )
      invalid("invalid_schema", "backup schema is unsupported");
    const manifest = normalizeV2Manifest(root.manifest);
    const bundle = v2Bundle({
      manifest: manifest.source,
      records: root.records as MemoryRecordV1[],
      policies: root.policies as AssistantPolicyV1[],
      tombstones: root.tombstones as Tombstone[],
      audit: root.audit as BackupInputV1["audit"],
      handoffs: root.handoffs as HandoffCapsuleV1[],
      handoffHistory: root.handoffHistory as HandoffCapsuleV1[],
    });
    if (!sameJson(manifest, bundle.manifest))
      invalid(
        "invalid_manifest",
        "backup manifest does not match its contents",
      );
    const supplied = ownDataObject(root.checksums, "invalid_checksums");
    exactKeys(supplied, V2_COMPONENTS, "invalid_checksums");
    if (!sameJson(supplied, bundle.checksums))
      invalid(
        "invalid_checksums",
        "backup checksum does not match its contents",
      );
    return bundle;
  });
}

function v2Sections(backup: BackupBundleV2): Buffer[] {
  const physical = jsonBytes(
    {
      schema: backup.schema,
      manifest: backup.manifest,
      checksums: backup.checksums,
      encryption: backup.encryption,
    },
    "invalid_manifest",
  );
  return [
    physical,
    jsonlBytes(backup.records, "invalid_records"),
    jsonlBytes(backup.policies, "invalid_policies"),
    jsonlBytes(backup.tombstones, "invalid_tombstones"),
    jsonlBytes(backup.audit.receipts, "invalid_receipts"),
    jsonlBytes(backup.audit.events, "invalid_events"),
    jsonlBytes(backup.handoffs, "invalid_handoffs"),
    jsonlBytes(backup.handoffHistory, "invalid_handoff_history"),
  ];
}

const V2_SECTION_LIMITS = [
  BACKUP_SAFETY.maxManifestBytes,
  BACKUP_SAFETY.maxRecordsBytes,
  BACKUP_SAFETY.maxPoliciesBytes,
  BACKUP_SAFETY.maxTombstonesBytes,
  BACKUP_SAFETY.maxReceiptsBytes,
  BACKUP_SAFETY.maxEventsBytes,
  MAX_HANDOFF_COMPONENT_BYTES,
  MAX_HANDOFF_COMPONENT_BYTES,
] as const;

/**
 * Validate every declared V2 length before creating section views or decoding
 * any JSON.  The header is attacker controlled, so a later canonicalization
 * check is not an adequate resource bound.
 */
function framedV2Sections(bytes: Buffer): Buffer[] {
  const lengths: number[] = [];
  let total = BACKUP_FILE_HEADER_BYTES;
  for (let index = 0; index < V2_COMPONENTS.length; index++) {
    const length = bytes.readUInt32BE(16 + index * 4);
    if (length > V2_SECTION_LIMITS[index]!)
      invalid("file_limit", "backup section exceeds the byte limit");
    total += length;
    if (!Number.isSafeInteger(total) || total > BACKUP_SAFETY.maxFileBytes)
      invalid("file_limit", "backup file exceeds the byte limit");
    lengths.push(length);
  }
  if (total !== bytes.byteLength)
    invalid("invalid_file", "backup file framing is invalid");
  const sections: Buffer[] = [];
  let offset = BACKUP_FILE_HEADER_BYTES;
  for (const length of lengths) {
    const end = offset + length;
    // This remains a defense-in-depth check against arithmetic regressions.
    if (!Number.isSafeInteger(end) || end > bytes.byteLength)
      invalid("invalid_file", "backup file framing is invalid");
    sections.push(bytes.subarray(offset, end));
    offset = end;
  }
  return sections;
}

/** Canonical V2 fixed-framing bytes with exactly eight bounded sections. */
export function serializeBackupFileV2(value: unknown): Uint8Array {
  return boundary(() => {
    const backup = validateBackupBundleV2(value);
    const sections = v2Sections(backup);
    if (
      sections.some(
        (section, index) =>
          section.byteLength > V2_SECTION_LIMITS[index]! ||
          section.byteLength > 0xffffffff,
      )
    )
      invalid("file_limit", "backup section exceeds the byte limit");
    const total = sections.reduce(
      (sum, section) => sum + section.byteLength,
      BACKUP_FILE_HEADER_BYTES,
    );
    if (!Number.isSafeInteger(total) || total > BACKUP_SAFETY.maxFileBytes)
      invalid("file_limit", "backup file exceeds the byte limit");
    const header = Buffer.alloc(BACKUP_FILE_HEADER_BYTES);
    header.write(BACKUP_FILE_MAGIC, 0, "ascii");
    header.writeUInt16BE(2, 8);
    header.writeUInt16BE(0, 10);
    header.writeUInt32BE(BACKUP_FILE_HEADER_BYTES, 12);
    for (let index = 0; index < sections.length; index++)
      header.writeUInt32BE(sections[index]!.byteLength, 16 + index * 4);
    return Uint8Array.from(Buffer.concat([header, ...sections], total));
  });
}

/** Parse only exact canonical V2 framing; V1 callers retain parseBackupFile. */
export function parseBackupFileV2(value: unknown): BackupBundleV2 {
  return boundary(() => {
    const bytes = exactInputBytes(value);
    if (
      bytes.byteLength < BACKUP_FILE_HEADER_BYTES ||
      bytes.subarray(0, 8).toString("ascii") !== BACKUP_FILE_MAGIC ||
      bytes.readUInt16BE(8) !== 2 ||
      bytes.readUInt16BE(10) !== 0 ||
      bytes.readUInt32BE(12) !== BACKUP_FILE_HEADER_BYTES
    )
      invalid("invalid_file", "backup file framing is invalid");
    const sections = framedV2Sections(bytes);
    const physical = ownDataObject(
      decodeJson(sections[0]!, "invalid_manifest"),
      "invalid_manifest",
    );
    exactKeys(
      physical,
      ["schema", "manifest", "checksums", "encryption"],
      "invalid_manifest",
    );
    const backup = validateBackupBundleV2({
      schema: physical.schema,
      manifest: physical.manifest,
      checksums: physical.checksums,
      encryption: physical.encryption,
      records: decodeJsonl(
        sections[1]!,
        "invalid_records",
        BACKUP_SAFETY.maxRecords,
        512 * 1024,
      ),
      policies: decodeJsonl(
        sections[2]!,
        "invalid_policies",
        BACKUP_SAFETY.maxPolicies,
        256 * 1024,
      ),
      tombstones: decodeJsonl(
        sections[3]!,
        "invalid_tombstones",
        BACKUP_SAFETY.maxTombstones,
        64 * 1024,
      ),
      audit: {
        receipts: decodeJsonl(
          sections[4]!,
          "invalid_receipts",
          BACKUP_SAFETY.maxReceipts,
          BACKUP_SAFETY.maxAuditRowBytes,
        ),
        events: decodeJsonl(
          sections[5]!,
          "invalid_events",
          BACKUP_SAFETY.maxEvents,
          BACKUP_SAFETY.maxAuditRowBytes,
        ),
      },
      handoffs: decodeJsonl(
        sections[6]!,
        "invalid_handoffs",
        MAX_HANDOFF_ROWS,
        MAX_HANDOFF_CAPSULE_BYTES,
      ),
      handoffHistory: decodeJsonl(
        sections[7]!,
        "invalid_handoff_history",
        MAX_HANDOFF_ROWS,
        MAX_HANDOFF_CAPSULE_BYTES,
      ),
    });
    if (!bytes.equals(Buffer.from(serializeBackupFileV2(backup))))
      invalid("invalid_file", "backup file is not canonical");
    return backup;
  });
}

/** A canonical archive accepted by storage and isolated restore. */
export type BackupBundle = BackupBundleV1 | BackupBundleV2;

/**
 * Dispatch on the bounded fixed header before parsing.  This intentionally
 * never tries V1 after seeing a V2 header: accepting that fallback would
 * discard the two Handoff sections during publication or recovery.
 */
export function parseBackupFileAny(value: unknown): BackupBundle {
  return boundary(() => {
    const bytes = exactInputBytes(value);
    if (
      bytes.byteLength < BACKUP_FILE_HEADER_BYTES ||
      bytes.subarray(0, 8).toString("ascii") !== BACKUP_FILE_MAGIC
    )
      invalid("invalid_file", "backup file framing is invalid");
    const version = bytes.readUInt16BE(8);
    if (version === 1) return parseBackupFile(bytes);
    if (version === 2) return parseBackupFileV2(bytes);
    invalid("invalid_file", "backup file version is unsupported");
  });
}

/** Canonically serialize either supported archive version without downgrade. */
export function serializeBackupFileAny(value: unknown): Uint8Array {
  return boundary(() => {
    const root = ownDataObject(value, "invalid_shape");
    if (root.schema === BACKUP_SCHEMA_VERSION) return serializeBackupFile(root);
    if (root.schema === BACKUP_SCHEMA_VERSION_V2)
      return serializeBackupFileV2(root);
    invalid("invalid_schema", "backup schema is unsupported");
  });
}

/** Strictly validate either supported archive object without coercing V2 to V1. */
export function validateBackupBundleAny(value: unknown): BackupBundle {
  return boundary(() => {
    const root = ownDataObject(value, "invalid_shape");
    if (root.schema === BACKUP_SCHEMA_VERSION)
      return validateBackupBundle(root);
    if (root.schema === BACKUP_SCHEMA_VERSION_V2)
      return validateBackupBundleV2(root);
    invalid("invalid_schema", "backup schema is unsupported");
  });
}
