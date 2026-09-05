import * as fs from "node:fs";
import * as path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { TextDecoder } from "node:util";
import {
  MAX_ASSISTANT_POLICY_BYTES,
  MAX_MEMORY_RECORD_BYTES,
  validateAccessReceipt,
  validateAssistantPolicy,
  validateMemoryRecord,
  validateVaultManifest,
  verifyMemoryRecordHash,
  type AccessReceiptV1,
  type AssistantPolicyV1,
  type MemoryRecordV1,
  type VaultManifest,
} from "@memori/schema";
import {
  MAX_AUDIT_LOG_ENTRIES,
  MAX_AUDIT_LOG_FILE_BYTES,
  MAX_AUDIT_LOG_LINE_BYTES,
  MAX_TOMBSTONE_LOG_LINE_BYTES,
  validateBackupAuditEvent,
  validateTombstone,
  type BackupAuditEventV1,
  type Tombstone,
} from "@memori/audit";
import {
  BACKUP_SAFETY,
  createBackupBundle,
  createBackupBundleV2,
  parseBackupFileAny,
  serializeBackupFileAny,
  validateBackupBundleAny,
  type BackupBundle,
} from "./backup.ts";
import { vaultPaths } from "./persist.ts";
import { ensurePrivateBackupDirectory } from "./manifest.ts";
import { registerStrictRestoreVerifier } from "./backup-restore.ts";
import { loadStrictHandoffSnapshot } from "./handoff-snapshot.ts";

const POSIX_MODES = process.platform !== "win32";
const BACKUP_DIRECTORY_MODE = 0o700n;
const BACKUP_FILE_MODE = 0o600n;
// Exactly six audit leaves exist: three serialized authority logs plus the
// three excluded runtime mutation registries that are only boundary-inspected.
const AUDIT_INVENTORY_LIMIT = 6;

interface DirectoryIdentity {
  dev: bigint;
  ino: bigint;
}

interface FileIdentity extends DirectoryIdentity {
  size: bigint;
  mtimeNs: bigint;
  ctimeNs: bigint;
}

interface BoundDirectory {
  path: string;
  descriptor: number;
  identity: DirectoryIdentity;
  requirePrivate?: boolean;
}

interface CapturedFile {
  path: string;
  identity: FileIdentity;
}

interface AbsentFile {
  path: string;
  directory: BoundDirectory;
}

interface SourceBudget {
  aggregateBytes: number;
  componentBytes: Map<string, number>;
}

interface TargetIdentity {
  kind: "absent" | "present";
  dev?: bigint;
  ino?: bigint;
}

export interface BackupPublicationV1 {
  filename: string;
  vaultId: string;
  sourceRevision: number;
  byteLength: number;
  fileHash: string;
}

function publicationForBytes(
  filename: string,
  bytes: Buffer,
  bundle: BackupBundle,
): BackupPublicationV1 {
  return {
    filename,
    vaultId: bundle.manifest.vaultId,
    sourceRevision: bundle.manifest.source.indexRevision,
    byteLength: bytes.length,
    fileHash: createHash("sha256").update(bytes).digest("hex"),
  };
}

const LOCAL_BACKUP_SNAPSHOT_SCHEMA = "memori-local-backup-snapshot/1";
const LOCAL_BACKUP_ACTIVITY_ID_DOMAIN = "memori-backup-activity-id/1";
// The snapshot observes only the current private backup directory listing;
// it is never a claim of complete backup history (ADR-005).
const LOCAL_BACKUP_ARTIFACT_LIMIT = 32;

export interface LocalBackupSnapshotArtifactV1 {
  kind: "backup_artifact";
  id: string;
  filenameHash: string;
  fileHash: string;
  vaultId: string;
  sourceRevision: number;
  byteLength: number;
}

export interface LocalBackupSnapshotV1 {
  schema: typeof LOCAL_BACKUP_SNAPSHOT_SCHEMA;
  historicalComplete: false;
  coverage: {
    artifacts: "current_artifacts";
    artifactLimit: typeof LOCAL_BACKUP_ARTIFACT_LIMIT;
    aggregateByteLimit: typeof BACKUP_SAFETY.maxAggregateBytes;
    directory: "present" | "absent";
  };
  artifacts: LocalBackupSnapshotArtifactV1[];
}

export class BackupStorageError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(`backup-storage[${code}]: ${message}`);
    this.name = "BackupStorageError";
    this.code = code;
  }
}

function fail(code: string, message: string): never {
  throw new BackupStorageError(code, message);
}

function boundary<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (error instanceof BackupStorageError) throw error;
    return fail("storage_unavailable", "backup storage is unavailable");
  }
}

function errorCode(error: unknown): string | undefined {
  return error !== null &&
    typeof error === "object" &&
    "code" in error &&
    typeof error.code === "string"
    ? error.code
    : undefined;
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

function ordinal(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function requireNoFollow(): number {
  const value = fs.constants.O_NOFOLLOW;
  if (typeof value !== "number" || value === 0)
    fail("unsupported_platform", "secure backup I/O is unavailable");
  return value;
}

function requireDirectoryFlag(): number {
  const value = fs.constants.O_DIRECTORY;
  if (typeof value !== "number" || value === 0)
    fail("unsupported_platform", "secure backup I/O is unavailable");
  return value;
}

function directoryIdentity(stats: fs.BigIntStats): DirectoryIdentity {
  if (!stats.isDirectory() || stats.isSymbolicLink())
    fail("invalid_storage", "backup source storage is invalid");
  return { dev: stats.dev, ino: stats.ino };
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

function sameDirectory(
  left: DirectoryIdentity,
  right: DirectoryIdentity,
): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

function sameFile(left: FileIdentity, right: FileIdentity): boolean {
  return (
    sameDirectory(left, right) &&
    left.size === right.size &&
    left.mtimeNs === right.mtimeNs &&
    left.ctimeNs === right.ctimeNs
  );
}

function closeCleanup(descriptor: number): void {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.closeSync(descriptor);
      return;
    } catch {
      // A bounded retry must not replace the primary sanitized failure.
    }
  }
}

function closeChecked(descriptor: number): void {
  try {
    fs.closeSync(descriptor);
  } catch {
    closeCleanup(descriptor);
    fail("close_failed", "backup file descriptor close failed");
  }
}

function closeDirCleanup(directory: fs.Dir): void {
  try {
    directory.closeSync();
  } catch {
    try {
      directory.closeSync();
    } catch {
      // Preserve the primary failure.
    }
  }
}

function closeDirChecked(directory: fs.Dir): void {
  try {
    directory.closeSync();
  } catch {
    closeDirCleanup(directory);
    fail("close_failed", "backup directory enumeration close failed");
  }
}

function validateSourceRoot(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 4096 ||
    value.includes("\0") ||
    hasUnpairedSurrogate(value)
  )
    fail("invalid_path", "backup source path is invalid");
  return path.resolve(value);
}

function validateDirectoryPath(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 4096 ||
    value.includes("\0") ||
    hasUnpairedSurrogate(value)
  )
    fail("invalid_path", "backup destination path is invalid");
  return value;
}

function validateBackupFilename(value: unknown): string {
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
    !value.endsWith(".mbak")
  )
    fail("invalid_path", "backup file name is invalid");
  const stem = value.slice(0, -5);
  const deviceStem = stem.split(".")[0]?.toLowerCase() ?? "";
  if (
    stem.length === 0 ||
    /[. ]$/.test(stem) ||
    new Set(["con", "prn", "aux", "nul", "clock$"]).has(deviceStem) ||
    /^(?:com|lpt)[1-9]$/.test(deviceStem)
  )
    fail("invalid_path", "backup file name is invalid");
  return value;
}

function assertPrivateDirectoryStats(stats: fs.BigIntStats): void {
  if (!POSIX_MODES) return;
  const currentUid = process.getuid?.();
  if (
    (stats.mode & 0o7777n) !== BACKUP_DIRECTORY_MODE ||
    (currentUid !== undefined && stats.uid !== BigInt(currentUid))
  )
    fail("invalid_parent", "backup destination directory is not private");
}

function openDirectory(
  directoryPath: string,
  requirePrivate = false,
): BoundDirectory {
  const before = fs.lstatSync(directoryPath, { bigint: true });
  const identity = directoryIdentity(before);
  if (requirePrivate) assertPrivateDirectoryStats(before);
  const descriptor = fs.openSync(
    directoryPath,
    fs.constants.O_RDONLY | requireNoFollow() | requireDirectoryFlag(),
  );
  try {
    const opened = fs.fstatSync(descriptor, { bigint: true });
    if (
      !opened.isDirectory() ||
      !sameDirectory(identity, directoryIdentity(opened))
    )
      fail("storage_changed", "backup storage changed during access");
    if (requirePrivate) assertPrivateDirectoryStats(opened);
    return {
      path: directoryPath,
      descriptor,
      identity,
      ...(requirePrivate ? { requirePrivate: true } : {}),
    };
  } catch (error) {
    closeCleanup(descriptor);
    throw error;
  }
}

function assertDirectory(directory: BoundDirectory): void {
  const pathStats = fs.lstatSync(directory.path, { bigint: true });
  const descriptorStats = fs.fstatSync(directory.descriptor, { bigint: true });
  if (
    pathStats.isSymbolicLink() ||
    !pathStats.isDirectory() ||
    !descriptorStats.isDirectory() ||
    !sameDirectory(directory.identity, directoryIdentity(pathStats)) ||
    !sameDirectory(directory.identity, directoryIdentity(descriptorStats))
  )
    fail("storage_changed", "backup storage changed during access");
  if (directory.requirePrivate) {
    assertPrivateDirectoryStats(pathStats);
    assertPrivateDirectoryStats(descriptorStats);
  }
}

function streamInventory(
  directory: BoundDirectory,
  maxEntries: number,
): string[] {
  assertDirectory(directory);
  const names: string[] = [];
  let opened: fs.Dir | undefined;
  let succeeded = false;
  try {
    opened = fs.opendirSync(directory.path);
    for (;;) {
      const entry = opened.readSync();
      if (entry === null) break;
      names.push(entry.name);
      if (names.length > maxEntries)
        fail("entry_limit", "backup source contains too many entries");
    }
    assertDirectory(directory);
    const completed = opened;
    opened = undefined;
    closeDirChecked(completed);
    succeeded = true;
    return names.sort(ordinal);
  } finally {
    if (!succeeded && opened !== undefined) closeDirCleanup(opened);
  }
}

function equalNames(
  left: readonly string[],
  right: readonly string[],
): boolean {
  return (
    left.length === right.length &&
    left.every((name, index) => name === right[index])
  );
}

function chargeSource(
  budget: SourceBudget,
  component: string,
  byteLength: number,
  componentLimit: number,
): void {
  const used = budget.componentBytes.get(component) ?? 0;
  if (
    !Number.isSafeInteger(byteLength) ||
    byteLength < 0 ||
    used > componentLimit - byteLength ||
    budget.aggregateBytes > BACKUP_SAFETY.maxAggregateBytes - byteLength
  )
    fail("source_limit", "backup source exceeds its byte limit");
  budget.componentBytes.set(component, used + byteLength);
  budget.aggregateBytes += byteLength;
}

function readExact(descriptor: number, size: number): Buffer {
  if (!Number.isSafeInteger(size) || size < 0)
    fail("invalid_storage", "backup source storage is invalid");
  const bytes = Buffer.alloc(size);
  let offset = 0;
  while (offset < bytes.length) {
    const remaining = bytes.length - offset;
    const count = fs.readSync(descriptor, bytes, offset, remaining, offset);
    if (!Number.isSafeInteger(count) || count <= 0 || count > remaining)
      fail("read_failed", "backup source read failed");
    offset += count;
  }
  return bytes;
}

function readRegular(
  directory: BoundDirectory,
  filename: string,
  maxBytes: number,
  component: string,
  componentLimit: number,
  budget: SourceBudget,
  captured: CapturedFile[],
): Buffer {
  assertDirectory(directory);
  const filePath = path.join(directory.path, filename);
  const beforeStats = fs.lstatSync(filePath, { bigint: true });
  if (
    beforeStats.isSymbolicLink() ||
    !beforeStats.isFile() ||
    beforeStats.nlink !== 1n ||
    beforeStats.size < 0n ||
    beforeStats.size > BigInt(maxBytes) ||
    beforeStats.size > BigInt(Number.MAX_SAFE_INTEGER)
  )
    fail("invalid_storage", "backup source storage is invalid");
  const before = fileIdentity(beforeStats);
  chargeSource(budget, component, Number(before.size), componentLimit);
  let descriptor: number | undefined;
  let succeeded = false;
  try {
    descriptor = fs.openSync(
      filePath,
      fs.constants.O_RDONLY | requireNoFollow(),
    );
    const openedStats = fs.fstatSync(descriptor, { bigint: true });
    if (
      !openedStats.isFile() ||
      openedStats.nlink !== 1n ||
      !sameFile(before, fileIdentity(openedStats))
    )
      fail("storage_changed", "backup source changed during access");
    const bytes = readExact(descriptor, Number(before.size));
    const finalDescriptor = fs.fstatSync(descriptor, { bigint: true });
    const finalPath = fs.lstatSync(filePath, { bigint: true });
    if (
      !finalDescriptor.isFile() ||
      finalDescriptor.nlink !== 1n ||
      finalPath.isSymbolicLink() ||
      !finalPath.isFile() ||
      finalPath.nlink !== 1n ||
      !sameFile(before, fileIdentity(finalDescriptor)) ||
      !sameFile(before, fileIdentity(finalPath))
    )
      fail("storage_changed", "backup source changed during access");
    assertDirectory(directory);
    const completed = descriptor;
    descriptor = undefined;
    closeChecked(completed);
    captured.push({ path: filePath, identity: before });
    succeeded = true;
    return bytes;
  } finally {
    if (!succeeded && descriptor !== undefined) closeCleanup(descriptor);
  }
}

function readOptionalRegular(
  directory: BoundDirectory,
  filename: string,
  maxBytes: number,
  component: string,
  componentLimit: number,
  budget: SourceBudget,
  captured: CapturedFile[],
  absent: AbsentFile[],
): Buffer | undefined {
  assertDirectory(directory);
  const filePath = path.join(directory.path, filename);
  try {
    fs.lstatSync(filePath, { bigint: true });
  } catch (error) {
    if (errorCode(error) !== "ENOENT") throw error;
    assertDirectory(directory);
    try {
      fs.lstatSync(filePath, { bigint: true });
      fail("storage_changed", "backup source changed during access");
    } catch (secondError) {
      if (secondError instanceof BackupStorageError) throw secondError;
      if (errorCode(secondError) !== "ENOENT") throw secondError;
    }
    assertDirectory(directory);
    absent.push({ path: filePath, directory });
    return undefined;
  }
  try {
    return readRegular(
      directory,
      filename,
      maxBytes,
      component,
      componentLimit,
      budget,
      captured,
    );
  } catch (error) {
    if (errorCode(error) === "ENOENT")
      fail("storage_changed", "backup source changed during access");
    throw error;
  }
}

function fatalUtf8(bytes: Buffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    fail("invalid_source", "backup source data is invalid");
  }
}

function parseJson(bytes: Buffer): unknown {
  try {
    return JSON.parse(fatalUtf8(bytes)) as unknown;
  } catch (error) {
    if (error instanceof BackupStorageError) throw error;
    fail("invalid_source", "backup source data is invalid");
  }
}

function recordBody(raw: string): string {
  const match = raw.match(/^---\n[\s\S]*?\n---\n([\s\S]*)$/);
  return (match?.[1] ?? raw).trim();
}

function parseJsonl<T>(
  bytes: Buffer,
  code: string,
  maxRows: number,
  maxRowBytes: number,
  validate: (value: unknown) => T,
): T[] {
  if (bytes.length === 0) return [];
  if (bytes.at(-1) !== 0x0a) fail(code, "backup source audit log is invalid");
  const rows: T[] = [];
  let start = 0;
  for (let index = 0; index < bytes.length; index++) {
    if (bytes[index] !== 0x0a) continue;
    const line = bytes.subarray(start, index);
    if (line.length === 0 || line.length > maxRowBytes)
      fail(code, "backup source audit log is invalid");
    let row: T;
    try {
      row = validate(parseJson(line));
    } catch (error) {
      if (error instanceof BackupStorageError) throw error;
      fail(code, "backup source audit log is invalid");
    }
    rows.push(row);
    if (rows.length > maxRows) fail(code, "backup source audit log is invalid");
    start = index + 1;
  }
  return rows;
}

function assertCapturedFile(file: CapturedFile): void {
  const stats = fs.lstatSync(file.path, { bigint: true });
  if (
    stats.isSymbolicLink() ||
    !stats.isFile() ||
    stats.nlink !== 1n ||
    !sameFile(file.identity, fileIdentity(stats))
  )
    fail("storage_changed", "backup source changed during access");
}

function assertAbsentFile(file: AbsentFile): void {
  assertDirectory(file.directory);
  try {
    fs.lstatSync(file.path, { bigint: true });
  } catch (error) {
    if (errorCode(error) === "ENOENT") {
      assertDirectory(file.directory);
      return;
    }
    throw error;
  }
  fail("storage_changed", "backup source changed during access");
}

function strictManifest(
  root: BoundDirectory,
  budget: SourceBudget,
  captured: CapturedFile[],
): VaultManifest {
  const bytes = readRegular(
    root,
    "manifest.json",
    BACKUP_SAFETY.maxManifestBytes,
    "manifest",
    BACKUP_SAFETY.maxManifestBytes,
    budget,
    captured,
  );
  const value = parseJson(bytes);
  try {
    validateVaultManifest(value);
  } catch {
    fail("invalid_manifest", "backup source manifest is invalid");
  }
  return value;
}

function strictRecords(
  directory: BoundDirectory,
  vaultId: string,
  budget: SourceBudget,
  captured: CapturedFile[],
): { inventory: string[]; records: MemoryRecordV1[] } {
  const inventory = streamInventory(directory, BACKUP_SAFETY.maxRecords);
  const ids = new Set<string>();
  const records: MemoryRecordV1[] = [];
  for (const filename of inventory) {
    if (!filename.endsWith(".md"))
      fail("invalid_records", "backup source records are invalid");
    const bytes = readRegular(
      directory,
      filename,
      MAX_MEMORY_RECORD_BYTES,
      "records",
      BACKUP_SAFETY.maxRecordsBytes,
      budget,
      captured,
    );
    const value = parseJson(Buffer.from(recordBody(fatalUtf8(bytes)), "utf8"));
    try {
      validateMemoryRecord(value);
      verifyMemoryRecordHash(value);
    } catch {
      fail("invalid_records", "backup source records are invalid");
    }
    if (
      value.vaultId !== vaultId ||
      filename !== `${value.id}.md` ||
      ids.has(value.id)
    )
      fail("invalid_records", "backup source record binding is invalid");
    ids.add(value.id);
    records.push(value);
  }
  return { inventory, records };
}

function strictPolicies(
  directory: BoundDirectory,
  budget: SourceBudget,
  captured: CapturedFile[],
): { inventory: string[]; policies: AssistantPolicyV1[] } {
  const inventory = streamInventory(directory, BACKUP_SAFETY.maxPolicies);
  const assistantIds = new Set<string>();
  const policyIds = new Set<string>();
  const policies: AssistantPolicyV1[] = [];
  for (const filename of inventory) {
    if (!filename.endsWith(".policy.json"))
      fail("invalid_policies", "backup source policies are invalid");
    const value = parseJson(
      readRegular(
        directory,
        filename,
        MAX_ASSISTANT_POLICY_BYTES,
        "policies",
        BACKUP_SAFETY.maxPoliciesBytes,
        budget,
        captured,
      ),
    );
    try {
      validateAssistantPolicy(value);
    } catch {
      fail("invalid_policies", "backup source policies are invalid");
    }
    if (
      filename !== `${value.assistantId}.policy.json` ||
      assistantIds.has(value.assistantId) ||
      policyIds.has(value.policyId)
    )
      fail("invalid_policies", "backup source policy binding is invalid");
    assistantIds.add(value.assistantId);
    policyIds.add(value.policyId);
    policies.push(value);
  }
  return { inventory, policies };
}

/**
 * Runtime mutation replay/status registries inside the audit directory are
 * excluded from the portable backup contract by design. They are still part
 * of the inspected source boundary: exact names, no-follow current-UID regular
 * files, single-link inode identity, bounded stat size charged to the source
 * budget, and final revalidation. Their bytes are never read or copied into a
 * bundle.
 */
function inspectExcludedRegistry(
  directory: BoundDirectory,
  filename: string,
  component: string,
  budget: SourceBudget,
  captured: CapturedFile[],
  absent: AbsentFile[],
): void {
  assertDirectory(directory);
  const filePath = path.join(directory.path, filename);
  const currentUid = process.getuid?.();
  const ownedByCurrentUser = (stats: fs.BigIntStats): boolean =>
    !POSIX_MODES ||
    currentUid === undefined ||
    stats.uid === BigInt(currentUid);
  let beforeStats: fs.BigIntStats;
  try {
    beforeStats = fs.lstatSync(filePath, { bigint: true });
  } catch (error) {
    if (errorCode(error) !== "ENOENT") throw error;
    assertDirectory(directory);
    try {
      fs.lstatSync(filePath, { bigint: true });
      fail("storage_changed", "backup source changed during access");
    } catch (secondError) {
      if (secondError instanceof BackupStorageError) throw secondError;
      if (errorCode(secondError) !== "ENOENT") throw secondError;
    }
    assertDirectory(directory);
    absent.push({ path: filePath, directory });
    return;
  }
  if (
    beforeStats.isSymbolicLink() ||
    !beforeStats.isFile() ||
    beforeStats.nlink !== 1n ||
    beforeStats.size < 0n ||
    beforeStats.size > BigInt(MAX_AUDIT_LOG_FILE_BYTES) ||
    beforeStats.size > BigInt(Number.MAX_SAFE_INTEGER) ||
    !ownedByCurrentUser(beforeStats)
  )
    fail("invalid_storage", "backup source audit storage is invalid");
  const before = fileIdentity(beforeStats);
  chargeSource(
    budget,
    component,
    Number(before.size),
    MAX_AUDIT_LOG_FILE_BYTES,
  );
  let descriptor: number | undefined;
  let succeeded = false;
  try {
    descriptor = fs.openSync(
      filePath,
      fs.constants.O_RDONLY | requireNoFollow(),
    );
    const openedStats = fs.fstatSync(descriptor, { bigint: true });
    if (
      !openedStats.isFile() ||
      openedStats.nlink !== 1n ||
      !ownedByCurrentUser(openedStats) ||
      !sameFile(before, fileIdentity(openedStats))
    )
      fail("storage_changed", "backup source changed during access");
    const finalDescriptor = fs.fstatSync(descriptor, { bigint: true });
    const finalPath = fs.lstatSync(filePath, { bigint: true });
    if (
      !finalDescriptor.isFile() ||
      finalDescriptor.nlink !== 1n ||
      !ownedByCurrentUser(finalDescriptor) ||
      finalPath.isSymbolicLink() ||
      !finalPath.isFile() ||
      finalPath.nlink !== 1n ||
      !ownedByCurrentUser(finalPath) ||
      !sameFile(before, fileIdentity(finalDescriptor)) ||
      !sameFile(before, fileIdentity(finalPath))
    )
      fail("storage_changed", "backup source changed during access");
    assertDirectory(directory);
    const completed = descriptor;
    descriptor = undefined;
    closeChecked(completed);
    captured.push({ path: filePath, identity: before });
    succeeded = true;
  } finally {
    if (!succeeded && descriptor !== undefined) closeCleanup(descriptor);
  }
}

function strictAudit(
  directory: BoundDirectory,
  manifest: VaultManifest,
  budget: SourceBudget,
  captured: CapturedFile[],
  absent: AbsentFile[],
): {
  inventory: string[];
  tombstones: Tombstone[];
  receipts: AccessReceiptV1[];
  events: BackupAuditEventV1[];
} {
  const inventory = streamInventory(directory, AUDIT_INVENTORY_LIMIT);
  const allowed = new Set([
    "tombstones.jsonl",
    "receipts.jsonl",
    "events.jsonl",
    "mutations.jsonl",
    "assistant-mutations.jsonl",
    "handoff-mutations.jsonl",
  ]);
  if (inventory.some((name) => !allowed.has(name)))
    fail("invalid_audit", "backup source audit storage is invalid");
  const tombstoneBytes =
    readOptionalRegular(
      directory,
      "tombstones.jsonl",
      MAX_AUDIT_LOG_FILE_BYTES,
      "tombstones",
      BACKUP_SAFETY.maxTombstonesBytes,
      budget,
      captured,
      absent,
    ) ?? Buffer.alloc(0);
  const receiptBytes =
    readOptionalRegular(
      directory,
      "receipts.jsonl",
      MAX_AUDIT_LOG_FILE_BYTES,
      "receipts",
      BACKUP_SAFETY.maxReceiptsBytes,
      budget,
      captured,
      absent,
    ) ?? Buffer.alloc(0);
  const eventBytes =
    readOptionalRegular(
      directory,
      "events.jsonl",
      MAX_AUDIT_LOG_FILE_BYTES,
      "events",
      BACKUP_SAFETY.maxEventsBytes,
      budget,
      captured,
      absent,
    ) ?? Buffer.alloc(0);
  inspectExcludedRegistry(
    directory,
    "mutations.jsonl",
    "mutations",
    budget,
    captured,
    absent,
  );
  inspectExcludedRegistry(
    directory,
    "assistant-mutations.jsonl",
    "assistant-mutations",
    budget,
    captured,
    absent,
  );
  inspectExcludedRegistry(
    directory,
    "handoff-mutations.jsonl",
    "handoff-mutations",
    budget,
    captured,
    absent,
  );
  const tombstones = parseJsonl(
    tombstoneBytes,
    "invalid_tombstones",
    MAX_AUDIT_LOG_ENTRIES,
    MAX_TOMBSTONE_LOG_LINE_BYTES,
    validateTombstone,
  );
  const tombstoneIds = new Set<string>();
  for (const row of tombstones) {
    if (tombstoneIds.has(row.id))
      fail("invalid_tombstones", "backup source tombstones are invalid");
    tombstoneIds.add(row.id);
  }
  const receipts = parseJsonl(
    receiptBytes,
    "invalid_receipts",
    MAX_AUDIT_LOG_ENTRIES,
    MAX_AUDIT_LOG_LINE_BYTES,
    (value): AccessReceiptV1 => {
      validateAccessReceipt(value);
      return value;
    },
  );
  const receiptIds = new Set<string>();
  for (const row of receipts) {
    if (
      receiptIds.has(row.id) ||
      Number(row.vaultRevision) > manifest.indexRevision
    )
      fail("invalid_receipts", "backup source receipts are invalid");
    receiptIds.add(row.id);
  }
  const events = parseJsonl(
    eventBytes,
    "invalid_events",
    MAX_AUDIT_LOG_ENTRIES,
    MAX_AUDIT_LOG_LINE_BYTES,
    validateBackupAuditEvent,
  );
  return { inventory, tombstones, receipts, events };
}

function closeBoundDirectories(
  directories: BoundDirectory[],
  success: boolean,
): void {
  let closeFailure: BackupStorageError | undefined;
  for (const directory of directories.reverse()) {
    try {
      if (success) closeChecked(directory.descriptor);
      else closeCleanup(directory.descriptor);
    } catch (error) {
      if (error instanceof BackupStorageError && closeFailure === undefined)
        closeFailure = error;
    }
  }
  if (closeFailure !== undefined) throw closeFailure;
}

function loadVaultBackupForRestore(
  rootValue: string,
  schema: BackupBundle["schema"],
): BackupBundle {
  if (schema !== "memori-backup/1" && schema !== "memori-backup/2")
    fail("invalid_schema", "backup schema is unsupported");
  return boundary(() => {
    const rootPath = validateSourceRoot(rootValue);
    const paths = vaultPaths(rootPath);
    const directories: BoundDirectory[] = [];
    let succeeded = false;
    try {
      const root = openDirectory(rootPath);
      directories.push(root);
      const memories = openDirectory(paths.memories);
      directories.push(memories);
      assertDirectory(root);
      const policies = openDirectory(path.join(rootPath, "policies"));
      directories.push(policies);
      assertDirectory(root);
      const assistants = openDirectory(paths.assistants);
      directories.push(assistants);
      assertDirectory(policies);
      assertDirectory(root);
      const audit = openDirectory(paths.audit);
      directories.push(audit);
      assertDirectory(root);

      const budget: SourceBudget = {
        aggregateBytes: 0,
        componentBytes: new Map(),
      };
      const captured: CapturedFile[] = [];
      const absent: AbsentFile[] = [];
      const manifest = strictManifest(root, budget, captured);
      const recordState = strictRecords(
        memories,
        manifest.vaultId,
        budget,
        captured,
      );
      const policyState = strictPolicies(assistants, budget, captured);
      const auditState = strictAudit(audit, manifest, budget, captured, absent);
      const handoffSnapshot = loadStrictHandoffSnapshot(rootPath);
      if (
        schema === "memori-backup/1" &&
        (handoffSnapshot.current.length > 0 ||
          handoffSnapshot.history.length > 0)
      )
        fail("invalid_handoffs", "backup source has unexpected handoffs");
      const deletedHandoffs = new Set(
        auditState.tombstones
          .filter((tombstone) => tombstone.kind === "handoff")
          .map((tombstone) => tombstone.targetId),
      );
      const handoffs = handoffSnapshot.current.filter(
        (capsule) => !deletedHandoffs.has(capsule.id),
      );
      const handoffHistory = handoffSnapshot.history.filter(
        (capsule) => !deletedHandoffs.has(capsule.id),
      );

      for (const file of captured) assertCapturedFile(file);
      for (const file of absent) assertAbsentFile(file);
      if (
        !equalNames(
          recordState.inventory,
          streamInventory(memories, BACKUP_SAFETY.maxRecords),
        )
      )
        fail("storage_changed", "backup source changed during access");
      if (
        !equalNames(
          policyState.inventory,
          streamInventory(assistants, BACKUP_SAFETY.maxPolicies),
        )
      )
        fail("storage_changed", "backup source changed during access");
      if (
        !equalNames(
          auditState.inventory,
          streamInventory(audit, AUDIT_INVENTORY_LIMIT),
        )
      )
        fail("storage_changed", "backup source changed during access");
      for (const directory of directories) assertDirectory(directory);

      handoffSnapshot.revalidate();
      const bundle =
        schema === "memori-backup/1"
          ? createBackupBundle({
              manifest,
              records: recordState.records,
              policies: policyState.policies,
              tombstones: auditState.tombstones,
              audit: {
                receipts: auditState.receipts,
                events: auditState.events,
              },
            })
          : createBackupBundleV2({
              manifest,
              records: recordState.records,
              policies: policyState.policies,
              tombstones: auditState.tombstones,
              audit: {
                receipts: auditState.receipts,
                events: auditState.events,
              },
              handoffs,
              handoffHistory,
            });
      succeeded = true;
      closeBoundDirectories(directories.splice(0), true);
      return bundle;
    } finally {
      if (!succeeded && directories.length > 0)
        closeBoundDirectories(directories.splice(0), false);
    }
  });
}

/**
 * Strict, non-mutating authority snapshot for deterministic local backup.
 * Filesystem identity checks provide a finite observation point; callers that
 * need a coherent live-daemon snapshot must additionally drain in-process
 * authority reads and serialize this operation behind authority mutations.
 */
export function loadVaultBackup(rootValue: string): BackupBundle {
  return loadVaultBackupForRestore(rootValue, "memori-backup/2");
}

function inspectTarget(filePath: string): TargetIdentity {
  try {
    const stats = fs.lstatSync(filePath, { bigint: true });
    return { kind: "present", dev: stats.dev, ino: stats.ino };
  } catch (error) {
    if (errorCode(error) === "ENOENT") return { kind: "absent" };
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
  while (offset < bytes.length) {
    const remaining = bytes.length - offset;
    const count = fs.writeSync(descriptor, bytes, offset, remaining, offset);
    if (!Number.isSafeInteger(count) || count <= 0 || count > remaining)
      fail("write_failed", "backup file write failed");
    offset += count;
  }
}

function verifyExactRegularFile(
  filePath: string,
  owner: DirectoryIdentity,
  expectedBytes: Buffer,
  noFollow: number,
  expectedLinks: bigint,
): FileIdentity {
  let descriptor: number | undefined;
  try {
    const beforeStats = fs.lstatSync(filePath, { bigint: true });
    if (
      beforeStats.isSymbolicLink() ||
      !beforeStats.isFile() ||
      beforeStats.dev !== owner.dev ||
      beforeStats.ino !== owner.ino ||
      beforeStats.size !== BigInt(expectedBytes.length) ||
      beforeStats.nlink !== expectedLinks ||
      (POSIX_MODES && (beforeStats.mode & 0o7777n) !== BACKUP_FILE_MODE)
    )
      fail("publish_failed", "backup file publication failed");
    const before = fileIdentity(beforeStats);
    descriptor = fs.openSync(filePath, fs.constants.O_RDONLY | noFollow);
    const openedStats = fs.fstatSync(descriptor, { bigint: true });
    if (
      !openedStats.isFile() ||
      openedStats.nlink !== expectedLinks ||
      !sameFile(before, fileIdentity(openedStats))
    )
      fail("publish_failed", "backup file publication failed");
    const chunk = Buffer.alloc(Math.min(64 * 1024, expectedBytes.length));
    let offset = 0;
    while (offset < expectedBytes.length) {
      const remaining = expectedBytes.length - offset;
      const requested = Math.min(chunk.length, remaining);
      const count = fs.readSync(descriptor, chunk, 0, requested, offset);
      if (!Number.isSafeInteger(count) || count <= 0 || count > requested)
        fail("publish_failed", "backup file publication failed");
      if (
        !chunk
          .subarray(0, count)
          .equals(expectedBytes.subarray(offset, offset + count))
      )
        fail("publish_failed", "backup file publication failed");
      offset += count;
    }
    const finalDescriptor = fs.fstatSync(descriptor, { bigint: true });
    const finalPath = fs.lstatSync(filePath, { bigint: true });
    if (
      !finalDescriptor.isFile() ||
      finalDescriptor.nlink !== expectedLinks ||
      finalPath.isSymbolicLink() ||
      !finalPath.isFile() ||
      finalPath.nlink !== expectedLinks ||
      !sameFile(before, fileIdentity(finalDescriptor)) ||
      !sameFile(before, fileIdentity(finalPath))
    )
      fail("publish_failed", "backup file publication failed");
    const completed = descriptor;
    descriptor = undefined;
    closeChecked(completed);
    return fileIdentity(finalPath);
  } finally {
    if (descriptor !== undefined) closeCleanup(descriptor);
  }
}

function cleanupExact(
  filePath: string,
  owner: DirectoryIdentity,
  parent: BoundDirectory,
): void {
  try {
    assertDirectory(parent);
    const current = fs.lstatSync(filePath, { bigint: true });
    if (
      current.isFile() &&
      !current.isSymbolicLink() &&
      current.dev === owner.dev &&
      current.ino === owner.ino
    )
      fs.unlinkSync(filePath);
  } catch {
    // A replacement or changed parent is never adopted for cleanup.
  }
}

function unlinkExactOwned(
  filePath: string,
  owner: DirectoryIdentity,
  parent: BoundDirectory,
  expectedLinks: bigint,
): void {
  assertDirectory(parent);
  const current = fs.lstatSync(filePath, { bigint: true });
  if (
    current.isSymbolicLink() ||
    !current.isFile() ||
    current.dev !== owner.dev ||
    current.ino !== owner.ino ||
    current.nlink !== expectedLinks
  )
    fail("temp_changed", "backup temporary file changed");
  fs.unlinkSync(filePath);
}

function rollbackWithReopenedParent(
  directoryPath: string,
  parentIdentity: DirectoryIdentity,
  targetPath: string,
  targetOwner: DirectoryIdentity | undefined,
  tempPath: string | undefined,
  tempOwner: DirectoryIdentity | undefined,
): void {
  let parent: BoundDirectory | undefined;
  try {
    parent = openDirectory(directoryPath, true);
    if (!sameDirectory(parent.identity, parentIdentity)) return;
    if (targetOwner !== undefined)
      cleanupExact(targetPath, targetOwner, parent);
    if (tempPath !== undefined && tempOwner !== undefined)
      cleanupExact(tempPath, tempOwner, parent);
    fs.fsyncSync(parent.descriptor);
  } catch {
    // A changed parent is outside the operation's rollback authority.
  } finally {
    if (parent !== undefined) closeCleanup(parent.descriptor);
  }
}

function publishBackupFileExclusiveInternal(
  directoryValue: string,
  filenameValue: string,
  value: unknown,
  expectedParent?: DirectoryIdentity,
  finalGuard?: () => void,
): BackupPublicationV1 {
  const bundle = validateBackupBundleAny(value);
  const bytes = Buffer.from(serializeBackupFileAny(bundle));
  const fileHash = createHash("sha256").update(bytes).digest("hex");
  const directoryPath = validateDirectoryPath(directoryValue);
  const filename = validateBackupFilename(filenameValue);
  const result: BackupPublicationV1 = {
    filename,
    vaultId: bundle.manifest.vaultId,
    sourceRevision: bundle.manifest.source.indexRevision,
    byteLength: bytes.length,
    fileHash,
  };
  const targetPath = path.join(directoryPath, filename);
  const noFollow = requireNoFollow();
  let parent: BoundDirectory | undefined;
  let parentIdentity: DirectoryIdentity | undefined;
  let tempDescriptor: number | undefined;
  let tempPath: string | undefined;
  let tempOwner: DirectoryIdentity | undefined;
  let linkedTargetOwner: DirectoryIdentity | undefined;
  let published = false;
  try {
    parent = openDirectory(directoryPath, true);
    parentIdentity = parent.identity;
    if (
      expectedParent !== undefined &&
      !sameDirectory(parent.identity, expectedParent)
    )
      fail("parent_changed", "backup destination directory changed");
    const initialTarget = inspectTarget(targetPath);
    if (initialTarget.kind !== "absent")
      fail("target_exists", "backup file target already exists");
    tempPath = path.join(
      directoryPath,
      `.memori-backup-${process.pid}-${randomBytes(12).toString("hex")}.tmp`,
    );
    tempDescriptor = fs.openSync(
      tempPath,
      fs.constants.O_WRONLY |
        fs.constants.O_CREAT |
        fs.constants.O_EXCL |
        noFollow,
      Number(BACKUP_FILE_MODE),
    );
    const openedTemp = fs.fstatSync(tempDescriptor, { bigint: true });
    if (!openedTemp.isFile() || openedTemp.nlink !== 1n)
      fail("write_failed", "backup file write failed");
    tempOwner = { dev: openedTemp.dev, ino: openedTemp.ino };
    if (POSIX_MODES) fs.fchmodSync(tempDescriptor, Number(BACKUP_FILE_MODE));
    const privateTemp = fs.fstatSync(tempDescriptor, { bigint: true });
    if (
      !privateTemp.isFile() ||
      privateTemp.dev !== tempOwner.dev ||
      privateTemp.ino !== tempOwner.ino ||
      privateTemp.nlink !== 1n ||
      (POSIX_MODES && (privateTemp.mode & 0o7777n) !== BACKUP_FILE_MODE)
    )
      fail("write_failed", "backup file write failed");
    writeAll(tempDescriptor, bytes);
    const completeTemp = fs.fstatSync(tempDescriptor, { bigint: true });
    if (
      !completeTemp.isFile() ||
      completeTemp.dev !== tempOwner.dev ||
      completeTemp.ino !== tempOwner.ino ||
      completeTemp.size !== BigInt(bytes.length) ||
      completeTemp.nlink !== 1n ||
      (POSIX_MODES && (completeTemp.mode & 0o7777n) !== BACKUP_FILE_MODE)
    )
      fail("write_failed", "backup file write failed");
    fs.fsyncSync(tempDescriptor);
    const syncedTemp = fs.fstatSync(tempDescriptor, { bigint: true });
    if (
      !syncedTemp.isFile() ||
      syncedTemp.dev !== tempOwner.dev ||
      syncedTemp.ino !== tempOwner.ino ||
      syncedTemp.size !== BigInt(bytes.length) ||
      syncedTemp.nlink !== 1n ||
      (POSIX_MODES && (syncedTemp.mode & 0o7777n) !== BACKUP_FILE_MODE)
    )
      fail("write_failed", "backup file write failed");
    const completedTemp = tempDescriptor;
    tempDescriptor = undefined;
    closeChecked(completedTemp);
    assertDirectory(parent);
    if (!sameTarget(initialTarget, inspectTarget(targetPath)))
      fail("target_changed", "backup file target changed");
    const tempStats = fs.lstatSync(tempPath, { bigint: true });
    if (
      tempStats.isSymbolicLink() ||
      !tempStats.isFile() ||
      tempStats.nlink !== 1n ||
      tempStats.dev !== tempOwner.dev ||
      tempStats.ino !== tempOwner.ino ||
      tempStats.size !== BigInt(bytes.length) ||
      (POSIX_MODES && (tempStats.mode & 0o7777n) !== BACKUP_FILE_MODE)
    )
      fail("temp_changed", "backup temporary file changed");
    fs.linkSync(tempPath, targetPath);
    linkedTargetOwner = tempOwner;
    fs.fsyncSync(parent.descriptor);
    assertDirectory(parent);
    const tempLinked = verifyExactRegularFile(
      tempPath,
      tempOwner,
      bytes,
      noFollow,
      2n,
    );
    const targetLinked = verifyExactRegularFile(
      targetPath,
      tempOwner,
      bytes,
      noFollow,
      2n,
    );
    if (!sameDirectory(tempLinked, targetLinked))
      fail("publish_failed", "backup file publication failed");
    unlinkExactOwned(tempPath, tempOwner, parent, 2n);
    verifyExactRegularFile(targetPath, tempOwner, bytes, noFollow, 1n);
    fs.fsyncSync(parent.descriptor);
    assertDirectory(parent);
    verifyExactRegularFile(targetPath, tempOwner, bytes, noFollow, 1n);
    finalGuard?.();
    assertDirectory(parent);
    const completedParent = parent;
    parent = undefined;
    try {
      closeChecked(completedParent.descriptor);
    } catch (error) {
      rollbackWithReopenedParent(
        directoryPath,
        completedParent.identity,
        targetPath,
        linkedTargetOwner,
        tempPath,
        tempOwner,
      );
      linkedTargetOwner = undefined;
      throw error;
    }
    published = true;
    linkedTargetOwner = undefined;
    return result;
  } finally {
    if (tempDescriptor !== undefined) closeCleanup(tempDescriptor);
    if (!published && parent !== undefined) {
      if (linkedTargetOwner !== undefined)
        cleanupExact(targetPath, linkedTargetOwner, parent);
      if (tempPath !== undefined && tempOwner !== undefined)
        cleanupExact(tempPath, tempOwner, parent);
      try {
        fs.fsyncSync(parent.descriptor);
      } catch {
        // The operation already fails closed; cleanup durability is best effort.
      }
      closeCleanup(parent.descriptor);
    } else if (parent !== undefined) {
      closeCleanup(parent.descriptor);
    }
    if (!published && parent === undefined && parentIdentity !== undefined)
      rollbackWithReopenedParent(
        directoryPath,
        parentIdentity,
        targetPath,
        linkedTargetOwner,
        tempPath,
        tempOwner,
      );
  }
}

/** Publish canonical backup bytes exactly once into a private directory. */
export function publishBackupFileExclusive(
  directory: string,
  filename: string,
  value: unknown,
): BackupPublicationV1 {
  return boundary(() =>
    publishBackupFileExclusiveInternal(directory, filename, value),
  );
}

/**
 * Capture a published backup artifact's strict stat identity and charge its
 * size to the snapshot source budget before any content read. The identity
 * pins the exact inode, size and timestamps that every later bounded read of
 * this artifact must still observe.
 */
function captureBackupArtifactIdentity(
  directory: BoundDirectory,
  filename: string,
  budget: SourceBudget,
): CapturedFile {
  assertDirectory(directory);
  const filePath = path.join(directory.path, filename);
  const currentUid = process.getuid?.();
  const stats = fs.lstatSync(filePath, { bigint: true });
  if (
    stats.isSymbolicLink() ||
    !stats.isFile() ||
    stats.nlink !== 1n ||
    stats.size < 0n ||
    stats.size > BigInt(BACKUP_SAFETY.maxFileBytes) ||
    stats.size > BigInt(Number.MAX_SAFE_INTEGER) ||
    (POSIX_MODES &&
      ((stats.mode & 0o7777n) !== BACKUP_FILE_MODE ||
        (currentUid !== undefined && stats.uid !== BigInt(currentUid))))
  )
    fail("invalid_storage", "backup file is invalid");
  const file: CapturedFile = {
    path: filePath,
    identity: fileIdentity(stats),
  };
  chargeSource(
    budget,
    filename,
    Number(file.identity.size),
    BACKUP_SAFETY.maxFileBytes,
  );
  return file;
}

function inspectPublishedBackup(
  directory: BoundDirectory,
  filename: string,
  expected?: FileIdentity,
): BackupPublicationV1 | undefined {
  assertDirectory(directory);
  const filePath = path.join(directory.path, filename);
  let beforeStats: fs.BigIntStats;
  try {
    beforeStats = fs.lstatSync(filePath, { bigint: true });
  } catch (error) {
    if (errorCode(error) !== "ENOENT") throw error;
    assertDirectory(directory);
    try {
      fs.lstatSync(filePath, { bigint: true });
      fail("storage_changed", "backup storage changed during access");
    } catch (secondError) {
      if (secondError instanceof BackupStorageError) throw secondError;
      if (errorCode(secondError) !== "ENOENT") throw secondError;
    }
    assertDirectory(directory);
    return undefined;
  }
  const currentUid = process.getuid?.();
  if (
    beforeStats.isSymbolicLink() ||
    !beforeStats.isFile() ||
    beforeStats.nlink !== 1n ||
    beforeStats.size < 0n ||
    beforeStats.size > BigInt(BACKUP_SAFETY.maxFileBytes) ||
    beforeStats.size > BigInt(Number.MAX_SAFE_INTEGER) ||
    (POSIX_MODES &&
      ((beforeStats.mode & 0o7777n) !== BACKUP_FILE_MODE ||
        (currentUid !== undefined && beforeStats.uid !== BigInt(currentUid))))
  )
    fail("invalid_storage", "backup file is invalid");
  const before = fileIdentity(beforeStats);
  // A caller that captured this artifact during stat charging may pin its
  // identity: any swapped or grown file must fail before the read allocates.
  if (expected !== undefined && !sameFile(before, expected))
    fail("storage_changed", "backup file changed during access");
  let descriptor: number | undefined;
  try {
    descriptor = fs.openSync(
      filePath,
      fs.constants.O_RDONLY | requireNoFollow(),
    );
    const openedStats = fs.fstatSync(descriptor, { bigint: true });
    if (
      !openedStats.isFile() ||
      openedStats.nlink !== 1n ||
      !sameFile(before, fileIdentity(openedStats)) ||
      (POSIX_MODES &&
        ((openedStats.mode & 0o7777n) !== BACKUP_FILE_MODE ||
          (currentUid !== undefined && openedStats.uid !== BigInt(currentUid))))
    )
      fail("storage_changed", "backup file changed during access");
    const bytes = readExact(descriptor, Number(before.size));
    const finalDescriptor = fs.fstatSync(descriptor, { bigint: true });
    const finalPath = fs.lstatSync(filePath, { bigint: true });
    if (
      !finalDescriptor.isFile() ||
      finalDescriptor.nlink !== 1n ||
      finalPath.isSymbolicLink() ||
      !finalPath.isFile() ||
      finalPath.nlink !== 1n ||
      !sameFile(before, fileIdentity(finalDescriptor)) ||
      !sameFile(before, fileIdentity(finalPath))
    )
      fail("storage_changed", "backup file changed during access");
    assertDirectory(directory);
    let bundle: BackupBundle;
    try {
      bundle = parseBackupFileAny(bytes);
      if (!Buffer.from(serializeBackupFileAny(bundle)).equals(bytes))
        fail("invalid_backup", "backup file is invalid");
    } catch (error) {
      if (error instanceof BackupStorageError) throw error;
      fail("invalid_backup", "backup file is invalid");
    }
    const completed = descriptor;
    descriptor = undefined;
    closeChecked(completed);
    return publicationForBytes(filename, bytes, bundle);
  } finally {
    if (descriptor !== undefined) closeCleanup(descriptor);
  }
}

/** Inspect one immutable canonical backup under the live vault backup area. */
export function inspectLocalBackup(
  root: string,
  filenameValue: string,
): BackupPublicationV1 | undefined {
  return boundary(() => {
    const resolvedRoot = validateSourceRoot(root);
    const filename = validateBackupFilename(filenameValue);
    const paths = vaultPaths(resolvedRoot);
    let boundRoot: BoundDirectory | undefined;
    let boundBackups: BoundDirectory | undefined;
    try {
      boundRoot = openDirectory(resolvedRoot);
      try {
        boundBackups = openDirectory(paths.backups, true);
      } catch (error) {
        if (errorCode(error) !== "ENOENT") throw error;
        assertDirectory(boundRoot);
        try {
          fs.lstatSync(paths.backups, { bigint: true });
          fail("storage_changed", "backup storage changed during access");
        } catch (secondError) {
          if (secondError instanceof BackupStorageError) throw secondError;
          if (errorCode(secondError) !== "ENOENT") throw secondError;
        }
        assertDirectory(boundRoot);
        const completedRoot = boundRoot;
        boundRoot = undefined;
        closeChecked(completedRoot.descriptor);
        return undefined;
      }
      assertDirectory(boundRoot);
      const result = inspectPublishedBackup(boundBackups, filename);
      assertDirectory(boundRoot);
      assertDirectory(boundBackups);
      const completedBackups = boundBackups;
      boundBackups = undefined;
      closeChecked(completedBackups.descriptor);
      const completedRoot = boundRoot;
      boundRoot = undefined;
      closeChecked(completedRoot.descriptor);
      return result;
    } finally {
      if (boundBackups !== undefined) closeCleanup(boundBackups.descriptor);
      if (boundRoot !== undefined) closeCleanup(boundRoot.descriptor);
    }
  });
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

/** Canonical sorted-key JSON encoding for opaque activity identities. */
function canonicalIdentityJson(value: Record<string, string>): string {
  return `{${Object.keys(value)
    .sort(ordinal)
    .map((key) => `${JSON.stringify(key)}:${JSON.stringify(value[key])}`)
    .join(",")}}`;
}

function filenameHashOf(filename: string): string {
  return createHash("sha256").update(filename, "utf8").digest("hex");
}

export function backupArtifactActivityId(input: {
  filename: string;
  fileHash: string;
}): string {
  if (
    input === null ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.getPrototypeOf(input) !== Object.prototype ||
    Reflect.ownKeys(input).length !== 2
  )
    fail("invalid_input", "backup artifact identity input is invalid");
  const filenameProperty = Object.getOwnPropertyDescriptor(input, "filename");
  const fileHashProperty = Object.getOwnPropertyDescriptor(input, "fileHash");
  if (
    filenameProperty === undefined ||
    !filenameProperty.enumerable ||
    !("value" in filenameProperty) ||
    fileHashProperty === undefined ||
    !fileHashProperty.enumerable ||
    !("value" in fileHashProperty) ||
    typeof fileHashProperty.value !== "string" ||
    !/^[0-9a-f]{64}$/.test(fileHashProperty.value)
  )
    fail("invalid_input", "backup artifact identity input is invalid");
  const filename = validateBackupFilename(filenameProperty.value);
  const fileHash = fileHashProperty.value;
  return createHash("sha256")
    .update(
      canonicalIdentityJson({
        domain: LOCAL_BACKUP_ACTIVITY_ID_DOMAIN,
        filenameHash: filenameHashOf(filename),
        fileHash,
      }),
      "utf8",
    )
    .digest("hex");
}

function frozenLocalBackupSnapshot(
  directory: "present" | "absent",
  artifacts: LocalBackupSnapshotArtifactV1[],
): LocalBackupSnapshotV1 {
  const snapshot: LocalBackupSnapshotV1 = {
    schema: LOCAL_BACKUP_SNAPSHOT_SCHEMA,
    historicalComplete: false,
    coverage: {
      artifacts: "current_artifacts",
      artifactLimit: LOCAL_BACKUP_ARTIFACT_LIMIT,
      aggregateByteLimit: BACKUP_SAFETY.maxAggregateBytes,
      directory,
    },
    artifacts,
  };
  return deepFreeze(snapshot);
}

interface PlannedBackupArtifact {
  filename: string;
  file: CapturedFile;
}

/**
 * Strict, content-free snapshot of the current local backup artifacts under
 * the private vault backup area (ADR-005). Current artifacts are a bounded
 * observation window, never complete backup history. Every artifact size is
 * stat-charged to the aggregate budget before any content read, and every
 * captured identity plus the inventory is revalidated at the final checked
 * close, so a swapped, grown, removed or added artifact fails closed instead
 * of yielding a partial snapshot.
 */
export function readLocalBackupSnapshot(
  rootValue: string,
): LocalBackupSnapshotV1 {
  return boundary(() => {
    const resolvedRoot = validateSourceRoot(rootValue);
    const paths = vaultPaths(resolvedRoot);
    let boundRoot: BoundDirectory | undefined;
    let boundBackups: BoundDirectory | undefined;
    try {
      boundRoot = openDirectory(resolvedRoot);
      try {
        boundBackups = openDirectory(paths.backups, true);
      } catch (error) {
        if (errorCode(error) !== "ENOENT") throw error;
        assertDirectory(boundRoot);
        try {
          fs.lstatSync(paths.backups, { bigint: true });
          fail("storage_changed", "backup storage changed during access");
        } catch (secondError) {
          if (secondError instanceof BackupStorageError) throw secondError;
          if (errorCode(secondError) !== "ENOENT") throw secondError;
        }
        assertDirectory(boundRoot);
        const completedRoot = boundRoot;
        boundRoot = undefined;
        closeChecked(completedRoot.descriptor);
        return frozenLocalBackupSnapshot("absent", []);
      }
      assertDirectory(boundRoot);
      const inventory = streamInventory(
        boundBackups,
        LOCAL_BACKUP_ARTIFACT_LIMIT,
      );
      for (const name of inventory) validateBackupFilename(name);
      const budget: SourceBudget = {
        aggregateBytes: 0,
        componentBytes: new Map(),
      };
      const planned: PlannedBackupArtifact[] = [];
      for (const filename of inventory)
        planned.push({
          filename,
          file: captureBackupArtifactIdentity(boundBackups, filename, budget),
        });
      const artifacts: LocalBackupSnapshotArtifactV1[] = [];
      const identities = new Set<string>();
      for (const plan of planned) {
        const publication = inspectPublishedBackup(
          boundBackups,
          plan.filename,
          plan.file.identity,
        );
        if (publication === undefined)
          fail("storage_changed", "backup storage changed during access");
        const filenameHash = filenameHashOf(plan.filename);
        const artifact: LocalBackupSnapshotArtifactV1 = {
          kind: "backup_artifact",
          id: backupArtifactActivityId({
            filename: plan.filename,
            fileHash: publication.fileHash,
          }),
          filenameHash,
          fileHash: publication.fileHash,
          vaultId: publication.vaultId,
          sourceRevision: publication.sourceRevision,
          byteLength: publication.byteLength,
        };
        if (identities.has(artifact.id))
          fail("invalid_storage", "backup artifact identity is duplicated");
        identities.add(artifact.id);
        artifacts.push(artifact);
      }
      for (const plan of planned) assertCapturedFile(plan.file);
      if (
        !equalNames(
          inventory,
          streamInventory(boundBackups, LOCAL_BACKUP_ARTIFACT_LIMIT),
        )
      )
        fail("storage_changed", "backup storage changed during access");
      assertDirectory(boundBackups);
      assertDirectory(boundRoot);
      const completedBackups = boundBackups;
      boundBackups = undefined;
      closeChecked(completedBackups.descriptor);
      const completedRoot = boundRoot;
      boundRoot = undefined;
      closeChecked(completedRoot.descriptor);
      return frozenLocalBackupSnapshot("present", artifacts);
    } finally {
      if (boundBackups !== undefined) closeCleanup(boundBackups.descriptor);
      if (boundRoot !== undefined) closeCleanup(boundRoot.descriptor);
    }
  });
}

/** Load a strict live-vault snapshot and publish it in the vault backup area. */
export function createLocalBackup(
  root: string,
  filename: string,
): BackupPublicationV1 {
  return boundary(() => {
    const resolvedRoot = validateSourceRoot(root);
    const paths = vaultPaths(resolvedRoot);
    ensurePrivateBackupDirectory(resolvedRoot);
    let boundRoot: BoundDirectory | undefined;
    let boundBackups: BoundDirectory | undefined;
    try {
      boundRoot = openDirectory(resolvedRoot);
      boundBackups = openDirectory(paths.backups, true);
      assertDirectory(boundRoot);
      const bundle = loadVaultBackup(resolvedRoot);
      assertDirectory(boundRoot);
      assertDirectory(boundBackups);
      return publishBackupFileExclusiveInternal(
        paths.backups,
        filename,
        bundle,
        boundBackups.identity,
        () => {
          assertDirectory(boundRoot!);
          assertDirectory(boundBackups!);
          const finalBundle = loadVaultBackup(resolvedRoot);
          if (
            !Buffer.from(serializeBackupFileAny(finalBundle)).equals(
              Buffer.from(serializeBackupFileAny(bundle)),
            )
          )
            fail("storage_changed", "backup source changed during publication");
          const completedBackups = boundBackups!;
          closeChecked(completedBackups.descriptor);
          boundBackups = undefined;
          const completedRoot = boundRoot!;
          closeChecked(completedRoot.descriptor);
          boundRoot = undefined;
        },
      );
    } finally {
      if (boundBackups !== undefined) closeCleanup(boundBackups.descriptor);
      if (boundRoot !== undefined) closeCleanup(boundRoot.descriptor);
    }
  });
}

registerStrictRestoreVerifier(loadVaultBackupForRestore);
