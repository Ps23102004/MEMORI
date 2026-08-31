import * as fs from "node:fs";
import * as path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { TextDecoder } from "node:util";
import {
  MAX_ASSISTANT_POLICY_BYTES,
  MAX_MEMORY_RECORD_BYTES,
  type MemoryRecordV1,
} from "@memori/schema";
import {
  BACKUP_SAFETY,
  parseBackupFile,
  serializeBackupFile,
  type BackupBundleV1,
} from "./backup.ts";
import {
  projectionEntriesForRecords,
  renderCanonicalRecordMarkdown,
} from "./index-projection.ts";

const RESTORE_SCHEMA = "memori-restore-transaction/1" as const;
const RESTORE_PREFIX = ".memori-restore-";
const RESTORE_MARKER = ".memori-restore-pending";
const INCOMING_FILE = "incoming.mbak";
const INCOMING_PENDING = ".incoming.pending";
const OUTPUT_DIRECTORY = "outputs";
const INTENT_FILE = "intent.json";
const INTENT_PENDING = ".intent.pending";
const MARKER_SOURCE = ".destination-marker";
const COMMIT_FILE = "COMMIT";
const COMMIT_PENDING = ".commit.pending";
const CLEANUP_FILE = "CLEANUP";
const DIRECTORY_MODE = 0o700n;
const FILE_MODE = 0o600n;
const MAX_INTENT_BYTES = 4 * 1024 * 1024;
const MAX_PROJECTION_BYTES = 64 * 1024 * 1024;
const POSIX_MODES = process.platform !== "win32";

const FINAL_DIRECTORIES = [
  ".locks",
  "audit",
  "backups",
  "cache",
  "handoffs",
  "history",
  "history/handoffs",
  "history/memories",
  "index",
  "memories",
  "policies",
  "policies/assistants",
  "proposals",
  "quarantine",
] as const;

interface EntryIdentity {
  dev: bigint;
  ino: bigint;
}

interface FileIdentity extends EntryIdentity {
  size: bigint;
  mtimeNs: bigint;
  ctimeNs: bigint;
}

interface BoundDirectory {
  path: string;
  descriptor: number;
  identity: EntryIdentity;
}

interface RestoreOutputV1 {
  path: string;
  byteLength: number;
  sha256: string;
}

interface RestoreIntentBaseV1 {
  schema: typeof RESTORE_SCHEMA;
  transactionId: string;
  destinationName: string;
  parentDev: string;
  parentIno: string;
  stageDev: string;
  stageIno: string;
  expectedVaultId: string;
  vaultId: string;
  sourceRevision: number;
  backupByteLength: number;
  backupHash: string;
  planHash: string;
  directories: string[];
  outputs: RestoreOutputV1[];
}

interface RestoreIntentV1 extends RestoreIntentBaseV1 {
  intentHash: string;
}

interface RestorePlan {
  bundle: BackupBundleV1;
  backupBytes: Buffer;
  backupHash: string;
  outputs: RestoreOutputV1[];
  outputBytes: Map<string, Buffer>;
  planHash: string;
}

interface LoadedTransaction {
  parent: BoundDirectory;
  stage: BoundDirectory;
  stagePath: string;
  destinationPath: string;
  intent: RestoreIntentV1;
  plan: RestorePlan;
  committed: boolean;
}

export interface IsolatedRestoreInputV1 {
  backupDirectory: string;
  backupFilename: string;
  destinationParent: string;
  destinationName: string;
  expectedVaultId: string;
}

export interface RestoreRecoveryInputV1 {
  destinationParent: string;
  destinationName: string;
  expectedVaultId?: string;
}

export interface IsolatedRestoreResultV1 {
  status: "restored" | "recovered" | "rolled_back" | "not_pending";
  vaultId?: string;
  sourceRevision?: number;
  byteLength?: number;
  fileHash?: string;
  recordCount?: number;
  policyCount?: number;
  tombstoneCount?: number;
}

export class BackupRestoreError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(`backup-restore[${code}]: ${message}`);
    this.name = "BackupRestoreError";
    this.code = code;
  }
}

function fail(code: string, message: string): never {
  throw new BackupRestoreError(code, message);
}

function boundary<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (error instanceof BackupRestoreError) throw error;
    return fail("storage_unavailable", "restore storage is unavailable");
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

function hash(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function canonicalBytes(value: unknown): Buffer {
  return Buffer.from(`${JSON.stringify(value)}\n`, "utf8");
}

function sameEntry(left: EntryIdentity, right: EntryIdentity): boolean {
  return left.dev === right.dev && left.ino === right.ino;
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

function sameFile(left: FileIdentity, right: FileIdentity): boolean {
  return (
    sameEntry(left, right) &&
    left.size === right.size &&
    left.mtimeNs === right.mtimeNs &&
    left.ctimeNs === right.ctimeNs
  );
}

function requireNoFollow(): number {
  const value = fs.constants.O_NOFOLLOW;
  if (typeof value !== "number" || value === 0)
    fail("unsupported_platform", "secure restore I/O is unavailable");
  return value;
}

function requireDirectoryFlag(): number {
  const value = fs.constants.O_DIRECTORY;
  if (typeof value !== "number" || value === 0)
    fail("unsupported_platform", "secure restore I/O is unavailable");
  return value;
}

function closeCleanup(descriptor: number): void {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.closeSync(descriptor);
      return;
    } catch {
      // Preserve the primary fixed failure.
    }
  }
}

function closeChecked(descriptor: number): void {
  try {
    fs.closeSync(descriptor);
  } catch {
    closeCleanup(descriptor);
    fail("close_failed", "restore descriptor close failed");
  }
}

function validatePath(value: unknown, label: "source" | "destination"): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 4096 ||
    value.includes("\0") ||
    hasUnpairedSurrogate(value)
  )
    fail("invalid_path", `${label} path is invalid`);
  return path.resolve(value);
}

function validateLeaf(value: unknown, suffix?: string): string {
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
    (suffix !== undefined && !value.endsWith(suffix))
  )
    fail("invalid_path", "restore file name is invalid");
  const stem = suffix === undefined ? value : value.slice(0, -suffix.length);
  const deviceStem = stem.split(".")[0]?.toLowerCase() ?? "";
  if (
    stem.length === 0 ||
    /[. ]$/.test(stem) ||
    new Set(["con", "prn", "aux", "nul", "clock$"]).has(deviceStem) ||
    /^(?:com|lpt)[1-9]$/.test(deviceStem)
  )
    fail("invalid_path", "restore file name is invalid");
  return value;
}

function assertOwner(stats: fs.BigIntStats): void {
  const currentUid = process.getuid?.();
  if (
    POSIX_MODES &&
    currentUid !== undefined &&
    stats.uid !== BigInt(currentUid)
  )
    fail("invalid_owner", "restore storage owner is invalid");
}

function assertPrivateDirectoryStats(stats: fs.BigIntStats): EntryIdentity {
  if (!stats.isDirectory() || stats.isSymbolicLink())
    fail("invalid_storage", "restore directory is invalid");
  assertOwner(stats);
  if (POSIX_MODES && (stats.mode & 0o7777n) !== DIRECTORY_MODE)
    fail("invalid_mode", "restore directory is not private");
  return { dev: stats.dev, ino: stats.ino };
}

function openPrivateDirectory(directoryPath: string): BoundDirectory {
  const before = fs.lstatSync(directoryPath, { bigint: true });
  const identity = assertPrivateDirectoryStats(before);
  const descriptor = fs.openSync(
    directoryPath,
    fs.constants.O_RDONLY | requireNoFollow() | requireDirectoryFlag(),
  );
  try {
    const opened = fs.fstatSync(descriptor, { bigint: true });
    if (!sameEntry(identity, assertPrivateDirectoryStats(opened)))
      fail("storage_changed", "restore directory changed during access");
    return { path: directoryPath, descriptor, identity };
  } catch (error) {
    closeCleanup(descriptor);
    throw error;
  }
}

function assertDirectory(directory: BoundDirectory): void {
  const byPath = fs.lstatSync(directory.path, { bigint: true });
  const byDescriptor = fs.fstatSync(directory.descriptor, { bigint: true });
  if (
    !sameEntry(directory.identity, assertPrivateDirectoryStats(byPath)) ||
    !sameEntry(directory.identity, assertPrivateDirectoryStats(byDescriptor))
  )
    fail("storage_changed", "restore directory changed during access");
}

function assertRegularStats(
  stats: fs.BigIntStats,
  maxBytes: number,
  expectedLinks?: bigint,
): FileIdentity {
  if (
    stats.isSymbolicLink() ||
    !stats.isFile() ||
    stats.size < 0n ||
    stats.size > BigInt(maxBytes) ||
    stats.size > BigInt(Number.MAX_SAFE_INTEGER) ||
    (expectedLinks !== undefined
      ? stats.nlink !== expectedLinks
      : stats.nlink < 1n || stats.nlink > 2n)
  )
    fail("invalid_storage", "restore file is invalid");
  assertOwner(stats);
  if (POSIX_MODES && (stats.mode & 0o7777n) !== FILE_MODE)
    fail("invalid_mode", "restore file is not private");
  return fileIdentity(stats);
}

function readExact(descriptor: number, size: number): Buffer {
  if (!Number.isSafeInteger(size) || size < 0)
    fail("invalid_storage", "restore file size is invalid");
  const bytes = Buffer.alloc(size);
  let offset = 0;
  while (offset < size) {
    const remaining = size - offset;
    const count = fs.readSync(descriptor, bytes, offset, remaining, offset);
    if (!Number.isSafeInteger(count) || count <= 0 || count > remaining)
      fail("read_failed", "restore file read failed");
    offset += count;
  }
  return bytes;
}

function readBoundRegular(
  directory: BoundDirectory,
  filename: string,
  maxBytes: number,
  expectedLinks?: bigint,
): { bytes: Buffer; identity: FileIdentity } {
  assertDirectory(directory);
  const filePath = path.join(directory.path, filename);
  const before = assertRegularStats(
    fs.lstatSync(filePath, { bigint: true }),
    maxBytes,
    expectedLinks,
  );
  let descriptor: number | undefined;
  try {
    descriptor = fs.openSync(
      filePath,
      fs.constants.O_RDONLY | requireNoFollow(),
    );
    const opened = assertRegularStats(
      fs.fstatSync(descriptor, { bigint: true }),
      maxBytes,
      expectedLinks,
    );
    if (!sameFile(before, opened))
      fail("storage_changed", "restore file changed during access");
    const bytes = readExact(descriptor, Number(before.size));
    const finalDescriptor = assertRegularStats(
      fs.fstatSync(descriptor, { bigint: true }),
      maxBytes,
      expectedLinks,
    );
    const finalPath = assertRegularStats(
      fs.lstatSync(filePath, { bigint: true }),
      maxBytes,
      expectedLinks,
    );
    if (!sameFile(before, finalDescriptor) || !sameFile(before, finalPath))
      fail("storage_changed", "restore file changed during access");
    assertDirectory(directory);
    const completed = descriptor;
    descriptor = undefined;
    closeChecked(completed);
    const afterClose = assertRegularStats(
      fs.lstatSync(filePath, { bigint: true }),
      maxBytes,
      expectedLinks,
    );
    if (!sameFile(before, afterClose))
      fail("storage_changed", "restore file changed during access");
    assertDirectory(directory);
    return { bytes, identity: before };
  } finally {
    if (descriptor !== undefined) closeCleanup(descriptor);
  }
}

function decodeFatalJson(bytes: Buffer): unknown {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    fail("invalid_intent", "restore intent is invalid");
  }
  if (text.length === 0 || !text.endsWith("\n"))
    fail("invalid_intent", "restore intent is invalid");
  try {
    return JSON.parse(text.slice(0, -1)) as unknown;
  } catch {
    fail("invalid_intent", "restore intent is invalid");
  }
}

function writeAll(descriptor: number, bytes: Buffer): void {
  let offset = 0;
  while (offset < bytes.length) {
    const remaining = bytes.length - offset;
    const count = fs.writeSync(descriptor, bytes, offset, remaining, offset);
    if (!Number.isSafeInteger(count) || count <= 0 || count > remaining)
      fail("write_failed", "restore file write failed");
    offset += count;
  }
}

function writePrivateFileExclusive(
  directory: BoundDirectory,
  filename: string,
  bytes: Buffer,
): FileIdentity {
  assertDirectory(directory);
  const filePath = path.join(directory.path, filename);
  let descriptor: number | undefined;
  let owner: EntryIdentity | undefined;
  let succeeded = false;
  try {
    descriptor = fs.openSync(
      filePath,
      fs.constants.O_WRONLY |
        fs.constants.O_CREAT |
        fs.constants.O_EXCL |
        requireNoFollow(),
      Number(FILE_MODE),
    );
    const opened = assertRegularStats(
      fs.fstatSync(descriptor, { bigint: true }),
      bytes.length,
      1n,
    );
    owner = { dev: opened.dev, ino: opened.ino };
    if (POSIX_MODES) fs.fchmodSync(descriptor, Number(FILE_MODE));
    writeAll(descriptor, bytes);
    const complete = assertRegularStats(
      fs.fstatSync(descriptor, { bigint: true }),
      bytes.length,
      1n,
    );
    if (!sameEntry(opened, complete) || complete.size !== BigInt(bytes.length))
      fail("write_failed", "restore file write failed");
    fs.fsyncSync(descriptor);
    const synced = assertRegularStats(
      fs.fstatSync(descriptor, { bigint: true }),
      bytes.length,
      1n,
    );
    if (!sameFile(complete, synced))
      fail("write_failed", "restore file write failed");
    const completed = descriptor;
    descriptor = undefined;
    closeChecked(completed);
    const final = assertRegularStats(
      fs.lstatSync(filePath, { bigint: true }),
      bytes.length,
      1n,
    );
    if (!sameFile(synced, final))
      fail("storage_changed", "restore file changed during access");
    assertDirectory(directory);
    succeeded = true;
    return final;
  } finally {
    if (descriptor !== undefined) closeCleanup(descriptor);
    if (!succeeded && owner !== undefined) {
      try {
        assertDirectory(directory);
        const current = fs.lstatSync(filePath, { bigint: true });
        if (
          current.isFile() &&
          !current.isSymbolicLink() &&
          current.dev === owner.dev &&
          current.ino === owner.ino
        ) {
          fs.unlinkSync(filePath);
          fs.fsyncSync(directory.descriptor);
        }
      } catch {
        // Never remove a replacement while preserving the primary failure.
      }
    }
  }
}

function verifyExactFile(
  directory: BoundDirectory,
  filename: string,
  bytes: Buffer,
  expectedLinks?: bigint,
): FileIdentity {
  const loaded = readBoundRegular(
    directory,
    filename,
    bytes.length,
    expectedLinks,
  );
  if (loaded.bytes.length !== bytes.length || !loaded.bytes.equals(bytes))
    fail("divergent_state", "restore state differs from its durable intent");
  return loaded.identity;
}

function inspectAbsent(target: string): void {
  try {
    fs.lstatSync(target, { bigint: true });
  } catch (error) {
    if (errorCode(error) === "ENOENT") return;
    throw error;
  }
  fail("target_exists", "restore destination already exists");
}

function mkdirExclusive(parent: BoundDirectory, name: string): BoundDirectory {
  assertDirectory(parent);
  const target = path.join(parent.path, name);
  // Node does not expose mkdirat/openat. A cooperative private parent is part
  // of the storage contract: if it is replaced between these two calls, fail
  // before any data is written. The only possible residual is the empty,
  // operation-named directory created under the now-displaced parent.
  fs.mkdirSync(target, { mode: Number(DIRECTORY_MODE) });
  let opened: BoundDirectory | undefined;
  try {
    opened = openPrivateDirectory(target);
    fs.fsyncSync(opened.descriptor);
    fs.fsyncSync(parent.descriptor);
    assertDirectory(parent);
    assertDirectory(opened);
    return opened;
  } catch (error) {
    if (opened !== undefined) {
      const owner = opened.identity;
      closeCleanup(opened.descriptor);
      try {
        const current = fs.lstatSync(target, { bigint: true });
        if (
          current.isDirectory() &&
          !current.isSymbolicLink() &&
          current.dev === owner.dev &&
          current.ino === owner.ino &&
          fs.readdirSync(target).length === 0
        )
          fs.rmdirSync(target);
      } catch {
        // Remove only the exact empty directory created by this operation.
      }
    }
    throw error;
  }
}

function ensurePrivateSubdirectory(
  root: string,
  relative: string,
): BoundDirectory {
  const segments = relative.split("/");
  let current = openPrivateDirectory(root);
  try {
    for (const segment of segments) {
      let next: BoundDirectory;
      try {
        next = mkdirExclusive(current, segment);
      } catch (error) {
        if (errorCode(error) !== "EEXIST") throw error;
        next = openPrivateDirectory(path.join(current.path, segment));
        try {
          assertDirectory(current);
        } catch (parentError) {
          closeCleanup(next.descriptor);
          throw parentError;
        }
      }
      const completed = current;
      current = next;
      closeChecked(completed.descriptor);
    }
    return current;
  } catch (error) {
    closeCleanup(current.descriptor);
    throw error;
  }
}

function transactionName(destinationName: string): string {
  return `${RESTORE_PREFIX}${hash(destinationName).slice(0, 40)}`;
}

function transactionPath(parent: string, destinationName: string): string {
  return path.join(parent, transactionName(destinationName));
}

function outputRow(relativePath: string, bytes: Buffer): RestoreOutputV1 {
  return { path: relativePath, byteLength: bytes.length, sha256: hash(bytes) };
}

function jsonl(rows: readonly unknown[]): Buffer {
  return Buffer.from(rows.map((row) => `${JSON.stringify(row)}\n`).join(""));
}

function memoryBytes(record: MemoryRecordV1): Buffer {
  return Buffer.from(renderCanonicalRecordMarkdown(record), "utf8");
}

function buildRestorePlan(
  bundle: BackupBundleV1,
  backupBytesValue: Uint8Array,
): RestorePlan {
  const backupBytes = Buffer.from(backupBytesValue);
  const canonical = Buffer.from(serializeBackupFile(bundle));
  if (!canonical.equals(backupBytes))
    fail("invalid_backup", "backup file is not canonical");
  const outputBytes = new Map<string, Buffer>();
  const tombstones = jsonl(bundle.tombstones);
  const receipts = jsonl(bundle.audit.receipts);
  const events = jsonl(bundle.audit.events);
  outputBytes.set("audit/tombstones.jsonl", tombstones);
  outputBytes.set("audit/receipts.jsonl", receipts);
  outputBytes.set("audit/events.jsonl", events);
  let recordBytes = 0;
  for (const record of bundle.records) {
    const bytes = memoryBytes(record);
    if (bytes.length > MAX_MEMORY_RECORD_BYTES)
      fail("persisted_limit", "restored record exceeds its live-file limit");
    recordBytes += bytes.length;
    if (recordBytes > BACKUP_SAFETY.maxRecordsBytes)
      fail("persisted_limit", "restored records exceed their live-file limit");
    outputBytes.set(`memories/${record.id}.md`, bytes);
  }
  let policyBytes = 0;
  for (const policy of bundle.policies) {
    const bytes = Buffer.from(JSON.stringify(policy, null, 2), "utf8");
    if (bytes.length > MAX_ASSISTANT_POLICY_BYTES)
      fail("persisted_limit", "restored policy exceeds its live-file limit");
    policyBytes += bytes.length;
    if (policyBytes > BACKUP_SAFETY.maxPoliciesBytes)
      fail("persisted_limit", "restored policies exceed their live-file limit");
    outputBytes.set(
      `policies/assistants/${policy.assistantId}.policy.json`,
      bytes,
    );
  }
  const manifest = Buffer.from(
    JSON.stringify(bundle.manifest.source, null, 2),
    "utf8",
  );
  if (manifest.length > BACKUP_SAFETY.maxManifestBytes)
    fail("persisted_limit", "restored manifest exceeds its live-file limit");
  outputBytes.set("manifest.json", manifest);
  const projection = Buffer.from(
    JSON.stringify(
      projectionEntriesForRecords(bundle.records, bundle.tombstones),
    ),
    "utf8",
  );
  if (projection.length > MAX_PROJECTION_BYTES)
    fail("persisted_limit", "restored projection exceeds its byte limit");
  outputBytes.set("index/projection.json", projection);
  const authorityBytes =
    manifest.length +
    recordBytes +
    policyBytes +
    tombstones.length +
    receipts.length +
    events.length;
  if (authorityBytes > BACKUP_SAFETY.maxAggregateBytes)
    fail("persisted_limit", "restored authority exceeds its live-file limit");
  const outputs = [...outputBytes.entries()]
    .map(([relativePath, bytes]) => outputRow(relativePath, bytes))
    .sort((left, right) =>
      left.path < right.path ? -1 : left.path > right.path ? 1 : 0,
    );
  const planHash = hash(
    canonicalBytes({ directories: [...FINAL_DIRECTORIES], outputs }),
  );
  return {
    bundle,
    backupBytes,
    backupHash: hash(backupBytes),
    outputs,
    outputBytes,
    planHash,
  };
}

function loadExternalBackup(
  directoryValue: unknown,
  filenameValue: unknown,
  expectedVaultId: unknown,
): RestorePlan {
  const directoryPath = validatePath(directoryValue, "source");
  const filename = validateLeaf(filenameValue, ".mbak");
  if (typeof expectedVaultId !== "string" || expectedVaultId.length === 0)
    fail("invalid_identity", "expected vault identity is invalid");
  let directory: BoundDirectory | undefined;
  try {
    directory = openPrivateDirectory(directoryPath);
    const loaded = readBoundRegular(
      directory,
      filename,
      BACKUP_SAFETY.maxFileBytes,
      1n,
    );
    let bundle: BackupBundleV1;
    try {
      bundle = parseBackupFile(loaded.bytes);
    } catch {
      fail("invalid_backup", "backup file is invalid");
    }
    if (bundle.manifest.vaultId !== expectedVaultId)
      fail("vault_mismatch", "backup vault identity does not match");
    const plan = buildRestorePlan(bundle, loaded.bytes);
    assertDirectory(directory);
    const completed = directory;
    directory = undefined;
    closeChecked(completed.descriptor);
    return plan;
  } finally {
    if (directory !== undefined) closeCleanup(directory.descriptor);
  }
}

function intentBase(
  plan: RestorePlan,
  parent: BoundDirectory,
  stage: BoundDirectory,
  destinationName: string,
  expectedVaultId: string,
): RestoreIntentBaseV1 {
  return {
    schema: RESTORE_SCHEMA,
    transactionId: randomBytes(16).toString("hex"),
    destinationName,
    parentDev: parent.identity.dev.toString(),
    parentIno: parent.identity.ino.toString(),
    stageDev: stage.identity.dev.toString(),
    stageIno: stage.identity.ino.toString(),
    expectedVaultId,
    vaultId: plan.bundle.manifest.vaultId,
    sourceRevision: plan.bundle.manifest.source.indexRevision,
    backupByteLength: plan.backupBytes.length,
    backupHash: plan.backupHash,
    planHash: plan.planHash,
    directories: [...FINAL_DIRECTORIES],
    outputs: plan.outputs.map((output) => ({ ...output })),
  };
}

function completeIntent(base: RestoreIntentBaseV1): RestoreIntentV1 {
  return { ...base, intentHash: hash(canonicalBytes(base)) };
}

function markerBytes(intent: RestoreIntentV1): Buffer {
  return canonicalBytes(intent);
}

function commitBytes(intentHash: string): Buffer {
  return Buffer.from(`MEMORI_RESTORE_COMMIT_V1\n${intentHash}\n`, "ascii");
}

function linkExact(
  sourceDirectory: BoundDirectory,
  sourceName: string,
  targetDirectory: BoundDirectory,
  targetName: string,
  bytes: Buffer,
  retainSource = false,
): void {
  assertDirectory(sourceDirectory);
  assertDirectory(targetDirectory);
  let source: FileIdentity | undefined;
  try {
    source = verifyExactFile(sourceDirectory, sourceName, bytes);
  } catch (error) {
    if (error instanceof BackupRestoreError) throw error;
    if (errorCode(error) !== "ENOENT") throw error;
  }
  const targetPath = path.join(targetDirectory.path, targetName);
  try {
    fs.lstatSync(targetPath, { bigint: true });
    const target = verifyExactFile(targetDirectory, targetName, bytes);
    if (source === undefined) {
      verifyExactFile(targetDirectory, targetName, bytes, 1n);
      return;
    }
    if (!sameEntry(target, source))
      fail("divergent_state", "restore target differs from its staged file");
    if (!retainSource) {
      verifyExactFile(sourceDirectory, sourceName, bytes, 2n);
      verifyExactFile(targetDirectory, targetName, bytes, 2n);
      fs.unlinkSync(path.join(sourceDirectory.path, sourceName));
      fs.fsyncSync(sourceDirectory.descriptor);
      verifyExactFile(targetDirectory, targetName, bytes, 1n);
    }
    return;
  } catch (error) {
    if (error instanceof BackupRestoreError) throw error;
    if (errorCode(error) !== "ENOENT") throw error;
  }
  if (source === undefined)
    fail("missing_stage", "restore staged output is missing");
  verifyExactFile(sourceDirectory, sourceName, bytes, 1n);
  fs.linkSync(path.join(sourceDirectory.path, sourceName), targetPath);
  fs.fsyncSync(targetDirectory.descriptor);
  const target = verifyExactFile(targetDirectory, targetName, bytes, 2n);
  const linkedSource = verifyExactFile(sourceDirectory, sourceName, bytes, 2n);
  if (!sameEntry(source, target) || !sameEntry(target, linkedSource))
    fail("publish_failed", "restore file publication failed");
  if (!retainSource) {
    fs.unlinkSync(path.join(sourceDirectory.path, sourceName));
    fs.fsyncSync(sourceDirectory.descriptor);
    verifyExactFile(targetDirectory, targetName, bytes, 1n);
  }
  assertDirectory(sourceDirectory);
  assertDirectory(targetDirectory);
}

function stageOutputs(stage: BoundDirectory, plan: RestorePlan): void {
  let outputs: BoundDirectory | undefined = mkdirExclusive(
    stage,
    OUTPUT_DIRECTORY,
  );
  try {
    for (const relative of FINAL_DIRECTORIES) {
      const directory = ensurePrivateSubdirectory(outputs.path, relative);
      closeChecked(directory.descriptor);
    }
    for (const output of plan.outputs) {
      const bytes = plan.outputBytes.get(output.path);
      if (bytes === undefined) fail("invalid_plan", "restore plan is invalid");
      const parent = openPrivateDirectory(
        path.join(outputs.path, path.dirname(output.path)),
      );
      try {
        const identity = writePrivateFileExclusive(
          parent,
          path.basename(output.path),
          bytes,
        );
        if (
          identity.size !== BigInt(output.byteLength) ||
          hash(bytes) !== output.sha256
        )
          fail("invalid_plan", "restore plan is invalid");
        fs.fsyncSync(parent.descriptor);
      } finally {
        closeChecked(parent.descriptor);
      }
    }
    fs.fsyncSync(outputs.descriptor);
    const completed = outputs;
    outputs = undefined;
    closeChecked(completed.descriptor);
  } finally {
    if (outputs !== undefined) closeCleanup(outputs.descriptor);
  }
}

function publishPendingFile(
  directory: BoundDirectory,
  pendingName: string,
  finalName: string,
  bytes: Buffer,
): void {
  try {
    verifyExactFile(directory, pendingName, bytes);
  } catch (error) {
    if (error instanceof BackupRestoreError) throw error;
    if (errorCode(error) !== "ENOENT") throw error;
    writePrivateFileExclusive(directory, pendingName, bytes);
  }
  linkExact(directory, pendingName, directory, finalName, bytes);
}

function verifyPendingPair(
  directory: BoundDirectory,
  inventory: Set<string>,
  pendingName: string,
  finalName: string,
  bytes: Buffer,
): void {
  if (!inventory.has(pendingName)) {
    if (inventory.has(finalName))
      verifyExactFile(directory, finalName, bytes, 1n);
    return;
  }
  if (!inventory.has(finalName)) {
    verifyExactFile(directory, pendingName, bytes, 1n);
    return;
  }
  const pending = verifyExactFile(directory, pendingName, bytes, 2n);
  const published = verifyExactFile(directory, finalName, bytes, 2n);
  if (!sameEntry(pending, published))
    fail("invalid_transaction", "restore pending publication is invalid");
}

function normalizePendingPair(
  directory: BoundDirectory,
  inventory: Set<string>,
  pendingName: string,
  finalName: string,
  bytes: Buffer,
): void {
  verifyPendingPair(directory, inventory, pendingName, finalName, bytes);
  if (!inventory.has(pendingName) || !inventory.has(finalName)) return;
  fs.unlinkSync(path.join(directory.path, pendingName));
  fs.fsyncSync(directory.descriptor);
  verifyExactFile(directory, finalName, bytes, 1n);
  inventory.delete(pendingName);
}

function stageTransaction(
  parent: BoundDirectory,
  destinationName: string,
  expectedVaultId: string,
  plan: RestorePlan,
): { stage: BoundDirectory; intent: RestoreIntentV1 } {
  inspectAbsent(path.join(parent.path, destinationName));
  const stage = mkdirExclusive(parent, transactionName(destinationName));
  let intentPublished = false;
  try {
    publishPendingFile(
      stage,
      INCOMING_PENDING,
      INCOMING_FILE,
      plan.backupBytes,
    );
    stageOutputs(stage, plan);
    const intent = completeIntent(
      intentBase(plan, parent, stage, destinationName, expectedVaultId),
    );
    const intentData = canonicalBytes(intent);
    if (intentData.length > MAX_INTENT_BYTES)
      fail("intent_limit", "restore intent exceeds its byte limit");
    writePrivateFileExclusive(stage, MARKER_SOURCE, markerBytes(intent));
    writePrivateFileExclusive(stage, INTENT_PENDING, intentData);
    assertDirectory(parent);
    assertDirectory(stage);
    fs.linkSync(
      path.join(stage.path, INTENT_PENDING),
      path.join(stage.path, INTENT_FILE),
    );
    intentPublished = true;
    fs.fsyncSync(stage.descriptor);
    fs.fsyncSync(parent.descriptor);
    const pending = verifyExactFile(stage, INTENT_PENDING, intentData, 2n);
    const final = verifyExactFile(stage, INTENT_FILE, intentData, 2n);
    if (!sameEntry(pending, final))
      fail("publish_failed", "restore intent publication failed");
    fs.unlinkSync(path.join(stage.path, INTENT_PENDING));
    fs.fsyncSync(stage.descriptor);
    verifyExactFile(stage, INTENT_FILE, intentData, 1n);
    return { stage, intent };
  } catch (error) {
    if (!intentPublished)
      cleanupPreIntent(parent, destinationName, stage.path, stage.identity);
    closeCleanup(stage.descriptor);
    throw error;
  }
}

function plainObject(value: unknown): Record<string, unknown> {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    (Object.getPrototypeOf(value) !== Object.prototype &&
      Object.getPrototypeOf(value) !== null)
  )
    fail("invalid_intent", "restore intent is invalid");
  return value as Record<string, unknown>;
}

function exactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): void {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (
    actual.length !== expected.length ||
    actual.some((key, index) => key !== expected[index])
  )
    fail("invalid_intent", "restore intent is invalid");
}

function parseIntent(bytes: Buffer): RestoreIntentV1 {
  const root = plainObject(decodeFatalJson(bytes));
  exactKeys(root, [
    "schema",
    "transactionId",
    "destinationName",
    "parentDev",
    "parentIno",
    "stageDev",
    "stageIno",
    "expectedVaultId",
    "vaultId",
    "sourceRevision",
    "backupByteLength",
    "backupHash",
    "planHash",
    "directories",
    "outputs",
    "intentHash",
  ]);
  if (
    root.schema !== RESTORE_SCHEMA ||
    typeof root.transactionId !== "string" ||
    !/^[0-9a-f]{32}$/.test(root.transactionId) ||
    typeof root.destinationName !== "string" ||
    typeof root.parentDev !== "string" ||
    !/^\d+$/.test(root.parentDev) ||
    typeof root.parentIno !== "string" ||
    !/^\d+$/.test(root.parentIno) ||
    typeof root.stageDev !== "string" ||
    !/^\d+$/.test(root.stageDev) ||
    typeof root.stageIno !== "string" ||
    !/^\d+$/.test(root.stageIno) ||
    typeof root.expectedVaultId !== "string" ||
    typeof root.vaultId !== "string" ||
    typeof root.sourceRevision !== "number" ||
    !Number.isSafeInteger(root.sourceRevision) ||
    root.sourceRevision < 0 ||
    typeof root.backupByteLength !== "number" ||
    !Number.isSafeInteger(root.backupByteLength) ||
    root.backupByteLength <= 0 ||
    root.backupByteLength > BACKUP_SAFETY.maxFileBytes ||
    typeof root.backupHash !== "string" ||
    !/^[0-9a-f]{64}$/.test(root.backupHash) ||
    typeof root.planHash !== "string" ||
    !/^[0-9a-f]{64}$/.test(root.planHash) ||
    typeof root.intentHash !== "string" ||
    !/^[0-9a-f]{64}$/.test(root.intentHash) ||
    !Array.isArray(root.directories) ||
    !Array.isArray(root.outputs)
  )
    fail("invalid_intent", "restore intent is invalid");
  const directories = root.directories.map((entry) => {
    if (typeof entry !== "string")
      fail("invalid_intent", "restore intent is invalid");
    return entry;
  });
  const outputs = root.outputs.map((entry) => {
    const row = plainObject(entry);
    exactKeys(row, ["path", "byteLength", "sha256"]);
    if (
      typeof row.path !== "string" ||
      typeof row.byteLength !== "number" ||
      !Number.isSafeInteger(row.byteLength) ||
      row.byteLength < 0 ||
      typeof row.sha256 !== "string" ||
      !/^[0-9a-f]{64}$/.test(row.sha256)
    )
      fail("invalid_intent", "restore intent is invalid");
    return {
      path: row.path,
      byteLength: row.byteLength,
      sha256: row.sha256,
    };
  });
  const intent = {
    schema: RESTORE_SCHEMA,
    transactionId: root.transactionId,
    destinationName: root.destinationName,
    parentDev: root.parentDev,
    parentIno: root.parentIno,
    stageDev: root.stageDev,
    stageIno: root.stageIno,
    expectedVaultId: root.expectedVaultId,
    vaultId: root.vaultId,
    sourceRevision: root.sourceRevision,
    backupByteLength: root.backupByteLength,
    backupHash: root.backupHash,
    planHash: root.planHash,
    directories,
    outputs,
    intentHash: root.intentHash,
  } satisfies RestoreIntentV1;
  const { intentHash, ...base } = intent;
  if (
    hash(canonicalBytes(base)) !== intentHash ||
    !canonicalBytes(intent).equals(bytes)
  )
    fail("invalid_intent", "restore intent is invalid");
  return intent;
}

function equalJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function transactionInventory(stage: BoundDirectory): Set<string> {
  assertDirectory(stage);
  const names = fs.readdirSync(stage.path).sort();
  if (names.length > 9)
    fail("invalid_transaction", "restore transaction is invalid");
  const allowed = new Set([
    INCOMING_FILE,
    INCOMING_PENDING,
    OUTPUT_DIRECTORY,
    INTENT_FILE,
    INTENT_PENDING,
    MARKER_SOURCE,
    COMMIT_FILE,
    COMMIT_PENDING,
    CLEANUP_FILE,
  ]);
  if (names.some((name) => !allowed.has(name)))
    fail("invalid_transaction", "restore transaction is invalid");
  assertDirectory(stage);
  return new Set(names);
}

function loadTransaction(
  parent: BoundDirectory,
  destinationName: string,
  expectedVaultId?: string,
): LoadedTransaction {
  const stagePath = transactionPath(parent.path, destinationName);
  const stage = openPrivateDirectory(stagePath);
  try {
    const inventory = transactionInventory(stage);
    if (!inventory.has(INTENT_FILE) && !inventory.has(CLEANUP_FILE))
      fail("pre_intent", "restore transaction has no durable intent");
    if (
      inventory.has(CLEANUP_FILE) &&
      [INCOMING_PENDING, INTENT_PENDING, COMMIT_PENDING].some((name) =>
        inventory.has(name),
      )
    )
      fail("invalid_transaction", "restore cleanup state is invalid");
    const intentName = inventory.has(INTENT_FILE) ? INTENT_FILE : CLEANUP_FILE;
    const intentBytes = readBoundRegular(
      stage,
      intentName,
      MAX_INTENT_BYTES,
    ).bytes;
    const intent = parseIntent(intentBytes);
    if (inventory.has(INTENT_FILE) && inventory.has(CLEANUP_FILE)) {
      const primary = verifyExactFile(stage, INTENT_FILE, intentBytes, 2n);
      const cleanup = verifyExactFile(stage, CLEANUP_FILE, intentBytes, 2n);
      if (!sameEntry(primary, cleanup))
        fail("invalid_transaction", "restore cleanup authority is invalid");
    } else if (inventory.has(CLEANUP_FILE)) {
      verifyExactFile(stage, CLEANUP_FILE, intentBytes, 1n);
    } else {
      verifyPendingPair(
        stage,
        inventory,
        INTENT_PENDING,
        INTENT_FILE,
        intentBytes,
      );
    }
    if (
      intent.destinationName !== destinationName ||
      intent.parentDev !== parent.identity.dev.toString() ||
      intent.parentIno !== parent.identity.ino.toString() ||
      intent.stageDev !== stage.identity.dev.toString() ||
      intent.stageIno !== stage.identity.ino.toString() ||
      intent.expectedVaultId !== intent.vaultId ||
      (expectedVaultId !== undefined && intent.vaultId !== expectedVaultId)
    )
      fail("invalid_intent", "restore intent binding is invalid");
    let incoming: Buffer;
    if (inventory.has(INCOMING_FILE)) {
      incoming = readBoundRegular(
        stage,
        INCOMING_FILE,
        BACKUP_SAFETY.maxFileBytes,
      ).bytes;
    } else if (inventory.has(CLEANUP_FILE)) {
      let restored: BackupBundleV1;
      try {
        restored = loadRestoredVault(path.join(parent.path, destinationName));
      } catch {
        fail("invalid_transaction", "restore cleanup authority is incomplete");
      }
      incoming = Buffer.from(serializeBackupFile(restored));
    } else {
      fail("invalid_transaction", "staged backup is missing");
    }
    if (
      incoming.length !== intent.backupByteLength ||
      hash(incoming) !== intent.backupHash
    )
      fail("invalid_transaction", "staged backup differs from restore intent");
    verifyPendingPair(
      stage,
      inventory,
      INCOMING_PENDING,
      INCOMING_FILE,
      incoming,
    );
    let bundle: BackupBundleV1;
    try {
      bundle = parseBackupFile(incoming);
    } catch {
      fail("invalid_transaction", "staged backup is invalid");
    }
    const plan = buildRestorePlan(bundle, incoming);
    if (
      plan.backupHash !== intent.backupHash ||
      plan.planHash !== intent.planHash ||
      plan.bundle.manifest.vaultId !== intent.vaultId ||
      plan.bundle.manifest.source.indexRevision !== intent.sourceRevision ||
      !equalJson(intent.directories, [...FINAL_DIRECTORIES]) ||
      !equalJson(intent.outputs, plan.outputs)
    )
      fail("invalid_transaction", "restore plan differs from its intent");
    if (inventory.has(MARKER_SOURCE))
      verifyExactFile(stage, MARKER_SOURCE, markerBytes(intent));
    else if (!inventory.has(CLEANUP_FILE))
      fail("invalid_transaction", "restore marker authority is missing");
    let committed = inventory.has(CLEANUP_FILE);
    if (inventory.has(COMMIT_FILE)) {
      const bytes = commitBytes(intent.intentHash);
      verifyPendingPair(stage, inventory, COMMIT_PENDING, COMMIT_FILE, bytes);
      verifyExactFile(stage, COMMIT_FILE, bytes);
      committed = true;
    } else if (inventory.has(COMMIT_PENDING)) {
      verifyExactFile(
        stage,
        COMMIT_PENDING,
        commitBytes(intent.intentHash),
        1n,
      );
    }
    const transaction: LoadedTransaction = {
      parent,
      stage,
      stagePath,
      destinationPath: path.join(parent.path, destinationName),
      intent,
      plan,
      committed,
    };
    preflightTransactionState(transaction);
    return transaction;
  } catch (error) {
    closeCleanup(stage.descriptor);
    throw error;
  }
}

function outputDirectoryFor(
  transaction: LoadedTransaction,
  relativePath: string,
): BoundDirectory {
  return openPrivateDirectory(
    path.join(
      transaction.stagePath,
      OUTPUT_DIRECTORY,
      path.dirname(relativePath),
    ),
  );
}

function destinationDirectoryFor(
  destinationRoot: string,
  relativePath: string,
): BoundDirectory {
  return openPrivateDirectory(
    path.join(destinationRoot, path.dirname(relativePath)),
  );
}

function verifyDestinationMarkerPair(
  transaction: LoadedTransaction,
  destination: BoundDirectory,
): void {
  const bytes = markerBytes(transaction.intent);
  const inventory = transactionInventory(transaction.stage);
  if (inventory.has(MARKER_SOURCE)) {
    const source = verifyExactFile(transaction.stage, MARKER_SOURCE, bytes, 2n);
    const marker = verifyExactFile(destination, RESTORE_MARKER, bytes, 2n);
    if (!sameEntry(source, marker))
      fail("invalid_transaction", "restore marker publication is invalid");
  } else {
    if (!inventory.has(CLEANUP_FILE))
      fail("invalid_transaction", "restore marker authority is missing");
    verifyExactFile(destination, RESTORE_MARKER, bytes, 1n);
  }
}

function ensureDestination(transaction: LoadedTransaction): BoundDirectory {
  assertDirectory(transaction.parent);
  let destination: BoundDirectory;
  try {
    destination = openPrivateDirectory(transaction.destinationPath);
  } catch (error) {
    if (error instanceof BackupRestoreError) throw error;
    if (errorCode(error) !== "ENOENT") throw error;
    verifyExactFile(
      transaction.stage,
      MARKER_SOURCE,
      markerBytes(transaction.intent),
      1n,
    );
    destination = mkdirExclusive(
      transaction.parent,
      transaction.intent.destinationName,
    );
  }
  try {
    validateDestinationTree(transaction, destination, false);
    const inventory = fs.readdirSync(destination.path).sort();
    if (inventory.length === 0) {
      const markerSource = openPrivateDirectory(transaction.stagePath);
      try {
        linkExact(
          markerSource,
          MARKER_SOURCE,
          destination,
          RESTORE_MARKER,
          markerBytes(transaction.intent),
          true,
        );
      } finally {
        closeChecked(markerSource.descriptor);
      }
    } else {
      verifyExactFile(
        destination,
        RESTORE_MARKER,
        markerBytes(transaction.intent),
      );
    }
    verifyDestinationMarkerPair(transaction, destination);
    for (const relative of FINAL_DIRECTORIES) {
      const directory = ensurePrivateSubdirectory(destination.path, relative);
      closeChecked(directory.descriptor);
    }
    validateDestinationTree(transaction, destination, false);
    assertDirectory(destination);
    return destination;
  } catch (error) {
    closeCleanup(destination.descriptor);
    throw error;
  }
}

function normalizeTransactionPendingPairs(
  transaction: LoadedTransaction,
): void {
  const inventory = transactionInventory(transaction.stage);
  if (inventory.has(CLEANUP_FILE)) return;
  normalizePendingPair(
    transaction.stage,
    inventory,
    INTENT_PENDING,
    INTENT_FILE,
    canonicalBytes(transaction.intent),
  );
  normalizePendingPair(
    transaction.stage,
    inventory,
    INCOMING_PENDING,
    INCOMING_FILE,
    transaction.plan.backupBytes,
  );
  normalizePendingPair(
    transaction.stage,
    inventory,
    COMMIT_PENDING,
    COMMIT_FILE,
    commitBytes(transaction.intent.intentHash),
  );
}

function expectedDestinationChildren(
  transaction: Pick<LoadedTransaction, "intent" | "plan">,
): Map<string, Set<string>> {
  const children = new Map<string, Set<string>>([
    ["", new Set([RESTORE_MARKER])],
  ]);
  const add = (relativePath: string, directory: boolean): void => {
    const parent = path.posix.dirname(relativePath);
    const parentKey = parent === "." ? "" : parent;
    const name = path.posix.basename(relativePath);
    const entries = children.get(parentKey) ?? new Set<string>();
    entries.add(name);
    children.set(parentKey, entries);
    if (directory && !children.has(relativePath))
      children.set(relativePath, new Set());
  };
  for (const directory of FINAL_DIRECTORIES) add(directory, true);
  for (const output of transaction.plan.outputs) add(output.path, false);
  return children;
}

function plannedTreeInventory(
  root: BoundDirectory,
  transaction: LoadedTransaction,
  includeMarker: boolean,
  allowMissingDirectories: boolean,
): { outputs: Set<string>; rootEntries: Set<string> } {
  const children = expectedDestinationChildren(transaction);
  if (!includeMarker) children.get("")?.delete(RESTORE_MARKER);
  const outputs = new Set<string>();
  let rootEntries = new Set<string>();
  for (const [relative, allowed] of children) {
    const directoryPath =
      relative === "" ? root.path : path.join(root.path, relative);
    let directory: BoundDirectory;
    try {
      directory = relative === "" ? root : openPrivateDirectory(directoryPath);
    } catch (error) {
      if (allowMissingDirectories && errorCode(error) === "ENOENT") continue;
      throw error;
    }
    try {
      const actual = fs.readdirSync(directoryPath).sort();
      if (relative === "") rootEntries = new Set(actual);
      if (actual.some((name) => !allowed.has(name)))
        fail("divergent_state", "restore tree contains unknown state");
      for (const output of transaction.plan.outputs) {
        const outputParent = path.posix.dirname(output.path);
        const outputParentKey = outputParent === "." ? "" : outputParent;
        if (outputParentKey !== relative) continue;
        const outputName = path.posix.basename(output.path);
        if (!actual.includes(outputName)) continue;
        const bytes = transaction.plan.outputBytes.get(output.path);
        if (bytes === undefined)
          fail("invalid_plan", "restore plan is invalid");
        verifyExactFile(directory, outputName, bytes);
        outputs.add(output.path);
      }
      assertDirectory(directory);
    } finally {
      if (relative !== "") closeChecked(directory.descriptor);
    }
  }
  return { outputs, rootEntries };
}

function verifyPlannedOutputState(
  transaction: LoadedTransaction,
  output: RestoreOutputV1,
  staged: boolean,
  published: boolean,
  destination: BoundDirectory | undefined,
): void {
  const bytes = transaction.plan.outputBytes.get(output.path);
  if (bytes === undefined) fail("invalid_plan", "restore plan is invalid");
  if (!staged && !published)
    fail("missing_stage", "restore planned output is missing");
  let source: BoundDirectory | undefined;
  let target: BoundDirectory | undefined;
  try {
    if (staged) source = outputDirectoryFor(transaction, output.path);
    if (published) {
      if (destination === undefined)
        fail("invalid_transaction", "restore destination state is invalid");
      target = destinationDirectoryFor(destination.path, output.path);
    }
    if (source !== undefined && target !== undefined) {
      const sourceFile = verifyExactFile(
        source,
        path.basename(output.path),
        bytes,
        2n,
      );
      const targetFile = verifyExactFile(
        target,
        path.basename(output.path),
        bytes,
        2n,
      );
      if (!sameEntry(sourceFile, targetFile))
        fail("invalid_transaction", "restore output publication is invalid");
    } else if (source !== undefined) {
      verifyExactFile(source, path.basename(output.path), bytes, 1n);
    } else if (target !== undefined) {
      verifyExactFile(target, path.basename(output.path), bytes, 1n);
    }
  } finally {
    if (target !== undefined) closeChecked(target.descriptor);
    if (source !== undefined) closeChecked(source.descriptor);
  }
}

function preflightTransactionState(transaction: LoadedTransaction): void {
  const stageInventory = transactionInventory(transaction.stage);
  const cleanup = stageInventory.has(CLEANUP_FILE);
  let stagedOutputs = new Set<string>();
  let outputsRoot: BoundDirectory | undefined;
  try {
    try {
      outputsRoot = openPrivateDirectory(
        path.join(transaction.stagePath, OUTPUT_DIRECTORY),
      );
    } catch (error) {
      if (!cleanup || errorCode(error) !== "ENOENT") throw error;
    }
    if (outputsRoot !== undefined)
      stagedOutputs = plannedTreeInventory(
        outputsRoot,
        transaction,
        false,
        cleanup,
      ).outputs;
  } finally {
    if (outputsRoot !== undefined) closeChecked(outputsRoot.descriptor);
  }

  let destination: BoundDirectory | undefined;
  try {
    try {
      destination = openPrivateDirectory(transaction.destinationPath);
    } catch (error) {
      if (errorCode(error) !== "ENOENT") throw error;
    }
    let publishedOutputs = new Set<string>();
    let destinationRootEntries = new Set<string>();
    if (destination !== undefined) {
      const inventory = plannedTreeInventory(
        destination,
        transaction,
        true,
        !transaction.committed,
      );
      publishedOutputs = inventory.outputs;
      destinationRootEntries = inventory.rootEntries;
    } else if (cleanup) {
      fail("invalid_transaction", "restore cleanup destination is missing");
    }

    for (const output of transaction.plan.outputs)
      verifyPlannedOutputState(
        transaction,
        output,
        stagedOutputs.has(output.path),
        publishedOutputs.has(output.path),
        destination,
      );

    const markerData = markerBytes(transaction.intent);
    const hasMarkerSource = stageInventory.has(MARKER_SOURCE);
    const hasDestinationMarker = destinationRootEntries.has(RESTORE_MARKER);
    if (destination === undefined || !hasDestinationMarker) {
      if (
        !hasMarkerSource ||
        (destination !== undefined && destinationRootEntries.size !== 0)
      )
        fail("invalid_transaction", "restore marker state is invalid");
      verifyExactFile(transaction.stage, MARKER_SOURCE, markerData, 1n);
    } else if (hasMarkerSource) {
      const source = verifyExactFile(
        transaction.stage,
        MARKER_SOURCE,
        markerData,
        2n,
      );
      const marker = verifyExactFile(
        destination,
        RESTORE_MARKER,
        markerData,
        2n,
      );
      if (!sameEntry(source, marker))
        fail("invalid_transaction", "restore marker publication is invalid");
    } else {
      if (!cleanup)
        fail("invalid_transaction", "restore marker source is missing");
      verifyExactFile(destination, RESTORE_MARKER, markerData, 1n);
    }
  } finally {
    if (destination !== undefined) closeChecked(destination.descriptor);
  }
}

function validateDestinationTree(
  transaction: Pick<LoadedTransaction, "intent" | "plan">,
  destination: BoundDirectory,
  requireOutputs: boolean,
): void {
  const children = expectedDestinationChildren(transaction);
  for (const [relative, allowed] of children) {
    const directoryPath =
      relative === ""
        ? destination.path
        : path.join(destination.path, relative);
    let directory: BoundDirectory;
    try {
      directory =
        relative === "" ? destination : openPrivateDirectory(directoryPath);
    } catch (error) {
      if (!requireOutputs && errorCode(error) === "ENOENT") continue;
      throw error;
    }
    try {
      const actual = fs.readdirSync(directoryPath).sort();
      if (actual.some((name) => !allowed.has(name)))
        fail("divergent_state", "restore destination contains unknown state");
      for (const output of transaction.plan.outputs) {
        const outputParent = path.posix.dirname(output.path);
        const outputParentKey = outputParent === "." ? "" : outputParent;
        if (outputParentKey !== relative) continue;
        const outputName = path.posix.basename(output.path);
        const present = actual.includes(outputName);
        if (requireOutputs && !present)
          fail("missing_output", "restore destination is incomplete");
        if (present) {
          const bytes = transaction.plan.outputBytes.get(output.path);
          if (bytes === undefined)
            fail("invalid_plan", "restore plan is invalid");
          verifyExactFile(directory, outputName, bytes);
        }
      }
      if (relative === "" && actual.includes(RESTORE_MARKER))
        verifyExactFile(
          directory,
          RESTORE_MARKER,
          markerBytes(transaction.intent),
        );
      assertDirectory(directory);
    } finally {
      if (relative !== "") closeChecked(directory.descriptor);
    }
  }
}

function publicationOrder(
  outputs: readonly RestoreOutputV1[],
): RestoreOutputV1[] {
  const rank = (name: string): number => {
    if (name === "audit/tombstones.jsonl") return 0;
    if (name.startsWith("audit/")) return 1;
    if (name.startsWith("memories/")) return 2;
    if (name.startsWith("policies/")) return 3;
    if (name === "manifest.json") return 4;
    if (name === "index/projection.json") return 5;
    return 6;
  };
  return [...outputs].sort((left, right) => {
    const difference = rank(left.path) - rank(right.path);
    return difference !== 0
      ? difference
      : left.path < right.path
        ? -1
        : left.path > right.path
          ? 1
          : 0;
  });
}

function verifyOutputTree(
  transaction: LoadedTransaction,
  destination: BoundDirectory,
): void {
  validateDestinationTree(transaction, destination, true);
  for (const output of transaction.plan.outputs) {
    const bytes = transaction.plan.outputBytes.get(output.path);
    if (bytes === undefined) fail("invalid_plan", "restore plan is invalid");
    const targetDirectory = destinationDirectoryFor(
      destination.path,
      output.path,
    );
    try {
      verifyExactFile(targetDirectory, path.basename(output.path), bytes, 1n);
    } finally {
      closeChecked(targetDirectory.descriptor);
    }
  }
  assertDirectory(destination);
}

function verifyStrictRoundTrip(
  transaction: LoadedTransaction,
  destination: BoundDirectory,
): void {
  let loaded: BackupBundleV1;
  try {
    // Deliberately late-bound to avoid using the lenient vault reader. The
    // implementation is imported synchronously through this module boundary.
    loaded = loadRestoredVault(destination.path);
  } catch (error) {
    if (error instanceof BackupRestoreError) throw error;
    fail("verification_failed", "restored authority failed strict validation");
  }
  const bytes = Buffer.from(serializeBackupFile(loaded));
  if (
    !bytes.equals(transaction.plan.backupBytes) ||
    hash(bytes) !== transaction.intent.backupHash
  )
    fail("verification_failed", "restored authority differs from its backup");
  assertDirectory(destination);
}

let strictVaultLoader: ((root: string) => BackupBundleV1) | undefined;

/** Internal injection point initialized by backup-storage to avoid a cycle. */
export function registerStrictRestoreVerifier(
  loader: (root: string) => BackupBundleV1,
): void {
  strictVaultLoader = loader;
}

function loadRestoredVault(root: string): BackupBundleV1 {
  if (strictVaultLoader === undefined)
    fail(
      "verification_unavailable",
      "strict restore verification is unavailable",
    );
  return strictVaultLoader(root);
}

function commitTransaction(
  transaction: LoadedTransaction,
): IsolatedRestoreResultV1 {
  let destination = ensureDestination(transaction);
  try {
    if (!transaction.committed) {
      for (const output of publicationOrder(transaction.plan.outputs)) {
        const bytes = transaction.plan.outputBytes.get(output.path);
        if (bytes === undefined)
          fail("invalid_plan", "restore plan is invalid");
        const sourceDirectory = outputDirectoryFor(transaction, output.path);
        const targetDirectory = destinationDirectoryFor(
          destination.path,
          output.path,
        );
        try {
          linkExact(
            sourceDirectory,
            path.basename(output.path),
            targetDirectory,
            path.basename(output.path),
            bytes,
          );
        } finally {
          closeChecked(targetDirectory.descriptor);
          closeChecked(sourceDirectory.descriptor);
        }
      }
    }
    verifyOutputTree(transaction, destination);
    verifyStrictRoundTrip(transaction, destination);
    if (!transaction.committed) {
      publishPendingFile(
        transaction.stage,
        COMMIT_PENDING,
        COMMIT_FILE,
        commitBytes(transaction.intent.intentHash),
      );
      transaction.committed = true;
    }
    try {
      verifyExactFile(
        transaction.stage,
        COMMIT_FILE,
        commitBytes(transaction.intent.intentHash),
      );
    } catch (error) {
      if (errorCode(error) !== "ENOENT") throw error;
      verifyExactFile(
        transaction.stage,
        CLEANUP_FILE,
        canonicalBytes(transaction.intent),
      );
    }
    verifyStrictRoundTrip(transaction, destination);
    normalizeTransactionPendingPairs(transaction);
    const result: IsolatedRestoreResultV1 = {
      status: "recovered",
      vaultId: transaction.intent.vaultId,
      sourceRevision: transaction.intent.sourceRevision,
      byteLength: transaction.intent.backupByteLength,
      fileHash: transaction.intent.backupHash,
      recordCount: transaction.plan.bundle.records.length,
      policyCount: transaction.plan.bundle.policies.length,
      tombstoneCount: transaction.plan.bundle.tombstones.length,
    };
    const completedDestination = destination;
    destination = undefined as unknown as BoundDirectory;
    closeChecked(completedDestination.descriptor);
    cleanupCommittedTransaction(transaction);
    return result;
  } finally {
    if (destination !== undefined) closeCleanup(destination.descriptor);
  }
}

function unlinkExactFile(
  directory: BoundDirectory,
  filename: string,
  expected?: Buffer,
): void {
  assertDirectory(directory);
  if (expected !== undefined) verifyExactFile(directory, filename, expected);
  else
    assertRegularStats(
      fs.lstatSync(path.join(directory.path, filename), { bigint: true }),
      BACKUP_SAFETY.maxFileBytes,
    );
  fs.unlinkSync(path.join(directory.path, filename));
  fs.fsyncSync(directory.descriptor);
}

function removeEmptyPrivateDirectory(directoryPath: string): void {
  const opened = openPrivateDirectory(directoryPath);
  try {
    if (fs.readdirSync(directoryPath).length !== 0)
      fail("cleanup_pending", "restore cleanup is pending");
    closeChecked(opened.descriptor);
    fs.rmdirSync(directoryPath);
  } catch (error) {
    closeCleanup(opened.descriptor);
    throw error;
  }
}

function cleanupCommittedTransaction(transaction: LoadedTransaction): void {
  const intentData = canonicalBytes(transaction.intent);
  try {
    fs.lstatSync(path.join(transaction.stage.path, CLEANUP_FILE), {
      bigint: true,
    });
    verifyExactFile(transaction.stage, CLEANUP_FILE, intentData);
  } catch (error) {
    if (errorCode(error) !== "ENOENT") throw error;
    const intent = verifyExactFile(
      transaction.stage,
      INTENT_FILE,
      intentData,
      1n,
    );
    fs.linkSync(
      path.join(transaction.stage.path, INTENT_FILE),
      path.join(transaction.stage.path, CLEANUP_FILE),
    );
    fs.fsyncSync(transaction.stage.descriptor);
    const primary = verifyExactFile(
      transaction.stage,
      INTENT_FILE,
      intentData,
      2n,
    );
    const cleanup = verifyExactFile(
      transaction.stage,
      CLEANUP_FILE,
      intentData,
      2n,
    );
    if (!sameEntry(intent, primary) || !sameEntry(primary, cleanup))
      fail("cleanup_pending", "restore cleanup authority is invalid");
  }
  const destination = openPrivateDirectory(transaction.destinationPath);
  const destinationIdentity = destination.identity;
  try {
    verifyStrictRoundTrip(transaction, destination);
    verifyExactFile(
      destination,
      RESTORE_MARKER,
      markerBytes(transaction.intent),
    );
    closeChecked(destination.descriptor);
  } catch (error) {
    closeCleanup(destination.descriptor);
    throw error;
  }
  for (const output of [...transaction.plan.outputs].reverse()) {
    const bytes = transaction.plan.outputBytes.get(output.path);
    if (bytes === undefined) fail("invalid_plan", "restore plan is invalid");
    let sourceDirectory: BoundDirectory | undefined;
    try {
      try {
        sourceDirectory = outputDirectoryFor(transaction, output.path);
      } catch (error) {
        if (errorCode(error) === "ENOENT") continue;
        throw error;
      }
      try {
        unlinkExactFile(sourceDirectory, path.basename(output.path), bytes);
      } catch (error) {
        if (errorCode(error) !== "ENOENT") throw error;
      }
    } finally {
      if (sourceDirectory !== undefined)
        closeChecked(sourceDirectory.descriptor);
    }
  }
  const outputsRoot = path.join(transaction.stagePath, OUTPUT_DIRECTORY);
  for (const relative of [...FINAL_DIRECTORIES].sort(
    (left, right) => right.split("/").length - left.split("/").length,
  )) {
    try {
      removeEmptyPrivateDirectory(path.join(outputsRoot, relative));
    } catch (error) {
      if (errorCode(error) !== "ENOENT") throw error;
    }
  }
  try {
    removeEmptyPrivateDirectory(outputsRoot);
  } catch (error) {
    if (errorCode(error) !== "ENOENT") throw error;
  }
  for (const optional of [
    MARKER_SOURCE,
    COMMIT_FILE,
    COMMIT_PENDING,
    INTENT_PENDING,
    INCOMING_PENDING,
    INCOMING_FILE,
  ]) {
    try {
      const expected =
        optional === MARKER_SOURCE
          ? markerBytes(transaction.intent)
          : optional === COMMIT_FILE || optional === COMMIT_PENDING
            ? commitBytes(transaction.intent.intentHash)
            : optional === INTENT_PENDING
              ? intentData
              : optional === INCOMING_FILE || optional === INCOMING_PENDING
                ? transaction.plan.backupBytes
                : undefined;
      if (expected === undefined)
        fail("invalid_transaction", "restore cleanup plan is invalid");
      unlinkExactFile(transaction.stage, optional, expected);
    } catch (error) {
      if (errorCode(error) !== "ENOENT") throw error;
    }
  }
  try {
    unlinkExactFile(transaction.stage, INTENT_FILE, intentData);
  } catch (error) {
    if (errorCode(error) !== "ENOENT") throw error;
  }
  unlinkExactFile(transaction.stage, CLEANUP_FILE, intentData);
  assertDirectory(transaction.stage);
  closeChecked(transaction.stage.descriptor);
  if (fs.readdirSync(transaction.stagePath).length !== 0)
    fail("cleanup_pending", "restore cleanup is pending");
  fs.rmdirSync(transaction.stagePath);
  fs.fsyncSync(transaction.parent.descriptor);
  assertDirectory(transaction.parent);
  const completedDestination = openPrivateDirectory(
    transaction.destinationPath,
  );
  try {
    if (!sameEntry(destinationIdentity, completedDestination.identity))
      fail("storage_changed", "restore destination changed during cleanup");
    verifyStrictRoundTrip(transaction, completedDestination);
    unlinkExactFile(
      completedDestination,
      RESTORE_MARKER,
      markerBytes(transaction.intent),
    );
    closeChecked(completedDestination.descriptor);
  } catch (error) {
    closeCleanup(completedDestination.descriptor);
    throw error;
  }
  closeChecked(transaction.parent.descriptor);
}

function cleanupPreIntent(
  parent: BoundDirectory,
  destinationName: string,
  stagePathValue?: string,
  expectedStage?: EntryIdentity,
): void {
  const stagePath =
    stagePathValue ?? transactionPath(parent.path, destinationName);
  if (fs.existsSync(path.join(parent.path, destinationName)))
    fail("cleanup_pending", "restore cleanup is pending");
  let stage: BoundDirectory;
  try {
    stage = openPrivateDirectory(stagePath);
  } catch (error) {
    if (error instanceof BackupRestoreError) throw error;
    if (errorCode(error) === "ENOENT") return;
    throw error;
  }
  try {
    if (
      expectedStage === undefined ||
      !sameEntry(stage.identity, expectedStage)
    )
      fail("cleanup_pending", "restore cleanup is pending");
    const inventory = transactionInventory(stage);
    if (inventory.has(INTENT_FILE))
      fail("restore_pending", "restore has crossed its durable intent");
    let plan: RestorePlan | undefined;
    const incomingName = inventory.has(INCOMING_FILE)
      ? INCOMING_FILE
      : inventory.has(INCOMING_PENDING)
        ? INCOMING_PENDING
        : undefined;
    if (incomingName !== undefined) {
      const incoming = readBoundRegular(
        stage,
        incomingName,
        BACKUP_SAFETY.maxFileBytes,
      ).bytes;
      try {
        const bundle = parseBackupFile(incoming);
        plan = buildRestorePlan(bundle, incoming);
      } catch {
        fail("cleanup_pending", "restore cleanup is pending");
      }
      if (inventory.has(INCOMING_FILE) && inventory.has(INCOMING_PENDING)) {
        const published = verifyExactFile(
          stage,
          INCOMING_FILE,
          plan.backupBytes,
          2n,
        );
        const pending = verifyExactFile(
          stage,
          INCOMING_PENDING,
          plan.backupBytes,
          2n,
        );
        if (!sameEntry(published, pending))
          fail("cleanup_pending", "restore cleanup is pending");
      }
    }
    let pendingIntent: RestoreIntentV1 | undefined;
    if (inventory.has(INTENT_PENDING)) {
      try {
        pendingIntent = parseIntent(
          readBoundRegular(stage, INTENT_PENDING, MAX_INTENT_BYTES).bytes,
        );
      } catch {
        fail("cleanup_pending", "restore cleanup is pending");
      }
      if (
        plan === undefined ||
        pendingIntent.destinationName !== destinationName ||
        pendingIntent.parentDev !== parent.identity.dev.toString() ||
        pendingIntent.parentIno !== parent.identity.ino.toString() ||
        pendingIntent.stageDev !== stage.identity.dev.toString() ||
        pendingIntent.stageIno !== stage.identity.ino.toString() ||
        pendingIntent.expectedVaultId !== pendingIntent.vaultId ||
        pendingIntent.vaultId !== plan.bundle.manifest.vaultId ||
        pendingIntent.backupHash !== plan.backupHash ||
        pendingIntent.planHash !== plan.planHash ||
        !equalJson(pendingIntent.outputs, plan.outputs) ||
        !equalJson(pendingIntent.directories, [...FINAL_DIRECTORIES])
      )
        fail("cleanup_pending", "restore cleanup is pending");
    }
    if (inventory.has(OUTPUT_DIRECTORY)) {
      if (plan === undefined)
        fail("cleanup_pending", "restore cleanup is pending");
      for (const output of [...plan.outputs].reverse()) {
        const bytes = plan.outputBytes.get(output.path);
        if (bytes === undefined)
          fail("invalid_plan", "restore plan is invalid");
        let directory: BoundDirectory | undefined;
        try {
          try {
            directory = openPrivateDirectory(
              path.join(
                stage.path,
                OUTPUT_DIRECTORY,
                path.dirname(output.path),
              ),
            );
          } catch (error) {
            if (errorCode(error) === "ENOENT") continue;
            throw error;
          }
          unlinkExactFile(directory, path.basename(output.path), bytes);
        } catch (error) {
          if (errorCode(error) !== "ENOENT") throw error;
        } finally {
          if (directory !== undefined) closeChecked(directory.descriptor);
        }
      }
      const outputRoot = path.join(stage.path, OUTPUT_DIRECTORY);
      for (const relative of [...FINAL_DIRECTORIES].sort(
        (left, right) => right.split("/").length - left.split("/").length,
      )) {
        try {
          removeEmptyPrivateDirectory(path.join(outputRoot, relative));
        } catch (error) {
          if (errorCode(error) !== "ENOENT") throw error;
        }
      }
      try {
        removeEmptyPrivateDirectory(outputRoot);
      } catch (error) {
        if (errorCode(error) !== "ENOENT") throw error;
      }
    }
    for (const name of [
      INCOMING_FILE,
      INCOMING_PENDING,
      INTENT_PENDING,
      MARKER_SOURCE,
    ]) {
      try {
        const expected =
          name === INCOMING_FILE || name === INCOMING_PENDING
            ? plan?.backupBytes
            : name === INTENT_PENDING
              ? pendingIntent === undefined
                ? undefined
                : canonicalBytes(pendingIntent)
              : pendingIntent === undefined
                ? undefined
                : markerBytes(pendingIntent);
        if (inventory.has(name) && expected === undefined)
          fail("cleanup_pending", "restore cleanup is pending");
        unlinkExactFile(stage, name, expected);
      } catch (error) {
        if (errorCode(error) !== "ENOENT") throw error;
      }
    }
    closeChecked(stage.descriptor);
    if (fs.readdirSync(stagePath).length !== 0)
      fail("cleanup_pending", "restore cleanup is pending");
    fs.rmdirSync(stagePath);
    fs.fsyncSync(parent.descriptor);
  } catch (error) {
    closeCleanup(stage.descriptor);
    throw error;
  }
}

function recoverTerminalCleanup(
  parent: BoundDirectory,
  destinationName: string,
  expectedVaultId: string | undefined,
  stagePath: string,
): IsolatedRestoreResultV1 | undefined {
  let destination: BoundDirectory;
  try {
    destination = openPrivateDirectory(path.join(parent.path, destinationName));
  } catch (error) {
    if (errorCode(error) === "ENOENT") return undefined;
    throw error;
  }
  try {
    let marker: Buffer;
    try {
      marker = readBoundRegular(
        destination,
        RESTORE_MARKER,
        MAX_INTENT_BYTES,
        1n,
      ).bytes;
    } catch (error) {
      if (errorCode(error) === "ENOENT") {
        closeChecked(destination.descriptor);
        return undefined;
      }
      throw error;
    }
    const intent = parseIntent(marker);
    if (
      intent.destinationName !== destinationName ||
      intent.parentDev !== parent.identity.dev.toString() ||
      intent.parentIno !== parent.identity.ino.toString() ||
      intent.expectedVaultId !== intent.vaultId ||
      (expectedVaultId !== undefined && intent.vaultId !== expectedVaultId)
    )
      fail("invalid_intent", "restore terminal cleanup binding is invalid");
    let bundle: BackupBundleV1;
    try {
      bundle = loadRestoredVault(destination.path);
    } catch {
      fail(
        "verification_failed",
        "restored authority failed strict validation",
      );
    }
    const backupBytes = Buffer.from(serializeBackupFile(bundle));
    const plan = buildRestorePlan(bundle, backupBytes);
    if (
      plan.backupHash !== intent.backupHash ||
      plan.backupBytes.length !== intent.backupByteLength ||
      plan.planHash !== intent.planHash ||
      plan.bundle.manifest.vaultId !== intent.vaultId ||
      plan.bundle.manifest.source.indexRevision !== intent.sourceRevision ||
      !equalJson(intent.directories, [...FINAL_DIRECTORIES]) ||
      !equalJson(intent.outputs, plan.outputs)
    )
      fail("verification_failed", "restored authority differs from its intent");
    validateDestinationTree({ intent, plan }, destination, true);
    let stage: BoundDirectory | undefined;
    try {
      stage = openPrivateDirectory(stagePath);
      if (
        stage.identity.dev.toString() !== intent.stageDev ||
        stage.identity.ino.toString() !== intent.stageIno ||
        fs.readdirSync(stagePath).length !== 0
      )
        fail("cleanup_pending", "restore cleanup is pending");
      closeChecked(stage.descriptor);
      stage = undefined;
      fs.rmdirSync(stagePath);
      fs.fsyncSync(parent.descriptor);
    } catch (error) {
      if (stage !== undefined) closeCleanup(stage.descriptor);
      if (errorCode(error) !== "ENOENT") throw error;
    }
    assertDirectory(parent);
    assertDirectory(destination);
    unlinkExactFile(destination, RESTORE_MARKER, marker);
    closeChecked(destination.descriptor);
    const result: IsolatedRestoreResultV1 = {
      status: "recovered",
      vaultId: intent.vaultId,
      sourceRevision: intent.sourceRevision,
      byteLength: intent.backupByteLength,
      fileHash: intent.backupHash,
      recordCount: plan.bundle.records.length,
      policyCount: plan.bundle.policies.length,
      tombstoneCount: plan.bundle.tombstones.length,
    };
    return result;
  } catch (error) {
    closeCleanup(destination.descriptor);
    throw error;
  }
}

/** Restore one canonical backup into one absent destination vault. */
export function restoreBackupIsolated(
  input: IsolatedRestoreInputV1,
): IsolatedRestoreResultV1 {
  return boundary(() => {
    const destinationParent = validatePath(
      input.destinationParent,
      "destination",
    );
    const destinationName = validateLeaf(input.destinationName);
    const plan = loadExternalBackup(
      input.backupDirectory,
      input.backupFilename,
      input.expectedVaultId,
    );
    let parent: BoundDirectory | undefined;
    let transaction: LoadedTransaction | undefined;
    try {
      parent = openPrivateDirectory(destinationParent);
      inspectAbsent(path.join(parent.path, destinationName));
      inspectAbsent(transactionPath(parent.path, destinationName));
      const staged = stageTransaction(
        parent,
        destinationName,
        input.expectedVaultId,
        plan,
      );
      transaction = {
        parent,
        stage: staged.stage,
        stagePath: staged.stage.path,
        destinationPath: path.join(parent.path, destinationName),
        intent: staged.intent,
        plan,
        committed: false,
      };
      parent = undefined;
      const result = commitTransaction(transaction);
      transaction = undefined;
      return { ...result, status: "restored" };
    } finally {
      if (transaction !== undefined) {
        closeCleanup(transaction.stage.descriptor);
        closeCleanup(transaction.parent.descriptor);
      }
      if (parent !== undefined) closeCleanup(parent.descriptor);
    }
  });
}

/** Roll back pre-intent staging or roll forward a durable isolated restore. */
export function recoverIsolatedRestore(
  input: RestoreRecoveryInputV1,
): IsolatedRestoreResultV1 {
  return boundary(() => {
    const parentPath = validatePath(input.destinationParent, "destination");
    const destinationName = validateLeaf(input.destinationName);
    let parent: BoundDirectory | undefined;
    let transaction: LoadedTransaction | undefined;
    try {
      parent = openPrivateDirectory(parentPath);
      const stagePath = transactionPath(parent.path, destinationName);
      try {
        fs.lstatSync(stagePath, { bigint: true });
      } catch (error) {
        if (errorCode(error) !== "ENOENT") throw error;
        const completed = recoverTerminalCleanup(
          parent,
          destinationName,
          input.expectedVaultId,
          stagePath,
        );
        if (completed !== undefined) {
          closeChecked(parent.descriptor);
          parent = undefined;
          return completed;
        }
        closeChecked(parent.descriptor);
        parent = undefined;
        return { status: "not_pending" };
      }
      try {
        transaction = loadTransaction(
          parent,
          destinationName,
          input.expectedVaultId,
        );
      } catch (error) {
        if (
          !(error instanceof BackupRestoreError) ||
          error.code !== "pre_intent"
        )
          throw error;
        const completed = recoverTerminalCleanup(
          parent,
          destinationName,
          input.expectedVaultId,
          stagePath,
        );
        if (completed !== undefined) {
          closeChecked(parent.descriptor);
          parent = undefined;
          return completed;
        }
        cleanupPreIntent(parent, destinationName, stagePath);
        closeChecked(parent.descriptor);
        parent = undefined;
        return { status: "rolled_back" };
      }
      parent = undefined;
      const result = commitTransaction(transaction);
      transaction = undefined;
      return { ...result, status: "recovered" };
    } finally {
      if (transaction !== undefined) {
        closeCleanup(transaction.stage.descriptor);
        closeCleanup(transaction.parent.descriptor);
      }
      if (parent !== undefined) closeCleanup(parent.descriptor);
    }
  });
}

/** Fail closed before any normal open/create while restore state is discoverable. */
export function hasPendingIsolatedRestore(rootValue: string): boolean {
  return boundary(() => {
    const root = validatePath(rootValue, "destination");
    const parent = path.dirname(root);
    const destinationName = validateLeaf(path.basename(root));
    for (const candidate of [
      transactionPath(parent, destinationName),
      path.join(root, RESTORE_MARKER),
    ]) {
      try {
        fs.lstatSync(candidate, { bigint: true });
        return true;
      } catch (error) {
        if (errorCode(error) !== "ENOENT")
          fail("restore_pending", "restore recovery must complete before open");
      }
    }
    return false;
  });
}

/** Fail closed before any normal open/create while restore state is discoverable. */
export function assertNoPendingIsolatedRestore(rootValue: string): void {
  if (hasPendingIsolatedRestore(rootValue))
    fail("restore_pending", "restore recovery must complete before open");
}
