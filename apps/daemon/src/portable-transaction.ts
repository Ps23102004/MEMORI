import * as fs from "node:fs";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { TextDecoder } from "node:util";
import {
  exportBundle,
  readMemFile,
  SAFETY,
  serializeMemFile,
  writeMemFileExclusive,
  type MemBundle,
} from "@memori/portable-memory";
import {
  MAX_MEMORY_RECORD_BYTES,
  assertSensitivityNotLowered,
  validateMemoryRecord,
  validateVaultManifest,
  verifyMemoryRecordHash,
  type MemoryRecordV1,
  type VaultManifest,
} from "@memori/schema";
import {
  MAX_AUDIT_LOG_ENTRIES,
  MAX_AUDIT_LOG_FILE_BYTES,
  MAX_TOMBSTONE_LOG_LINE_BYTES,
  validateTombstone,
  type Tombstone,
} from "@memori/audit";
import { vaultPaths } from "@memori/vault";

export const PORTABLE_PLAN_SCHEMA = "memori-portable-plan/1" as const;
export const MAX_PORTABLE_PLAN_ACTIONS = 512;
export const MAX_PORTABLE_CONFLICT_SAMPLES = 16;
export const MAX_PORTABLE_PLAN_CACHE_BYTES = 2 * 1024 * 1024;
const MAX_RECORDS = 10_000;
const MAX_MANIFEST_BYTES = 64 * 1024;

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

export interface PortableExportResult {
  outputHash: string;
  recordCount: number;
  tombstoneCount: number;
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
}

export interface StrictPortableVaultState {
  manifest: VaultManifest;
  records: StrictRecord[];
  tombstones: Tombstone[];
  authoritativeTombstones: Tombstone[];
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
): Buffer {
  assertDirectory(directory, openedDirectory);
  const file = path.join(directory, filename);
  const before = fs.lstatSync(file);
  if (
    before.isSymbolicLink() ||
    !before.isFile() ||
    before.size < 0 ||
    before.size > maxBytes
  )
    fail("invalid_storage", "portable vault storage is invalid");
  const descriptor = fs.openSync(file, fs.constants.O_RDONLY | noFollow());
  try {
    const opened = fs.fstatSync(descriptor);
    if (!opened.isFile() || !sameFile(before, opened))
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
    return readRegular(directory, openedDirectory, filename, maxBytes);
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
      records.push({ record: clone(value), rawHash: hash(raw) });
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
      return { rows: [], authoritative: [], rawHash: hash(Buffer.alloc(0)) };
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
): ExternalLocation {
  if (typeof directory !== "string" || typeof filename !== "string")
    fail("invalid_location", "portable location is invalid");
  if (
    directory.length === 0 ||
    directory.length > 4096 ||
    directory.includes("\0") ||
    hasUnpairedSurrogate(directory) ||
    filename.length === 0 ||
    Buffer.byteLength(filename, "utf8") > 255 ||
    filename !== path.basename(filename) ||
    path.isAbsolute(filename) ||
    filename.includes("/") ||
    filename.includes("\\") ||
    /[:<>"|?*]/.test(filename) ||
    filename === "." ||
    filename === ".." ||
    /[\u0000-\u001f\u007f]/.test(filename) ||
    hasUnpairedSurrogate(filename) ||
    !filename.endsWith(".mem")
  )
    fail("invalid_location", "portable location is invalid");
  const stem = filename.slice(0, -4);
  const deviceStem = stem.split(".")[0]?.toLowerCase() ?? "";
  if (
    stem.length === 0 ||
    /[. ]$/.test(stem) ||
    ["con", "prn", "aux", "nul", "clock$"].includes(deviceStem) ||
    /^(?:com|lpt)[1-9]$/.test(deviceStem)
  )
    fail("invalid_location", "portable location is invalid");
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
      realDirectory !== finalRealDirectory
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

function deriveImport(
  state: StrictPortableVaultState,
  bundle: MemBundle,
): ImportDerivation {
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
  for (const tombstone of state.tombstones) {
    tombstoneIdKey.set(tombstone.id, `${tombstone.kind}:${tombstone.targetId}`);
  }
  for (const tombstone of state.authoritativeTombstones) {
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
  const localById = new Map(
    state.records.map(({ record }) => [record.id, record]),
  );
  const outputById = new Map<string, MemoryRecordV1>();
  for (const local of localById.values()) {
    if (deletedIds.has(local.id)) {
      addAction({
        kind: "delete",
        id: local.id,
        preHash: local.contentHash,
        preVersion: local.version,
      });
    } else {
      outputById.set(local.id, clone(local));
    }
  }
  for (const incoming of bundle.records) {
    if (deletedIds.has(incoming.id)) continue;
    const local = localById.get(incoming.id);
    if (local === undefined) {
      outputById.set(incoming.id, clone(incoming));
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
    outputById.set(incoming.id, clone(incoming));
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
    outputRecords: [...outputById.values()].sort((left, right) =>
      ordinal(left.id, right.id),
    ),
    outputTombstones,
  };
}

export function preparePortableExport(input: {
  root: string;
  directory: string;
  filename: string;
  preparedAt: string;
  ext?: Record<string, unknown>;
}): PreparedPortablePlan {
  try {
    const location = externalLocation(
      input.root,
      input.directory,
      input.filename,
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
}): PreparedPortablePlan {
  try {
    const location = externalLocation(
      input.root,
      input.directory,
      input.filename,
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
    if (bundle.vaultId !== state.manifest.vaultId)
      fail("vault_mismatch", "portable source belongs to another vault");
    const derived = deriveImport(state, bundle);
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
        conflicts: derived.conflictCount,
      },
      actions: derived.actions,
      conflicts: derived.conflicts,
      committable:
        derived.conflictCount === 0 &&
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
