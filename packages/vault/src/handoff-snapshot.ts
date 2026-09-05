import * as fs from "node:fs";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  MAX_HANDOFF_CAPSULE_BYTES,
  validateHandoffCapsule,
  type HandoffCapsuleV1,
} from "@memori/schema";
import { vaultPaths } from "./persist.ts";
import {
  HANDOFF_LOADER_PROTOCOL_VERSION,
  OWNER_HANDOFF_LOADER_PROTOCOL_VERSION,
  HANDOFF_WORKER_TIMEOUT_MS,
  MAX_HANDOFF_DIRECTORY_ENTRIES,
  MAX_HANDOFF_ENTRY_NAME_BYTES,
  MAX_HANDOFF_TOTAL_RAW_BYTES,
  MAX_HANDOFF_WORKER_OUTPUT_BYTES,
  compareAsciiOrdinal,
} from "./handoff-loader-protocol.ts";

export type OwnerHandoffCapsulesResult =
  | { available: true; capsules: readonly HandoffCapsuleV1[] }
  | { available: false };

export type OwnerHandoffHistoryResult =
  | {
      available: true;
      current: HandoffCapsuleV1 | null;
      versions: readonly HandoffCapsuleV1[];
      earliestRetainedVersion: number | null;
      continuity: "contiguous_from_earliest_retained";
    }
  | { available: false };

export class HandoffFileError extends Error {
  constructor() {
    super("handoff file is invalid");
    this.name = "HandoffFileError";
  }
}

function sameFile(left: fs.BigIntStats, right: fs.BigIntStats): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

function unchangedDirectory(
  left: fs.BigIntStats,
  right: fs.BigIntStats,
): boolean {
  return (
    sameFile(left, right) &&
    left.size === right.size &&
    left.mtimeNs === right.mtimeNs &&
    left.ctimeNs === right.ctimeNs
  );
}

function unchangedFile(left: fs.BigIntStats, right: fs.BigIntStats): boolean {
  return (
    sameFile(left, right) &&
    left.size === right.size &&
    left.mtimeNs === right.mtimeNs &&
    left.ctimeNs === right.ctimeNs
  );
}

function workerArguments(mode?: "owner-current" | "owner-history"): string[] {
  const extension = path.extname(fileURLToPath(import.meta.url));
  const workerExtension = extension === ".ts" ? ".ts" : ".js";
  const file = fileURLToPath(
    new URL(`./handoff-loader-worker${workerExtension}`, import.meta.url),
  );
  const arguments_ =
    workerExtension === ".ts" ? ["--experimental-strip-types", file] : [file];
  return mode === undefined ? arguments_ : [...arguments_, mode];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function exactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  const actual = Object.keys(value).sort(compareAsciiOrdinal);
  const expected = [...keys].sort(compareAsciiOrdinal);
  return (
    actual.length === expected.length &&
    actual.every((key, index) => key === expected[index])
  );
}

function parseWorkerOutput(
  output: Buffer,
  openedDirectory: fs.BigIntStats,
): HandoffCapsuleV1[] | undefined {
  if (
    output.byteLength === 0 ||
    output.byteLength > MAX_HANDOFF_WORKER_OUTPUT_BYTES
  )
    return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(output),
    );
  } catch {
    return undefined;
  }
  if (
    !isObject(parsed) ||
    !exactKeys(parsed, ["version", "ok", "cwd", "capsules"]) ||
    parsed.version !== HANDOFF_LOADER_PROTOCOL_VERSION ||
    parsed.ok !== true ||
    !isObject(parsed.cwd) ||
    !exactKeys(parsed.cwd, ["dev", "ino"]) ||
    parsed.cwd.dev !== openedDirectory.dev.toString() ||
    parsed.cwd.ino !== openedDirectory.ino.toString() ||
    !Array.isArray(parsed.capsules) ||
    parsed.capsules.length > MAX_HANDOFF_DIRECTORY_ENTRIES
  )
    return undefined;

  const capsules: HandoffCapsuleV1[] = [];
  let totalBytes = 0;
  let previousId: string | undefined;
  try {
    for (const candidate of parsed.capsules) {
      const capsule = validateHandoffCapsule(candidate);
      if (
        previousId !== undefined &&
        compareAsciiOrdinal(previousId, capsule.id) >= 0
      )
        return undefined;
      totalBytes += Buffer.byteLength(JSON.stringify(capsule), "utf8");
      if (totalBytes > MAX_HANDOFF_TOTAL_RAW_BYTES) return undefined;
      capsules.push(capsule);
      previousId = capsule.id;
    }
  } catch {
    return undefined;
  }
  return capsules;
}

function workerEnvironment(): NodeJS.ProcessEnv {
  if (process.platform !== "win32") return {};
  const environment: NodeJS.ProcessEnv = {};
  if (process.env.SystemRoot !== undefined)
    environment.SystemRoot = process.env.SystemRoot;
  if (process.env.WINDIR !== undefined) environment.WINDIR = process.env.WINDIR;
  return environment;
}

/** Load only canonical handoffs from a worker whose cwd is bound to the opened inode. */
export function loadHandoffCapsules(root: string): HandoffCapsuleV1[] {
  const directory = vaultPaths(root).handoffs;
  const noFollow = fs.constants.O_NOFOLLOW;
  const directoryOnly = fs.constants.O_DIRECTORY;
  if (
    typeof noFollow !== "number" ||
    noFollow === 0 ||
    typeof directoryOnly !== "number" ||
    directoryOnly === 0
  )
    return [];

  let descriptor: number | undefined;
  let result: HandoffCapsuleV1[] = [];
  let valid = false;
  try {
    const before = fs.lstatSync(directory, { bigint: true });
    if (before.isSymbolicLink() || !before.isDirectory())
      throw new HandoffFileError();
    descriptor = fs.openSync(
      directory,
      fs.constants.O_RDONLY | noFollow | directoryOnly,
    );
    const opened = fs.fstatSync(descriptor, { bigint: true });
    if (!opened.isDirectory() || !sameFile(before, opened))
      throw new HandoffFileError();

    const worker = spawnSync(process.execPath, workerArguments(), {
      cwd: directory,
      env: workerEnvironment(),
      encoding: "buffer",
      input: Buffer.alloc(0),
      maxBuffer: MAX_HANDOFF_WORKER_OUTPUT_BYTES,
      timeout: HANDOFF_WORKER_TIMEOUT_MS,
      killSignal: "SIGKILL",
      windowsHide: true,
    });
    if (
      worker.error !== undefined ||
      worker.status !== 0 ||
      worker.signal !== null ||
      !Buffer.isBuffer(worker.stdout)
    )
      throw new HandoffFileError();
    const capsules = parseWorkerOutput(worker.stdout, opened);
    if (capsules === undefined) throw new HandoffFileError();

    const finalDescriptor = fs.fstatSync(descriptor, { bigint: true });
    const finalPath = fs.lstatSync(directory, { bigint: true });
    if (
      !finalDescriptor.isDirectory() ||
      finalPath.isSymbolicLink() ||
      !finalPath.isDirectory() ||
      !unchangedDirectory(opened, finalDescriptor) ||
      !sameFile(finalDescriptor, finalPath)
    )
      throw new HandoffFileError();
    result = capsules;
    valid = true;
  } catch {
    valid = false;
  } finally {
    if (descriptor !== undefined) {
      try {
        fs.closeSync(descriptor);
      } catch {
        valid = false;
      }
    }
  }
  return valid ? result : [];
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value as Record<string, unknown>))
      deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function parseOwnerCurrent(
  output: Buffer,
  openedDirectory: fs.BigIntStats,
): OwnerCurrentScan | undefined {
  const parsed = parseOwnerMessage(output, openedDirectory, "owner-current");
  if (
    parsed === undefined ||
    !Array.isArray(parsed.capsules) ||
    !Array.isArray(parsed.files) ||
    parsed.files.length !== parsed.capsules.length
  )
    return undefined;
  const capsules: HandoffCapsuleV1[] = [];
  const files: CurrentFileIdentity[] = [];
  let previousId: string | undefined;
  let totalBytes = 0;
  try {
    for (let index = 0; index < parsed.capsules.length; index += 1) {
      const candidate = parsed.capsules[index];
      const file = parsed.files[index];
      const capsule = validateHandoffCapsule(candidate);
      if (
        previousId !== undefined &&
        compareAsciiOrdinal(previousId, capsule.id) >= 0
      )
        return undefined;
      totalBytes += Buffer.byteLength(JSON.stringify(capsule), "utf8");
      if (totalBytes > MAX_HANDOFF_TOTAL_RAW_BYTES) return undefined;
      if (
        !isObject(file) ||
        !exactKeys(file, ["id", "dev", "ino", "size", "mtimeNs", "ctimeNs"]) ||
        file.id !== capsule.id ||
        typeof file.dev !== "string" ||
        typeof file.ino !== "string" ||
        typeof file.size !== "string" ||
        typeof file.mtimeNs !== "string" ||
        typeof file.ctimeNs !== "string" ||
        !isFilesystemUnsignedBigInt(file.dev) ||
        !isFilesystemUnsignedBigInt(file.ino) ||
        !isFilesystemSignedBigInt(file.size) ||
        BigInt(file.size) <= 0n ||
        BigInt(file.size) > BigInt(MAX_HANDOFF_CAPSULE_BYTES) ||
        !isFilesystemSignedBigInt(file.mtimeNs) ||
        !isFilesystemSignedBigInt(file.ctimeNs)
      )
        return undefined;
      capsules.push(capsule);
      files.push({
        id: file.id,
        dev: file.dev,
        ino: file.ino,
        size: file.size,
        mtimeNs: file.mtimeNs,
        ctimeNs: file.ctimeNs,
      });
      previousId = capsule.id;
    }
  } catch {
    return undefined;
  }
  return { capsules, files };
}

interface OwnerMessage extends Record<string, unknown> {
  capsules?: unknown[];
  entries?: unknown[];
  files?: unknown[];
}

interface CurrentFileIdentity {
  id: string;
  dev: string;
  ino: string;
  size: string;
  mtimeNs: string;
  ctimeNs: string;
}

interface OwnerCurrentScan {
  capsules: HandoffCapsuleV1[];
  files: CurrentFileIdentity[];
}

const CANONICAL_UNSIGNED_DECIMAL = /^(?:0|[1-9][0-9]*)$/;
const MAX_UNSIGNED_FILESYSTEM_BIGINT = "18446744073709551615";
const MAX_SIGNED_FILESYSTEM_BIGINT = "9223372036854775807";

function isBoundedCanonicalDecimal(value: string, maximum: string): boolean {
  return (
    CANONICAL_UNSIGNED_DECIMAL.test(value) &&
    (value.length < maximum.length ||
      (value.length === maximum.length && value <= maximum))
  );
}

function isFilesystemUnsignedBigInt(value: string): boolean {
  return isBoundedCanonicalDecimal(value, MAX_UNSIGNED_FILESYSTEM_BIGINT);
}

function isFilesystemSignedBigInt(value: string): boolean {
  return isBoundedCanonicalDecimal(value, MAX_SIGNED_FILESYSTEM_BIGINT);
}

function parseOwnerMessage(
  output: Buffer,
  openedDirectory: fs.BigIntStats,
  mode: "owner-current" | "owner-history",
): OwnerMessage | undefined {
  if (
    output.byteLength === 0 ||
    output.byteLength > MAX_HANDOFF_WORKER_OUTPUT_BYTES
  )
    return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(output),
    );
  } catch {
    return undefined;
  }
  const source = mode === "owner-current" ? "current" : "history";
  const bodyKey = mode === "owner-current" ? "capsules" : "entries";
  if (
    !isObject(parsed) ||
    !exactKeys(
      parsed,
      mode === "owner-current"
        ? ["version", "ok", "mode", "source", "cwd", bodyKey, "files"]
        : ["version", "ok", "mode", "source", "cwd", bodyKey],
    ) ||
    parsed.version !== OWNER_HANDOFF_LOADER_PROTOCOL_VERSION ||
    parsed.ok !== true ||
    parsed.mode !== mode ||
    parsed.source !== source ||
    !isObject(parsed.cwd) ||
    !exactKeys(parsed.cwd, ["dev", "ino"]) ||
    parsed.cwd.dev !== openedDirectory.dev.toString() ||
    parsed.cwd.ino !== openedDirectory.ino.toString() ||
    !Array.isArray(parsed[bodyKey]) ||
    parsed[bodyKey].length > MAX_HANDOFF_DIRECTORY_ENTRIES
  )
    return undefined;
  return parsed;
}

interface HistoryEntry {
  id: string;
  version: number;
  capsule: HandoffCapsuleV1;
}

function parseOwnerHistory(
  output: Buffer,
  openedDirectory: fs.BigIntStats,
): HistoryEntry[] | undefined {
  const parsed = parseOwnerMessage(output, openedDirectory, "owner-history");
  if (parsed === undefined || !Array.isArray(parsed.entries)) return undefined;
  const entries: HistoryEntry[] = [];
  let totalBytes = 0;
  let previousId: string | undefined;
  let previousVersion: number | undefined;
  try {
    for (const value of parsed.entries) {
      if (
        !isObject(value) ||
        !exactKeys(value, ["id", "version", "capsule"]) ||
        typeof value.id !== "string"
      )
        return undefined;
      const version = value.version;
      if (
        typeof version !== "number" ||
        !Number.isSafeInteger(version) ||
        version < 1
      )
        return undefined;
      const capsule = validateHandoffCapsule(value.capsule);
      if (value.id !== capsule.id || version !== capsule.version)
        return undefined;
      if (
        previousId !== undefined &&
        (compareAsciiOrdinal(previousId, value.id) > 0 ||
          (previousId === value.id &&
            (previousVersion === undefined || previousVersion <= version)))
      )
        return undefined;
      totalBytes += Buffer.byteLength(JSON.stringify(capsule), "utf8");
      if (totalBytes > MAX_HANDOFF_TOTAL_RAW_BYTES) return undefined;
      entries.push({ id: value.id, version, capsule });
      previousId = value.id;
      previousVersion = version;
    }
  } catch {
    return undefined;
  }
  return entries;
}

function scanOwnerDirectory(
  directory: string,
  mode: "owner-current",
): OwnerCurrentScan | undefined;
function scanOwnerDirectory(
  directory: string,
  mode: "owner-history",
): HistoryEntry[] | undefined;
function scanOwnerDirectory(
  directory: string,
  mode: "owner-current" | "owner-history",
): OwnerCurrentScan | HistoryEntry[] | undefined {
  const noFollow = fs.constants.O_NOFOLLOW;
  const directoryOnly = fs.constants.O_DIRECTORY;
  if (!noFollow || !directoryOnly) return undefined;
  let descriptor: number | undefined;
  let result: OwnerCurrentScan | HistoryEntry[] | undefined;
  let valid = false;
  try {
    const before = fs.lstatSync(directory, { bigint: true });
    if (before.isSymbolicLink() || !before.isDirectory()) return undefined;
    descriptor = fs.openSync(
      directory,
      fs.constants.O_RDONLY | noFollow | directoryOnly,
    );
    const opened = fs.fstatSync(descriptor, { bigint: true });
    if (!opened.isDirectory() || !sameFile(before, opened)) return undefined;
    const worker = spawnSync(process.execPath, workerArguments(mode), {
      cwd: directory,
      env: workerEnvironment(),
      encoding: "buffer",
      input: Buffer.alloc(0),
      maxBuffer: MAX_HANDOFF_WORKER_OUTPUT_BYTES,
      timeout: HANDOFF_WORKER_TIMEOUT_MS,
      killSignal: "SIGKILL",
      windowsHide: true,
    });
    if (
      worker.error ||
      worker.status !== 0 ||
      worker.signal !== null ||
      !Buffer.isBuffer(worker.stdout)
    )
      return undefined;
    result =
      mode === "owner-current"
        ? parseOwnerCurrent(worker.stdout, opened)
        : parseOwnerHistory(worker.stdout, opened);
    if (result === undefined) return undefined;
    const finalDescriptor = fs.fstatSync(descriptor, { bigint: true });
    const finalPath = fs.lstatSync(directory, { bigint: true });
    if (
      !finalDescriptor.isDirectory() ||
      finalPath.isSymbolicLink() ||
      !finalPath.isDirectory() ||
      !unchangedDirectory(opened, finalDescriptor) ||
      !sameFile(finalDescriptor, finalPath)
    )
      return undefined;
    valid = true;
  } catch {
    return undefined;
  } finally {
    if (descriptor !== undefined) {
      try {
        fs.closeSync(descriptor);
      } catch {
        valid = false;
        result = undefined;
      }
    }
  }
  return valid ? result : undefined;
}

function sameStringArray(
  left: readonly string[],
  right: readonly string[],
): boolean {
  return (
    left.length === right.length &&
    left.every((item, index) => item === right[index])
  );
}

function directoryInventory(directory: string): string[] | undefined {
  const names: string[] = [];
  let descriptor: fs.Dir | undefined;
  try {
    descriptor = fs.opendirSync(directory, { encoding: "utf8" });
    while (true) {
      const entry = descriptor.readSync();
      if (entry === null) break;
      if (
        names.length >= MAX_HANDOFF_DIRECTORY_ENTRIES ||
        Buffer.byteLength(entry.name, "utf8") > MAX_HANDOFF_ENTRY_NAME_BYTES
      )
        return undefined;
      names.push(entry.name);
    }
    descriptor.closeSync();
    descriptor = undefined;
    return names.sort(compareAsciiOrdinal);
  } catch {
    return undefined;
  } finally {
    if (descriptor !== undefined)
      try {
        descriptor.closeSync();
      } catch {
        /* caller treats a missing inventory as unavailable */
      }
  }
}

function isEnoent(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  );
}

function observeAbsentChild(parent: string, child: string): boolean {
  const noFollow = fs.constants.O_NOFOLLOW;
  const directoryOnly = fs.constants.O_DIRECTORY;
  if (!noFollow || !directoryOnly) return false;
  let descriptor: number | undefined;
  try {
    const before = fs.lstatSync(parent, { bigint: true });
    if (!before.isDirectory() || before.isSymbolicLink()) return false;
    descriptor = fs.openSync(
      parent,
      fs.constants.O_RDONLY | noFollow | directoryOnly,
    );
    const opened = fs.fstatSync(descriptor, { bigint: true });
    if (!sameFile(before, opened)) return false;
    const inventory = directoryInventory(parent);
    if (inventory === undefined) return false;
    for (let observation = 0; observation < 2; observation++) {
      try {
        fs.lstatSync(child, { bigint: true });
        return false;
      } catch (error) {
        if (!isEnoent(error)) return false;
      }
      const current = fs.fstatSync(descriptor, { bigint: true });
      const currentPath = fs.lstatSync(parent, { bigint: true });
      const nextInventory = directoryInventory(parent);
      if (
        !unchangedDirectory(opened, current) ||
        !sameFile(current, currentPath) ||
        nextInventory === undefined ||
        !sameStringArray(inventory, nextInventory)
      )
        return false;
    }
    return true;
  } catch {
    return false;
  } finally {
    if (descriptor !== undefined)
      try {
        fs.closeSync(descriptor);
      } catch {
        return false;
      }
  }
}

interface BoundDirectory {
  path: string;
  descriptor: number;
  opened: fs.BigIntStats;
}

function openTrustedDirectory(directory: string): BoundDirectory | undefined {
  const noFollow = fs.constants.O_NOFOLLOW;
  const directoryOnly = fs.constants.O_DIRECTORY;
  if (!noFollow || !directoryOnly) return undefined;
  let descriptor: number | undefined;
  try {
    const before = fs.lstatSync(directory, { bigint: true });
    if (before.isSymbolicLink() || !before.isDirectory()) return undefined;
    descriptor = fs.openSync(
      directory,
      fs.constants.O_RDONLY | noFollow | directoryOnly,
    );
    const opened = fs.fstatSync(descriptor, { bigint: true });
    if (!opened.isDirectory() || !sameFile(before, opened)) return undefined;
    const bound = { path: directory, descriptor, opened };
    descriptor = undefined;
    return bound;
  } catch {
    return undefined;
  } finally {
    if (descriptor !== undefined)
      try {
        fs.closeSync(descriptor);
      } catch {
        /* unavailable below */
      }
  }
}

function unchangedBoundDirectory(bound: BoundDirectory): boolean {
  try {
    const current = fs.fstatSync(bound.descriptor, { bigint: true });
    const currentPath = fs.lstatSync(bound.path, { bigint: true });
    return (
      current.isDirectory() &&
      currentPath.isDirectory() &&
      !currentPath.isSymbolicLink() &&
      unchangedDirectory(bound.opened, current) &&
      sameFile(current, currentPath)
    );
  } catch {
    return false;
  }
}

function readHistoryEntries(root: string): HistoryEntry[] | undefined {
  const paths = vaultPaths(root);
  const history = path.dirname(paths.historyHandoffs);
  let rootBound: BoundDirectory | undefined;
  let historyBound: BoundDirectory | undefined;
  let result: HistoryEntry[] | undefined;
  let valid = false;
  try {
    do {
      rootBound = openTrustedDirectory(root);
      if (rootBound === undefined) break;
      try {
        const historyStat = fs.lstatSync(history, { bigint: true });
        if (!historyStat.isDirectory() || historyStat.isSymbolicLink()) break;
      } catch (error) {
        if (!isEnoent(error) || !observeAbsentChild(root, history)) break;
        result = [];
        valid = unchangedBoundDirectory(rootBound);
        break;
      }
      historyBound = openTrustedDirectory(history);
      if (historyBound === undefined || !unchangedBoundDirectory(rootBound))
        break;
      try {
        const handoffsStat = fs.lstatSync(paths.historyHandoffs, {
          bigint: true,
        });
        if (!handoffsStat.isDirectory() || handoffsStat.isSymbolicLink()) break;
      } catch (error) {
        if (
          !isEnoent(error) ||
          !observeAbsentChild(history, paths.historyHandoffs)
        )
          break;
        result = [];
        valid =
          unchangedBoundDirectory(historyBound) &&
          unchangedBoundDirectory(rootBound);
        break;
      }
      const entries = scanOwnerDirectory(
        paths.historyHandoffs,
        "owner-history",
      );
      if (entries === undefined) break;
      result = entries;
      valid =
        unchangedBoundDirectory(historyBound) &&
        unchangedBoundDirectory(rootBound);
    } while (false);
  } finally {
    for (const bound of [historyBound, rootBound]) {
      if (bound === undefined) continue;
      try {
        fs.closeSync(bound.descriptor);
      } catch {
        valid = false;
      }
    }
  }
  return valid ? result : undefined;
}

function validHandoffId(id: string): boolean {
  if (typeof id !== "string") return false;
  const lower = id.toLowerCase();
  return (
    id.length > 0 &&
    id.length <= 128 &&
    /^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/.test(id) &&
    !new Set([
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
    ]).has(lower) &&
    !/^(?:com|lpt)[1-9]$/.test(lower) &&
    !lower.startsWith("tmp") &&
    !lower.startsWith("temp") &&
    !lower.endsWith("tmp") &&
    !lower.endsWith("temp")
  );
}

/** Strict, immutable owner snapshot of all canonical current capsules. */
export function loadOwnerHandoffCapsules(
  root: string,
): OwnerHandoffCapsulesResult {
  const capsules = scanOwnerDirectory(
    vaultPaths(root).handoffs,
    "owner-current",
  );
  if (capsules === undefined) return { available: false };
  return deepFreeze({
    available: true,
    capsules: deepFreeze(capsules.capsules),
  });
}

/** Strict bounded current/history read; legacy absent archive directories mean no archives. */
export function readOwnerHandoffHistory(
  root: string,
  id: string,
): OwnerHandoffHistoryResult {
  if (!validHandoffId(id)) return { available: false };
  const currentBefore = scanOwnerDirectory(
    vaultPaths(root).handoffs,
    "owner-current",
  );
  if (currentBefore === undefined) return { available: false };
  const archives = readHistoryEntries(root);
  if (archives === undefined) return { available: false };
  const currentAfter = scanOwnerDirectory(
    vaultPaths(root).handoffs,
    "owner-current",
  );
  if (
    currentAfter === undefined ||
    JSON.stringify(currentBefore.capsules) !==
      JSON.stringify(currentAfter.capsules) ||
    JSON.stringify(currentBefore.files) !== JSON.stringify(currentAfter.files)
  )
    return { available: false };
  const current =
    currentAfter.capsules.find((capsule) => capsule.id === id) ?? null;
  const matching = archives
    .filter((entry) => entry.id === id)
    .map((entry) => entry.capsule);
  if (current === null && matching.length > 0) return { available: false };
  if (current === null)
    return deepFreeze({
      available: true,
      current: null,
      versions: [],
      earliestRetainedVersion: null,
      continuity: "contiguous_from_earliest_retained" as const,
    });
  const versions: HandoffCapsuleV1[] = [current];
  let expected = current.version;
  for (const archive of matching) {
    if (archive.version === current.version) {
      if (JSON.stringify(archive) !== JSON.stringify(current))
        return { available: false };
      continue;
    }
    if (
      archive.version >= current.version ||
      expected <= 1 ||
      archive.version !== expected - 1
    )
      return { available: false };
    versions.push(archive);
    expected = archive.version;
  }
  return deepFreeze({
    available: true,
    current,
    versions,
    earliestRetainedVersion: expected,
    continuity: "contiguous_from_earliest_retained" as const,
  });
}

/**
 * One immutable, logically coherent current/history observation for backup
 * callers. The second current scan prevents a history read from being paired
 * with a different current directory. Physical duplicate-current archive rows
 * are deliberately not projected into portable history.
 */
export interface StrictHandoffSnapshot {
  readonly current: readonly HandoffCapsuleV1[];
  readonly history: readonly HandoffCapsuleV1[];
  readonly revalidate: () => void;
}

interface HistoryFileIdentity extends CurrentFileIdentity {
  version: number;
}

interface SnapshotDirectoryIdentity {
  path: string;
  state: "absent" | "present";
  dev?: string;
  ino?: string;
  mtimeNs?: string;
  ctimeNs?: string;
}

function captureSnapshotDirectories(
  root: string,
): SnapshotDirectoryIdentity[] | undefined {
  const paths = vaultPaths(root);
  const required = [root, paths.handoffs];
  const optional = [path.dirname(paths.historyHandoffs), paths.historyHandoffs];
  try {
    return [...required, ...optional].map((directory, index) => {
      try {
        const stats = fs.lstatSync(directory, { bigint: true });
        if (stats.isSymbolicLink() || !stats.isDirectory())
          throw new HandoffFileError();
        return {
          path: directory,
          state: "present" as const,
          dev: stats.dev.toString(),
          ino: stats.ino.toString(),
          mtimeNs: stats.mtimeNs.toString(),
          ctimeNs: stats.ctimeNs.toString(),
        };
      } catch (error) {
        if (!isEnoent(error) || index < required.length) throw error;
        return { path: directory, state: "absent" as const };
      }
    });
  } catch {
    return undefined;
  }
}

function captureHistoryFileIdentities(
  root: string,
  entries: readonly HistoryEntry[],
): HistoryFileIdentity[] | undefined {
  const directory = vaultPaths(root).historyHandoffs;
  try {
    return entries.map((entry) => {
      const file = path.join(
        directory,
        `${entry.id}.v${String(entry.version)}.json`,
      );
      const stats = fs.lstatSync(file, { bigint: true });
      if (
        stats.isSymbolicLink() ||
        !stats.isFile() ||
        stats.size <= 0n ||
        stats.size > BigInt(MAX_HANDOFF_CAPSULE_BYTES)
      )
        throw new HandoffFileError();
      return {
        id: entry.id,
        version: entry.version,
        dev: stats.dev.toString(),
        ino: stats.ino.toString(),
        size: stats.size.toString(),
        mtimeNs: stats.mtimeNs.toString(),
        ctimeNs: stats.ctimeNs.toString(),
      };
    });
  } catch {
    return undefined;
  }
}

function strictSnapshot(root: string):
  | {
      current: OwnerCurrentScan;
      history: HandoffCapsuleV1[];
      historyFiles: HistoryFileIdentity[];
      directories: SnapshotDirectoryIdentity[];
    }
  | undefined {
  const before = scanOwnerDirectory(vaultPaths(root).handoffs, "owner-current");
  if (before === undefined) return undefined;
  const archives = readHistoryEntries(root);
  if (archives === undefined) return undefined;
  const historyFiles = captureHistoryFileIdentities(root, archives);
  if (historyFiles === undefined) return undefined;
  const directories = captureSnapshotDirectories(root);
  if (directories === undefined) return undefined;
  const after = scanOwnerDirectory(vaultPaths(root).handoffs, "owner-current");
  if (
    after === undefined ||
    JSON.stringify(before.capsules) !== JSON.stringify(after.capsules) ||
    JSON.stringify(before.files) !== JSON.stringify(after.files)
  )
    return undefined;

  const currentById = new Map(
    after.capsules.map((capsule) => [capsule.id, capsule]),
  );
  const history: HandoffCapsuleV1[] = [];
  let previousId: string | undefined;
  let expected: number | undefined;
  for (const entry of archives) {
    const current = currentById.get(entry.id);
    if (current === undefined) return undefined;
    if (entry.id !== previousId) {
      previousId = entry.id;
      expected = current.version;
    }
    if (entry.version === current.version) {
      if (JSON.stringify(entry.capsule) !== JSON.stringify(current))
        return undefined;
      continue;
    }
    if (
      expected === undefined ||
      entry.version >= current.version ||
      expected <= 1 ||
      entry.version !== expected - 1
    )
      return undefined;
    history.push(entry.capsule);
    expected = entry.version;
  }
  return { current: after, history, historyFiles, directories };
}

/** Load a coherent strict source observation and expose final revalidation. */
export function loadStrictHandoffSnapshot(root: string): StrictHandoffSnapshot {
  const captured = strictSnapshot(root);
  if (captured === undefined) throw new HandoffFileError();
  const current = deepFreeze([...captured.current.capsules]);
  const history = deepFreeze([...captured.history]);
  const currentFiles = JSON.stringify(captured.current.files);
  const currentRows = JSON.stringify(current);
  const historyRows = JSON.stringify(history);
  const historyFiles = JSON.stringify(captured.historyFiles);
  const directories = JSON.stringify(captured.directories);
  return deepFreeze({
    current,
    history,
    revalidate: () => {
      const final = strictSnapshot(root);
      if (
        final === undefined ||
        JSON.stringify(final.current.files) !== currentFiles ||
        JSON.stringify(final.current.capsules) !== currentRows ||
        JSON.stringify(final.history) !== historyRows ||
        JSON.stringify(final.historyFiles) !== historyFiles ||
        JSON.stringify(final.directories) !== directories
      )
        throw new HandoffFileError();
    },
  });
}

export class HandoffCapacityError extends Error {
  constructor(message = "handoff capacity exceeded") {
    super(message);
    this.name = "HandoffCapacityError";
  }
}

export interface HandoffCapacityLimits {
  readonly maxDirectoryEntries?: number;
  readonly maxTotalRawBytes?: number;
  readonly maxWorkerOutputBytes?: number;
  readonly maxCapsuleBytes?: number;
}

function countPhysicalDirectoryEntries(
  directory: string,
  maxEntries: number,
): number {
  let count = 0;
  let descriptor: fs.Dir | undefined;
  try {
    descriptor = fs.opendirSync(directory, { encoding: "utf8" });
    while (true) {
      const entry = descriptor.readSync();
      if (entry === null) break;
      count += 1;
      if (
        count > maxEntries ||
        Buffer.byteLength(entry.name, "utf8") > MAX_HANDOFF_ENTRY_NAME_BYTES
      ) {
        throw new HandoffCapacityError(
          `handoff directory entry limit exceeded: count=${count} max=${maxEntries}`,
        );
      }
    }
    descriptor.closeSync();
    descriptor = undefined;
    return count;
  } catch (error) {
    if (error instanceof HandoffCapacityError) throw error;
    throw new HandoffFileError();
  } finally {
    if (descriptor !== undefined) {
      try {
        descriptor.closeSync();
      } catch {}
    }
  }
}

const SAFE_HISTORY_ENTRY_NAME =
  /^([A-Za-z0-9][A-Za-z0-9_-]{0,127})\.v([1-9][0-9]*)\.json$/;

function statTrustedHistoryFile(
  directoryBound: BoundDirectory,
  name: string,
  maxCapsuleBytes: number,
): number {
  if (
    !SAFE_HISTORY_ENTRY_NAME.test(name) ||
    Buffer.byteLength(name, "utf8") > MAX_HANDOFF_ENTRY_NAME_BYTES
  ) {
    throw new HandoffFileError();
  }
  const noFollow = fs.constants.O_NOFOLLOW;
  if (typeof noFollow !== "number" || noFollow === 0) {
    throw new HandoffFileError();
  }
  const filePath = path.join(directoryBound.path, name);
  let before: fs.BigIntStats;
  try {
    before = fs.lstatSync(filePath, { bigint: true });
  } catch {
    throw new HandoffFileError();
  }
  if (
    before.isSymbolicLink() ||
    !before.isFile() ||
    before.size <= 0n ||
    before.size > BigInt(maxCapsuleBytes) ||
    before.dev !== directoryBound.opened.dev ||
    before.mtimeNs < 0n ||
    before.ctimeNs < 0n
  ) {
    throw new HandoffFileError();
  }

  let descriptor: number | undefined;
  try {
    descriptor = fs.openSync(filePath, fs.constants.O_RDONLY | noFollow);
    const opened = fs.fstatSync(descriptor, { bigint: true });
    if (
      !opened.isFile() ||
      !sameFile(before, opened) ||
      opened.size !== before.size ||
      opened.dev !== directoryBound.opened.dev ||
      opened.mtimeNs !== before.mtimeNs ||
      opened.ctimeNs !== before.ctimeNs
    ) {
      throw new HandoffFileError();
    }
    const rebound = fs.lstatSync(filePath, { bigint: true });
    if (
      rebound.isSymbolicLink() ||
      !rebound.isFile() ||
      !unchangedFile(opened, rebound)
    ) {
      throw new HandoffFileError();
    }
    return Number(opened.size);
  } catch (error) {
    if (error instanceof HandoffFileError) throw error;
    throw new HandoffFileError();
  } finally {
    if (descriptor !== undefined) {
      try {
        fs.closeSync(descriptor);
      } catch {
        throw new HandoffFileError();
      }
    }
  }
}

/**
 * Preflight publication capacity before any write stage, archive staging,
 * or directory creation occurs.
 *
 * Inspects both current and all-history directory entries, total raw bytes,
 * and worker output envelope overheads against bounded ceilings.
 * Fails closed if the source is missing, unreadable, or symlinked.
 * Intended for single-process admission under serialization; provides
 * no CAS or ABA guarantee against external concurrent source modifications
 * across multi-scan operations.
 */
export function preflightHandoffPublicationCapacity(
  root: string,
  previous: HandoffCapsuleV1 | undefined,
  replacement: HandoffCapsuleV1,
  limits?: HandoffCapacityLimits,
): void {
  const maxDirectoryEntries =
    limits?.maxDirectoryEntries ?? MAX_HANDOFF_DIRECTORY_ENTRIES;
  const maxTotalRawBytes =
    limits?.maxTotalRawBytes ?? MAX_HANDOFF_TOTAL_RAW_BYTES;
  const maxWorkerOutputBytes =
    limits?.maxWorkerOutputBytes ?? MAX_HANDOFF_WORKER_OUTPUT_BYTES;
  const maxCapsuleBytes = limits?.maxCapsuleBytes ?? MAX_HANDOFF_CAPSULE_BYTES;

  const replacementSerialized = JSON.stringify(replacement);
  const replacementBytes = Buffer.byteLength(replacementSerialized, "utf8");
  if (replacementBytes > maxCapsuleBytes) {
    throw new HandoffCapacityError(
      `replacement capsule exceeds maximum capsule bytes: ${replacementBytes} > ${maxCapsuleBytes}`,
    );
  }

  let previousSerialized: string | undefined;
  let previousBytes = 0;
  if (previous !== undefined) {
    previousSerialized = JSON.stringify(previous);
    previousBytes = Buffer.byteLength(previousSerialized, "utf8");
    if (previousBytes > maxCapsuleBytes) {
      throw new HandoffCapacityError(
        `previous capsule exceeds maximum capsule bytes: ${previousBytes} > ${maxCapsuleBytes}`,
      );
    }
  }

  const paths = vaultPaths(root);
  const rootBound = openTrustedDirectory(root);
  if (rootBound === undefined) {
    throw new HandoffFileError();
  }

  try {
    // 1. Current directory inspection
    const handoffsBound = openTrustedDirectory(paths.handoffs);
    if (handoffsBound === undefined) {
      throw new HandoffFileError();
    }

    let currentPhysicalCount = 0;
    try {
      currentPhysicalCount = countPhysicalDirectoryEntries(
        paths.handoffs,
        maxDirectoryEntries,
      );
      if (!unchangedBoundDirectory(handoffsBound)) {
        throw new HandoffFileError();
      }
    } finally {
      try {
        fs.closeSync(handoffsBound.descriptor);
      } catch {}
    }

    const projectedCurrentPhysicalCount =
      previous === undefined ? currentPhysicalCount + 1 : currentPhysicalCount;
    if (projectedCurrentPhysicalCount > maxDirectoryEntries) {
      throw new HandoffCapacityError(
        `current directory entry limit exceeded: projected ${projectedCurrentPhysicalCount} > ${maxDirectoryEntries}`,
      );
    }

    const currentScan = scanOwnerDirectory(paths.handoffs, "owner-current");
    if (currentScan === undefined) {
      throw new HandoffFileError();
    }

    const currentRawBytes = currentScan.files.reduce(
      (sum, file) => sum + Number(file.size),
      0,
    );

    let projectedCurrentRawBytes: number;
    if (previous === undefined) {
      projectedCurrentRawBytes = currentRawBytes + replacementBytes;
    } else {
      const prevFile = currentScan.files.find((f) => f.id === previous.id);
      const prevFileBytes =
        prevFile !== undefined ? Number(prevFile.size) : previousBytes;
      projectedCurrentRawBytes =
        currentRawBytes - prevFileBytes + replacementBytes;
    }

    if (projectedCurrentRawBytes > maxTotalRawBytes) {
      throw new HandoffCapacityError(
        `current total raw bytes limit exceeded: projected ${projectedCurrentRawBytes} > ${maxTotalRawBytes}`,
      );
    }

    const projectedCurrentCapsules: HandoffCapsuleV1[] = [];
    const projectedCurrentFiles: CurrentFileIdentity[] = [];
    let replaced = false;

    for (let i = 0; i < currentScan.capsules.length; i++) {
      const c = currentScan.capsules[i]!;
      const f = currentScan.files[i]!;
      if (previous !== undefined && c.id === replacement.id) {
        projectedCurrentCapsules.push(replacement);
        projectedCurrentFiles.push({
          id: replacement.id,
          dev: handoffsBound.opened.dev.toString(),
          ino: "18446744073709551615",
          size: replacementBytes.toString(),
          mtimeNs: "9223372036854775807",
          ctimeNs: "9223372036854775807",
        });
        replaced = true;
      } else {
        projectedCurrentCapsules.push(c);
        projectedCurrentFiles.push(f);
      }
    }

    if (previous === undefined || !replaced) {
      projectedCurrentCapsules.push(replacement);
      projectedCurrentFiles.push({
        id: replacement.id,
        dev: handoffsBound.opened.dev.toString(),
        ino: "18446744073709551615",
        size: replacementBytes.toString(),
        mtimeNs: "9223372036854775807",
        ctimeNs: "9223372036854775807",
      });
    }

    projectedCurrentCapsules.sort((a, b) => compareAsciiOrdinal(a.id, b.id));
    projectedCurrentFiles.sort((a, b) => compareAsciiOrdinal(a.id, b.id));

    const projectedCurrentMessage = {
      version: OWNER_HANDOFF_LOADER_PROTOCOL_VERSION,
      ok: true,
      mode: "owner-current",
      source: "current",
      cwd: {
        dev: handoffsBound.opened.dev.toString(),
        ino: handoffsBound.opened.ino.toString(),
      },
      capsules: projectedCurrentCapsules,
      files: projectedCurrentFiles,
    };

    const projectedCurrentOutputBytes = Buffer.byteLength(
      JSON.stringify(projectedCurrentMessage),
      "utf8",
    );
    if (projectedCurrentOutputBytes > maxWorkerOutputBytes) {
      throw new HandoffCapacityError(
        `current worker output bytes limit exceeded: projected ${projectedCurrentOutputBytes} > ${maxWorkerOutputBytes}`,
      );
    }

    // 2. History directory inspection
    const historyDir = path.dirname(paths.historyHandoffs);
    let historyPhysicalCount = 0;
    let historyDevStr = "18446744073709551615";
    let historyInoStr = "18446744073709551615";
    let historyDirBound: BoundDirectory | undefined;
    let historyHandoffsBound: BoundDirectory | undefined;

    try {
      let historyDirStat: fs.BigIntStats | undefined;
      try {
        historyDirStat = fs.lstatSync(historyDir, { bigint: true });
      } catch (error) {
        if (!isEnoent(error) || !observeAbsentChild(root, historyDir)) {
          throw new HandoffFileError();
        }
      }

      if (historyDirStat !== undefined) {
        if (historyDirStat.isSymbolicLink() || !historyDirStat.isDirectory()) {
          throw new HandoffFileError();
        }
        historyDirBound = openTrustedDirectory(historyDir);
        if (historyDirBound === undefined) throw new HandoffFileError();

        let historyHandoffsStat: fs.BigIntStats | undefined;
        try {
          historyHandoffsStat = fs.lstatSync(paths.historyHandoffs, {
            bigint: true,
          });
        } catch (error) {
          if (
            !isEnoent(error) ||
            !observeAbsentChild(historyDir, paths.historyHandoffs)
          ) {
            throw new HandoffFileError();
          }
        }

        if (historyHandoffsStat !== undefined) {
          if (
            historyHandoffsStat.isSymbolicLink() ||
            !historyHandoffsStat.isDirectory()
          ) {
            throw new HandoffFileError();
          }
          historyHandoffsBound = openTrustedDirectory(paths.historyHandoffs);
          if (historyHandoffsBound === undefined) throw new HandoffFileError();

          historyPhysicalCount = countPhysicalDirectoryEntries(
            paths.historyHandoffs,
            maxDirectoryEntries,
          );
          historyDevStr = historyHandoffsBound.opened.dev.toString();
          historyInoStr = historyHandoffsBound.opened.ino.toString();

          if (!unchangedBoundDirectory(historyHandoffsBound)) {
            throw new HandoffFileError();
          }
        }
        if (!unchangedBoundDirectory(historyDirBound)) {
          throw new HandoffFileError();
        }
      }
    } finally {
      if (historyHandoffsBound !== undefined) {
        try {
          fs.closeSync(historyHandoffsBound.descriptor);
        } catch {}
      }
      if (historyDirBound !== undefined) {
        try {
          fs.closeSync(historyDirBound.descriptor);
        } catch {}
      }
    }

    const historyEntries = readHistoryEntries(root);
    if (historyEntries === undefined) {
      throw new HandoffFileError();
    }

    let alreadyArchived = false;
    if (previous !== undefined && previousSerialized !== undefined) {
      const matching = historyEntries.find(
        (e) => e.id === previous.id && e.version === previous.version,
      );
      if (matching !== undefined) {
        if (JSON.stringify(matching.capsule) === previousSerialized) {
          alreadyArchived = true;
        } else {
          throw new HandoffCapacityError(
            "conflicting archive capsule already exists",
          );
        }
      }
    }

    const historyPhysicalDelta =
      previous !== undefined && !alreadyArchived ? 1 : 0;
    const historyRawBytesDelta =
      previous !== undefined && !alreadyArchived ? previousBytes : 0;

    const projectedHistoryPhysicalCount =
      historyPhysicalCount + historyPhysicalDelta;
    if (projectedHistoryPhysicalCount > maxDirectoryEntries) {
      throw new HandoffCapacityError(
        `history directory entry limit exceeded: projected ${projectedHistoryPhysicalCount} > ${maxDirectoryEntries}`,
      );
    }

    let currentHistoryRawBytes = 0;
    if (historyEntries.length > 0) {
      const historyHandoffsBound = openTrustedDirectory(paths.historyHandoffs);
      if (historyHandoffsBound === undefined) {
        throw new HandoffFileError();
      }
      try {
        for (const entry of historyEntries) {
          const entryName = `${entry.id}.v${String(entry.version)}.json`;
          const entryBytes = statTrustedHistoryFile(
            historyHandoffsBound,
            entryName,
            maxCapsuleBytes,
          );
          currentHistoryRawBytes += entryBytes;
          if (
            currentHistoryRawBytes + historyRawBytesDelta >
            maxTotalRawBytes
          ) {
            throw new HandoffCapacityError(
              `history total raw bytes limit exceeded: projected ${currentHistoryRawBytes + historyRawBytesDelta} > ${maxTotalRawBytes}`,
            );
          }
        }
        if (!unchangedBoundDirectory(historyHandoffsBound)) {
          throw new HandoffFileError();
        }
      } finally {
        try {
          fs.closeSync(historyHandoffsBound.descriptor);
        } catch {}
      }
    }

    const projectedHistoryRawBytes =
      currentHistoryRawBytes + historyRawBytesDelta;
    if (projectedHistoryRawBytes > maxTotalRawBytes) {
      throw new HandoffCapacityError(
        `history total raw bytes limit exceeded: projected ${projectedHistoryRawBytes} > ${maxTotalRawBytes}`,
      );
    }

    const projectedHistoryEntries: HistoryEntry[] =
      historyPhysicalDelta === 0
        ? [...historyEntries]
        : [
            ...historyEntries,
            {
              id: previous!.id,
              version: previous!.version,
              capsule: previous!,
            },
          ];

    projectedHistoryEntries.sort(
      (left, right) =>
        compareAsciiOrdinal(left.id, right.id) || right.version - left.version,
    );

    const projectedHistoryMessage = {
      version: OWNER_HANDOFF_LOADER_PROTOCOL_VERSION,
      ok: true,
      mode: "owner-history",
      source: "history",
      cwd: { dev: historyDevStr, ino: historyInoStr },
      entries: projectedHistoryEntries,
    };

    const projectedHistoryOutputBytes = Buffer.byteLength(
      JSON.stringify(projectedHistoryMessage),
      "utf8",
    );
    if (projectedHistoryOutputBytes > maxWorkerOutputBytes) {
      throw new HandoffCapacityError(
        `history worker output bytes limit exceeded: projected ${projectedHistoryOutputBytes} > ${maxWorkerOutputBytes}`,
      );
    }

    if (!unchangedBoundDirectory(rootBound)) {
      throw new HandoffFileError();
    }
  } finally {
    try {
      fs.closeSync(rootBound.descriptor);
    } catch {}
  }
}
