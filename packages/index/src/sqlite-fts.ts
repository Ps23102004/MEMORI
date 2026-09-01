import * as fs from "node:fs";
import * as path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { TextDecoder } from "node:util";

import {
  validateMemoryRecord,
  validateVaultManifest,
  verifyMemoryRecordHash,
  type MemoryRecordV1,
  type VaultManifest,
} from "@memori/schema";
import { vaultPaths } from "@memori/vault";

export const FTS_INDEX_FILENAME = "projection.sqlite";
export const FTS_INDEX_SCHEMA_VERSION = 1;
export const MAX_FTS_INDEX_RECORDS = 10_000;
export const MAX_FTS_INDEX_BYTES = 64 * 1024 * 1024;

const MAX_QUERY_BYTES = 8_000;
const MAX_VAULT_MANIFEST_BYTES = 64 * 1024;
const MAX_QUERY_TOKENS = 64;
const MAX_QUERY_TOKEN_BYTES = 256;
const QUERY_ID_BATCH = 500;
const POSIX_MODES = process.platform !== "win32";
const INDEX_METADATA_TABLE_SQL =
  "CREATE TABLE index_metadata (" +
  "singleton INTEGER PRIMARY KEY CHECK (singleton = 1), " +
  "schema_version INTEGER NOT NULL, vault_id TEXT NOT NULL, " +
  "index_revision INTEGER NOT NULL, record_count INTEGER NOT NULL, " +
  "projection_hash TEXT NOT NULL) STRICT";
const INDEXED_RECORDS_TABLE_SQL =
  "CREATE TABLE indexed_records (" +
  "id TEXT PRIMARY KEY, version INTEGER NOT NULL, content_hash TEXT NOT NULL) STRICT";
const FTS_TABLE_SQL =
  "CREATE VIRTUAL TABLE records_fts USING fts5(" +
  "id UNINDEXED, title, canonical_text, tags, " +
  "tokenize='unicode61 remove_diacritics 2')";
const SAFE_ID = /^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/;
const RESERVED_IDS = new Set([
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
const EXPECTED_SCHEMA_OBJECTS = new Set([
  "index_metadata",
  "indexed_records",
  "records_fts",
  "records_fts_config",
  "records_fts_content",
  "records_fts_data",
  "records_fts_docsize",
  "records_fts_idx",
]);
type SqlInputValue = null | number | bigint | string | Uint8Array;
type HardenedDatabaseOptions = {
  open?: boolean;
  readOnly?: boolean;
  allowExtension?: boolean;
  timeout?: number;
};
type HardenedDatabaseConstructor = new (
  location: string,
  options?: HardenedDatabaseOptions,
) => DatabaseSync;

const HardenedDatabaseSync =
  DatabaseSync as unknown as HardenedDatabaseConstructor;
let capabilityChecked = false;

export interface IndexTombstone {
  schemaVersion: 1;
  id: string;
  targetId: string;
  kind: "memory" | "handoff";
  reason: string;
  deletedAt: string;
  contentHashAtDelete?: string;
}

export interface FtsProjectionInput {
  root: string;
  vaultId: string;
  indexRevision: number;
  records: readonly MemoryRecordV1[];
  tombstones: readonly IndexTombstone[];
}

export interface FtsProjectionResult {
  entries: number;
  rebuilt: boolean;
}

export class FtsIndexError extends Error {
  readonly code:
    "invalid" | "limit" | "query" | "stale" | "unsafe" | "unavailable";

  constructor(code: FtsIndexError["code"]) {
    super(`fts index ${code}`);
    this.name = "FtsIndexError";
    this.code = code;
  }
}

interface ProjectedRecord {
  id: string;
  version: number;
  contentHash: string;
  title: string;
  canonicalText: string;
  tags: string;
}

interface ValidatedProjection {
  root: string;
  vaultId: string;
  indexRevision: number;
  records: ProjectedRecord[];
  projectionHash: string;
}

interface DirectoryBinding {
  rootPath: string;
  indexPath: string;
  rootDescriptor: number;
  indexDescriptor: number;
  rootStats: fs.BigIntStats;
  indexStats: fs.BigIntStats;
}

function fail(code: FtsIndexError["code"]): never {
  throw new FtsIndexError(code);
}

function errorCode(error: unknown): string | undefined {
  return error !== null && typeof error === "object" && "code" in error
    ? (error as NodeJS.ErrnoException).code
    : undefined;
}

function safeId(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 128)
    return false;
  const lower = value.toLowerCase();
  return (
    SAFE_ID.test(value) &&
    !RESERVED_IDS.has(lower) &&
    !/^(?:com|lpt)[1-9]$/.test(lower) &&
    !lower.startsWith("tmp") &&
    !lower.startsWith("temp") &&
    !lower.endsWith("tmp") &&
    !lower.endsWith("temp")
  );
}

function plainDataRow(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    fail("invalid");
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) fail("invalid");
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string") fail("invalid");
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (
      descriptor === undefined ||
      !descriptor.enumerable ||
      "get" in descriptor ||
      "set" in descriptor
    )
      fail("invalid");
  }
  return value as Record<string, unknown>;
}

function validReason(value: unknown): boolean {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.includes("\0") ||
    Buffer.byteLength(value, "utf8") > 8_000
  )
    return false;
  for (let index = 0; index < value.length; index++) {
    const unit = value.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      index++;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) return false;
  }
  return true;
}

function validCanonicalIso(value: unknown): boolean {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
  )
    return false;
  const milliseconds = Date.parse(value);
  return (
    Number.isFinite(milliseconds) &&
    new Date(milliseconds).toISOString() === value
  );
}

function validateIndexTombstone(value: unknown): IndexTombstone {
  const row = plainDataRow(value);
  const keys = Object.keys(row).sort();
  const expected = [
    "deletedAt",
    "id",
    "kind",
    "reason",
    "schemaVersion",
    "targetId",
  ];
  if (row.contentHashAtDelete !== undefined)
    expected.push("contentHashAtDelete");
  expected.sort();
  if (
    keys.length !== expected.length ||
    keys.some((key, index) => key !== expected[index])
  )
    fail("invalid");
  if (
    row.schemaVersion !== 1 ||
    !safeId(row.id) ||
    !safeId(row.targetId) ||
    (row.kind !== "memory" && row.kind !== "handoff") ||
    !validReason(row.reason) ||
    !validCanonicalIso(row.deletedAt) ||
    (row.contentHashAtDelete !== undefined &&
      (typeof row.contentHashAtDelete !== "string" ||
        !/^[0-9a-f]{64}$/.test(row.contentHashAtDelete)))
  )
    fail("invalid");
  return row as unknown as IndexTombstone;
}

function sameDirectory(left: fs.BigIntStats, right: fs.BigIntStats): boolean {
  return (
    left.isDirectory() &&
    !left.isSymbolicLink() &&
    right.isDirectory() &&
    !right.isSymbolicLink() &&
    left.dev === right.dev &&
    left.ino === right.ino
  );
}

function sameRegularFile(left: fs.BigIntStats, right: fs.BigIntStats): boolean {
  return (
    left.isFile() &&
    !left.isSymbolicLink() &&
    right.isFile() &&
    !right.isSymbolicLink() &&
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.size === right.size
  );
}

function sameRegularInode(
  left: fs.BigIntStats,
  right: fs.BigIntStats,
): boolean {
  return (
    left.isFile() &&
    !left.isSymbolicLink() &&
    right.isFile() &&
    !right.isSymbolicLink() &&
    left.dev === right.dev &&
    left.ino === right.ino
  );
}

function assertRollbackJournalHeader(
  descriptor: number,
  expected: fs.BigIntStats,
): void {
  if (expected.size < 100n) fail("invalid");
  if (!sameRegularFile(expected, fs.fstatSync(descriptor, { bigint: true })))
    fail("unsafe");
  const header = Buffer.alloc(20);
  if (fs.readSync(descriptor, header, 0, header.length, 0) !== header.length)
    fail("invalid");
  if (
    !header.subarray(0, 16).equals(Buffer.from("SQLite format 3\0", "ascii")) ||
    header[18] !== 1 ||
    header[19] !== 1
  )
    fail("invalid");
  if (!sameRegularFile(expected, fs.fstatSync(descriptor, { bigint: true })))
    fail("unsafe");
}

function directoryFlags(): number {
  const noFollow = fs.constants.O_NOFOLLOW;
  const directory = fs.constants.O_DIRECTORY;
  if (
    typeof noFollow !== "number" ||
    noFollow === 0 ||
    typeof directory !== "number" ||
    directory === 0
  )
    fail("unavailable");
  return fs.constants.O_RDONLY | noFollow | directory;
}

function closeQuietly(descriptor: number | undefined): void {
  if (descriptor === undefined) return;
  try {
    fs.closeSync(descriptor);
  } catch {
    // Preserve the fixed primary index failure.
  }
}

function openBoundDirectories(rootValue: string): DirectoryBinding {
  const rootPath = path.resolve(rootValue);
  const indexPath = vaultPaths(rootPath).index;
  const flags = directoryFlags();
  let rootDescriptor: number | undefined;
  let indexDescriptor: number | undefined;
  try {
    const rootBefore = fs.lstatSync(rootPath, { bigint: true });
    if (rootBefore.isSymbolicLink() || !rootBefore.isDirectory())
      fail("unsafe");
    rootDescriptor = fs.openSync(rootPath, flags);
    const rootOpened = fs.fstatSync(rootDescriptor, { bigint: true });
    if (!sameDirectory(rootBefore, rootOpened)) fail("unsafe");

    try {
      fs.lstatSync(indexPath, { bigint: true });
    } catch (error) {
      if (errorCode(error) !== "ENOENT") throw error;
      if (
        !sameDirectory(
          rootBefore,
          fs.fstatSync(rootDescriptor, { bigint: true }),
        ) ||
        !sameDirectory(rootBefore, fs.lstatSync(rootPath, { bigint: true }))
      )
        fail("unsafe");
      try {
        fs.mkdirSync(indexPath, { mode: 0o700 });
      } catch (mkdirError) {
        // A concurrent same-identity creator winning the mkdir race is
        // benign: every binding check below re-verifies that the directory is
        // a no-follow, process-uid-owned, mode-0700 directory before use.
        if (errorCode(mkdirError) !== "EEXIST") throw mkdirError;
      }
    }

    const indexBefore = fs.lstatSync(indexPath, { bigint: true });
    if (indexBefore.isSymbolicLink() || !indexBefore.isDirectory())
      fail("unsafe");
    indexDescriptor = fs.openSync(indexPath, flags);
    const indexOpened = fs.fstatSync(indexDescriptor, { bigint: true });
    if (!sameDirectory(indexBefore, indexOpened)) fail("unsafe");
    const currentUid = process.getuid?.();
    if (
      POSIX_MODES &&
      currentUid !== undefined &&
      indexOpened.uid !== BigInt(currentUid)
    )
      fail("unsafe");
    if (POSIX_MODES) fs.fchmodSync(indexDescriptor, 0o700);
    const indexStats = fs.fstatSync(indexDescriptor, { bigint: true });
    if (
      !sameDirectory(indexBefore, indexStats) ||
      (POSIX_MODES && (indexStats.mode & 0o7777n) !== 0o700n)
    )
      fail("unsafe");

    return {
      rootPath,
      indexPath,
      rootDescriptor,
      indexDescriptor,
      rootStats: rootOpened,
      indexStats,
    };
  } catch (error) {
    closeQuietly(indexDescriptor);
    closeQuietly(rootDescriptor);
    if (error instanceof FtsIndexError) throw error;
    fail("unsafe");
  }
}

function assertBoundDirectories(binding: DirectoryBinding): void {
  const rootDescriptorStats = fs.fstatSync(binding.rootDescriptor, {
    bigint: true,
  });
  const rootPathStats = fs.lstatSync(binding.rootPath, { bigint: true });
  const indexDescriptorStats = fs.fstatSync(binding.indexDescriptor, {
    bigint: true,
  });
  const indexPathStats = fs.lstatSync(binding.indexPath, { bigint: true });
  if (
    !sameDirectory(binding.rootStats, rootDescriptorStats) ||
    !sameDirectory(binding.rootStats, rootPathStats) ||
    !sameDirectory(binding.indexStats, indexDescriptorStats) ||
    !sameDirectory(binding.indexStats, indexPathStats) ||
    (POSIX_MODES &&
      ((indexDescriptorStats.mode & 0o7777n) !== 0o700n ||
        (indexPathStats.mode & 0o7777n) !== 0o700n))
  )
    fail("unsafe");
}

function closeBinding(binding: DirectoryBinding): void {
  closeQuietly(binding.indexDescriptor);
  closeQuietly(binding.rootDescriptor);
}

function readBoundCurrentManifest(binding: DirectoryBinding): VaultManifest {
  const manifestPath = path.join(binding.rootPath, "manifest.json");
  let descriptor: number | undefined;
  try {
    assertBoundDirectories(binding);
    const before = fs.lstatSync(manifestPath, { bigint: true });
    if (
      before.isSymbolicLink() ||
      !before.isFile() ||
      before.size <= 0n ||
      before.size > BigInt(MAX_VAULT_MANIFEST_BYTES)
    )
      fail(before.isSymbolicLink() || !before.isFile() ? "unsafe" : "invalid");
    const noFollow = fs.constants.O_NOFOLLOW;
    if (typeof noFollow !== "number" || noFollow === 0) fail("unavailable");
    descriptor = fs.openSync(manifestPath, fs.constants.O_RDONLY | noFollow);
    const opened = fs.fstatSync(descriptor, { bigint: true });
    if (!sameRegularFile(before, opened)) fail("unsafe");
    const bytes = Buffer.alloc(Number(before.size));
    let offset = 0;
    while (offset < bytes.length) {
      const count = fs.readSync(
        descriptor,
        bytes,
        offset,
        bytes.length - offset,
        null,
      );
      if (count === 0) fail("invalid");
      offset += count;
    }
    const finalDescriptor = fs.fstatSync(descriptor, { bigint: true });
    const finalPath = fs.lstatSync(manifestPath, { bigint: true });
    if (
      !sameRegularFile(before, finalDescriptor) ||
      !sameRegularFile(before, finalPath)
    )
      fail("unsafe");
    const parsed: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    );
    validateVaultManifest(parsed);
    assertBoundDirectories(binding);
    return parsed;
  } catch (error) {
    if (error instanceof FtsIndexError) throw error;
    fail("invalid");
  } finally {
    closeQuietly(descriptor);
  }
}

function assertCurrentManifest(
  binding: DirectoryBinding,
  projection: ValidatedProjection,
): void {
  const manifest = readBoundCurrentManifest(binding);
  if (manifest.vaultId !== projection.vaultId) fail("invalid");
  if (manifest.indexRevision !== projection.indexRevision) fail("stale");
}

function validateProjection(input: FtsProjectionInput): ValidatedProjection {
  if (
    !safeId(input.vaultId) ||
    !Number.isSafeInteger(input.indexRevision) ||
    input.indexRevision < 0 ||
    input.records.length > MAX_FTS_INDEX_RECORDS ||
    input.tombstones.length > MAX_FTS_INDEX_RECORDS
  )
    fail("limit");

  const tombstoned = new Set<string>();
  const tombstoneIds = new Set<string>();
  const tombstoneKeys = new Set<string>();
  for (const sourceTombstone of input.tombstones) {
    const tombstone = validateIndexTombstone(sourceTombstone);
    const authorityKey = `${tombstone.kind}:${tombstone.targetId}`;
    if (tombstoneIds.has(tombstone.id) || tombstoneKeys.has(authorityKey))
      fail("invalid");
    tombstoneIds.add(tombstone.id);
    tombstoneKeys.add(authorityKey);
    if (tombstone.kind === "memory") {
      tombstoned.add(tombstone.targetId);
    }
  }

  const ids = new Set<string>();
  const records: ProjectedRecord[] = [];
  let projectedBytes = 0;
  for (const record of input.records) {
    try {
      validateMemoryRecord(record);
      verifyMemoryRecordHash(record);
    } catch {
      fail("invalid");
    }
    if (record.vaultId !== input.vaultId || ids.has(record.id)) fail("invalid");
    ids.add(record.id);
    if (record.status === "deleted" || tombstoned.has(record.id)) continue;
    const projected: ProjectedRecord = {
      id: record.id,
      version: record.version,
      contentHash: record.contentHash,
      title: record.title,
      canonicalText: record.canonicalText,
      tags: record.tags.join(" "),
    };
    projectedBytes += Buffer.byteLength(JSON.stringify(projected), "utf8");
    if (projectedBytes > MAX_FTS_INDEX_BYTES) fail("limit");
    records.push(projected);
  }
  records.sort((left, right) =>
    left.id < right.id ? -1 : left.id > right.id ? 1 : 0,
  );
  const hash = createHash("sha256");
  for (const record of records) {
    hash.update(JSON.stringify(record));
    hash.update("\n");
  }
  return {
    root: path.resolve(input.root),
    vaultId: input.vaultId,
    indexRevision: input.indexRevision,
    records,
    projectionHash: hash.digest("hex"),
  };
}

function sidecarPaths(databasePath: string): string[] {
  return ["-journal", "-wal", "-shm"].map(
    (suffix) => `${databasePath}${suffix}`,
  );
}

function assertNoSidecars(databasePath: string): void {
  for (const sidecar of sidecarPaths(databasePath)) {
    try {
      fs.lstatSync(sidecar);
      fail("unsafe");
    } catch (error) {
      if (error instanceof FtsIndexError) throw error;
      if (errorCode(error) !== "ENOENT") fail("unsafe");
    }
  }
}

function cleanupOwnedPath(candidate: string, expected?: fs.BigIntStats): void {
  try {
    const stats = fs.lstatSync(candidate, { bigint: true });
    if (
      !stats.isSymbolicLink() &&
      stats.isFile() &&
      (expected === undefined || sameRegularInode(expected, stats))
    )
      fs.unlinkSync(candidate);
  } catch {
    // The unique private temporary name is cleaned only while still regular.
  }
}

function cleanupOwnedTemporary(
  databasePath: string,
  databaseStats?: fs.BigIntStats,
): void {
  cleanupOwnedPath(databasePath, databaseStats);
  for (const candidate of sidecarPaths(databasePath))
    cleanupOwnedPath(candidate);
}

function rowObject(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    fail("invalid");
  return value as Record<string, unknown>;
}

function singleInteger(value: unknown, key: string): number {
  const row = rowObject(value);
  const field = row[key];
  if (typeof field !== "number" || !Number.isSafeInteger(field) || field < 0)
    fail("invalid");
  return field;
}

function configureDatabase(db: DatabaseSync, queryOnly: boolean): void {
  db.exec("PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY;");
  if (queryOnly) db.exec("PRAGMA query_only=ON;");
}

function openDatabase(databasePath: string, readOnly: boolean): DatabaseSync {
  return new HardenedDatabaseSync(databasePath, {
    readOnly,
    allowExtension: false,
    timeout: 1_000,
  });
}

/**
 * The projection uses exactly three `node:sqlite` connection options whose
 * introduction dates bound the supported runtime:
 * - `readOnly` — Node 22.12.0 (nodejs/node#55567)
 * - `allowExtension` — Node 22.13.0 (nodejs/node#53900)
 * - `timeout` — Node 22.16.0 (nodejs/node#57752)
 * FTS5 itself is probed at runtime below, so builds without FTS5 still fail
 * closed instead of relying on the version floor alone.
 */
export const FTS_MINIMUM_NODE_VERSION = "22.16.0";

function assertSqliteCapability(): void {
  if (capabilityChecked) return;
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(process.versions.node);
  if (match === null) fail("unavailable");
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (
    ![major, minor, patch].every(Number.isSafeInteger) ||
    major < 22 ||
    (major === 22 && minor < 16)
  )
    fail("unavailable");

  let db: DatabaseSync | undefined;
  try {
    db = openDatabase(":memory:", false);
    configureDatabase(db, false);
    const row = rowObject(
      db
        .prepare("SELECT sqlite_compileoption_used(?) AS enabled")
        .get("ENABLE_FTS5"),
    );
    if (row.enabled !== 1) fail("unavailable");
    db.exec(
      "CREATE VIRTUAL TABLE temp.fts_capability_probe USING fts5(value); " +
        "DROP TABLE temp.fts_capability_probe;",
    );
    capabilityChecked = true;
  } catch (error) {
    if (error instanceof FtsIndexError) throw error;
    fail("unavailable");
  } finally {
    try {
      db?.close();
    } catch {
      // Capability errors remain fixed and sanitized.
    }
  }
}

function validateDatabase(
  db: DatabaseSync,
  projection: ValidatedProjection,
): void {
  const integrity = db.prepare("PRAGMA integrity_check").all();
  if (
    integrity.length !== 1 ||
    rowObject(integrity[0]).integrity_check !== "ok"
  )
    fail("invalid");
  const userVersion = singleInteger(
    db.prepare("PRAGMA user_version").get(),
    "user_version",
  );
  if (userVersion !== FTS_INDEX_SCHEMA_VERSION) fail("invalid");

  const schemaRows = db
    .prepare(
      "SELECT name, type, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all();
  const schemas = schemaRows.map(rowObject);
  const names = schemas.map((row) => row.name);
  if (
    names.length !== EXPECTED_SCHEMA_OBJECTS.size ||
    names.some(
      (name) => typeof name !== "string" || !EXPECTED_SCHEMA_OBJECTS.has(name),
    ) ||
    schemas.some((row) => row.type !== "table")
  )
    fail("invalid");
  const ftsSchema = schemas.find((row) => row.name === "records_fts");
  const metadataSchema = schemas.find((row) => row.name === "index_metadata");
  const recordsSchema = schemas.find((row) => row.name === "indexed_records");
  if (
    metadataSchema?.sql !== INDEX_METADATA_TABLE_SQL ||
    recordsSchema?.sql !== INDEXED_RECORDS_TABLE_SQL ||
    ftsSchema?.sql !== FTS_TABLE_SQL
  )
    fail("invalid");

  const metadata = rowObject(
    db
      .prepare(
        "SELECT schema_version, vault_id, index_revision, record_count, projection_hash " +
          "FROM index_metadata WHERE singleton = 1",
      )
      .get(),
  );
  if (
    metadata.schema_version !== FTS_INDEX_SCHEMA_VERSION ||
    metadata.vault_id !== projection.vaultId ||
    metadata.index_revision !== projection.indexRevision ||
    metadata.record_count !== projection.records.length ||
    metadata.projection_hash !== projection.projectionHash
  )
    fail("invalid");
  const metadataCount = singleInteger(
    db.prepare("SELECT count(*) AS count FROM index_metadata").get(),
    "count",
  );
  const recordCount = singleInteger(
    db.prepare("SELECT count(*) AS count FROM indexed_records").get(),
    "count",
  );
  const ftsCount = singleInteger(
    db.prepare("SELECT count(*) AS count FROM records_fts").get(),
    "count",
  );
  if (
    metadataCount !== 1 ||
    recordCount !== projection.records.length ||
    ftsCount !== projection.records.length
  )
    fail("invalid");

  const indexedRows = db
    .prepare(
      "SELECT id, version, content_hash FROM indexed_records ORDER BY id",
    )
    .all();
  const ftsRows = db
    .prepare(
      "SELECT id, title, canonical_text, tags FROM records_fts ORDER BY id",
    )
    .all();
  for (let index = 0; index < projection.records.length; index++) {
    const expected = projection.records[index];
    const indexed = rowObject(indexedRows[index]);
    const fts = rowObject(ftsRows[index]);
    if (
      expected === undefined ||
      indexed.id !== expected.id ||
      indexed.version !== expected.version ||
      indexed.content_hash !== expected.contentHash ||
      fts.id !== expected.id ||
      fts.title !== expected.title ||
      fts.canonical_text !== expected.canonicalText ||
      fts.tags !== expected.tags
    )
      fail("invalid");
  }
}

function verifyBuiltDatabase(
  databasePath: string,
  createdStats: fs.BigIntStats,
  projection: ValidatedProjection,
  binding: DirectoryBinding,
): fs.BigIntStats {
  let descriptor: number | undefined;
  let db: DatabaseSync | undefined;
  try {
    assertNoSidecars(databasePath);
    assertBoundDirectories(binding);
    const before = fs.lstatSync(databasePath, { bigint: true });
    if (
      !sameRegularInode(createdStats, before) ||
      before.size <= 0n ||
      before.size > BigInt(MAX_FTS_INDEX_BYTES) ||
      (POSIX_MODES && (before.mode & 0o7777n) !== 0o600n)
    )
      fail("unsafe");
    const noFollow = fs.constants.O_NOFOLLOW;
    if (typeof noFollow !== "number" || noFollow === 0) fail("unavailable");
    descriptor = fs.openSync(databasePath, fs.constants.O_RDONLY | noFollow);
    if (!sameRegularFile(before, fs.fstatSync(descriptor, { bigint: true })))
      fail("unsafe");
    assertRollbackJournalHeader(descriptor, before);
    db = openDatabase(databasePath, true);
    configureDatabase(db, true);
    validateDatabase(db, projection);
    db.close();
    db = undefined;
    const afterDescriptor = fs.fstatSync(descriptor, { bigint: true });
    const afterPath = fs.lstatSync(databasePath, { bigint: true });
    if (
      !sameRegularFile(before, afterDescriptor) ||
      !sameRegularFile(before, afterPath)
    )
      fail("unsafe");
    assertNoSidecars(databasePath);
    assertBoundDirectories(binding);
    return afterPath;
  } catch (error) {
    try {
      db?.close();
    } catch {
      // Preserve the fixed primary validation failure.
    }
    if (error instanceof FtsIndexError) throw error;
    fail("invalid");
  } finally {
    closeQuietly(descriptor);
  }
}

function openValidatedDatabase<T>(
  projection: ValidatedProjection,
  operation: (db: DatabaseSync) => T,
): T {
  const binding = openBoundDirectories(projection.root);
  const databasePath = path.join(binding.indexPath, FTS_INDEX_FILENAME);
  let fileDescriptor: number | undefined;
  let db: DatabaseSync | undefined;
  try {
    assertBoundDirectories(binding);
    assertNoSidecars(databasePath);
    let before: fs.BigIntStats;
    try {
      before = fs.lstatSync(databasePath, { bigint: true });
    } catch (error) {
      if (errorCode(error) === "ENOENT") fail("invalid");
      throw error;
    }
    if (
      before.isSymbolicLink() ||
      !before.isFile() ||
      before.size <= 0n ||
      before.size > BigInt(MAX_FTS_INDEX_BYTES) ||
      (POSIX_MODES && (before.mode & 0o7777n) !== 0o600n)
    )
      fail(before.isSymbolicLink() || !before.isFile() ? "unsafe" : "invalid");
    const noFollow = fs.constants.O_NOFOLLOW;
    if (typeof noFollow !== "number" || noFollow === 0) fail("unavailable");
    fileDescriptor = fs.openSync(
      databasePath,
      fs.constants.O_RDONLY | noFollow,
    );
    const opened = fs.fstatSync(fileDescriptor, { bigint: true });
    if (!sameRegularFile(before, opened)) fail("unsafe");
    const currentUid = process.getuid?.();
    if (
      POSIX_MODES &&
      currentUid !== undefined &&
      opened.uid !== BigInt(currentUid)
    )
      fail("unsafe");
    assertRollbackJournalHeader(fileDescriptor, before);
    assertCurrentManifest(binding, projection);

    // node:sqlite 22 exposes a pathname API rather than an fd-backed open.
    // The held descriptors and before/after inode checks detect ordinary swaps;
    // a malicious cooperative same-user process that can swap and restore path
    // entries between checks remains outside the claimed containment boundary.
    db = openDatabase(databasePath, true);
    configureDatabase(db, true);
    validateDatabase(db, projection);
    const result = operation(db);
    db.close();
    db = undefined;
    const finalDescriptor = fs.fstatSync(fileDescriptor, { bigint: true });
    const finalPath = fs.lstatSync(databasePath, { bigint: true });
    if (
      !sameRegularFile(before, finalDescriptor) ||
      !sameRegularFile(before, finalPath)
    )
      fail("unsafe");
    assertNoSidecars(databasePath);
    assertBoundDirectories(binding);
    assertCurrentManifest(binding, projection);
    return result;
  } catch (error) {
    try {
      db?.close();
    } catch {
      // Preserve the fixed validation failure.
    }
    if (error instanceof FtsIndexError) throw error;
    fail("invalid");
  } finally {
    closeQuietly(fileDescriptor);
    closeBinding(binding);
  }
}

function assertReplaceableTarget(target: string): fs.BigIntStats | undefined {
  try {
    const stats = fs.lstatSync(target, { bigint: true });
    if (stats.isSymbolicLink() || !stats.isFile()) fail("unsafe");
    return stats;
  } catch (error) {
    if (error instanceof FtsIndexError) throw error;
    if (errorCode(error) === "ENOENT") return;
    fail("unsafe");
  }
}

function targetMatchesBaseline(
  target: string,
  expected: fs.BigIntStats | undefined,
): boolean {
  if (expected === undefined) {
    try {
      fs.lstatSync(target);
      return false;
    } catch (error) {
      if (error instanceof FtsIndexError) throw error;
      if (errorCode(error) === "ENOENT") return true;
      fail("unsafe");
    }
  }
  try {
    return sameRegularFile(expected, fs.lstatSync(target, { bigint: true }));
  } catch (error) {
    if (errorCode(error) === "ENOENT") return false;
    fail("unsafe");
  }
}

function validateConcurrentWinner(projection: ValidatedProjection): void {
  try {
    openValidatedDatabase(projection, () => undefined);
  } catch {
    // A lost target CAS may reuse only the exact same validated projection.
    // A malformed, unsafe, or different same-revision winner is never replaced.
    fail("unsafe");
  }
}

function buildProjection(
  projection: ValidatedProjection,
): "published" | "reused" {
  const binding = openBoundDirectories(projection.root);
  const target = path.join(binding.indexPath, FTS_INDEX_FILENAME);
  const temporary = path.join(
    binding.indexPath,
    `.projection.${process.pid}.${randomUUID()}.sqlite.tmp`,
  );
  let db: DatabaseSync | undefined;
  let createdStats: fs.BigIntStats | undefined;
  try {
    assertBoundDirectories(binding);
    assertNoSidecars(target);
    const priorTarget = assertReplaceableTarget(target);
    assertCurrentManifest(binding, projection);
    const noFollow = fs.constants.O_NOFOLLOW;
    if (typeof noFollow !== "number" || noFollow === 0) fail("unavailable");
    const descriptor = fs.openSync(
      temporary,
      fs.constants.O_RDWR |
        fs.constants.O_CREAT |
        fs.constants.O_EXCL |
        noFollow,
      0o600,
    );
    try {
      if (POSIX_MODES) fs.fchmodSync(descriptor, 0o600);
      createdStats = fs.fstatSync(descriptor, { bigint: true });
      if (
        !createdStats.isFile() ||
        createdStats.isSymbolicLink() ||
        (POSIX_MODES && (createdStats.mode & 0o7777n) !== 0o600n)
      )
        fail("unsafe");
    } finally {
      closeQuietly(descriptor);
    }

    db = openDatabase(temporary, false);
    configureDatabase(db, false);
    db.exec(
      "PRAGMA page_size=4096; PRAGMA max_page_count=16384; " +
        "PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; " +
        `PRAGMA user_version=${String(FTS_INDEX_SCHEMA_VERSION)}; ` +
        "BEGIN IMMEDIATE; " +
        `${INDEX_METADATA_TABLE_SQL}; ` +
        `${INDEXED_RECORDS_TABLE_SQL}; ` +
        `${FTS_TABLE_SQL};`,
    );
    db.prepare(
      "INSERT INTO index_metadata " +
        "(singleton, schema_version, vault_id, index_revision, record_count, projection_hash) " +
        "VALUES (1, ?, ?, ?, ?, ?)",
    ).run(
      FTS_INDEX_SCHEMA_VERSION,
      projection.vaultId,
      projection.indexRevision,
      projection.records.length,
      projection.projectionHash,
    );
    const insertRecord = db.prepare(
      "INSERT INTO indexed_records (id, version, content_hash) VALUES (?, ?, ?)",
    );
    const insertFts = db.prepare(
      "INSERT INTO records_fts (id, title, canonical_text, tags) VALUES (?, ?, ?, ?)",
    );
    for (const record of projection.records) {
      insertRecord.run(record.id, record.version, record.contentHash);
      insertFts.run(record.id, record.title, record.canonicalText, record.tags);
    }
    db.prepare("INSERT INTO records_fts(records_fts) VALUES (?)").run(
      "optimize",
    );
    db.prepare("INSERT INTO records_fts(records_fts) VALUES (?)").run(
      "integrity-check",
    );
    db.exec("COMMIT;");
    validateDatabase(db, projection);
    db.close();
    db = undefined;

    if (createdStats === undefined) fail("unsafe");
    const finalTemporary = verifyBuiltDatabase(
      temporary,
      createdStats,
      projection,
      binding,
    );
    const syncDescriptor = fs.openSync(
      temporary,
      fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0),
    );
    try {
      if (
        !sameRegularFile(
          finalTemporary,
          fs.fstatSync(syncDescriptor, { bigint: true }),
        )
      )
        fail("unsafe");
      fs.fsyncSync(syncDescriptor);
    } finally {
      closeQuietly(syncDescriptor);
    }
    assertBoundDirectories(binding);
    if (!targetMatchesBaseline(target, priorTarget)) {
      assertCurrentManifest(binding, projection);
      validateConcurrentWinner(projection);
      return "reused";
    }
    // This is the last pathname-based authority check before publication.
    // A full cross-process writer lock is deliberately outside this slice.
    assertCurrentManifest(binding, projection);
    fs.renameSync(temporary, target);
    createdStats = undefined;
    fs.fsyncSync(binding.indexDescriptor);
    const published = fs.lstatSync(target, { bigint: true });
    if (POSIX_MODES && (published.mode & 0o7777n) !== 0o600n) fail("unsafe");
    if (!sameRegularFile(finalTemporary, published)) {
      // Another same-revision writer renamed between this writer's baseline
      // check and its rename. The replacement is accepted only when it
      // validates byte-for-byte against the identical projection; a divergent
      // or malformed winner is never adopted or overwritten in turn.
      assertCurrentManifest(binding, projection);
      validateConcurrentWinner(projection);
      assertNoSidecars(target);
      assertBoundDirectories(binding);
      return "reused";
    }
    assertNoSidecars(target);
    assertBoundDirectories(binding);
    // A canonical revision that advanced while this writer was publishing can
    // leave an old-revision projection on disk; every reader revalidates the
    // stored revision against the manifest, and a fixed `stale` failure here
    // forces that rebuild instead of trusting this publication.
    assertCurrentManifest(binding, projection);
    return "published";
  } catch (error) {
    try {
      db?.exec("ROLLBACK;");
    } catch {
      // A close below still releases SQLite-owned resources.
    }
    try {
      db?.close();
    } catch {
      // Preserve the fixed primary failure.
    }
    if (error instanceof FtsIndexError) throw error;
    fail("unavailable");
  } finally {
    cleanupOwnedTemporary(temporary, createdStats);
    closeBinding(binding);
  }
}

/**
 * Deterministic query validation. Every unsupported query shape — empty bytes
 * budget, an oversized token after NFKC normalization, more distinct tokens
 * than supported, or malformed Unicode (unpaired surrogates) — is a fixed
 * `query` failure raised before any SQLite statement runs. Oversized or
 * malformed input is never narrowed to a shorter query, an empty query, or a
 * match-all scan.
 */
function queryTokens(query: string): string[] {
  // An omitted/empty query is legitimate (it lists the authorized set for
  // ranking); only malformed or oversized input below is rejected.
  if (typeof query !== "string") fail("query");
  for (let index = 0; index < query.length; index++) {
    const unit = query.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = query.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) fail("query");
      index++;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      fail("query");
    }
  }
  if (Buffer.byteLength(query, "utf8") > MAX_QUERY_BYTES) fail("query");
  const tokens: string[] = [];
  const seen = new Set<string>();
  for (const match of query
    .normalize("NFKC")
    .toLowerCase()
    .matchAll(/[\p{L}\p{N}\p{M}_]+/gu)) {
    const token = match[0];
    if (token.length === 0) continue;
    // Limits are measured in UTF-8 bytes after normalization so an expanding
    // normalization cannot smuggle an oversized token past the cap.
    if (Buffer.byteLength(token, "utf8") > MAX_QUERY_TOKEN_BYTES) fail("query");
    if (!seen.has(token)) {
      seen.add(token);
      tokens.push(token);
    }
  }
  if (tokens.length > MAX_QUERY_TOKENS) fail("query");
  return tokens;
}

function batch<T>(values: readonly T[], size: number): T[][] {
  const batches: T[][] = [];
  for (let index = 0; index < values.length; index += size)
    batches.push(values.slice(index, index + size));
  return batches;
}

function candidateIds(
  db: DatabaseSync,
  authorizedIds: readonly string[],
  tokens: readonly string[],
): string[] {
  if (authorizedIds.length === 0) return [];
  const matches = new Set<string>();
  const expression = tokens
    .map((token) => `"${token.replaceAll('"', '""')}"`)
    .join(" OR ");
  for (const ids of batch(authorizedIds, QUERY_ID_BATCH)) {
    const placeholders = ids.map(() => "?").join(", ");
    const values: SqlInputValue[] = [...ids];
    const statement =
      tokens.length === 0
        ? db.prepare(
            `SELECT id FROM indexed_records WHERE id IN (${placeholders}) ORDER BY id`,
          )
        : db.prepare(
            `SELECT id FROM records_fts WHERE records_fts MATCH ? AND id IN (${placeholders}) ORDER BY id`,
          );
    const rows =
      tokens.length === 0
        ? statement.all(...values)
        : statement.all(expression, ...values);
    for (const row of rows) {
      const id = rowObject(row).id;
      if (typeof id !== "string" || !authorizedIds.includes(id))
        fail("invalid");
      matches.add(id);
    }
  }
  return authorizedIds.filter((id) => matches.has(id));
}

export function ftsIndexPath(root: string): string {
  return path.join(vaultPaths(path.resolve(root)).index, FTS_INDEX_FILENAME);
}

export function rebuildFtsIndex(
  input: FtsProjectionInput,
): FtsProjectionResult {
  assertSqliteCapability();
  const projection = validateProjection(input);
  const publication = buildProjection(projection);
  openValidatedDatabase(projection, () => undefined);
  return {
    entries: projection.records.length,
    rebuilt: publication === "published",
  };
}

export function searchFtsCandidateIds(
  input: FtsProjectionInput,
  authorizedRecords: readonly MemoryRecordV1[],
  query: string,
): { ids: string[]; rebuilt: boolean } {
  // Query shape is validated before any SQLite file is opened so oversized or
  // malformed input can never touch, create, or rebuild index state.
  const tokens = queryTokens(query);
  assertSqliteCapability();
  const projection = validateProjection(input);
  const projectedIds = new Set(projection.records.map((record) => record.id));
  const sourceIds = new Set(input.records.map((record) => record.id));
  const authorizedIds: string[] = [];
  const seen = new Set<string>();
  for (const record of authorizedRecords) {
    if (
      !sourceIds.has(record.id) ||
      !projectedIds.has(record.id) ||
      seen.has(record.id)
    )
      fail("invalid");
    seen.add(record.id);
    authorizedIds.push(record.id);
  }
  let rebuilt = false;
  try {
    return {
      ids: openValidatedDatabase(projection, (db) =>
        candidateIds(db, authorizedIds, tokens),
      ),
      rebuilt,
    };
  } catch (error) {
    if (!(error instanceof FtsIndexError) || error.code !== "invalid")
      throw error;
  }
  rebuilt = buildProjection(projection) === "published";
  return {
    ids: openValidatedDatabase(projection, (db) =>
      candidateIds(db, authorizedIds, tokens),
    ),
    rebuilt,
  };
}
