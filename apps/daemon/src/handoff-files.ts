import * as fs from "node:fs";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  MAX_HANDOFF_CAPSULE_BYTES,
  validateHandoffCapsule,
  type HandoffCapsuleV1,
} from "@memori/schema";
import { vaultPaths } from "@memori/vault";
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
