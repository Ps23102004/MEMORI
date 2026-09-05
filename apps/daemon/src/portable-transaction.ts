import * as fs from "node:fs";
import * as path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { TextDecoder } from "node:util";
import {
  exportBundle,
  MEM_FILE_SAFETY,
  parseMemFileBytes,
  readMemFile,
  SAFETY,
  serializeMemFile,
  writeMemFileExclusive,
  type MemBundle,
} from "@memori/portable-memory";
import {
  MAX_MEMORY_RECORD_BYTES,
  portableImportOperationIdentity,
  assertSensitivityNotLowered,
  validateMemoryRecord,
  validateVaultManifest,
  verifyMemoryRecordHash,
  type MemoryRecordV1,
  type PortableActionSummary,
  type PortableExportResult as WirePortableExportResult,
  type PortableImportResult as WirePortableImportResult,
  type PortableOutcomeStatus as WirePortableOutcomeStatus,
  type PortablePlanSummary,
  type PortableRecoveryResult as WirePortableRecoveryResult,
  type VaultManifest,
} from "@memori/schema";
import {
  MAX_AUDIT_LOG_ENTRIES,
  MAX_AUDIT_LOG_FILE_BYTES,
  MAX_TOMBSTONE_LOG_LINE_BYTES,
  validateTombstone,
  type Tombstone,
} from "@memori/audit";
import {
  renderCanonicalRecordMarkdown,
  validatePreparedIsolatedRestore,
  vaultPaths,
} from "@memori/vault";

export const PORTABLE_PLAN_SCHEMA = "memori-portable-plan/1" as const;
export const MAX_PORTABLE_PLAN_ACTIONS = 512;
export const MAX_PORTABLE_CONFLICT_SAMPLES = 16;
export const MAX_PORTABLE_PLAN_CACHE_BYTES = 2 * 1024 * 1024;
export const MAX_PUBLIC_PORTABLE_SUMMARY_BYTES = 512 * 1024;
export const PORTABLE_IMPORT_JOURNAL_SCHEMA =
  "memori-portable-import-journal/1" as const;
export const PORTABLE_IMPORT_PRIOR_SCHEMA =
  "memori-portable-import-prior/1" as const;
export const MAX_PORTABLE_IMPORT_INTENT_BYTES = 256 * 1024;
export const MAX_PORTABLE_IMPORT_JOURNAL_BYTES = 8 * 1024 * 1024;
export const MAX_PORTABLE_IMPORT_JOURNAL_ROWS = 128;
export const MAX_PORTABLE_RECENT_OUTCOMES = 32;
const MAX_RECORDS = 10_000;
const MAX_MANIFEST_BYTES = 64 * 1024;
const TRANSACTION_DIRECTORY = ".transactions";
const JOURNAL_FILE = "journal.jsonl";
const EXPORT_OUTCOME_FILE = ".portable-export-outcomes.jsonl";
const EXPORT_OUTCOME_SCHEMA = "memori-portable-export-outcome/1" as const;
const BACKUP_RESTORE_PLAN_REGISTRY = "backup-restore-plans";
const MAX_BACKUP_RESTORE_PLANS = 32;
const MAX_BACKUP_RESTORE_PLAN_BYTES = 8 * 1024;
const MAX_PORTABLE_EXPORT_OUTCOME_BYTES = 64 * 1024;
const INCOMING_STAGE_FILE = "incoming.mem";
const PRIOR_STAGE_FILE = "prior.json";
const TRANSACTION_DIRECTORY_MODE = 0o700;
const TRANSACTION_FILE_MODE = 0o600;
const POSIX_MODES = process.platform !== "win32";

export type PortableOperation = "export" | "import";

export interface PortableAction {
  kind: "add" | "update" | "delete" | "tombstone_add";
  id: string;
  targetId?: string;
  preHash?: string;
  postHash?: string;
  preVersion?: number;
  postVersion?: number;
}

export interface PortablePlan {
  schema: typeof PORTABLE_PLAN_SCHEMA;
  operation: PortableOperation;
  vaultId: string;
  preparedAt: string;
  locationHash: string;
  sourceHash: string;
  destinationHash: string;
  actionDigest: string;
  outputHash: string;
  counts: {
    records: number;
    tombstones: number;
    actions: number;
    conflicts: number;
  };
  actions: PortableAction[];
  conflicts: string[];
  committable: boolean;
  secretReviewRequired: true;
  planHash: string;
  review: { bundle: MemBundle };
}

export interface PortableApproval {
  planHash: string;
  sourceHash: string;
  destinationHash: string;
  secretReviewApproved: true;
}

export interface PreparedPortablePlan {
  plan: PortablePlan;
  directory: string;
  filename: string;
  bundle: MemBundle;
}

export type PortablePlanAuthority = Omit<PortablePlan, "review">;

export interface IssuedPortablePlan {
  authority: PortablePlanAuthority;
  exportExt?: Record<string, unknown>;
  logicalBytes: number;
}

export type PortableExportResult = WirePortableExportResult;
export type PortableImportResult = WirePortableImportResult;
export type PortableRecoveryResult = WirePortableRecoveryResult;
export type PortableOutcomeStatus = WirePortableOutcomeStatus;

export type PortableOperationSnapshotExport = Readonly<{
  kind: "portable_export";
  id: string;
  state: "recorded_attempt";
  planHash: string;
  outputHash: string;
  preparedAt: string;
}>;

export type PortableOperationSnapshotImport =
  | Readonly<{
      kind: "portable_import";
      id: string;
      transactionId: string;
      planHash: string;
      state: "pending";
      preparedAt: string;
      admittedAt: string;
    }>
  | Readonly<{
      kind: "portable_import";
      id: string;
      transactionId: string;
      planHash: string;
      state: "committed" | "cleanup_pending";
      preparedAt: string;
      admittedAt: string;
      committedAt: string;
    }>
  | Readonly<{
      kind: "portable_import";
      id: string;
      transactionId: string;
      planHash: string;
      state: "compacted_outcome";
    }>;

export interface PortableOperationSnapshotV1 {
  schema: "memori-portable-operation-snapshot/1";
  historicalComplete: false;
  coverage: {
    exports: "recent_recorded_attempts";
    exportLimit: 32;
    imports: "current_journal_plus_recent_checkpoint";
    importRecentLimit: 32;
    importPendingLimit: 1;
  };
  exports: PortableOperationSnapshotExport[];
  imports: PortableOperationSnapshotImport[];
}

interface PortableImportPriorStage {
  schema: typeof PORTABLE_IMPORT_PRIOR_SCHEMA;
  vaultId: string;
  records: Array<{
    record: MemoryRecordV1;
    canonicalBase64: string;
    canonicalHash: string;
  }>;
  inventory: Array<{
    id: string;
    version: number;
    contentHash: string;
    status: MemoryRecordV1["status"];
    sensitivity: MemoryRecordV1["sensitivity"];
  }>;
  tombstones: Tombstone[];
}

interface PortableImportIntent {
  schema: typeof PORTABLE_IMPORT_JOURNAL_SCHEMA;
  type: "intent";
  transactionId: string;
  admittedAt: string;
  preparedAt: string;
  locationHash: string;
  planHash: string;
  sourceHash: string;
  destinationHash: string;
  outputHash: string;
  actionDigest: string;
  counts: PortablePlan["counts"];
  conflicts: string[];
  committable: boolean;
  secretReviewRequired: true;
  incomingStageHash: string;
  priorStageHash: string;
  manifestPreFileHash: string;
  manifestPostFileHash: string;
  projectionPreHash: string;
  projectionPostHash: string;
  actions: PortableAction[];
  preManifest: VaultManifest;
  postManifest: VaultManifest;
}

interface PortableImportCommit {
  schema: typeof PORTABLE_IMPORT_JOURNAL_SCHEMA;
  type: "commit";
  transactionId: string;
  intentHash: string;
  committedAt: string;
}

interface PortableImportCheckpoint {
  schema: typeof PORTABLE_IMPORT_JOURNAL_SCHEMA;
  type: "checkpoint";
  transactionId: string;
  intentHash: string;
  priorJournalHash: string;
  planHash: string;
  sourceHash: string;
  destinationHash: string;
  outputHash: string;
  actionDigest: string;
  actionCount: number;
  committedAt: string;
  recentOutcomes?: PortableImportOutcomeBinding[];
}

interface PortableImportOutcomeBinding {
  transactionId: string;
  planHash: string;
}

interface PortableExportOutcomeBinding {
  schema: typeof EXPORT_OUTCOME_SCHEMA;
  planHash: string;
  outputHash: string;
  locationHash: string;
  filenameHash: string;
  preparedAt: string;
}

type PortableImportJournalRow =
  PortableImportIntent | PortableImportCommit | PortableImportCheckpoint;

interface ParsedImportJournal {
  rows: PortableImportJournalRow[];
  pending?: PortableImportIntent;
  completedTransactionIds: Set<string>;
}

export class PortableTransactionError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(`portable_transaction[${code}]: ${message}`);
    this.name = "PortableTransactionError";
    this.code = code;
  }
}

interface StrictRecord {
  record: MemoryRecordV1;
  rawHash: string;
  rawByteLength: number;
}

export interface StrictPortableVaultState {
  manifest: VaultManifest;
  records: StrictRecord[];
  tombstones: Tombstone[];
  authoritativeTombstones: Tombstone[];
  tombstoneLogBytes: number;
  destinationHash: string;
}

interface ExternalLocation {
  locationHash: string;
  realDirectory: string;
  device: string;
  inode: string;
}

interface RawBudget {
  bytes: number;
}

interface OpenDirectory {
  descriptor: number;
  stats: fs.Stats;
}

interface BoundDirectory {
  parentPath: string;
  path: string;
  parent: OpenDirectory;
  opened: OpenDirectory;
}

interface ImportDerivation {
  actions: PortableAction[];
  actionCount: number;
  conflicts: string[];
  conflictCount: number;
  outputRecords: MemoryRecordV1[];
  outputTombstones: Tombstone[];
}

function fail(code: string, message: string): never {
  throw new PortableTransactionError(code, message);
}

function exactOwnData(
  value: unknown,
  required: readonly string[],
  optional: readonly string[],
  code: string,
  message: string,
): Map<string, unknown> {
  try {
    if (
      value === null ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      Object.getPrototypeOf(value) !== Object.prototype
    )
      fail(code, message);
    const allowed = new Set([...required, ...optional]);
    const fields = new Map<string, unknown>();
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== "string" || !allowed.has(key)) fail(code, message);
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (
        descriptor === undefined ||
        !descriptor.enumerable ||
        !("value" in descriptor)
      )
        fail(code, message);
      fields.set(key, descriptor.value);
    }
    if (required.some((key) => !fields.has(key))) fail(code, message);
    return fields;
  } catch (error) {
    if (error instanceof PortableTransactionError) throw error;
    fail(code, message);
  }
}

function requireString(
  fields: Map<string, unknown>,
  key: string,
  code: string,
  message: string,
): string {
  const value = fields.get(key);
  if (typeof value !== "string") fail(code, message);
  return value;
}

export function validatePortableFileInput(value: unknown): {
  directory: string;
  filename: string;
} {
  const fields = exactOwnData(
    value,
    ["directory", "filename"],
    [],
    "invalid_input",
    "portable request is invalid",
  );
  return {
    directory: requireString(
      fields,
      "directory",
      "invalid_input",
      "portable request is invalid",
    ),
    filename: requireString(
      fields,
      "filename",
      "invalid_input",
      "portable request is invalid",
    ),
  };
}

export function validatePortableExportInput(value: unknown): {
  directory: string;
  filename: string;
  ext?: Record<string, unknown>;
} {
  const fields = exactOwnData(
    value,
    ["directory", "filename"],
    ["ext"],
    "invalid_input",
    "portable request is invalid",
  );
  const result: {
    directory: string;
    filename: string;
    ext?: Record<string, unknown>;
  } = {
    directory: requireString(
      fields,
      "directory",
      "invalid_input",
      "portable request is invalid",
    ),
    filename: requireString(
      fields,
      "filename",
      "invalid_input",
      "portable request is invalid",
    ),
  };
  if (fields.has("ext")) {
    const ext = fields.get("ext");
    if (ext === null || typeof ext !== "object" || Array.isArray(ext))
      fail("invalid_input", "portable request is invalid");
    result.ext = ext as Record<string, unknown>;
  }
  return result;
}

export function validatePortableCommitInput(
  value: unknown,
): PortableApproval & {
  directory: string;
  filename: string;
} {
  const fields = exactOwnData(
    value,
    [
      "directory",
      "filename",
      "planHash",
      "sourceHash",
      "destinationHash",
      "secretReviewApproved",
    ],
    [],
    "invalid_input",
    "portable request is invalid",
  );
  if (fields.get("secretReviewApproved") !== true)
    fail("approval_required", "portable review approval is required");
  return {
    directory: requireString(
      fields,
      "directory",
      "invalid_input",
      "portable request is invalid",
    ),
    filename: requireString(
      fields,
      "filename",
      "invalid_input",
      "portable request is invalid",
    ),
    planHash: requireString(
      fields,
      "planHash",
      "invalid_input",
      "portable request is invalid",
    ),
    sourceHash: requireString(
      fields,
      "sourceHash",
      "invalid_input",
      "portable request is invalid",
    ),
    destinationHash: requireString(
      fields,
      "destinationHash",
      "invalid_input",
      "portable request is invalid",
    ),
    secretReviewApproved: true,
  };
}

function ordinal(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function hash(value: string | Buffer | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "string" || typeof value === "boolean")
    return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value))
      fail("invalid_state", "portable state is invalid");
    return JSON.stringify(value);
  }
  if (Array.isArray(value))
    return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  if (typeof value !== "object")
    fail("invalid_state", "portable state is invalid");
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object)
    .filter((key) => object[key] !== undefined)
    .sort(ordinal)
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(object[key])}`)
    .join(",")}}`;
}

function dataHash(value: unknown): string {
  return hash(canonicalJson(value));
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

function validatePortableFilename(value: unknown): string {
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
    fail("invalid_location", "portable location is invalid");
  const stem = value.slice(0, -4);
  const deviceStem = stem.split(".")[0]?.toLowerCase() ?? "";
  if (
    stem.length === 0 ||
    /[. ]$/.test(stem) ||
    ["con", "prn", "aux", "nul", "clock$"].includes(deviceStem) ||
    /^(?:com|lpt)[1-9]$/.test(deviceStem)
  )
    fail("invalid_location", "portable location is invalid");
  return value;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Reflect.ownKeys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (descriptor !== undefined && "value" in descriptor)
        deepFreeze(descriptor.value);
    }
  }
  return value;
}

export function immutablePortablePlan(plan: PortablePlan): PortablePlan {
  return deepFreeze(clone(plan));
}

function publicPortableAction(action: PortableAction): PortableActionSummary {
  if (
    action.kind === "add" &&
    action.postHash !== undefined &&
    action.postVersion !== undefined
  )
    return {
      kind: "add",
      id: action.id,
      postHash: action.postHash,
      postVersion: action.postVersion,
    };
  if (
    action.kind === "update" &&
    action.preHash !== undefined &&
    action.postHash !== undefined &&
    action.preVersion !== undefined &&
    action.postVersion !== undefined
  )
    return {
      kind: "update",
      id: action.id,
      preHash: action.preHash,
      postHash: action.postHash,
      preVersion: action.preVersion,
      postVersion: action.postVersion,
    };
  if (
    action.kind === "delete" &&
    action.preHash !== undefined &&
    action.preVersion !== undefined
  )
    return {
      kind: "delete",
      id: action.id,
      preHash: action.preHash,
      preVersion: action.preVersion,
    };
  if (
    action.kind === "tombstone_add" &&
    action.targetId !== undefined &&
    action.postHash !== undefined
  )
    return {
      kind: "tombstone_add",
      id: action.id,
      targetId: action.targetId,
      postHash: action.postHash,
    };
  fail("invalid_state", "portable plan is invalid");
}

/** Project one daemon-only plan into the bounded, content-free public wire DTO. */
export function toPortablePlanSummary(plan: PortablePlan): PortablePlanSummary {
  const summary: PortablePlanSummary = {
    schema: plan.schema,
    operation: plan.operation,
    vaultId: plan.vaultId,
    preparedAt: plan.preparedAt,
    sourceHash: plan.sourceHash,
    destinationHash: plan.destinationHash,
    actionDigest: plan.actionDigest,
    outputHash: plan.outputHash,
    counts: clone(plan.counts),
    actions: plan.actions.map(publicPortableAction),
    conflicts: clone(plan.conflicts.slice(0, MAX_PORTABLE_CONFLICT_SAMPLES)),
    committable: plan.committable,
    secretReviewRequired: true,
    planHash: plan.planHash,
    reviewContentIncluded: false,
  };
  let serialized: string;
  try {
    serialized = JSON.stringify(summary);
  } catch {
    fail("invalid_state", "portable plan is invalid");
  }
  if (Buffer.byteLength(serialized, "utf8") > MAX_PUBLIC_PORTABLE_SUMMARY_BYTES)
    fail("plan_too_large", "portable plan is too large");
  return deepFreeze(clone(summary));
}

function errorCode(error: unknown): string | undefined {
  return error !== null &&
    typeof error === "object" &&
    "code" in error &&
    typeof error.code === "string"
    ? error.code
    : undefined;
}

function noFollow(): number {
  const flag = fs.constants.O_NOFOLLOW;
  if (typeof flag !== "number" || flag === 0)
    fail("unsupported_platform", "secure portable reads are unavailable");
  return flag;
}

function directoryFlag(): number {
  const flag = fs.constants.O_DIRECTORY;
  if (typeof flag !== "number" || flag === 0)
    fail("unsupported_platform", "secure portable reads are unavailable");
  return flag;
}

function chargeRaw(budget: RawBudget, byteLength: number): void {
  if (
    !Number.isSafeInteger(byteLength) ||
    byteLength < 0 ||
    budget.bytes > SAFETY.maxAggregateBytes - byteLength
  )
    fail("vault_too_large", "portable vault state is too large");
  budget.bytes += byteLength;
}

function sameDirectory(left: fs.Stats, right: fs.Stats): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

function sameInode(left: fs.Stats, right: fs.Stats): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

function sameFile(left: fs.Stats, right: fs.Stats): boolean {
  return (
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.size === right.size &&
    left.mtimeMs === right.mtimeMs &&
    left.ctimeMs === right.ctimeMs
  );
}

function closeCleanup(descriptor: number): void {
  try {
    fs.closeSync(descriptor);
  } catch {
    try {
      fs.closeSync(descriptor);
    } catch {
      // The primary fixed error remains authoritative.
    }
  }
}

function closeChecked(descriptor: number): void {
  try {
    fs.closeSync(descriptor);
  } catch {
    try {
      fs.closeSync(descriptor);
    } catch {
      fail("read_failed", "portable vault read failed");
    }
    fail("read_failed", "portable vault read failed");
  }
}

function openDirectory(directory: string): OpenDirectory {
  const before = fs.lstatSync(directory);
  if (before.isSymbolicLink() || !before.isDirectory())
    fail("invalid_storage", "portable vault storage is invalid");
  const descriptor = fs.openSync(
    directory,
    fs.constants.O_RDONLY | noFollow() | directoryFlag(),
  );
  try {
    const opened = fs.fstatSync(descriptor);
    if (!opened.isDirectory() || !sameDirectory(before, opened))
      fail("storage_changed", "portable vault storage changed");
    return { descriptor, stats: opened };
  } catch (error) {
    closeCleanup(descriptor);
    throw error;
  }
}

function assertDirectory(directory: string, opened: OpenDirectory): void {
  const pathStats = fs.lstatSync(directory);
  const descriptorStats = fs.fstatSync(opened.descriptor);
  if (
    pathStats.isSymbolicLink() ||
    !pathStats.isDirectory() ||
    !descriptorStats.isDirectory() ||
    !sameDirectory(pathStats, opened.stats) ||
    !sameDirectory(descriptorStats, opened.stats)
  )
    fail("storage_changed", "portable vault storage changed");
}

function readExact(descriptor: number, size: number): Buffer {
  if (!Number.isSafeInteger(size) || size < 0)
    fail("invalid_storage", "portable vault storage is invalid");
  const bytes = Buffer.alloc(size);
  let offset = 0;
  while (offset < bytes.length) {
    const count = fs.readSync(
      descriptor,
      bytes,
      offset,
      bytes.length - offset,
      offset,
    );
    if (
      !Number.isSafeInteger(count) ||
      count < 1 ||
      count > bytes.length - offset
    )
      fail("read_failed", "portable vault read failed");
    offset += count;
  }
  return bytes;
}

function readRegular(
  directory: string,
  openedDirectory: OpenDirectory,
  filename: string,
  maxBytes: number,
  expectedMode?: number,
): Buffer {
  assertDirectory(directory, openedDirectory);
  const file = path.join(directory, filename);
  const before = fs.lstatSync(file);
  if (
    before.isSymbolicLink() ||
    !before.isFile() ||
    (POSIX_MODES &&
      expectedMode !== undefined &&
      (before.mode & 0o7777) !== expectedMode) ||
    before.size < 0 ||
    before.size > maxBytes
  )
    fail("invalid_storage", "portable vault storage is invalid");
  const descriptor = fs.openSync(file, fs.constants.O_RDONLY | noFollow());
  try {
    const opened = fs.fstatSync(descriptor);
    if (
      !opened.isFile() ||
      !sameFile(before, opened) ||
      (POSIX_MODES &&
        expectedMode !== undefined &&
        (opened.mode & 0o7777) !== expectedMode)
    )
      fail("storage_changed", "portable vault storage changed");
    const bytes = readExact(descriptor, opened.size);
    const finalDescriptor = fs.fstatSync(descriptor);
    const finalPath = fs.lstatSync(file);
    if (
      !sameFile(opened, finalDescriptor) ||
      finalPath.isSymbolicLink() ||
      !finalPath.isFile() ||
      !sameFile(opened, finalPath)
    )
      fail("storage_changed", "portable vault storage changed");
    assertDirectory(directory, openedDirectory);
    closeChecked(descriptor);
    return bytes;
  } catch (error) {
    closeCleanup(descriptor);
    throw error;
  }
}

function readOptionalRegular(
  directory: string,
  openedDirectory: OpenDirectory,
  filename: string,
  maxBytes: number,
  expectedMode?: number,
): Buffer | undefined {
  assertDirectory(directory, openedDirectory);
  const file = path.join(directory, filename);
  try {
    fs.lstatSync(file);
  } catch (error) {
    if (errorCode(error) !== "ENOENT") throw error;
    assertDirectory(directory, openedDirectory);
    try {
      fs.lstatSync(file);
      fail("storage_changed", "portable vault storage changed");
    } catch (secondError) {
      if (secondError instanceof PortableTransactionError) throw secondError;
      if (errorCode(secondError) !== "ENOENT") throw secondError;
    }
    assertDirectory(directory, openedDirectory);
    return undefined;
  }
  try {
    return readRegular(
      directory,
      openedDirectory,
      filename,
      maxBytes,
      expectedMode,
    );
  } catch (error) {
    if (errorCode(error) === "ENOENT")
      fail("storage_changed", "portable vault storage changed");
    throw error;
  }
}

function fatalUtf8(bytes: Buffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    fail("invalid_storage", "portable vault storage is invalid");
  }
}

function parseJson(bytes: Buffer): unknown {
  try {
    return JSON.parse(fatalUtf8(bytes)) as unknown;
  } catch (error) {
    if (error instanceof PortableTransactionError) throw error;
    fail("invalid_storage", "portable vault storage is invalid");
  }
}

function recordBody(raw: string): string {
  const match = raw.match(/^---\n[\s\S]*?\n---\n([\s\S]*)$/);
  return (match?.[1] ?? raw).trim();
}

function strictManifest(
  root: string,
  openedRoot: OpenDirectory,
  budget: RawBudget,
): VaultManifest {
  const raw = readRegular(
    root,
    openedRoot,
    "manifest.json",
    MAX_MANIFEST_BYTES,
  );
  chargeRaw(budget, raw.length);
  const value = parseJson(raw);
  try {
    validateVaultManifest(value);
  } catch {
    fail("invalid_manifest", "vault manifest is invalid");
  }
  return clone(value);
}

function strictRecords(
  root: string,
  vaultId: string,
  budget: RawBudget,
): StrictRecord[] {
  const directory = vaultPaths(root).memories;
  const opened = openDirectory(directory);
  let succeeded = false;
  try {
    const filenames = fs.readdirSync(directory).sort(ordinal);
    if (filenames.length > MAX_RECORDS)
      fail("record_limit", "vault contains too many records");
    const ids = new Set<string>();
    const records: StrictRecord[] = [];
    for (const filename of filenames) {
      if (!filename.endsWith(".md"))
        fail("invalid_record", "vault record storage is invalid");
      const raw = readRegular(
        directory,
        opened,
        filename,
        MAX_MEMORY_RECORD_BYTES,
      );
      chargeRaw(budget, raw.length);
      const value = parseJson(Buffer.from(recordBody(fatalUtf8(raw)), "utf8"));
      try {
        validateMemoryRecord(value);
        verifyMemoryRecordHash(value);
      } catch {
        fail("invalid_record", "vault record is invalid");
      }
      if (
        value.vaultId !== vaultId ||
        filename !== `${value.id}.md` ||
        ids.has(value.id)
      )
        fail("invalid_record", "vault record binding is invalid");
      ids.add(value.id);
      records.push({
        record: clone(value),
        rawHash: hash(raw),
        rawByteLength: raw.length,
      });
    }
    assertDirectory(directory, opened);
    succeeded = true;
    return records;
  } finally {
    if (succeeded) closeChecked(opened.descriptor);
    else closeCleanup(opened.descriptor);
  }
}

function strictTombstones(
  root: string,
  budget: RawBudget,
): {
  rows: Tombstone[];
  authoritative: Tombstone[];
  rawHash: string;
  rawByteLength: number;
} {
  const directory = vaultPaths(root).audit;
  const opened = openDirectory(directory);
  let succeeded = false;
  try {
    const raw = readOptionalRegular(
      directory,
      opened,
      "tombstones.jsonl",
      MAX_AUDIT_LOG_FILE_BYTES,
    );
    if (raw === undefined) {
      succeeded = true;
      return {
        rows: [],
        authoritative: [],
        rawHash: hash(Buffer.alloc(0)),
        rawByteLength: 0,
      };
    }
    chargeRaw(budget, raw.length);
    if (raw.length > 0 && raw[raw.length - 1] !== 0x0a)
      fail("invalid_tombstones", "tombstone log is invalid");
    const rows: Tombstone[] = [];
    const authoritative: Tombstone[] = [];
    const ids = new Set<string>();
    const authorityKeys = new Set<string>();
    let start = 0;
    for (let index = 0; index < raw.length; index++) {
      if (raw[index] !== 0x0a) continue;
      const line = raw.subarray(start, index);
      if (line.length === 0 || line.length > MAX_TOMBSTONE_LOG_LINE_BYTES)
        fail("invalid_tombstones", "tombstone log is invalid");
      let tombstone: Tombstone;
      try {
        tombstone = validateTombstone(parseJson(line));
      } catch {
        fail("invalid_tombstones", "tombstone log is invalid");
      }
      if (ids.has(tombstone.id))
        fail("invalid_tombstones", "tombstone log is invalid");
      ids.add(tombstone.id);
      const authorityKey = `${tombstone.kind}:${tombstone.targetId}`;
      rows.push(clone(tombstone));
      if (!authorityKeys.has(authorityKey)) {
        authorityKeys.add(authorityKey);
        authoritative.push(clone(tombstone));
      }
      if (rows.length > MAX_AUDIT_LOG_ENTRIES)
        fail("invalid_tombstones", "tombstone log is invalid");
      start = index + 1;
    }
    const sortRows = (values: Tombstone[]): Tombstone[] =>
      values.sort(
        (left, right) =>
          ordinal(left.kind, right.kind) ||
          ordinal(left.targetId, right.targetId) ||
          ordinal(left.id, right.id),
      );
    const result = {
      rows,
      authoritative: sortRows(authoritative),
      rawHash: hash(raw),
      rawByteLength: raw.length,
    };
    succeeded = true;
    return result;
  } finally {
    if (succeeded) closeChecked(opened.descriptor);
    else closeCleanup(opened.descriptor);
  }
}

export function readStrictPortableVaultState(
  root: string,
): StrictPortableVaultState {
  let openedRoot: OpenDirectory | undefined;
  let succeeded = false;
  try {
    openedRoot = openDirectory(root);
    const budget: RawBudget = { bytes: 0 };
    const manifest = strictManifest(root, openedRoot, budget);
    const records = strictRecords(root, manifest.vaultId, budget);
    const tombstones = strictTombstones(root, budget);
    assertDirectory(root, openedRoot);
    const result = {
      manifest,
      records,
      tombstones: tombstones.rows,
      authoritativeTombstones: tombstones.authoritative,
      tombstoneLogBytes: tombstones.rawByteLength,
      destinationHash: dataHash({
        manifest,
        records: records.map(({ record, rawHash }) => ({ record, rawHash })),
        tombstones: tombstones.rows,
        authoritativeTombstones: tombstones.authoritative,
        tombstoneLogHash: tombstones.rawHash,
      }),
    };
    succeeded = true;
    return result;
  } catch (error) {
    if (error instanceof PortableTransactionError) throw error;
    return fail("invalid_storage", "portable vault state is unavailable");
  } finally {
    if (openedRoot !== undefined) {
      if (succeeded) closeChecked(openedRoot.descriptor);
      else closeCleanup(openedRoot.descriptor);
    }
  }
}

function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return (
    relative === "" ||
    (relative !== ".." && !relative.startsWith(`..${path.sep}`))
  );
}

function externalLocation(
  root: string,
  directory: string,
  filename: string,
  expectedDirectory?: { dev: number; ino: number },
): ExternalLocation {
  if (typeof directory !== "string")
    fail("invalid_location", "portable location is invalid");
  if (
    directory.length === 0 ||
    directory.length > 4096 ||
    directory.includes("\0") ||
    hasUnpairedSurrogate(directory)
  )
    fail("invalid_location", "portable location is invalid");
  validatePortableFilename(filename);
  try {
    const before = fs.lstatSync(directory);
    if (before.isSymbolicLink() || !before.isDirectory())
      fail("invalid_location", "portable location is invalid");
    const realRoot = fs.realpathSync(root);
    const realDirectory = fs.realpathSync(directory);
    const after = fs.lstatSync(directory);
    const finalRealDirectory = fs.realpathSync(directory);
    if (
      after.isSymbolicLink() ||
      !after.isDirectory() ||
      !sameDirectory(before, after) ||
      realDirectory !== finalRealDirectory ||
      (expectedDirectory !== undefined &&
        (before.dev !== expectedDirectory.dev ||
          before.ino !== expectedDirectory.ino ||
          after.dev !== expectedDirectory.dev ||
          after.ino !== expectedDirectory.ino))
    )
      fail("location_changed", "portable location changed");
    if (isInside(realRoot, realDirectory))
      fail("invalid_location", "portable location is invalid");
    const device = String(after.dev);
    const inode = String(after.ino);
    return {
      locationHash: hash(`${realDirectory}\0${device}\0${inode}\0${filename}`),
      realDirectory,
      device,
      inode,
    };
  } catch (error) {
    if (error instanceof PortableTransactionError) throw error;
    fail("invalid_location", "portable location is invalid");
  }
}

function assertExternalLocation(
  root: string,
  directory: string,
  filename: string,
  expected: ExternalLocation,
): void {
  const current = externalLocation(root, directory, filename);
  if (
    current.locationHash !== expected.locationHash ||
    current.realDirectory !== expected.realDirectory ||
    current.device !== expected.device ||
    current.inode !== expected.inode
  )
    fail("location_changed", "portable location changed");
}

function absentDestinationHash(
  root: string,
  location: ExternalLocation,
  directory: string,
  filename: string,
): string {
  assertExternalLocation(root, directory, filename, location);
  try {
    fs.lstatSync(path.join(directory, filename));
    fail("destination_exists", "portable destination is unavailable");
  } catch (error) {
    if (error instanceof PortableTransactionError) throw error;
    if (errorCode(error) !== "ENOENT")
      fail("invalid_location", "portable location is invalid");
  }
  assertExternalLocation(root, directory, filename, location);
  return hash(`absent\0${location.locationHash}`);
}

function actionOrder(left: PortableAction, right: PortableAction): number {
  return ordinal(left.kind, right.kind) || ordinal(left.id, right.id);
}

function assemblePlan(
  authority: Omit<PortablePlan, "planHash" | "review">,
  bundle: MemBundle,
): PortablePlan {
  const withoutHash = {
    ...authority,
    review: { bundle: clone(bundle) },
  };
  return immutablePortablePlan({
    ...withoutHash,
    planHash: dataHash(withoutHash),
  });
}

type PortableRecordSummary = PortableImportPriorStage["inventory"][number];

function deriveImportAuthority(
  localRecords: readonly PortableRecordSummary[],
  localTombstones: readonly Tombstone[],
  bundle: MemBundle,
): Omit<ImportDerivation, "outputRecords"> & { deletedIds: Set<string> } {
  const actions: PortableAction[] = [];
  let actionCount = 0;
  const conflicts: string[] = [];
  let conflictCount = 0;
  const addConflict = (conflict: string): void => {
    conflictCount++;
    if (conflicts.length < MAX_PORTABLE_CONFLICT_SAMPLES)
      conflicts.push(conflict);
  };
  const addAction = (action: PortableAction): void => {
    actionCount++;
    if (actions.length < MAX_PORTABLE_PLAN_ACTIONS) actions.push(action);
  };

  const localByKey = new Map<string, Tombstone>();
  const tombstoneIdKey = new Map<string, string>();
  for (const tombstone of localTombstones) {
    tombstoneIdKey.set(tombstone.id, `${tombstone.kind}:${tombstone.targetId}`);
  }
  for (const tombstone of localTombstones) {
    const key = `${tombstone.kind}:${tombstone.targetId}`;
    if (!localByKey.has(key)) localByKey.set(key, tombstone);
  }
  for (const tombstone of bundle.tombstones) {
    const key = `${tombstone.kind}:${tombstone.targetId}`;
    const priorKey = tombstoneIdKey.get(tombstone.id);
    if (priorKey !== undefined && priorKey !== key) {
      addConflict(`tombstone_id:${tombstone.id}`);
      continue;
    }
    if (localByKey.has(key)) continue;
    localByKey.set(key, tombstone);
    tombstoneIdKey.set(tombstone.id, key);
    addAction({
      kind: "tombstone_add",
      id: tombstone.id,
      targetId: tombstone.targetId,
      postHash: dataHash(tombstone),
    });
  }
  const outputTombstones = [...localByKey.values()].sort(
    (left, right) =>
      ordinal(left.kind, right.kind) ||
      ordinal(left.targetId, right.targetId) ||
      ordinal(left.id, right.id),
  );
  const deletedIds = new Set(
    outputTombstones
      .filter((entry) => entry.kind === "memory")
      .map((entry) => entry.targetId),
  );
  const localById = new Map(localRecords.map((record) => [record.id, record]));
  for (const local of localById.values()) {
    if (deletedIds.has(local.id)) {
      addAction({
        kind: "delete",
        id: local.id,
        preHash: local.contentHash,
        preVersion: local.version,
      });
    }
  }
  for (const incoming of bundle.records) {
    if (deletedIds.has(incoming.id)) continue;
    const local = localById.get(incoming.id);
    if (local === undefined) {
      addAction({
        kind: "add",
        id: incoming.id,
        postHash: incoming.contentHash,
        postVersion: incoming.version,
      });
      continue;
    }
    if (local.status !== "active") {
      addConflict(`non_active:${incoming.id}`);
      continue;
    }
    if (incoming.version < local.version) continue;
    if (incoming.version === local.version) {
      if (incoming.contentHash !== local.contentHash)
        addConflict(`equal_version:${incoming.id}`);
      continue;
    }
    try {
      assertSensitivityNotLowered(local.sensitivity, incoming.sensitivity);
    } catch {
      addConflict(`sensitivity:${incoming.id}`);
      continue;
    }
    addAction({
      kind: "update",
      id: incoming.id,
      preHash: local.contentHash,
      postHash: incoming.contentHash,
      preVersion: local.version,
      postVersion: incoming.version,
    });
  }
  if (actionCount > MAX_PORTABLE_PLAN_ACTIONS) addConflict("action_limit");
  return {
    actions: actions.sort(actionOrder),
    actionCount,
    conflicts: [...new Set(conflicts)].sort(ordinal),
    conflictCount,
    outputTombstones,
    deletedIds,
  };
}

function deriveImport(
  state: StrictPortableVaultState,
  bundle: MemBundle,
): ImportDerivation {
  const localRecords = state.records.map(({ record }) => ({
    id: record.id,
    version: record.version,
    contentHash: record.contentHash,
    status: record.status,
    sensitivity: record.sensitivity,
  }));
  const authority = deriveImportAuthority(
    localRecords,
    state.tombstones,
    bundle,
  );
  const outputById = new Map<string, MemoryRecordV1>();
  for (const { record } of state.records) {
    if (!authority.deletedIds.has(record.id))
      outputById.set(record.id, clone(record));
  }
  const incomingById = new Map(
    bundle.records.map((record) => [record.id, record]),
  );
  for (const action of authority.actions) {
    if (action.kind !== "add" && action.kind !== "update") continue;
    const incoming = incomingById.get(action.id);
    if (incoming === undefined)
      fail("invalid_source", "portable source is invalid");
    outputById.set(action.id, clone(incoming));
  }
  return {
    actions: authority.actions,
    actionCount: authority.actionCount,
    conflicts: authority.conflicts,
    conflictCount: authority.conflictCount,
    outputRecords: [...outputById.values()].sort((left, right) =>
      ordinal(left.id, right.id),
    ),
    outputTombstones: authority.outputTombstones,
  };
}

export function preparePortableExport(input: {
  root: string;
  directory: string;
  filename: string;
  preparedAt: string;
  ext?: Record<string, unknown>;
  expectedDirectory?: { dev: number; ino: number };
}): PreparedPortablePlan {
  try {
    const location = externalLocation(
      input.root,
      input.directory,
      input.filename,
      input.expectedDirectory,
    );
    const state = readStrictPortableVaultState(input.root);
    const bundle = exportBundle({
      vaultId: state.manifest.vaultId,
      records: state.records.map(({ record }) => record),
      tombstones: state.authoritativeTombstones.filter(
        (entry) => entry.kind === "memory",
      ),
      exportedAt: input.preparedAt,
      ext: input.ext ?? {},
    });
    const outputHash = hash(serializeMemFile(bundle));
    const authority = {
      schema: PORTABLE_PLAN_SCHEMA,
      operation: "export" as const,
      vaultId: state.manifest.vaultId,
      preparedAt: input.preparedAt,
      locationHash: location.locationHash,
      sourceHash: state.destinationHash,
      destinationHash: absentDestinationHash(
        input.root,
        location,
        input.directory,
        input.filename,
      ),
      actionDigest: dataHash([]),
      outputHash,
      counts: {
        records: bundle.records.length,
        tombstones: bundle.tombstones.length,
        actions: 0,
        conflicts: 0,
      },
      actions: [] as PortableAction[],
      conflicts: [] as string[],
      committable: true,
      secretReviewRequired: true as const,
    };
    return {
      plan: assemblePlan(authority, bundle),
      directory: input.directory,
      filename: input.filename,
      bundle,
    };
  } catch (error) {
    if (error instanceof PortableTransactionError) throw error;
    fail("export_preview_failed", "portable export preview failed");
  }
}

export function preparePortableImport(input: {
  root: string;
  directory: string;
  filename: string;
  preparedAt: string;
  expectedDirectory?: { dev: number; ino: number };
}): PreparedPortablePlan {
  try {
    const location = externalLocation(
      input.root,
      input.directory,
      input.filename,
      input.expectedDirectory,
    );
    let bundle: MemBundle;
    try {
      bundle = readMemFile(input.directory, input.filename);
    } catch {
      fail("invalid_source", "portable source is invalid");
    }
    assertExternalLocation(
      input.root,
      input.directory,
      input.filename,
      location,
    );
    const state = readStrictPortableVaultState(input.root);
    optionalFileHash(
      vaultPaths(input.root).index,
      "projection.json",
      SAFETY.maxAggregateBytes,
    );
    if (bundle.vaultId !== state.manifest.vaultId)
      fail("vault_mismatch", "portable source belongs to another vault");
    const derived = deriveImport(state, bundle);
    let stageConflict = false;
    try {
      priorStageBytes(buildPriorStage(input.root, state, derived));
    } catch (error) {
      if (
        error instanceof PortableTransactionError &&
        error.code === "stage_too_large"
      )
        stageConflict = true;
      else throw error;
    }
    let projectionConflict = false;
    try {
      projectedBytes(derived.outputRecords, derived.outputTombstones);
    } catch (error) {
      if (
        error instanceof PortableTransactionError &&
        error.code === "projection_limit"
      )
        projectionConflict = true;
      else throw error;
    }
    let outputConflict = false;
    try {
      assertFinalStrictOutputFits(state, derived, bundle, input.preparedAt);
    } catch (error) {
      if (
        error instanceof PortableTransactionError &&
        error.code === "output_limit"
      )
        outputConflict = true;
      else throw error;
    }
    const planConflicts = [
      ...derived.conflicts,
      ...(stageConflict ? ["stage_limit"] : []),
      ...(projectionConflict ? ["projection_limit"] : []),
      ...(outputConflict ? ["output_limit"] : []),
    ].sort(ordinal);
    const planConflictCount =
      derived.conflictCount +
      (stageConflict ? 1 : 0) +
      (projectionConflict ? 1 : 0) +
      (outputConflict ? 1 : 0);
    const sourceHash = hash(serializeMemFile(bundle));
    const outputHash = dataHash({
      records: derived.outputRecords,
      tombstones: derived.outputTombstones,
    });
    const authority = {
      schema: PORTABLE_PLAN_SCHEMA,
      operation: "import" as const,
      vaultId: state.manifest.vaultId,
      preparedAt: input.preparedAt,
      locationHash: location.locationHash,
      sourceHash,
      destinationHash: state.destinationHash,
      actionDigest: dataHash({
        actions: derived.actions,
        actionCount: derived.actionCount,
      }),
      outputHash,
      counts: {
        records: bundle.records.length,
        tombstones: bundle.tombstones.length,
        actions: derived.actionCount,
        conflicts: planConflictCount,
      },
      actions: derived.actions,
      conflicts: planConflicts,
      committable:
        planConflictCount === 0 &&
        derived.actionCount <= MAX_PORTABLE_PLAN_ACTIONS,
      secretReviewRequired: true as const,
    };
    return {
      plan: assemblePlan(authority, bundle),
      directory: input.directory,
      filename: input.filename,
      bundle,
    };
  } catch (error) {
    if (error instanceof PortableTransactionError) throw error;
    fail("import_preview_failed", "portable import preview failed");
  }
}

export function assertPortableApproval(
  plan: Pick<
    PortablePlanAuthority,
    "planHash" | "sourceHash" | "destinationHash"
  >,
  approval: unknown,
): void {
  const fields = exactOwnData(
    approval,
    ["planHash", "sourceHash", "destinationHash", "secretReviewApproved"],
    [],
    "approval_required",
    "portable review approval is required",
  );
  if (
    fields.get("secretReviewApproved") !== true ||
    fields.get("planHash") !== plan.planHash ||
    fields.get("sourceHash") !== plan.sourceHash ||
    fields.get("destinationHash") !== plan.destinationHash
  )
    fail("approval_required", "portable review approval is required");
}

export function issuePortablePlan(
  prepared: PreparedPortablePlan,
): IssuedPortablePlan {
  const { review: _review, ...authority } = prepared.plan;
  const exportExt =
    prepared.plan.operation === "export"
      ? clone(prepared.bundle.ext)
      : undefined;
  const logicalBytes = Buffer.byteLength(
    canonicalJson({
      authority,
      ...(exportExt === undefined ? {} : { exportExt }),
    }),
    "utf8",
  );
  if (logicalBytes > MAX_PORTABLE_PLAN_CACHE_BYTES)
    fail("plan_too_large", "portable plan is too large");
  return deepFreeze({
    authority: clone(authority),
    ...(exportExt === undefined ? {} : { exportExt }),
    logicalBytes,
  });
}

export function verifyPreparedEquivalent(
  expected: IssuedPortablePlan,
  actual: PreparedPortablePlan,
): void {
  if (
    actual.plan.planHash !== expected.authority.planHash ||
    actual.plan.locationHash !== expected.authority.locationHash ||
    actual.plan.sourceHash !== expected.authority.sourceHash ||
    actual.plan.destinationHash !== expected.authority.destinationHash ||
    actual.plan.outputHash !== expected.authority.outputHash
  )
    fail("stale_plan", "portable plan is stale");
}

export function commitPortableExportFile(
  prepared: PreparedPortablePlan,
): PortableExportResult {
  try {
    writeMemFileExclusive(
      prepared.directory,
      prepared.filename,
      prepared.bundle,
    );
    return {
      outputHash: prepared.plan.outputHash,
      recordCount: prepared.bundle.records.length,
      tombstoneCount: prepared.bundle.tombstones.length,
    };
  } catch {
    fail("export_failed", "portable export failed");
  }
}

function parsePortableExportOutcomes(
  raw: Buffer,
): PortableExportOutcomeBinding[] {
  if (raw.length === 0) return [];
  if (raw[raw.length - 1] !== 0x0a)
    fail("recovery_pending", "portable export status is unavailable");
  const rows: PortableExportOutcomeBinding[] = [];
  const planHashes = new Set<string>();
  let start = 0;
  for (let index = 0; index < raw.length; index++) {
    if (raw[index] !== 0x0a) continue;
    const line = raw.subarray(start, index);
    if (line.length === 0 || line.length > 1024)
      fail("recovery_pending", "portable export status is unavailable");
    let parsed: unknown;
    try {
      parsed = JSON.parse(fatalUtf8(line)) as unknown;
    } catch {
      fail("recovery_pending", "portable export status is unavailable");
    }
    const fields = exactOwnData(
      parsed,
      [
        "schema",
        "planHash",
        "outputHash",
        "locationHash",
        "filenameHash",
        "preparedAt",
      ],
      [],
      "recovery_pending",
      "portable export status is unavailable",
    );
    if (fields.get("schema") !== EXPORT_OUTCOME_SCHEMA)
      fail("recovery_pending", "portable export status is unavailable");
    const row: PortableExportOutcomeBinding = {
      schema: EXPORT_OUTCOME_SCHEMA,
      planHash: digest(fields.get("planHash"), "recovery_pending"),
      outputHash: digest(fields.get("outputHash"), "recovery_pending"),
      locationHash: digest(fields.get("locationHash"), "recovery_pending"),
      filenameHash: digest(fields.get("filenameHash"), "recovery_pending"),
      preparedAt: canonicalIso(fields.get("preparedAt")),
    };
    if (
      planHashes.has(row.planHash) ||
      !Buffer.from(canonicalJson(row), "utf8").equals(line)
    )
      fail("recovery_pending", "portable export status is unavailable");
    planHashes.add(row.planHash);
    rows.push(row);
    if (rows.length > MAX_PORTABLE_RECENT_OUTCOMES)
      fail("recovery_pending", "portable export status is unavailable");
    start = index + 1;
  }
  return rows;
}

function portableExportOutcomeState(root: string): {
  exists: boolean;
  bytes: Buffer;
  rows: PortableExportOutcomeBinding[];
} {
  const opened = openDirectory(root);
  let succeeded = false;
  try {
    const current = readOptionalRegular(
      root,
      opened,
      EXPORT_OUTCOME_FILE,
      MAX_PORTABLE_EXPORT_OUTCOME_BYTES,
      TRANSACTION_FILE_MODE,
    );
    const bytes = current ?? Buffer.alloc(0);
    const rows = parsePortableExportOutcomes(bytes);
    succeeded = true;
    return { exists: current !== undefined, bytes, rows };
  } catch (error) {
    if (error instanceof PortableTransactionError) throw error;
    return fail("recovery_pending", "portable export status is unavailable");
  } finally {
    if (succeeded) closeChecked(opened.descriptor);
    else closeCleanup(opened.descriptor);
  }
}

/** Durably bind one approved export attempt before exclusive publication. */
export function recordPortableExportAttempt(
  root: string,
  prepared: PreparedPortablePlan,
): void {
  if (prepared.plan.operation !== "export")
    fail("invalid_state", "portable plan is invalid");
  const row: PortableExportOutcomeBinding = {
    schema: EXPORT_OUTCOME_SCHEMA,
    planHash: prepared.plan.planHash,
    outputHash: prepared.plan.outputHash,
    locationHash: prepared.plan.locationHash,
    filenameHash: hash(prepared.filename),
    preparedAt: prepared.plan.preparedAt,
  };
  const state = portableExportOutcomeState(root);
  const prior = state.rows.find((entry) => entry.planHash === row.planHash);
  if (prior !== undefined) {
    if (canonicalJson(prior) !== canonicalJson(row))
      fail("recovery_pending", "portable export status is unavailable");
    return;
  }
  const retained = [...state.rows, row].slice(-MAX_PORTABLE_RECENT_OUTCOMES);
  const desired = Buffer.from(
    retained.map((entry) => `${canonicalJson(entry)}\n`).join(""),
    "utf8",
  );
  if (desired.length > MAX_PORTABLE_EXPORT_OUTCOME_BYTES)
    fail("journal_full", "portable export outcome journal is full");
  securePublishFile(
    root,
    EXPORT_OUTCOME_FILE,
    state.exists ? state.bytes : undefined,
    desired,
  );
  const durable = portableExportOutcomeState(root);
  if (canonicalJson(durable.rows.at(-1)) !== canonicalJson(row))
    fail("recovery_pending", "portable export status is unavailable");
}

function canonicalIso(value: unknown): string {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
  )
    fail("invalid_journal", "portable import journal is invalid");
  const milliseconds = Date.parse(value);
  if (
    !Number.isFinite(milliseconds) ||
    new Date(milliseconds).toISOString() !== value
  )
    fail("invalid_journal", "portable import journal is invalid");
  return value;
}

function digest(value: unknown, code = "invalid_journal"): string {
  if (typeof value !== "string" || !/^[0-9a-f]{64}$/.test(value))
    fail(code, "portable import transaction is invalid");
  return value;
}

function safeTransactionId(value: unknown): string {
  if (typeof value !== "string" || !/^ptx_[0-9a-f]{32}$/.test(value))
    fail("invalid_journal", "portable import journal is invalid");
  return value;
}

function validateJournalAction(value: unknown): PortableAction {
  const base = exactOwnData(
    value,
    ["kind", "id"],
    ["targetId", "preHash", "postHash", "preVersion", "postVersion"],
    "invalid_journal",
    "portable import journal is invalid",
  );
  const kind = base.get("kind");
  const id = base.get("id");
  if (
    (kind !== "add" &&
      kind !== "update" &&
      kind !== "delete" &&
      kind !== "tombstone_add") ||
    typeof id !== "string" ||
    id.length === 0 ||
    id.length > 128 ||
    !/^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/.test(id)
  )
    fail("invalid_journal", "portable import journal is invalid");
  const numberField = (
    key: "preVersion" | "postVersion",
  ): number | undefined => {
    if (!base.has(key)) return undefined;
    const item = base.get(key);
    if (!Number.isSafeInteger(item) || (item as number) < 1)
      fail("invalid_journal", "portable import journal is invalid");
    return item as number;
  };
  const stringField = (
    key: "targetId" | "preHash" | "postHash",
  ): string | undefined => {
    if (!base.has(key)) return undefined;
    const item = base.get(key);
    if (typeof item !== "string")
      fail("invalid_journal", "portable import journal is invalid");
    return item;
  };
  const result: PortableAction = { kind, id };
  const targetId = stringField("targetId");
  const preHash = stringField("preHash");
  const postHash = stringField("postHash");
  const preVersion = numberField("preVersion");
  const postVersion = numberField("postVersion");
  if (preHash !== undefined) result.preHash = digest(preHash);
  if (postHash !== undefined) result.postHash = digest(postHash);
  if (targetId !== undefined) result.targetId = targetId;
  if (preVersion !== undefined) result.preVersion = preVersion;
  if (postVersion !== undefined) result.postVersion = postVersion;
  const keys = Object.keys(result).sort(ordinal).join(",");
  const expected =
    kind === "add"
      ? "id,kind,postHash,postVersion"
      : kind === "update"
        ? "id,kind,postHash,postVersion,preHash,preVersion"
        : kind === "delete"
          ? "id,kind,preHash,preVersion"
          : "id,kind,postHash,targetId";
  if (keys !== expected)
    fail("invalid_journal", "portable import journal is invalid");
  return result;
}

function validatedManifest(value: unknown): VaultManifest {
  try {
    validateVaultManifest(value);
    return clone(value);
  } catch {
    fail("invalid_journal", "portable import journal is invalid");
  }
}

function validatedIntentCounts(value: unknown): PortablePlan["counts"] {
  const fields = exactOwnData(
    value,
    ["records", "tombstones", "actions", "conflicts"],
    [],
    "invalid_journal",
    "portable import journal is invalid",
  );
  const records = fields.get("records");
  const tombstones = fields.get("tombstones");
  const actions = fields.get("actions");
  const conflicts = fields.get("conflicts");
  if (
    !Number.isSafeInteger(records) ||
    (records as number) < 0 ||
    (records as number) > MAX_RECORDS ||
    !Number.isSafeInteger(tombstones) ||
    (tombstones as number) < 0 ||
    (tombstones as number) > MAX_RECORDS ||
    !Number.isSafeInteger(actions) ||
    (actions as number) < 0 ||
    (actions as number) > MAX_PORTABLE_PLAN_ACTIONS ||
    conflicts !== 0
  )
    fail("invalid_journal", "portable import journal is invalid");
  return {
    records: records as number,
    tombstones: tombstones as number,
    actions: actions as number,
    conflicts: 0,
  };
}

function validateIntent(value: unknown): PortableImportIntent {
  const fields = exactOwnData(
    value,
    [
      "schema",
      "type",
      "transactionId",
      "admittedAt",
      "preparedAt",
      "locationHash",
      "planHash",
      "sourceHash",
      "destinationHash",
      "outputHash",
      "actionDigest",
      "counts",
      "conflicts",
      "committable",
      "secretReviewRequired",
      "incomingStageHash",
      "priorStageHash",
      "manifestPreFileHash",
      "manifestPostFileHash",
      "projectionPreHash",
      "projectionPostHash",
      "actions",
      "preManifest",
      "postManifest",
    ],
    [],
    "invalid_journal",
    "portable import journal is invalid",
  );
  if (
    fields.get("schema") !== PORTABLE_IMPORT_JOURNAL_SCHEMA ||
    fields.get("type") !== "intent"
  )
    fail("invalid_journal", "portable import journal is invalid");
  const rawActions = fields.get("actions");
  if (
    !Array.isArray(rawActions) ||
    rawActions.length > MAX_PORTABLE_PLAN_ACTIONS
  )
    fail("invalid_journal", "portable import journal is invalid");
  const actions = rawActions.map(validateJournalAction);
  for (let index = 1; index < actions.length; index++) {
    if (actionOrder(actions[index - 1]!, actions[index]!) >= 0)
      fail("invalid_journal", "portable import journal is invalid");
  }
  const preManifest = validatedManifest(fields.get("preManifest"));
  const postManifest = validatedManifest(fields.get("postManifest"));
  const admittedAt = canonicalIso(fields.get("admittedAt"));
  const preparedAt = canonicalIso(fields.get("preparedAt"));
  const counts = validatedIntentCounts(fields.get("counts"));
  const conflicts = fields.get("conflicts");
  if (
    !Array.isArray(conflicts) ||
    conflicts.length !== 0 ||
    fields.get("committable") !== true ||
    fields.get("secretReviewRequired") !== true ||
    counts.actions !== actions.length
  )
    fail("invalid_journal", "portable import journal is invalid");
  if (
    preManifest.vaultId !== postManifest.vaultId ||
    postManifest.indexRevision !== preManifest.indexRevision + 1 ||
    postManifest.createdAt !== preManifest.createdAt ||
    postManifest.updatedAt !== admittedAt ||
    canonicalJson(postManifest) !==
      canonicalJson({
        ...preManifest,
        updatedAt: admittedAt,
        indexRevision: preManifest.indexRevision + 1,
      })
  )
    fail("invalid_journal", "portable import journal is invalid");
  return {
    schema: PORTABLE_IMPORT_JOURNAL_SCHEMA,
    type: "intent",
    transactionId: safeTransactionId(fields.get("transactionId")),
    admittedAt,
    preparedAt,
    locationHash: digest(fields.get("locationHash")),
    planHash: digest(fields.get("planHash")),
    sourceHash: digest(fields.get("sourceHash")),
    destinationHash: digest(fields.get("destinationHash")),
    outputHash: digest(fields.get("outputHash")),
    actionDigest: digest(fields.get("actionDigest")),
    counts,
    conflicts: [],
    committable: true,
    secretReviewRequired: true,
    incomingStageHash: digest(fields.get("incomingStageHash")),
    priorStageHash: digest(fields.get("priorStageHash")),
    manifestPreFileHash: digest(fields.get("manifestPreFileHash")),
    manifestPostFileHash: digest(fields.get("manifestPostFileHash")),
    projectionPreHash: digest(fields.get("projectionPreHash")),
    projectionPostHash: digest(fields.get("projectionPostHash")),
    actions,
    preManifest,
    postManifest,
  };
}

function validateCommit(value: unknown): PortableImportCommit {
  const fields = exactOwnData(
    value,
    ["schema", "type", "transactionId", "intentHash", "committedAt"],
    [],
    "invalid_journal",
    "portable import journal is invalid",
  );
  if (
    fields.get("schema") !== PORTABLE_IMPORT_JOURNAL_SCHEMA ||
    fields.get("type") !== "commit"
  )
    fail("invalid_journal", "portable import journal is invalid");
  return {
    schema: PORTABLE_IMPORT_JOURNAL_SCHEMA,
    type: "commit",
    transactionId: safeTransactionId(fields.get("transactionId")),
    intentHash: digest(fields.get("intentHash")),
    committedAt: canonicalIso(fields.get("committedAt")),
  };
}

function validateCheckpoint(value: unknown): PortableImportCheckpoint {
  const fields = exactOwnData(
    value,
    [
      "schema",
      "type",
      "transactionId",
      "intentHash",
      "priorJournalHash",
      "planHash",
      "sourceHash",
      "destinationHash",
      "outputHash",
      "actionDigest",
      "actionCount",
      "committedAt",
    ],
    ["recentOutcomes"],
    "invalid_journal",
    "portable import journal is invalid",
  );
  if (
    fields.get("schema") !== PORTABLE_IMPORT_JOURNAL_SCHEMA ||
    fields.get("type") !== "checkpoint"
  )
    fail("invalid_journal", "portable import journal is invalid");
  let recentOutcomes: PortableImportOutcomeBinding[] | undefined;
  if (fields.has("recentOutcomes")) {
    const raw = fields.get("recentOutcomes");
    if (
      !Array.isArray(raw) ||
      raw.length === 0 ||
      raw.length > MAX_PORTABLE_RECENT_OUTCOMES
    )
      fail("invalid_journal", "portable import journal is invalid");
    const transactionIds = new Set<string>();
    const planHashes = new Set<string>();
    recentOutcomes = raw.map((entry) => {
      const outcome = exactOwnData(
        entry,
        ["transactionId", "planHash"],
        [],
        "invalid_journal",
        "portable import journal is invalid",
      );
      const transactionId = safeTransactionId(outcome.get("transactionId"));
      const planHash = digest(outcome.get("planHash"));
      if (transactionIds.has(transactionId) || planHashes.has(planHash))
        fail("invalid_journal", "portable import journal is invalid");
      transactionIds.add(transactionId);
      planHashes.add(planHash);
      return { transactionId, planHash };
    });
  }
  return {
    schema: PORTABLE_IMPORT_JOURNAL_SCHEMA,
    type: "checkpoint",
    transactionId: safeTransactionId(fields.get("transactionId")),
    intentHash: digest(fields.get("intentHash")),
    priorJournalHash: digest(fields.get("priorJournalHash")),
    planHash: digest(fields.get("planHash")),
    sourceHash: digest(fields.get("sourceHash")),
    destinationHash: digest(fields.get("destinationHash")),
    outputHash: digest(fields.get("outputHash")),
    actionDigest: digest(fields.get("actionDigest")),
    actionCount:
      Number.isSafeInteger(fields.get("actionCount")) &&
      (fields.get("actionCount") as number) >= 0 &&
      (fields.get("actionCount") as number) <= MAX_PORTABLE_PLAN_ACTIONS
        ? (fields.get("actionCount") as number)
        : fail("invalid_journal", "portable import journal is invalid"),
    committedAt: canonicalIso(fields.get("committedAt")),
    ...(recentOutcomes === undefined ? {} : { recentOutcomes }),
  };
}

function validateJournalRow(value: unknown): PortableImportJournalRow {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    fail("invalid_journal", "portable import journal is invalid");
  const descriptor = Object.getOwnPropertyDescriptor(value, "type");
  if (descriptor === undefined || !("value" in descriptor))
    fail("invalid_journal", "portable import journal is invalid");
  if (descriptor.value === "intent") return validateIntent(value);
  if (descriptor.value === "commit") return validateCommit(value);
  if (descriptor.value === "checkpoint") return validateCheckpoint(value);
  fail("invalid_journal", "portable import journal is invalid");
}

function txCloseCleanup(descriptor: number): void {
  try {
    fs.closeSync(descriptor);
  } catch {
    try {
      fs.closeSync(descriptor);
    } catch {
      // The primary fixed error remains authoritative.
    }
  }
}

function txCloseChecked(descriptor: number): void {
  try {
    fs.closeSync(descriptor);
  } catch {
    try {
      fs.closeSync(descriptor);
    } catch {
      fail("transaction_io", "portable import storage failed");
    }
    fail("transaction_io", "portable import storage failed");
  }
}

function txWriteAll(descriptor: number, bytes: Buffer, position: number): void {
  let offset = 0;
  while (offset < bytes.length) {
    const remaining = bytes.length - offset;
    const count = fs.writeSync(
      descriptor,
      bytes,
      offset,
      remaining,
      position + offset,
    );
    if (!Number.isSafeInteger(count) || count < 1 || count > remaining)
      fail("transaction_io", "portable import storage failed");
    offset += count;
  }
}

function tightenPrivate(descriptor: number, mode: number): void {
  if (!POSIX_MODES) return;
  fs.fchmodSync(descriptor, mode);
  if ((fs.fstatSync(descriptor).mode & 0o7777) !== mode)
    fail("transaction_io", "portable import storage failed");
}

function transactionRoot(root: string): string {
  return path.join(root, TRANSACTION_DIRECTORY);
}

function openBoundPrivateChild(
  parentPath: string,
  childName: string,
  create: boolean,
): BoundDirectory | undefined {
  const parent = openDirectory(parentPath);
  const childPath = path.join(parentPath, childName);
  try {
    assertDirectory(parentPath, parent);
    let exists = true;
    try {
      fs.lstatSync(childPath);
    } catch (error) {
      if (errorCode(error) !== "ENOENT") throw error;
      assertDirectory(parentPath, parent);
      try {
        fs.lstatSync(childPath);
      } catch (secondError) {
        if (errorCode(secondError) !== "ENOENT") throw secondError;
        exists = false;
      }
      assertDirectory(parentPath, parent);
    }
    if (!exists) {
      if (!create) {
        txCloseChecked(parent.descriptor);
        return undefined;
      }
      fs.mkdirSync(childPath, { mode: TRANSACTION_DIRECTORY_MODE });
      assertDirectory(parentPath, parent);
      syncDirectory(parent);
    }
    const opened = openDirectory(childPath);
    try {
      assertDirectory(parentPath, parent);
      const childPathStats = fs.lstatSync(childPath);
      if (
        childPathStats.isSymbolicLink() ||
        !childPathStats.isDirectory() ||
        !sameDirectory(childPathStats, opened.stats)
      )
        fail("transaction_io", "portable import storage failed");
      tightenPrivate(opened.descriptor, TRANSACTION_DIRECTORY_MODE);
      assertDirectory(parentPath, parent);
      assertDirectory(childPath, opened);
      return { parentPath, path: childPath, parent, opened };
    } catch (error) {
      txCloseCleanup(opened.descriptor);
      throw error;
    }
  } catch (error) {
    txCloseCleanup(parent.descriptor);
    if (error instanceof PortableTransactionError) throw error;
    fail("transaction_io", "portable import storage failed");
  }
}

function closeBoundDirectory(bound: BoundDirectory, checked: boolean): void {
  if (!checked) {
    txCloseCleanup(bound.opened.descriptor);
    txCloseCleanup(bound.parent.descriptor);
    return;
  }
  let failed = false;
  try {
    txCloseChecked(bound.opened.descriptor);
  } catch {
    failed = true;
  } finally {
    try {
      txCloseChecked(bound.parent.descriptor);
    } catch {
      failed = true;
    }
  }
  if (failed) fail("transaction_io", "portable import storage failed");
}

function closeBoundDirectories(
  bounds: Array<BoundDirectory | undefined>,
  checked: boolean,
): void {
  let failed = false;
  for (const bound of bounds) {
    if (bound === undefined) continue;
    try {
      closeBoundDirectory(bound, checked);
    } catch {
      failed = true;
    }
  }
  if (failed) fail("transaction_io", "portable import storage failed");
}

function syncDirectory(opened: OpenDirectory): void {
  try {
    fs.fsyncSync(opened.descriptor);
  } catch {
    fail("transaction_io", "portable import storage failed");
  }
}

function writePrivateExclusive(
  directory: string,
  filename: string,
  bytes: Buffer,
): void {
  const openedDirectory = openDirectory(directory);
  let descriptor: number | undefined;
  let createdStats: fs.Stats | undefined;
  let succeeded = false;
  const target = path.join(directory, filename);
  try {
    assertDirectory(directory, openedDirectory);
    descriptor = fs.openSync(
      target,
      fs.constants.O_WRONLY |
        fs.constants.O_CREAT |
        fs.constants.O_EXCL |
        noFollow(),
      TRANSACTION_FILE_MODE,
    );
    createdStats = fs.fstatSync(descriptor);
    if (!createdStats.isFile())
      fail("transaction_io", "portable import storage failed");
    tightenPrivate(descriptor, TRANSACTION_FILE_MODE);
    txWriteAll(descriptor, bytes, 0);
    const final = fs.fstatSync(descriptor);
    if (!final.isFile() || final.size !== bytes.length)
      fail("transaction_io", "portable import storage failed");
    fs.fsyncSync(descriptor);
    txCloseChecked(descriptor);
    descriptor = undefined;
    const verified = readRegular(
      directory,
      openedDirectory,
      filename,
      bytes.length,
      TRANSACTION_FILE_MODE,
    );
    if (!verified.equals(bytes))
      fail("transaction_io", "portable import storage failed");
    syncDirectory(openedDirectory);
    succeeded = true;
  } catch (error) {
    if (descriptor !== undefined) txCloseCleanup(descriptor);
    try {
      const stats = fs.lstatSync(target);
      if (
        createdStats !== undefined &&
        stats.isFile() &&
        !stats.isSymbolicLink() &&
        sameInode(stats, createdStats)
      ) {
        assertDirectory(directory, openedDirectory);
        fs.unlinkSync(target);
      }
    } catch {
      // Exact cleanup is best effort; a leftover blocks later recovery.
    }
    if (error instanceof PortableTransactionError) throw error;
    fail("transaction_io", "portable import storage failed");
  } finally {
    if (succeeded) txCloseChecked(openedDirectory.descriptor);
    else txCloseCleanup(openedDirectory.descriptor);
  }
}

function journalBytes(root: string): Buffer {
  const bound = openBoundPrivateChild(root, TRANSACTION_DIRECTORY, false);
  if (bound === undefined) return Buffer.alloc(0);
  const directory = bound.path;
  let succeeded = false;
  try {
    const raw = readOptionalRegular(
      directory,
      bound.opened,
      JOURNAL_FILE,
      MAX_PORTABLE_IMPORT_JOURNAL_BYTES,
      TRANSACTION_FILE_MODE,
    );
    succeeded = true;
    return raw ?? Buffer.alloc(0);
  } catch (error) {
    if (error instanceof PortableTransactionError) throw error;
    fail("invalid_journal", "portable import journal is unavailable");
  } finally {
    closeBoundDirectory(bound, succeeded);
  }
}

function parseImportJournalBytes(raw: Buffer): ParsedImportJournal {
  if (raw.length === 0) return { rows: [], completedTransactionIds: new Set() };
  if (raw[raw.length - 1] !== 0x0a)
    fail("invalid_journal", "portable import journal is invalid");
  const rows: PortableImportJournalRow[] = [];
  let start = 0;
  for (let index = 0; index < raw.length; index++) {
    if (raw[index] !== 0x0a) continue;
    const line = raw.subarray(start, index);
    if (line.length === 0 || line.length > MAX_PORTABLE_IMPORT_INTENT_BYTES)
      fail("invalid_journal", "portable import journal is invalid");
    let parsed: unknown;
    try {
      parsed = JSON.parse(fatalUtf8(line)) as unknown;
    } catch {
      fail("invalid_journal", "portable import journal is invalid");
    }
    const row = validateJournalRow(parsed);
    if (!Buffer.from(canonicalJson(row), "utf8").equals(line))
      fail("invalid_journal", "portable import journal is invalid");
    rows.push(row);
    if (rows.length > MAX_PORTABLE_IMPORT_JOURNAL_ROWS)
      fail("invalid_journal", "portable import journal is invalid");
    start = index + 1;
  }
  const completedTransactionIds = new Set<string>();
  let pending: PortableImportIntent | undefined;
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index]!;
    if (row.type === "checkpoint") {
      if (index !== 0 || pending !== undefined)
        fail("invalid_journal", "portable import journal is invalid");
      completedTransactionIds.add(row.transactionId);
      continue;
    }
    if (row.type === "intent") {
      if (
        pending !== undefined ||
        completedTransactionIds.has(row.transactionId)
      )
        fail("invalid_journal", "portable import journal is invalid");
      pending = row;
    } else {
      if (
        pending === undefined ||
        row.transactionId !== pending.transactionId ||
        row.intentHash !== dataHash(pending)
      )
        fail("invalid_journal", "portable import journal is invalid");
      completedTransactionIds.add(row.transactionId);
      pending = undefined;
    }
  }
  return {
    rows,
    completedTransactionIds,
    ...(pending === undefined ? {} : { pending }),
  };
}

function parseImportJournal(root: string): ParsedImportJournal {
  return parseImportJournalBytes(journalBytes(root));
}

function appendJournalRow(root: string, row: PortableImportJournalRow): void {
  const bytes = Buffer.from(`${canonicalJson(row)}\n`, "utf8");
  if (bytes.length > MAX_PORTABLE_IMPORT_INTENT_BYTES)
    fail("intent_too_large", "portable import intent is too large");
  const bound = openBoundPrivateChild(root, TRANSACTION_DIRECTORY, true);
  if (bound === undefined)
    fail("transaction_io", "portable import storage failed");
  const directory = bound.path;
  const openedDirectory = bound.opened;
  const target = path.join(directory, JOURNAL_FILE);
  let descriptor: number | undefined;
  let preSize = 0;
  let succeeded = false;
  try {
    const currentRaw = readOptionalRegular(
      directory,
      openedDirectory,
      JOURNAL_FILE,
      MAX_PORTABLE_IMPORT_JOURNAL_BYTES,
      TRANSACTION_FILE_MODE,
    );
    const parsed = parseImportJournalBytes(currentRaw ?? Buffer.alloc(0));
    if (parsed.rows.length >= MAX_PORTABLE_IMPORT_JOURNAL_ROWS)
      fail("journal_full", "portable import journal is full");
    try {
      const before = fs.lstatSync(target);
      if (before.isSymbolicLink() || !before.isFile())
        fail("invalid_journal", "portable import journal is invalid");
      descriptor = fs.openSync(target, fs.constants.O_RDWR | noFollow());
      const opened = fs.fstatSync(descriptor);
      if (!sameFile(before, opened))
        fail("invalid_journal", "portable import journal is invalid");
      preSize = opened.size;
    } catch (error) {
      if (error instanceof PortableTransactionError) throw error;
      if (errorCode(error) !== "ENOENT") throw error;
      descriptor = fs.openSync(
        target,
        fs.constants.O_RDWR |
          fs.constants.O_CREAT |
          fs.constants.O_EXCL |
          noFollow(),
        TRANSACTION_FILE_MODE,
      );
      preSize = 0;
    }
    assertDirectory(directory, openedDirectory);
    const openedFile = fs.fstatSync(descriptor);
    const openedRaw = readExact(descriptor, openedFile.size);
    if (!openedRaw.equals(currentRaw ?? Buffer.alloc(0)))
      fail("invalid_journal", "portable import journal changed");
    parseImportJournalBytes(openedRaw);
    tightenPrivate(descriptor, TRANSACTION_FILE_MODE);
    if (preSize > MAX_PORTABLE_IMPORT_JOURNAL_BYTES - bytes.length)
      fail("journal_full", "portable import journal is full");
    assertDirectory(directory, openedDirectory);
    try {
      txWriteAll(descriptor, bytes, preSize);
      const final = fs.fstatSync(descriptor);
      if (final.size !== preSize + bytes.length)
        fail("transaction_io", "portable import storage failed");
      fs.fsyncSync(descriptor);
    } catch (error) {
      try {
        fs.ftruncateSync(descriptor, preSize);
        fs.fsyncSync(descriptor);
      } catch {
        // A partial row remains invalid and forces recovery fail-closed.
      }
      throw error;
    }
    const finalStats = fs.fstatSync(descriptor);
    const finalPath = fs.lstatSync(target);
    if (
      finalPath.isSymbolicLink() ||
      !finalPath.isFile() ||
      !sameFile(finalStats, finalPath)
    )
      fail("invalid_journal", "portable import journal changed");
    const finalRaw = readExact(descriptor, finalStats.size);
    const finalJournal = parseImportJournalBytes(finalRaw);
    const finalRow = finalJournal.rows.at(-1);
    if (
      finalRow === undefined ||
      canonicalJson(finalRow) !== canonicalJson(row)
    )
      fail("invalid_journal", "portable import journal changed");
    txCloseChecked(descriptor);
    descriptor = undefined;
    syncDirectory(openedDirectory);
    assertDirectory(bound.parentPath, bound.parent);
    assertDirectory(directory, openedDirectory);
    const durable = readRegular(
      directory,
      openedDirectory,
      JOURNAL_FILE,
      MAX_PORTABLE_IMPORT_JOURNAL_BYTES,
      TRANSACTION_FILE_MODE,
    );
    const durableJournal = parseImportJournalBytes(durable);
    if (canonicalJson(durableJournal.rows.at(-1)) !== canonicalJson(row))
      fail("invalid_journal", "portable import journal changed");
    succeeded = true;
  } catch (error) {
    if (descriptor !== undefined) txCloseCleanup(descriptor);
    if (error instanceof PortableTransactionError) throw error;
    fail("transaction_io", "portable import storage failed");
  } finally {
    closeBoundDirectory(bound, succeeded);
  }
}

function stageDirectory(root: string, transactionId: string): string {
  return path.join(transactionRoot(root), transactionId);
}

function renderRecordMarkdown(record: MemoryRecordV1): Buffer {
  const bytes = Buffer.from(renderCanonicalRecordMarkdown(record), "utf8");
  if (bytes.length > MAX_MEMORY_RECORD_BYTES)
    fail("invalid_stage", "portable import stage is invalid");
  return bytes;
}

function readOptionalBoundFile(
  directory: string,
  filename: string,
  maxBytes: number,
): Buffer | undefined {
  const opened = openDirectory(directory);
  let succeeded = false;
  try {
    const bytes = readOptionalRegular(directory, opened, filename, maxBytes);
    succeeded = true;
    return bytes;
  } finally {
    if (succeeded) txCloseChecked(opened.descriptor);
    else txCloseCleanup(opened.descriptor);
  }
}

function requiredBoundFile(
  directory: string,
  filename: string,
  maxBytes: number,
  expectedMode?: number,
): Buffer {
  const opened = openDirectory(directory);
  let succeeded = false;
  try {
    const bytes = readRegular(
      directory,
      opened,
      filename,
      maxBytes,
      expectedMode,
    );
    succeeded = true;
    return bytes;
  } finally {
    if (succeeded) txCloseChecked(opened.descriptor);
    else txCloseCleanup(opened.descriptor);
  }
}

function recordFromBytes(
  bytes: Buffer,
  vaultId: string,
  expectedId: string,
): MemoryRecordV1 {
  try {
    const value: unknown = JSON.parse(recordBody(fatalUtf8(bytes))) as unknown;
    validateMemoryRecord(value);
    verifyMemoryRecordHash(value);
    if (value.vaultId !== vaultId || value.id !== expectedId)
      fail("unexpected_state", "portable import recovery is pending");
    return clone(value);
  } catch (error) {
    if (error instanceof PortableTransactionError) throw error;
    fail("unexpected_state", "portable import recovery is pending");
  }
}

function readCanonicalRecord(
  root: string,
  vaultId: string,
  id: string,
): { record: MemoryRecordV1; bytes: Buffer } | undefined {
  const bytes = readOptionalBoundFile(
    vaultPaths(root).memories,
    `${id}.md`,
    MAX_MEMORY_RECORD_BYTES,
  );
  if (bytes === undefined) return undefined;
  return { record: recordFromBytes(bytes, vaultId, id), bytes };
}

function priorStageBytes(stage: PortableImportPriorStage): Buffer {
  const bytes = Buffer.from(`${canonicalJson(stage)}\n`, "utf8");
  if (bytes.length > SAFETY.maxAggregateBytes)
    fail("stage_too_large", "portable import stage is too large");
  return bytes;
}

function validatePriorStage(value: unknown): PortableImportPriorStage {
  const fields = exactOwnData(
    value,
    ["schema", "vaultId", "records", "inventory", "tombstones"],
    [],
    "invalid_stage",
    "portable import stage is invalid",
  );
  if (fields.get("schema") !== PORTABLE_IMPORT_PRIOR_SCHEMA)
    fail("invalid_stage", "portable import stage is invalid");
  const vaultId = fields.get("vaultId");
  const rawRecords = fields.get("records");
  const rawInventory = fields.get("inventory");
  const rawTombstones = fields.get("tombstones");
  if (
    typeof vaultId !== "string" ||
    !Array.isArray(rawRecords) ||
    rawRecords.length > MAX_PORTABLE_PLAN_ACTIONS ||
    !Array.isArray(rawInventory) ||
    rawInventory.length > MAX_RECORDS ||
    !Array.isArray(rawTombstones) ||
    rawTombstones.length > MAX_AUDIT_LOG_ENTRIES
  )
    fail("invalid_stage", "portable import stage is invalid");
  const records: PortableImportPriorStage["records"] = [];
  const recordIds = new Set<string>();
  for (const raw of rawRecords) {
    const entry = exactOwnData(
      raw,
      ["record", "canonicalBase64", "canonicalHash"],
      [],
      "invalid_stage",
      "portable import stage is invalid",
    );
    const candidate = entry.get("record");
    try {
      validateMemoryRecord(candidate);
      verifyMemoryRecordHash(candidate);
    } catch {
      fail("invalid_stage", "portable import stage is invalid");
    }
    const canonicalBase64 = entry.get("canonicalBase64");
    const canonicalHash = digest(entry.get("canonicalHash"), "invalid_stage");
    if (typeof canonicalBase64 !== "string")
      fail("invalid_stage", "portable import stage is invalid");
    const canonical = Buffer.from(canonicalBase64, "base64");
    if (
      canonical.toString("base64") !== canonicalBase64 ||
      canonical.length > MAX_MEMORY_RECORD_BYTES ||
      hash(canonical) !== canonicalHash ||
      canonicalJson(recordFromBytes(canonical, vaultId, candidate.id)) !==
        canonicalJson(candidate)
    )
      fail("invalid_stage", "portable import stage is invalid");
    if (candidate.vaultId !== vaultId || recordIds.has(candidate.id))
      fail("invalid_stage", "portable import stage is invalid");
    recordIds.add(candidate.id);
    records.push({
      record: clone(candidate),
      canonicalBase64,
      canonicalHash,
    });
  }
  records.sort((left, right) => ordinal(left.record.id, right.record.id));
  const inventory: PortableImportPriorStage["inventory"] = [];
  let priorInventoryId: string | undefined;
  for (const raw of rawInventory) {
    const entry = exactOwnData(
      raw,
      ["id", "version", "contentHash", "status", "sensitivity"],
      [],
      "invalid_stage",
      "portable import stage is invalid",
    );
    const id = entry.get("id");
    const version = entry.get("version");
    const contentHash = digest(entry.get("contentHash"), "invalid_stage");
    const status = entry.get("status");
    const sensitivity = entry.get("sensitivity");
    if (
      typeof id !== "string" ||
      !Number.isSafeInteger(version) ||
      (version as number) < 1 ||
      (status !== "active" &&
        status !== "proposed" &&
        status !== "disputed" &&
        status !== "superseded" &&
        status !== "expired" &&
        status !== "deleted") ||
      (sensitivity !== "normal" &&
        sensitivity !== "personal" &&
        sensitivity !== "private" &&
        sensitivity !== "highly_sensitive") ||
      (priorInventoryId !== undefined && ordinal(priorInventoryId, id) >= 0)
    )
      fail("invalid_stage", "portable import stage is invalid");
    inventory.push({
      id,
      version: version as number,
      contentHash,
      status,
      sensitivity,
    });
    priorInventoryId = id;
  }
  const tombstones: Tombstone[] = [];
  const tombstoneIds = new Set<string>();
  for (const raw of rawTombstones) {
    let validated: Tombstone;
    try {
      validated = validateTombstone(raw);
    } catch {
      fail("invalid_stage", "portable import stage is invalid");
    }
    if (tombstoneIds.has(validated.id))
      fail("invalid_stage", "portable import stage is invalid");
    tombstoneIds.add(validated.id);
    tombstones.push(clone(validated));
  }
  return {
    schema: PORTABLE_IMPORT_PRIOR_SCHEMA,
    vaultId,
    records,
    inventory,
    tombstones,
  };
}

function readPriorStage(
  root: string,
  intent: PortableImportIntent,
): PortableImportPriorStage {
  const directory = stageDirectory(root, intent.transactionId);
  const bytes = requiredBoundFile(
    directory,
    PRIOR_STAGE_FILE,
    SAFETY.maxAggregateBytes,
    TRANSACTION_FILE_MODE,
  );
  if (hash(bytes) !== intent.priorStageHash)
    fail("invalid_stage", "portable import stage is invalid");
  let value: unknown;
  try {
    value = JSON.parse(fatalUtf8(bytes)) as unknown;
  } catch {
    fail("invalid_stage", "portable import stage is invalid");
  }
  const stage = validatePriorStage(value);
  if (!priorStageBytes(stage).equals(bytes))
    fail("invalid_stage", "portable import stage is invalid");
  return stage;
}

function readIncomingStage(
  root: string,
  intent: PortableImportIntent,
): MemBundle {
  const directory = stageDirectory(root, intent.transactionId);
  let bundle: MemBundle;
  try {
    const bytes = requiredBoundFile(
      directory,
      INCOMING_STAGE_FILE,
      MEM_FILE_SAFETY.maxFileBytes,
      TRANSACTION_FILE_MODE,
    );
    bundle = parseMemFileBytes(bytes);
  } catch {
    fail("invalid_stage", "portable import stage is invalid");
  }
  if (hash(serializeMemFile(bundle)) !== intent.incomingStageHash)
    fail("invalid_stage", "portable import stage is invalid");
  return bundle;
}

function projectedBytes(
  records: readonly MemoryRecordV1[],
  tombstones: readonly Tombstone[],
): Buffer {
  const deleted = new Set(
    tombstones
      .filter((entry) => entry.kind === "memory")
      .map((entry) => entry.targetId),
  );
  const entries = records
    .filter((record) => record.status !== "deleted" && !deleted.has(record.id))
    .sort((left, right) => ordinal(left.id, right.id))
    .map((record) => ({
      id: record.id,
      version: record.version,
      title: record.title,
      type: record.type,
      scope: record.scope.kind,
      status: record.status,
      tokenKey: `${record.title} ${record.canonicalText}`.toLowerCase(),
    }));
  const bytes = Buffer.from(JSON.stringify(entries), "utf8");
  if (bytes.length > SAFETY.maxAggregateBytes)
    fail("projection_limit", "portable projection exceeds limits");
  return bytes;
}

function assertFinalStrictOutputFits(
  state: StrictPortableVaultState,
  derived: ImportDerivation,
  bundle: MemBundle,
  updatedAt: string,
): void {
  if (derived.outputRecords.length > MAX_RECORDS)
    fail("output_limit", "portable import output exceeds limits");
  const postManifest: VaultManifest = {
    ...clone(state.manifest),
    updatedAt,
    indexRevision: state.manifest.indexRevision + 1,
  };
  try {
    validateVaultManifest(postManifest);
  } catch {
    fail("output_limit", "portable import output exceeds limits");
  }
  let total = exactManifestBytes(postManifest).length;
  const actionsById = new Map(
    derived.actions
      .filter((action) => action.kind === "add" || action.kind === "update")
      .map((action) => [action.id, action]),
  );
  const localById = new Map(
    state.records.map((entry) => [entry.record.id, entry]),
  );
  const charge = (bytes: number): void => {
    if (
      !Number.isSafeInteger(bytes) ||
      bytes < 0 ||
      total > SAFETY.maxAggregateBytes - bytes
    )
      fail("output_limit", "portable import output exceeds limits");
    total += bytes;
  };
  for (const record of derived.outputRecords) {
    if (actionsById.has(record.id)) charge(renderRecordMarkdown(record).length);
    else {
      const local = localById.get(record.id);
      if (local === undefined)
        fail("invalid_state", "portable state is invalid");
      charge(local.rawByteLength);
    }
  }
  charge(state.tombstoneLogBytes);
  const incomingTombstones = new Map(
    bundle.tombstones.map((row) => [row.id, row]),
  );
  for (const action of derived.actions) {
    if (action.kind !== "tombstone_add") continue;
    const row = incomingTombstones.get(action.id);
    if (row === undefined) fail("invalid_source", "portable source is invalid");
    charge(Buffer.byteLength(`${JSON.stringify(row)}\n`, "utf8"));
  }
}

function absentHash(): string {
  return hash("absent");
}

function optionalFileHash(
  directory: string,
  filename: string,
  maxBytes: number,
): string {
  const bytes = readOptionalBoundFile(directory, filename, maxBytes);
  return bytes === undefined ? absentHash() : hash(bytes);
}

function exactManifestBytes(manifest: VaultManifest): Buffer {
  const bytes = Buffer.from(
    JSON.stringify(JSON.parse(canonicalJson(manifest)) as unknown, null, 2),
    "utf8",
  );
  if (bytes.length > MAX_MANIFEST_BYTES)
    fail("invalid_manifest", "vault manifest is invalid");
  return bytes;
}

function historyFileName(record: MemoryRecordV1): string {
  return `${record.id}.v${String(record.version)}.json`;
}

function preflightHistory(
  root: string,
  prior: PortableImportPriorStage["records"],
): void {
  const directory = vaultPaths(root).historyMemories;
  for (const { record } of prior) {
    const expected = Buffer.from(JSON.stringify(record, null, 2), "utf8");
    const existing = readOptionalBoundFile(
      directory,
      historyFileName(record),
      MAX_MEMORY_RECORD_BYTES,
    );
    if (existing !== undefined && !existing.equals(expected))
      fail("unexpected_state", "portable import recovery is pending");
  }
}

function createStages(input: {
  root: string;
  transactionId: string;
  bundle: MemBundle;
  prior: PortableImportPriorStage;
}): { incomingStageHash: string; priorStageHash: string } {
  const transactions = openBoundPrivateChild(
    input.root,
    TRANSACTION_DIRECTORY,
    true,
  );
  if (transactions === undefined)
    fail("stage_failed", "portable import staging failed");
  const directory = stageDirectory(input.root, input.transactionId);
  let created = false;
  let stage: BoundDirectory | undefined;
  let succeeded = false;
  try {
    assertDirectory(transactions.parentPath, transactions.parent);
    assertDirectory(transactions.path, transactions.opened);
    fs.mkdirSync(directory, { mode: TRANSACTION_DIRECTORY_MODE });
    created = true;
    assertDirectory(transactions.path, transactions.opened);
    stage = openBoundPrivateChild(
      transactions.path,
      input.transactionId,
      false,
    );
    if (stage === undefined)
      fail("stage_failed", "portable import staging failed");
    const incomingBytes = Buffer.from(serializeMemFile(input.bundle));
    writeMemFileExclusive(directory, INCOMING_STAGE_FILE, input.bundle);
    assertDirectory(stage.parentPath, stage.parent);
    assertDirectory(stage.path, stage.opened);
    const priorBytes = priorStageBytes(input.prior);
    writePrivateExclusive(directory, PRIOR_STAGE_FILE, priorBytes);
    assertDirectory(stage.parentPath, stage.parent);
    assertDirectory(stage.path, stage.opened);
    const reread = readMemFile(directory, INCOMING_STAGE_FILE);
    if (!Buffer.from(serializeMemFile(reread)).equals(incomingBytes))
      fail("invalid_stage", "portable import stage is invalid");
    syncDirectory(stage.opened);
    syncDirectory(transactions.opened);
    succeeded = true;
    return {
      incomingStageHash: hash(incomingBytes),
      priorStageHash: hash(priorBytes),
    };
  } catch (error) {
    if (created) cleanupStage(input.root, input.transactionId);
    if (error instanceof PortableTransactionError) throw error;
    return fail("stage_failed", "portable import staging failed");
  } finally {
    closeBoundDirectories([stage, transactions], succeeded);
  }
}

function assertNoUnownedPublishTemps(
  directory: string,
  opened: OpenDirectory,
): void {
  for (const name of fs.readdirSync(directory).sort(ordinal)) {
    if (!/^\.portable-[0-9a-f]{32}\.tmp$/.test(name)) continue;
    fail("cleanup_pending", "portable import cleanup is pending");
  }
  assertDirectory(directory, opened);
}

function cleanupRecoveryPublishTemps(root: string): void {
  const directories = [
    root,
    vaultPaths(root).memories,
    vaultPaths(root).historyMemories,
    vaultPaths(root).index,
    transactionRoot(root),
  ];
  for (const directory of directories) {
    const opened = openDirectory(directory);
    let succeeded = false;
    try {
      assertNoUnownedPublishTemps(directory, opened);
      succeeded = true;
    } finally {
      if (succeeded) txCloseChecked(opened.descriptor);
      else txCloseCleanup(opened.descriptor);
    }
  }
}

function cleanupStage(root: string, transactionId: string): boolean {
  let transactions: BoundDirectory | undefined;
  let stage: BoundDirectory | undefined;
  try {
    transactions = openBoundPrivateChild(root, TRANSACTION_DIRECTORY, false);
    if (transactions === undefined) return true;
    stage = openBoundPrivateChild(transactions.path, transactionId, false);
    if (stage === undefined) {
      closeBoundDirectory(transactions, true);
      transactions = undefined;
      return true;
    }
    const directory = stage.path;
    const names = fs.readdirSync(directory).sort(ordinal);
    if (
      names.some(
        (name) => name !== INCOMING_STAGE_FILE && name !== PRIOR_STAGE_FILE,
      )
    )
      return false;
    for (const name of names) {
      const candidate = path.join(directory, name);
      const stats = fs.lstatSync(candidate);
      if (stats.isSymbolicLink() || !stats.isFile()) return false;
      assertDirectory(stage.parentPath, stage.parent);
      assertDirectory(stage.path, stage.opened);
      const finalFile = fs.lstatSync(candidate);
      if (!sameFile(stats, finalFile)) return false;
      fs.unlinkSync(candidate);
    }
    assertDirectory(stage.parentPath, stage.parent);
    assertDirectory(stage.path, stage.opened);
    const expectedStage = stage.opened.stats;
    closeBoundDirectory(stage, true);
    stage = undefined;
    assertDirectory(transactions.path, transactions.opened);
    const final = fs.lstatSync(directory);
    if (
      final.isSymbolicLink() ||
      !final.isDirectory() ||
      !sameDirectory(final, expectedStage)
    )
      return false;
    fs.rmdirSync(directory);
    syncDirectory(transactions.opened);
    closeBoundDirectory(transactions, true);
    transactions = undefined;
    return true;
  } catch (error) {
    return errorCode(error) === "ENOENT";
  } finally {
    if (stage !== undefined) closeBoundDirectory(stage, false);
    if (transactions !== undefined) closeBoundDirectory(transactions, false);
  }
}

function cleanupOwnedEmptyTransactionRoot(root: string): boolean {
  const bound = openBoundPrivateChild(root, TRANSACTION_DIRECTORY, false);
  if (bound === undefined) return true;
  let childClosed = false;
  let parentClosed = false;
  try {
    const names = fs.readdirSync(bound.path).sort(ordinal);
    if (names.length > 1 || (names.length === 1 && names[0] !== JOURNAL_FILE))
      return false;
    if (names[0] === JOURNAL_FILE) {
      const journalPath = path.join(bound.path, JOURNAL_FILE);
      const before = fs.lstatSync(journalPath);
      const bytes = readRegular(
        bound.path,
        bound.opened,
        JOURNAL_FILE,
        MAX_PORTABLE_IMPORT_JOURNAL_BYTES,
        TRANSACTION_FILE_MODE,
      );
      const final = fs.lstatSync(journalPath);
      if (
        bytes.length !== 0 ||
        before.isSymbolicLink() ||
        !before.isFile() ||
        !sameFile(before, final)
      )
        return false;
      assertDirectory(bound.parentPath, bound.parent);
      assertDirectory(bound.path, bound.opened);
      fs.unlinkSync(journalPath);
      syncDirectory(bound.opened);
    }
    const expected = bound.opened.stats;
    assertDirectory(bound.parentPath, bound.parent);
    assertDirectory(bound.path, bound.opened);
    txCloseChecked(bound.opened.descriptor);
    childClosed = true;
    const finalDirectory = fs.lstatSync(bound.path);
    if (
      finalDirectory.isSymbolicLink() ||
      !finalDirectory.isDirectory() ||
      !sameDirectory(finalDirectory, expected)
    )
      return false;
    assertDirectory(bound.parentPath, bound.parent);
    fs.rmdirSync(bound.path);
    syncDirectory(bound.parent);
    txCloseChecked(bound.parent.descriptor);
    parentClosed = true;
    return true;
  } catch {
    return false;
  } finally {
    if (!childClosed) txCloseCleanup(bound.opened.descriptor);
    if (!parentClosed) txCloseCleanup(bound.parent.descriptor);
  }
}

function securePublishFile(
  directory: string,
  filename: string,
  expected: Buffer | undefined,
  desired: Buffer,
): void {
  const opened = openDirectory(directory);
  const tempName = `.portable-${randomBytes(16).toString("hex")}.tmp`;
  const tempPath = path.join(directory, tempName);
  const targetPath = path.join(directory, filename);
  let descriptor: number | undefined;
  let tempStats: fs.Stats | undefined;
  let published = false;
  let succeeded = false;
  try {
    const current = readOptionalRegular(
      directory,
      opened,
      filename,
      Math.max(desired.length, expected?.length ?? 0, MAX_MEMORY_RECORD_BYTES),
    );
    if (current !== undefined && current.equals(desired)) {
      succeeded = true;
      return;
    }
    if (
      (expected === undefined && current !== undefined) ||
      (expected !== undefined &&
        (current === undefined || !current.equals(expected)))
    )
      fail("unexpected_state", "portable import recovery is pending");
    descriptor = fs.openSync(
      tempPath,
      fs.constants.O_WRONLY |
        fs.constants.O_CREAT |
        fs.constants.O_EXCL |
        noFollow(),
      TRANSACTION_FILE_MODE,
    );
    tempStats = fs.fstatSync(descriptor);
    if (!tempStats.isFile())
      fail("transaction_io", "portable import storage failed");
    tightenPrivate(descriptor, TRANSACTION_FILE_MODE);
    txWriteAll(descriptor, desired, 0);
    if (fs.fstatSync(descriptor).size !== desired.length)
      fail("transaction_io", "portable import storage failed");
    fs.fsyncSync(descriptor);
    txCloseChecked(descriptor);
    descriptor = undefined;
    const again = readOptionalRegular(
      directory,
      opened,
      filename,
      Math.max(desired.length, expected?.length ?? 0, MAX_MEMORY_RECORD_BYTES),
    );
    if (
      (expected === undefined && again !== undefined) ||
      (expected !== undefined &&
        (again === undefined || !again.equals(expected)))
    )
      fail("unexpected_state", "portable import recovery is pending");
    assertDirectory(directory, opened);
    const tempPathStats = fs.lstatSync(tempPath);
    if (
      tempStats === undefined ||
      tempPathStats.isSymbolicLink() ||
      !tempPathStats.isFile() ||
      !sameInode(tempPathStats, tempStats)
    )
      fail("unexpected_state", "portable import recovery is pending");
    const publicationCurrent = readOptionalRegular(
      directory,
      opened,
      filename,
      Math.max(desired.length, expected?.length ?? 0, MAX_MEMORY_RECORD_BYTES),
    );
    if (
      (expected === undefined && publicationCurrent !== undefined) ||
      (expected !== undefined &&
        (publicationCurrent === undefined ||
          !publicationCurrent.equals(expected)))
    )
      fail("unexpected_state", "portable import recovery is pending");
    if (expected === undefined) {
      fs.linkSync(tempPath, targetPath);
      fs.unlinkSync(tempPath);
    } else {
      fs.renameSync(tempPath, targetPath);
    }
    published = true;
    syncDirectory(opened);
    const final = readRegular(
      directory,
      opened,
      filename,
      Math.max(desired.length, MAX_MEMORY_RECORD_BYTES),
    );
    if (!final.equals(desired))
      fail("unexpected_state", "portable import recovery is pending");
    succeeded = true;
  } catch (error) {
    if (descriptor !== undefined) txCloseCleanup(descriptor);
    if (!published) {
      try {
        const temp = fs.lstatSync(tempPath);
        if (
          tempStats !== undefined &&
          temp.isFile() &&
          !temp.isSymbolicLink() &&
          sameInode(temp, tempStats)
        ) {
          assertDirectory(directory, opened);
          fs.unlinkSync(tempPath);
        }
      } catch {
        // Owned temp cleanup is exact and best effort.
      }
    }
    if (error instanceof PortableTransactionError) throw error;
    fail("transaction_io", "portable import storage failed");
  } finally {
    if (succeeded) txCloseChecked(opened.descriptor);
    else txCloseCleanup(opened.descriptor);
  }
}

function secureUnlinkExpected(
  directory: string,
  filename: string,
  expected: Buffer,
): void {
  const opened = openDirectory(directory);
  let succeeded = false;
  try {
    const current = readOptionalRegular(
      directory,
      opened,
      filename,
      MAX_MEMORY_RECORD_BYTES,
    );
    if (current === undefined) {
      succeeded = true;
      return;
    }
    if (!current.equals(expected))
      fail("unexpected_state", "portable import recovery is pending");
    const before = fs.lstatSync(path.join(directory, filename));
    const again = readRegular(
      directory,
      opened,
      filename,
      MAX_MEMORY_RECORD_BYTES,
    );
    const final = fs.lstatSync(path.join(directory, filename));
    if (
      !again.equals(expected) ||
      final.isSymbolicLink() ||
      !final.isFile() ||
      !sameFile(before, final)
    )
      fail("unexpected_state", "portable import recovery is pending");
    assertDirectory(directory, opened);
    fs.unlinkSync(path.join(directory, filename));
    syncDirectory(opened);
    succeeded = true;
  } catch (error) {
    if (error instanceof PortableTransactionError) throw error;
    fail("transaction_io", "portable import storage failed");
  } finally {
    if (succeeded) txCloseChecked(opened.descriptor);
    else txCloseCleanup(opened.descriptor);
  }
}

function parseTombstoneLogBytes(raw: Buffer): Tombstone[] {
  if (raw.length === 0) return [];
  if (raw.length > MAX_AUDIT_LOG_FILE_BYTES || raw[raw.length - 1] !== 0x0a)
    fail("invalid_tombstones", "tombstone log is invalid");
  const rows: Tombstone[] = [];
  const ids = new Set<string>();
  let start = 0;
  for (let index = 0; index < raw.length; index++) {
    if (raw[index] !== 0x0a) continue;
    const line = raw.subarray(start, index);
    if (line.length === 0 || line.length > MAX_TOMBSTONE_LOG_LINE_BYTES)
      fail("invalid_tombstones", "tombstone log is invalid");
    let parsed: unknown;
    try {
      parsed = JSON.parse(fatalUtf8(line)) as unknown;
    } catch {
      fail("invalid_tombstones", "tombstone log is invalid");
    }
    let row: Tombstone;
    try {
      row = validateTombstone(parsed);
    } catch {
      fail("invalid_tombstones", "tombstone log is invalid");
    }
    if (ids.has(row.id)) fail("invalid_tombstones", "tombstone log is invalid");
    ids.add(row.id);
    rows.push(row);
    if (rows.length > MAX_AUDIT_LOG_ENTRIES)
      fail("invalid_tombstones", "tombstone log is invalid");
    start = index + 1;
  }
  return rows;
}

function tombstoneRowEqual(left: Tombstone, right: Tombstone): boolean {
  return canonicalJson(left) === canonicalJson(right);
}

function appendImportedTombstone(root: string, tombstone: Tombstone): void {
  const rootOpened = openDirectory(root);
  const directory = vaultPaths(root).audit;
  const auditOpened = openDirectory(directory);
  const target = path.join(directory, "tombstones.jsonl");
  let descriptor: number | undefined;
  let succeeded = false;
  let preSize = 0;
  try {
    assertDirectory(root, rootOpened);
    assertDirectory(directory, auditOpened);
    const current = readOptionalRegular(
      directory,
      auditOpened,
      "tombstones.jsonl",
      MAX_AUDIT_LOG_FILE_BYTES,
    );
    const currentRaw = current ?? Buffer.alloc(0);
    const rows = parseTombstoneLogBytes(currentRaw);
    const sameId = rows.find((row) => row.id === tombstone.id);
    if (sameId !== undefined) {
      if (!tombstoneRowEqual(sameId, tombstone))
        fail("unexpected_state", "portable import recovery is pending");
      succeeded = true;
      return;
    }
    if (
      rows.some(
        (row) =>
          row.kind === tombstone.kind && row.targetId === tombstone.targetId,
      )
    )
      fail("unexpected_state", "portable import recovery is pending");
    const line = Buffer.from(`${JSON.stringify(tombstone)}\n`, "utf8");
    if (
      line.length - 1 > MAX_TOMBSTONE_LOG_LINE_BYTES ||
      rows.length >= MAX_AUDIT_LOG_ENTRIES ||
      currentRaw.length > MAX_AUDIT_LOG_FILE_BYTES - line.length
    )
      fail("tombstone_limit", "portable import tombstones exceed limits");
    try {
      const before = fs.lstatSync(target);
      if (before.isSymbolicLink() || !before.isFile())
        fail("invalid_tombstones", "tombstone log is invalid");
      descriptor = fs.openSync(target, fs.constants.O_RDWR | noFollow());
      const opened = fs.fstatSync(descriptor);
      if (!sameFile(before, opened))
        fail("invalid_tombstones", "tombstone log is invalid");
      preSize = opened.size;
    } catch (error) {
      if (error instanceof PortableTransactionError) throw error;
      if (errorCode(error) !== "ENOENT") throw error;
      assertDirectory(root, rootOpened);
      assertDirectory(directory, auditOpened);
      descriptor = fs.openSync(
        target,
        fs.constants.O_RDWR |
          fs.constants.O_CREAT |
          fs.constants.O_EXCL |
          noFollow(),
        TRANSACTION_FILE_MODE,
      );
      preSize = 0;
    }
    assertDirectory(root, rootOpened);
    assertDirectory(directory, auditOpened);
    const opened = fs.fstatSync(descriptor);
    const openedRaw = readExact(descriptor, opened.size);
    if (!openedRaw.equals(currentRaw))
      fail("unexpected_state", "portable import recovery is pending");
    tightenPrivate(descriptor, TRANSACTION_FILE_MODE);
    try {
      txWriteAll(descriptor, line, preSize);
      const final = fs.fstatSync(descriptor);
      if (final.size !== preSize + line.length)
        fail("transaction_io", "portable import storage failed");
      fs.fsyncSync(descriptor);
    } catch (error) {
      try {
        fs.ftruncateSync(descriptor, preSize);
        fs.fsyncSync(descriptor);
      } catch {
        // Any surviving partial row is rejected by recovery.
      }
      throw error;
    }
    const finalStats = fs.fstatSync(descriptor);
    const pathStats = fs.lstatSync(target);
    if (
      pathStats.isSymbolicLink() ||
      !pathStats.isFile() ||
      !sameFile(finalStats, pathStats)
    )
      fail("unexpected_state", "portable import recovery is pending");
    const finalRaw = readExact(descriptor, finalStats.size);
    const finalRows = parseTombstoneLogBytes(finalRaw);
    if (!tombstoneRowEqual(finalRows.at(-1)!, tombstone))
      fail("unexpected_state", "portable import recovery is pending");
    txCloseChecked(descriptor);
    descriptor = undefined;
    syncDirectory(auditOpened);
    assertDirectory(root, rootOpened);
    assertDirectory(directory, auditOpened);
    succeeded = true;
  } catch (error) {
    if (descriptor !== undefined) txCloseCleanup(descriptor);
    if (error instanceof PortableTransactionError) throw error;
    fail("transaction_io", "portable import storage failed");
  } finally {
    if (succeeded) {
      let closeFailed = false;
      try {
        txCloseChecked(auditOpened.descriptor);
      } catch {
        closeFailed = true;
      } finally {
        try {
          txCloseChecked(rootOpened.descriptor);
        } catch {
          closeFailed = true;
        }
      }
      if (closeFailed) fail("transaction_io", "portable import storage failed");
    } else {
      txCloseCleanup(auditOpened.descriptor);
      txCloseCleanup(rootOpened.descriptor);
    }
  }
}

function validateStageAuthority(
  intent: PortableImportIntent,
  incoming: MemBundle,
  prior: PortableImportPriorStage,
): {
  priorById: Map<string, PortableImportPriorStage["records"][number]>;
  incomingById: Map<string, MemoryRecordV1>;
  incomingTombstoneById: Map<string, Tombstone>;
} {
  if (
    incoming.vaultId !== intent.preManifest.vaultId ||
    prior.vaultId !== intent.preManifest.vaultId ||
    hash(serializeMemFile(incoming)) !== intent.sourceHash ||
    dataHash({
      actions: intent.actions,
      actionCount: intent.actions.length,
    }) !== intent.actionDigest
  )
    fail("invalid_stage", "portable import stage is invalid");
  const reconstructedPlan = assemblePlan(
    {
      schema: PORTABLE_PLAN_SCHEMA,
      operation: "import",
      vaultId: intent.preManifest.vaultId,
      preparedAt: intent.preparedAt,
      locationHash: intent.locationHash,
      sourceHash: intent.sourceHash,
      destinationHash: intent.destinationHash,
      actionDigest: intent.actionDigest,
      outputHash: intent.outputHash,
      counts: clone(intent.counts),
      actions: clone(intent.actions),
      conflicts: clone(intent.conflicts),
      committable: intent.committable,
      secretReviewRequired: intent.secretReviewRequired,
    },
    incoming,
  );
  const rederived = deriveImportAuthority(
    prior.inventory,
    prior.tombstones,
    incoming,
  );
  if (
    reconstructedPlan.planHash !== intent.planHash ||
    rederived.actionCount !== intent.counts.actions ||
    rederived.conflictCount !== intent.counts.conflicts ||
    canonicalJson(rederived.actions) !== canonicalJson(intent.actions) ||
    canonicalJson(rederived.conflicts) !== canonicalJson(intent.conflicts) ||
    intent.counts.records !== incoming.records.length ||
    intent.counts.tombstones !== incoming.tombstones.length ||
    !intent.committable ||
    intent.conflicts.length !== 0
  )
    fail("invalid_stage", "portable import stage is invalid");
  const priorById = new Map(
    prior.records.map((entry) => [entry.record.id, entry]),
  );
  const incomingById = new Map(
    incoming.records.map((record) => [record.id, record]),
  );
  const incomingTombstoneById = new Map(
    incoming.tombstones.map((row) => [row.id, row]),
  );
  const deletedMemoryIds = new Set(
    prior.tombstones
      .filter((row) => row.kind === "memory")
      .map((row) => row.targetId),
  );
  for (const action of intent.actions) {
    if (action.kind !== "tombstone_add") continue;
    const row = incomingTombstoneById.get(action.id);
    if (row?.kind === "memory") deletedMemoryIds.add(row.targetId);
  }
  const expectedPrior = new Set<string>();
  const inventoryById = new Map(
    prior.inventory.map((entry) => [entry.id, entry]),
  );
  for (const action of intent.actions) {
    if (action.kind === "add") {
      const record = incomingById.get(action.id);
      if (
        record === undefined ||
        inventoryById.has(action.id) ||
        deletedMemoryIds.has(action.id) ||
        record.contentHash !== action.postHash ||
        record.version !== action.postVersion
      )
        fail("invalid_stage", "portable import stage is invalid");
    } else if (action.kind === "update") {
      const before = priorById.get(action.id);
      const after = incomingById.get(action.id);
      expectedPrior.add(action.id);
      if (
        before === undefined ||
        after === undefined ||
        deletedMemoryIds.has(action.id) ||
        before.record.status !== "active" ||
        before.record.contentHash !== action.preHash ||
        before.record.version !== action.preVersion ||
        after.contentHash !== action.postHash ||
        after.version !== action.postVersion
      )
        fail("invalid_stage", "portable import stage is invalid");
      const inventory = inventoryById.get(action.id);
      if (
        inventory === undefined ||
        inventory.contentHash !== before.record.contentHash ||
        inventory.version !== before.record.version ||
        after.version <= before.record.version
      )
        fail("invalid_stage", "portable import stage is invalid");
      try {
        assertSensitivityNotLowered(
          before.record.sensitivity,
          after.sensitivity,
        );
      } catch {
        fail("invalid_stage", "portable import stage is invalid");
      }
    } else if (action.kind === "delete") {
      const before = priorById.get(action.id);
      expectedPrior.add(action.id);
      if (
        before === undefined ||
        !deletedMemoryIds.has(action.id) ||
        before.record.contentHash !== action.preHash ||
        before.record.version !== action.preVersion
      )
        fail("invalid_stage", "portable import stage is invalid");
      const inventory = inventoryById.get(action.id);
      if (
        inventory === undefined ||
        inventory.contentHash !== before.record.contentHash ||
        inventory.version !== before.record.version
      )
        fail("invalid_stage", "portable import stage is invalid");
    } else {
      const row = incomingTombstoneById.get(action.id);
      if (
        row === undefined ||
        row.targetId !== action.targetId ||
        dataHash(row) !== action.postHash
      )
        fail("invalid_stage", "portable import stage is invalid");
      if (
        prior.tombstones.some(
          (existing) =>
            existing.id === row.id ||
            (existing.kind === row.kind && existing.targetId === row.targetId),
        )
      )
        fail("invalid_stage", "portable import stage is invalid");
    }
  }
  if (
    prior.records.length !== expectedPrior.size ||
    prior.records.some((entry) => !expectedPrior.has(entry.record.id))
  )
    fail("invalid_stage", "portable import stage is invalid");
  return { priorById, incomingById, incomingTombstoneById };
}

function assertTombstonePrefix(
  current: readonly Tombstone[],
  prior: readonly Tombstone[],
  appended: readonly Tombstone[],
): void {
  if (current.length !== prior.length + appended.length)
    fail("unexpected_state", "portable import recovery is pending");
  for (let index = 0; index < prior.length; index++) {
    if (!tombstoneRowEqual(current[index]!, prior[index]!))
      fail("unexpected_state", "portable import recovery is pending");
  }
  for (let index = 0; index < appended.length; index++) {
    if (!tombstoneRowEqual(current[prior.length + index]!, appended[index]!))
      fail("unexpected_state", "portable import recovery is pending");
  }
}

function currentTombstones(root: string): Tombstone[] {
  const audit = vaultPaths(root).audit;
  const bytes = readOptionalBoundFile(
    audit,
    "tombstones.jsonl",
    MAX_AUDIT_LOG_FILE_BYTES,
  );
  return parseTombstoneLogBytes(bytes ?? Buffer.alloc(0));
}

function manifestFromBytes(bytes: Buffer): VaultManifest {
  try {
    const value: unknown = JSON.parse(fatalUtf8(bytes)) as unknown;
    validateVaultManifest(value);
    return clone(value);
  } catch {
    fail("unexpected_state", "portable import recovery is pending");
  }
}

function manifestEqual(left: VaultManifest, right: VaultManifest): boolean {
  return canonicalJson(left) === canonicalJson(right);
}

function rollForwardImport(
  root: string,
  intent: PortableImportIntent,
  committedAt: string,
): PortableImportResult {
  cleanupRecoveryPublishTemps(root);
  const incoming = readIncomingStage(root, intent);
  const prior = readPriorStage(root, intent);
  const authority = validateStageAuthority(intent, incoming, prior);
  const currentManifestBytes = requiredBoundFile(
    root,
    "manifest.json",
    MAX_MANIFEST_BYTES,
  );
  const currentManifest = manifestFromBytes(currentManifestBytes);
  const currentManifestHash = hash(currentManifestBytes);
  if (!(
    (currentManifestHash === intent.manifestPreFileHash &&
      manifestEqual(currentManifest, intent.preManifest)) ||
    (currentManifestHash === intent.manifestPostFileHash &&
      manifestEqual(currentManifest, intent.postManifest))
  ))
    fail("unexpected_state", "portable import recovery is pending");

  const projectionAtAdmission = readOptionalBoundFile(
    vaultPaths(root).index,
    "projection.json",
    SAFETY.maxAggregateBytes,
  );
  const projectionAtAdmissionHash =
    projectionAtAdmission === undefined
      ? absentHash()
      : hash(projectionAtAdmission);
  if (
    projectionAtAdmissionHash !== intent.projectionPreHash &&
    projectionAtAdmissionHash !== intent.projectionPostHash
  )
    fail("unexpected_state", "portable import recovery is pending");

  const appended: Tombstone[] = [];
  const tombstoneActions = intent.actions.filter(
    (action) => action.kind === "tombstone_add",
  );
  const currentAtStart = currentTombstones(root);
  if (currentAtStart.length < prior.tombstones.length)
    fail("unexpected_state", "portable import recovery is pending");
  for (let index = 0; index < prior.tombstones.length; index++) {
    if (!tombstoneRowEqual(currentAtStart[index]!, prior.tombstones[index]!))
      fail("unexpected_state", "portable import recovery is pending");
  }
  const existingSuffix = currentAtStart.slice(prior.tombstones.length);
  if (existingSuffix.length > tombstoneActions.length)
    fail("unexpected_state", "portable import recovery is pending");
  for (let index = 0; index < existingSuffix.length; index++) {
    const expected = authority.incomingTombstoneById.get(
      tombstoneActions[index]!.id,
    );
    if (
      expected === undefined ||
      !tombstoneRowEqual(existingSuffix[index]!, expected)
    )
      fail("unexpected_state", "portable import recovery is pending");
    appended.push(expected);
  }
  for (
    let actionIndex = existingSuffix.length;
    actionIndex < tombstoneActions.length;
    actionIndex++
  ) {
    const action = tombstoneActions[actionIndex]!;
    const row = authority.incomingTombstoneById.get(action.id)!;
    const current = currentTombstones(root);
    assertTombstonePrefix(current, prior.tombstones, appended);
    appendImportedTombstone(root, row);
    appended.push(row);
  }
  assertTombstonePrefix(currentTombstones(root), prior.tombstones, appended);

  const historyActions = intent.actions.filter(
    (action) => action.kind === "update" || action.kind === "delete",
  );
  for (const action of historyActions) {
    const record = authority.priorById.get(action.id)!.record;
    const desired = Buffer.from(JSON.stringify(record, null, 2), "utf8");
    securePublishFile(
      vaultPaths(root).historyMemories,
      historyFileName(record),
      undefined,
      desired,
    );
  }

  for (const action of intent.actions) {
    if (action.kind !== "add" && action.kind !== "update") continue;
    const record = authority.incomingById.get(action.id)!;
    const desired = renderRecordMarkdown(record);
    const expected =
      action.kind === "update"
        ? Buffer.from(
            authority.priorById.get(action.id)!.canonicalBase64,
            "base64",
          )
        : undefined;
    securePublishFile(
      vaultPaths(root).memories,
      `${action.id}.md`,
      expected,
      desired,
    );
  }
  for (const action of intent.actions) {
    if (action.kind !== "delete") continue;
    secureUnlinkExpected(
      vaultPaths(root).memories,
      `${action.id}.md`,
      Buffer.from(
        authority.priorById.get(action.id)!.canonicalBase64,
        "base64",
      ),
    );
  }

  const finalState = readStrictPortableVaultState(root);
  const finalOutputHash = dataHash({
    records: finalState.records.map(({ record }) => record),
    tombstones: finalState.authoritativeTombstones
      .slice()
      .sort(
        (left, right) =>
          ordinal(left.kind, right.kind) ||
          ordinal(left.targetId, right.targetId) ||
          ordinal(left.id, right.id),
      ),
  });
  if (finalOutputHash !== intent.outputHash)
    fail("unexpected_state", "portable import recovery is pending");
  const expectedProjection = projectedBytes(
    finalState.records.map(({ record }) => record),
    finalState.authoritativeTombstones,
  );
  if (hash(expectedProjection) !== intent.projectionPostHash)
    fail("invalid_journal", "portable import journal is invalid");
  const projectionDirectory = vaultPaths(root).index;
  const projectionCurrent = readOptionalBoundFile(
    projectionDirectory,
    "projection.json",
    SAFETY.maxAggregateBytes,
  );
  const projectionHash =
    projectionCurrent === undefined ? absentHash() : hash(projectionCurrent);
  if (
    projectionHash !== intent.projectionPreHash &&
    projectionHash !== intent.projectionPostHash
  )
    fail("unexpected_state", "portable import recovery is pending");
  if (projectionHash !== intent.projectionPostHash) {
    securePublishFile(
      projectionDirectory,
      "projection.json",
      projectionCurrent,
      expectedProjection,
    );
    const rebuiltHash = optionalFileHash(
      projectionDirectory,
      "projection.json",
      SAFETY.maxAggregateBytes,
    );
    if (rebuiltHash !== intent.projectionPostHash)
      fail("unexpected_state", "portable import recovery is pending");
  }

  const desiredManifestBytes = exactManifestBytes(intent.postManifest);
  if (currentManifestHash !== intent.manifestPostFileHash) {
    securePublishFile(
      root,
      "manifest.json",
      currentManifestBytes,
      desiredManifestBytes,
    );
  }
  const committedManifestBytes = requiredBoundFile(
    root,
    "manifest.json",
    MAX_MANIFEST_BYTES,
  );
  if (hash(committedManifestBytes) !== intent.manifestPostFileHash)
    fail("unexpected_state", "portable import recovery is pending");

  const journal = parseImportJournal(root);
  if (journal.pending?.transactionId === intent.transactionId) {
    appendJournalRow(root, {
      schema: PORTABLE_IMPORT_JOURNAL_SCHEMA,
      type: "commit",
      transactionId: intent.transactionId,
      intentHash: dataHash(intent),
      committedAt: canonicalIso(committedAt),
    });
  } else if (!journal.completedTransactionIds.has(intent.transactionId)) {
    fail("invalid_journal", "portable import journal is invalid");
  }

  const recordsAdded = intent.actions.filter(
    (entry) => entry.kind === "add",
  ).length;
  const recordsUpdated = intent.actions.filter(
    (entry) => entry.kind === "update",
  ).length;
  const recordsDeleted = intent.actions.filter(
    (entry) => entry.kind === "delete",
  ).length;
  return {
    transactionId: intent.transactionId,
    actionsApplied: intent.actions.length,
    recordsAdded,
    recordsUpdated,
    recordsDeleted,
    tombstonesAdded: tombstoneActions.length,
    indexRevision: intent.postManifest.indexRevision,
    cleanupPending: !cleanupStage(root, intent.transactionId),
  };
}

function makeIntent(input: {
  root: string;
  prepared: PreparedPortablePlan;
  state: StrictPortableVaultState;
  derived: ImportDerivation;
  transactionId: string;
  admittedAt: string;
  incomingStageHash: string;
  priorStageHash: string;
}): PortableImportIntent {
  const preManifest = clone(input.state.manifest);
  const postManifest: VaultManifest = {
    ...clone(preManifest),
    updatedAt: input.admittedAt,
    indexRevision: preManifest.indexRevision + 1,
  };
  validateVaultManifest(postManifest);
  const manifestPreBytes = requiredBoundFile(
    input.root,
    "manifest.json",
    MAX_MANIFEST_BYTES,
  );
  const manifestPostBytes = exactManifestBytes(postManifest);
  const projectionPreHash = optionalFileHash(
    vaultPaths(input.root).index,
    "projection.json",
    SAFETY.maxAggregateBytes,
  );
  const projectionPostHash = hash(
    projectedBytes(input.derived.outputRecords, input.derived.outputTombstones),
  );
  const intent: PortableImportIntent = {
    schema: PORTABLE_IMPORT_JOURNAL_SCHEMA,
    type: "intent",
    transactionId: input.transactionId,
    admittedAt: input.admittedAt,
    preparedAt: input.prepared.plan.preparedAt,
    locationHash: input.prepared.plan.locationHash,
    planHash: input.prepared.plan.planHash,
    sourceHash: input.prepared.plan.sourceHash,
    destinationHash: input.prepared.plan.destinationHash,
    outputHash: input.prepared.plan.outputHash,
    actionDigest: input.prepared.plan.actionDigest,
    counts: clone(input.prepared.plan.counts),
    conflicts: clone(input.prepared.plan.conflicts),
    committable: input.prepared.plan.committable,
    secretReviewRequired: input.prepared.plan.secretReviewRequired,
    incomingStageHash: input.incomingStageHash,
    priorStageHash: input.priorStageHash,
    manifestPreFileHash: hash(manifestPreBytes),
    manifestPostFileHash: hash(manifestPostBytes),
    projectionPreHash,
    projectionPostHash,
    actions: clone(input.prepared.plan.actions),
    preManifest,
    postManifest,
  };
  const validated = validateIntent(intent);
  if (
    Buffer.byteLength(canonicalJson(validated), "utf8") + 1 >
    MAX_PORTABLE_IMPORT_INTENT_BYTES
  )
    fail("intent_too_large", "portable import intent is too large");
  return validated;
}

function preflightTombstoneCapacity(
  root: string,
  prior: readonly Tombstone[],
  incoming: ReadonlyMap<string, Tombstone>,
  actions: readonly PortableAction[],
): void {
  const persisted = readOptionalBoundFile(
    vaultPaths(root).audit,
    "tombstones.jsonl",
    MAX_AUDIT_LOG_FILE_BYTES,
  );
  const persistedBytes = persisted ?? Buffer.alloc(0);
  const persistedRows = parseTombstoneLogBytes(persistedBytes);
  if (
    persistedRows.length !== prior.length ||
    persistedRows.some((row, index) => !tombstoneRowEqual(row, prior[index]!))
  )
    fail("unexpected_state", "portable import recovery is pending");
  let bytes = persistedBytes.length;
  let count = prior.length;
  for (const action of actions) {
    if (action.kind !== "tombstone_add") continue;
    const row = incoming.get(action.id);
    if (row === undefined)
      fail("invalid_stage", "portable import stage is invalid");
    const lineBytes = Buffer.byteLength(`${JSON.stringify(row)}\n`, "utf8");
    if (
      lineBytes - 1 > MAX_TOMBSTONE_LOG_LINE_BYTES ||
      count >= MAX_AUDIT_LOG_ENTRIES ||
      bytes > MAX_AUDIT_LOG_FILE_BYTES - lineBytes
    )
      fail("tombstone_limit", "portable import tombstones exceed limits");
    bytes += lineBytes;
    count++;
  }
}

function buildPriorStage(
  root: string,
  state: StrictPortableVaultState,
  derived: ImportDerivation,
): PortableImportPriorStage {
  const stateById = new Map(
    state.records.map((entry) => [entry.record.id, entry]),
  );
  const records = derived.actions
    .filter((action) => action.kind === "update" || action.kind === "delete")
    .map((action) => {
      const entry = stateById.get(action.id);
      const canonical = readCanonicalRecord(
        root,
        state.manifest.vaultId,
        action.id,
      );
      if (
        entry === undefined ||
        canonical === undefined ||
        hash(canonical.bytes) !== entry.rawHash ||
        canonicalJson(canonical.record) !== canonicalJson(entry.record)
      )
        fail("unexpected_state", "portable import recovery is pending");
      return {
        record: clone(entry.record),
        canonicalBase64: canonical.bytes.toString("base64"),
        canonicalHash: entry.rawHash,
      };
    })
    .sort((left, right) => ordinal(left.record.id, right.record.id));
  return {
    schema: PORTABLE_IMPORT_PRIOR_SCHEMA,
    vaultId: state.manifest.vaultId,
    records,
    inventory: state.records
      .map(({ record }) => ({
        id: record.id,
        version: record.version,
        contentHash: record.contentHash,
        status: record.status,
        sensitivity: record.sensitivity,
      }))
      .sort((left, right) => ordinal(left.id, right.id)),
    tombstones: clone(state.tombstones),
  };
}

function cleanupCompletedAndOrphanStages(
  root: string,
  journal: ParsedImportJournal,
): boolean {
  const bound = openBoundPrivateChild(root, TRANSACTION_DIRECTORY, false);
  if (bound === undefined) return true;
  let clean = true;
  let succeeded = false;
  try {
    assertNoUnownedPublishTemps(bound.path, bound.opened);
    const restorePlans = openBoundPrivateChild(
      bound.path,
      BACKUP_RESTORE_PLAN_REGISTRY,
      false,
    );
    if (restorePlans !== undefined) {
      let registryValid = false;
      try {
        const planNames = fs.readdirSync(restorePlans.path).sort(ordinal);
        if (
          planNames.length > MAX_BACKUP_RESTORE_PLANS ||
          planNames.some((name) => !/^[0-9a-f]{64}\.restore\.json$/.test(name))
        )
          return false;
        for (const name of planNames) {
          const bytes = requiredBoundFile(
            restorePlans.path,
            name,
            MAX_BACKUP_RESTORE_PLAN_BYTES,
            TRANSACTION_FILE_MODE,
          );
          let value: unknown;
          try {
            value = JSON.parse(fatalUtf8(bytes)) as unknown;
          } catch {
            return false;
          }
          let prepared;
          try {
            prepared = validatePreparedIsolatedRestore(value);
          } catch {
            return false;
          }
          if (
            name !== `${prepared.planHash}.restore.json` ||
            !bytes.equals(Buffer.from(`${JSON.stringify(prepared)}\n`, "utf8"))
          )
            return false;
        }
        registryValid = true;
      } finally {
        closeBoundDirectory(restorePlans, registryValid);
      }
    }
    const names = fs.readdirSync(bound.path).sort(ordinal);
    if (names.length > MAX_PORTABLE_IMPORT_JOURNAL_ROWS + 2) return false;
    for (const name of names) {
      if (name === JOURNAL_FILE || name === BACKUP_RESTORE_PLAN_REGISTRY)
        continue;
      if (!/^ptx_[0-9a-f]{32}$/.test(name)) return false;
      if (journal.pending?.transactionId === name) continue;
      if (!journal.completedTransactionIds.has(name)) return false;
      if (!cleanupStage(root, name)) clean = false;
    }
    succeeded = clean;
    return clean;
  } catch {
    return false;
  } finally {
    closeBoundDirectory(bound, succeeded);
  }
}

function compactCompletedJournal(
  root: string,
  journal: ParsedImportJournal,
): ParsedImportJournal {
  if (journal.pending !== undefined) return journal;
  const last = journal.rows.at(-1);
  if (last === undefined || last.type === "checkpoint") return journal;
  if (last.type !== "commit")
    fail("invalid_journal", "portable import journal is invalid");
  const lastIntent = [...journal.rows]
    .reverse()
    .find(
      (row): row is PortableImportIntent =>
        row.type === "intent" && row.transactionId === last.transactionId,
    );
  if (lastIntent === undefined || dataHash(lastIntent) !== last.intentHash)
    fail("invalid_journal", "portable import journal is invalid");
  const raw = journalBytes(root);
  const recentOutcomes: PortableImportOutcomeBinding[] = [];
  const remember = (outcome: PortableImportOutcomeBinding): void => {
    const previous = recentOutcomes.findIndex(
      (entry) =>
        entry.transactionId === outcome.transactionId ||
        entry.planHash === outcome.planHash,
    );
    if (previous >= 0) recentOutcomes.splice(previous, 1);
    recentOutcomes.push(outcome);
    if (recentOutcomes.length > MAX_PORTABLE_RECENT_OUTCOMES)
      recentOutcomes.shift();
  };
  for (const row of journal.rows) {
    if (row.type === "checkpoint") {
      for (const outcome of row.recentOutcomes ?? [
        { transactionId: row.transactionId, planHash: row.planHash },
      ])
        remember(outcome);
      continue;
    }
    if (
      row.type === "intent" &&
      journal.completedTransactionIds.has(row.transactionId)
    )
      remember({ transactionId: row.transactionId, planHash: row.planHash });
  }
  const checkpoint: PortableImportCheckpoint = {
    schema: PORTABLE_IMPORT_JOURNAL_SCHEMA,
    type: "checkpoint",
    transactionId: last.transactionId,
    intentHash: last.intentHash,
    priorJournalHash: hash(raw),
    planHash: lastIntent.planHash,
    sourceHash: lastIntent.sourceHash,
    destinationHash: lastIntent.destinationHash,
    outputHash: lastIntent.outputHash,
    actionDigest: lastIntent.actionDigest,
    actionCount: lastIntent.actions.length,
    committedAt: last.committedAt,
    recentOutcomes,
  };
  const desired = Buffer.from(`${canonicalJson(checkpoint)}\n`, "utf8");
  securePublishFile(transactionRoot(root), JOURNAL_FILE, raw, desired);
  return parseImportJournal(root);
}

export function commitPreparedPortableImport(input: {
  root: string;
  prepared: PreparedPortablePlan;
  admittedAt: string;
}): PortableImportResult {
  let transactionId: string | undefined;
  let intentDurable = false;
  let intendedRow: PortableImportIntent | undefined;
  let transactionRootInitiallyPresent = true;
  try {
    if (
      input.prepared.plan.operation !== "import" ||
      !input.prepared.plan.committable ||
      input.prepared.plan.counts.conflicts !== 0 ||
      input.prepared.plan.counts.actions > MAX_PORTABLE_PLAN_ACTIONS
    )
      fail("not_committable", "portable import plan is not committable");
    try {
      fs.lstatSync(transactionRoot(input.root));
    } catch (error) {
      if (errorCode(error) !== "ENOENT") throw error;
      transactionRootInitiallyPresent = false;
    }
    let journal = parseImportJournal(input.root);
    if (journal.pending !== undefined)
      fail("recovery_pending", "portable import recovery is pending");
    if (!cleanupCompletedAndOrphanStages(input.root, journal))
      fail("cleanup_pending", "portable import cleanup is pending");
    journal = compactCompletedJournal(input.root, journal);
    if (journal.pending !== undefined)
      fail("recovery_pending", "portable import recovery is pending");
    const state = readStrictPortableVaultState(input.root);
    if (state.destinationHash !== input.prepared.plan.destinationHash)
      fail("stale_plan", "portable plan is stale");
    const derived = deriveImport(state, input.prepared.bundle);
    if (
      derived.conflictCount !== 0 ||
      derived.actionCount > MAX_PORTABLE_PLAN_ACTIONS ||
      dataHash({
        actions: derived.actions,
        actionCount: derived.actionCount,
      }) !== input.prepared.plan.actionDigest ||
      dataHash({
        records: derived.outputRecords,
        tombstones: derived.outputTombstones,
      }) !== input.prepared.plan.outputHash
    )
      fail("stale_plan", "portable plan is stale");
    assertFinalStrictOutputFits(
      state,
      derived,
      input.prepared.bundle,
      canonicalIso(input.admittedAt),
    );
    projectedBytes(derived.outputRecords, derived.outputTombstones);
    const prior = buildPriorStage(input.root, state, derived);
    priorStageBytes(prior);
    preflightHistory(input.root, prior.records);
    const incomingTombstones = new Map(
      input.prepared.bundle.tombstones.map((row) => [row.id, row]),
    );
    preflightTombstoneCapacity(
      input.root,
      state.tombstones,
      incomingTombstones,
      derived.actions,
    );
    transactionId = `ptx_${randomBytes(16).toString("hex")}`;
    const stageHashes = createStages({
      root: input.root,
      transactionId,
      bundle: input.prepared.bundle,
      prior,
    });
    const intent = makeIntent({
      root: input.root,
      prepared: input.prepared,
      state,
      derived,
      transactionId,
      admittedAt: canonicalIso(input.admittedAt),
      ...stageHashes,
    });
    intendedRow = intent;
    const freshState = readStrictPortableVaultState(input.root);
    const freshManifestBytes = requiredBoundFile(
      input.root,
      "manifest.json",
      MAX_MANIFEST_BYTES,
    );
    const freshProjectionHash = optionalFileHash(
      vaultPaths(input.root).index,
      "projection.json",
      SAFETY.maxAggregateBytes,
    );
    if (
      freshState.destinationHash !== input.prepared.plan.destinationHash ||
      hash(freshManifestBytes) !== intent.manifestPreFileHash ||
      freshProjectionHash !== intent.projectionPreHash
    )
      fail("stale_plan", "portable plan is stale");
    appendJournalRow(input.root, intent);
    intentDurable = true;
    return rollForwardImport(input.root, intent, input.admittedAt);
  } catch (error) {
    if (!intentDurable && transactionId !== undefined) {
      try {
        const observed = parseImportJournal(input.root).pending;
        if (
          intendedRow !== undefined &&
          observed?.transactionId === transactionId &&
          dataHash(observed) === dataHash(intendedRow)
        )
          intentDurable = true;
        else if (observed !== undefined) intentDurable = true;
      } catch {
        // Ambiguous journal state after append admission is fail-closed. The
        // internal stages are retained so a repaired reader can recover.
        if (intendedRow !== undefined) intentDurable = true;
      }
    }
    if (!intentDurable && transactionId !== undefined) {
      const stageClean = cleanupStage(input.root, transactionId);
      if (stageClean && !transactionRootInitiallyPresent)
        cleanupOwnedEmptyTransactionRoot(input.root);
    }
    if (intentDurable)
      fail("recovery_pending", "portable import recovery is pending");
    if (error instanceof PortableTransactionError) throw error;
    fail("import_failed", "portable import failed");
  }
}

export interface PortableRecoveryObservation {
  result: PortableRecoveryResult;
  transition?: Readonly<{ transactionId: string; planHash: string }>;
}

export function recoverPortableImportTransactionsWithObservation(
  root: string,
  nowIso: string,
): PortableRecoveryObservation {
  try {
    canonicalIso(nowIso);
    const journal = parseImportJournal(root);
    if (journal.pending !== undefined) {
      const intent = journal.pending;
      const result = rollForwardImport(root, intent, nowIso);
      return {
        result: {
          recovered: true,
          transactionId: result.transactionId,
          committed: true,
          cleanupPending: result.cleanupPending,
        },
        ...(result.transactionId === intent.transactionId
          ? {
              transition: {
                transactionId: intent.transactionId,
                planHash: intent.planHash,
              },
            }
          : {}),
      };
    }
    const clean = cleanupCompletedAndOrphanStages(root, journal);
    if (clean) compactCompletedJournal(root, journal);
    return {
      result: {
        recovered: false,
        committed: journal.completedTransactionIds.size > 0,
        cleanupPending: !clean,
      },
    };
  } catch (error) {
    if (error instanceof PortableTransactionError) throw error;
    fail("recovery_pending", "portable import recovery is pending");
  }
}

export function recoverPortableImportTransactions(
  root: string,
  nowIso: string,
): PortableRecoveryResult {
  return recoverPortableImportTransactionsWithObservation(root, nowIso).result;
}

function publicDigest(value: string): string {
  if (!/^[0-9a-f]{64}$/.test(value))
    fail("invalid_input", "portable request is invalid");
  return value;
}

function portableExportActivityIdFromFilenameHash(input: {
  filenameHash: string;
  locationHash: string;
  outputHash: string;
  planHash: string;
}): string {
  return hash(
    canonicalJson({
      domain: "memori-portable-export-activity-id/1",
      filenameHash: publicDigest(input.filenameHash),
      locationHash: publicDigest(input.locationHash),
      outputHash: publicDigest(input.outputHash),
      planHash: publicDigest(input.planHash),
    }),
  );
}

export function portableExportActivityId(input: {
  filename: string;
  locationHash: string;
  outputHash: string;
  planHash: string;
}): string {
  const fields = exactOwnData(
    input,
    ["filename", "locationHash", "outputHash", "planHash"],
    [],
    "invalid_input",
    "portable request is invalid",
  );
  return portableExportActivityIdFromFilenameHash({
    filenameHash: hash(validatePortableFilename(fields.get("filename"))),
    locationHash: requireString(
      fields,
      "locationHash",
      "invalid_input",
      "portable request is invalid",
    ),
    outputHash: requireString(
      fields,
      "outputHash",
      "invalid_input",
      "portable request is invalid",
    ),
    planHash: requireString(
      fields,
      "planHash",
      "invalid_input",
      "portable request is invalid",
    ),
  });
}

export function portableImportActivityId(transactionId: string): string {
  if (
    typeof transactionId !== "string" ||
    !/^ptx_[0-9a-f]{32}$/.test(transactionId)
  )
    fail("invalid_input", "portable request is invalid");
  return portableImportOperationIdentity(transactionId);
}

function transactionStagePresent(root: string, transactionId: string): boolean {
  let opened: OpenDirectory | undefined;
  try {
    const directory = stageDirectory(root, transactionId);
    opened = openDirectory(directory);
    const descriptorStats = fs.fstatSync(opened.descriptor);
    assertDirectory(directory, opened);
    if (
      (POSIX_MODES &&
        (descriptorStats.mode & 0o7777) !== TRANSACTION_DIRECTORY_MODE) ||
      (typeof process.getuid === "function" &&
        descriptorStats.uid !== process.getuid())
    )
      fail("recovery_pending", "portable import recovery is pending");
    closeChecked(opened.descriptor);
    opened = undefined;
    return true;
  } catch (error) {
    if (errorCode(error) === "ENOENT") return false;
    return fail("recovery_pending", "portable import recovery is pending");
  } finally {
    if (opened !== undefined) closeCleanup(opened.descriptor);
  }
}

/** Read-only, strict outcome lookup for an import plan. */
export function portableImportOutcomeStatus(
  root: string,
  planHash: string,
): PortableOutcomeStatus {
  const expected = publicDigest(planHash);
  try {
    const journal = parseImportJournal(root);
    if (journal.pending?.planHash === expected) return { status: "pending" };
    let transactionId: string | undefined;
    for (const row of journal.rows) {
      if (row.type === "checkpoint") {
        const outcome = (
          row.recentOutcomes ?? [
            { transactionId: row.transactionId, planHash: row.planHash },
          ]
        ).find((entry) => entry.planHash === expected);
        if (outcome !== undefined) transactionId = outcome.transactionId;
      }
      if (
        row.type === "intent" &&
        row.planHash === expected &&
        journal.completedTransactionIds.has(row.transactionId)
      )
        transactionId = row.transactionId;
    }
    if (transactionId === undefined) return { status: "unknown" };
    return {
      status: transactionStagePresent(root, transactionId)
        ? "cleanup_pending"
        : "committed",
    };
  } catch (error) {
    if (error instanceof PortableTransactionError)
      fail("recovery_pending", "portable import recovery is pending");
    fail("recovery_pending", "portable import recovery is pending");
  }
}

/**
 * Read the bounded durable portable-operation evidence owned by this module.
 * Export rows are admission records, not publication proofs; compacted import
 * rows intentionally omit timestamps because retention no longer binds them.
 */
export function readPortableOperationSnapshot(
  root: string,
): PortableOperationSnapshotV1 {
  try {
    const exports = portableExportOutcomeState(root).rows.map((row) => ({
      kind: "portable_export" as const,
      id: portableExportActivityIdFromFilenameHash({
        filenameHash: row.filenameHash,
        locationHash: row.locationHash,
        outputHash: row.outputHash,
        planHash: row.planHash,
      }),
      state: "recorded_attempt" as const,
      planHash: row.planHash,
      outputHash: row.outputHash,
      preparedAt: row.preparedAt,
    }));
    const exportIds = new Set<string>();
    for (const entry of exports) {
      if (exportIds.has(entry.id))
        fail("recovery_pending", "portable operation snapshot is unavailable");
      exportIds.add(entry.id);
    }

    const journal = parseImportJournal(root);
    const imports: PortableOperationSnapshotImport[] = [];
    const positions = new Map<string, number>();
    const plans = new Map<string, string>();
    const remember = (entry: PortableOperationSnapshotImport): void => {
      const existingPlan = plans.get(entry.transactionId);
      if (existingPlan !== undefined && existingPlan !== entry.planHash)
        fail("recovery_pending", "portable operation snapshot is unavailable");
      const position = positions.get(entry.transactionId);
      if (position === undefined) {
        positions.set(entry.transactionId, imports.length);
        plans.set(entry.transactionId, entry.planHash);
        imports.push(entry);
        return;
      }
      const previous = imports[position]!;
      const rank = (value: PortableOperationSnapshotImport): number =>
        value.state === "compacted_outcome"
          ? 0
          : value.state === "pending"
            ? 1
            : 2;
      if (rank(entry) > rank(previous)) imports[position] = entry;
    };
    const intents = new Map<string, PortableImportIntent>();
    for (const row of journal.rows) {
      if (row.type === "checkpoint") {
        for (const outcome of row.recentOutcomes ?? [
          { transactionId: row.transactionId, planHash: row.planHash },
        ])
          remember({
            kind: "portable_import",
            id: portableImportActivityId(outcome.transactionId),
            transactionId: outcome.transactionId,
            planHash: outcome.planHash,
            state: "compacted_outcome",
          });
      } else if (row.type === "intent") intents.set(row.transactionId, row);
      else {
        const intent = intents.get(row.transactionId);
        if (intent === undefined)
          fail(
            "recovery_pending",
            "portable operation snapshot is unavailable",
          );
        remember({
          kind: "portable_import",
          id: portableImportActivityId(row.transactionId),
          transactionId: row.transactionId,
          planHash: intent.planHash,
          state: transactionStagePresent(root, row.transactionId)
            ? "cleanup_pending"
            : "committed",
          preparedAt: intent.preparedAt,
          admittedAt: intent.admittedAt,
          committedAt: row.committedAt,
        });
      }
    }
    const completed = imports
      .filter((entry) => entry.state !== "pending")
      .slice(-MAX_PORTABLE_RECENT_OUTCOMES);
    const snapshotImports: PortableOperationSnapshotImport[] = [...completed];
    if (journal.pending !== undefined) {
      const intent = journal.pending;
      snapshotImports.push({
        kind: "portable_import",
        id: portableImportActivityId(intent.transactionId),
        transactionId: intent.transactionId,
        planHash: intent.planHash,
        state: "pending",
        preparedAt: intent.preparedAt,
        admittedAt: intent.admittedAt,
      });
    }
    return deepFreeze(
      clone({
        schema: "memori-portable-operation-snapshot/1" as const,
        historicalComplete: false as const,
        coverage: {
          exports: "recent_recorded_attempts" as const,
          exportLimit: 32 as const,
          imports: "current_journal_plus_recent_checkpoint" as const,
          importRecentLimit: 32 as const,
          importPendingLimit: 1 as const,
        },
        exports,
        imports: snapshotImports,
      }),
    );
  } catch (error) {
    if (error instanceof PortableTransactionError) throw error;
    return fail(
      "recovery_pending",
      "portable operation snapshot is unavailable",
    );
  }
}

/** Read-only exact-output lookup for an export plan. */
export function portableExportOutcomeStatus(
  root: string,
  directory: string,
  filename: string,
  planHash: string,
  outputHash: string,
  expectedDirectory?: { dev: number; ino: number },
): PortableOutcomeStatus {
  const expectedPlan = publicDigest(planHash);
  const expectedOutput = publicDigest(outputHash);
  const location = externalLocation(
    root,
    directory,
    filename,
    expectedDirectory,
  );
  const outcome = portableExportOutcomeState(root).rows.find(
    (row) =>
      row.planHash === expectedPlan &&
      row.outputHash === expectedOutput &&
      row.locationHash === location.locationHash &&
      row.filenameHash === hash(filename),
  );
  if (outcome === undefined) return { status: "unknown" };
  try {
    const bundle = readMemFile(directory, filename);
    return {
      status:
        hash(serializeMemFile(bundle)) === expectedOutput
          ? "committed"
          : "unknown",
    };
  } catch {
    return { status: "unknown" };
  }
}
