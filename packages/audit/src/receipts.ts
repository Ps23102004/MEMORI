import * as fs from "node:fs";
import * as path from "node:path";
import { TextDecoder } from "node:util";
import {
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

/** Exact supported event union used as backup/restore audit authority. */
export function validateBackupAuditEvent(value: unknown): BackupAuditEventV1 {
  const row = plainObject(value);
  const event = row.event;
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
