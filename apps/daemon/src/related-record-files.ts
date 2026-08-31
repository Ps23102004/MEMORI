import * as fs from "node:fs";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import type { OwnerProposalMemorySummary } from "@memori/schema";
import { vaultPaths } from "@memori/vault";
import {
  MAX_OWNER_RELATED_RECORD_WORKER_INPUT_BYTES,
  MAX_OWNER_RELATED_RECORD_WORKER_OUTPUT_BYTES,
  MAX_OWNER_RELATED_RECORDS,
  OWNER_RELATED_RECORD_LOADER_PROTOCOL_VERSION,
  OWNER_RELATED_RECORD_WORKER_TIMEOUT_MS,
  type OwnerRelatedRecordLoaderInput,
} from "./related-record-loader-protocol.ts";

interface BoundDirectory {
  path: string;
  descriptor: number;
  stats: fs.BigIntStats;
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

function isSafeId(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 128 ||
    !/^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/.test(value)
  )
    return false;
  const lower = value.toLowerCase();
  return !(
    [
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
    ].includes(lower) ||
    /^(?:com|lpt)[1-9]$/.test(lower) ||
    lower.startsWith("tmp") ||
    lower.startsWith("temp") ||
    lower.endsWith("tmp") ||
    lower.endsWith("temp")
  );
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

function boundedUtf8(value: unknown, maximum: number): string | undefined {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.includes("\u0000") ||
    hasUnpairedSurrogate(value) ||
    Buffer.byteLength(value, "utf8") > maximum
  )
    return;
  return value;
}

function openBoundDirectory(directory: string): BoundDirectory {
  const noFollow = fs.constants.O_NOFOLLOW;
  const directoryOnly = fs.constants.O_DIRECTORY;
  if (
    typeof noFollow !== "number" ||
    noFollow === 0 ||
    typeof directoryOnly !== "number" ||
    directoryOnly === 0
  )
    throw new Error("secure related-record reads are unavailable");
  const before = fs.lstatSync(directory, { bigint: true });
  if (before.isSymbolicLink() || !before.isDirectory())
    throw new Error("related-record directory is invalid");
  const descriptor = fs.openSync(
    directory,
    fs.constants.O_RDONLY | noFollow | directoryOnly,
  );
  try {
    const opened = fs.fstatSync(descriptor, { bigint: true });
    if (!opened.isDirectory() || !sameFile(before, opened))
      throw new Error("related-record directory changed");
    return { path: directory, descriptor, stats: opened };
  } catch (error) {
    try {
      fs.closeSync(descriptor);
    } catch {
      /* preserve the failed strict read */
    }
    throw error;
  }
}

function assertBoundDirectory(directory: BoundDirectory): void {
  const current = fs.lstatSync(directory.path, { bigint: true });
  const opened = fs.fstatSync(directory.descriptor, { bigint: true });
  if (
    current.isSymbolicLink() ||
    !current.isDirectory() ||
    !opened.isDirectory() ||
    !unchangedDirectory(directory.stats, current) ||
    !unchangedDirectory(directory.stats, opened)
  )
    throw new Error("related-record directory changed");
}

function workerArguments(): string[] {
  const extension = path.extname(fileURLToPath(import.meta.url));
  const workerExtension = extension === ".ts" ? ".ts" : ".js";
  const file = fileURLToPath(
    new URL(
      `./related-record-loader-worker${workerExtension}`,
      import.meta.url,
    ),
  );
  return workerExtension === ".ts"
    ? ["--experimental-strip-types", file]
    : [file];
}

function workerEnvironment(): NodeJS.ProcessEnv {
  if (process.platform !== "win32") return {};
  const environment: NodeJS.ProcessEnv = {};
  if (process.env.SystemRoot !== undefined)
    environment.SystemRoot = process.env.SystemRoot;
  if (process.env.WINDIR !== undefined) environment.WINDIR = process.env.WINDIR;
  return environment;
}

function workerInput(vaultId: string, ids: readonly string[]): Buffer {
  const input: OwnerRelatedRecordLoaderInput = {
    version: OWNER_RELATED_RECORD_LOADER_PROTOCOL_VERSION,
    vaultId,
    ids: [...ids],
  };
  const encoded = Buffer.from(JSON.stringify(input), "utf8");
  if (encoded.byteLength > MAX_OWNER_RELATED_RECORD_WORKER_INPUT_BYTES)
    throw new Error("related-record loader input is too large");
  return encoded;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function exactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return (
    actual.length === expected.length &&
    actual.every((key, index) => key === expected[index])
  );
}

function canonicalIso(value: unknown): string | undefined {
  const iso = boundedUtf8(value, 32);
  if (
    iso === undefined ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(iso)
  )
    return;
  const milliseconds = Date.parse(iso);
  return Number.isFinite(milliseconds) &&
    new Date(milliseconds).toISOString() === iso
    ? iso
    : undefined;
}

function summaryFromWorker(
  value: unknown,
): OwnerProposalMemorySummary | undefined {
  if (!isObject(value)) return;
  if (
    !exactKeys(value, [
      "id",
      "title",
      "type",
      "status",
      "scope",
      "sensitivity",
      "confidence",
      "version",
      "updatedAt",
      "contentIncluded",
    ]) ||
    !isSafeId(value.id) ||
    !isObject(value.scope) ||
    !exactKeys(
      value.scope,
      Object.hasOwn(value.scope, "id") ? ["kind", "id"] : ["kind"],
    )
  )
    return;
  const title = boundedUtf8(value.title, 512);
  if (title === undefined) return;
  const scopeKind = value.scope.kind;
  const hasScopeId = Object.hasOwn(value.scope, "id");
  const version = value.version;
  const updatedAt = canonicalIso(value.updatedAt);
  if (
    (scopeKind !== "global" &&
      scopeKind !== "workspace" &&
      scopeKind !== "project" &&
      scopeKind !== "person" &&
      scopeKind !== "organization" &&
      scopeKind !== "topic") ||
    (scopeKind === "global" && hasScopeId) ||
    (scopeKind !== "global" && !hasScopeId) ||
    (hasScopeId && !isSafeId(value.scope.id)) ||
    (value.type !== "identity" &&
      value.type !== "preference" &&
      value.type !== "boundary" &&
      value.type !== "project" &&
      value.type !== "decision" &&
      value.type !== "procedure" &&
      value.type !== "commitment" &&
      value.type !== "relationship" &&
      value.type !== "correction" &&
      value.type !== "temporary" &&
      value.type !== "handoff" &&
      value.type !== "reference") ||
    (value.status !== "proposed" &&
      value.status !== "active" &&
      value.status !== "disputed" &&
      value.status !== "superseded" &&
      value.status !== "expired" &&
      value.status !== "deleted") ||
    (value.sensitivity !== "normal" &&
      value.sensitivity !== "personal" &&
      value.sensitivity !== "private" &&
      value.sensitivity !== "highly_sensitive") ||
    typeof value.confidence !== "number" ||
    !Number.isFinite(value.confidence) ||
    value.confidence < 0 ||
    value.confidence > 1 ||
    typeof version !== "number" ||
    !Number.isSafeInteger(version) ||
    version < 1 ||
    updatedAt === undefined ||
    value.contentIncluded !== false
  )
    return;
  return {
    id: value.id,
    title,
    type: value.type as OwnerProposalMemorySummary["type"],
    status: value.status as OwnerProposalMemorySummary["status"],
    scope: {
      kind: scopeKind,
      ...(hasScopeId ? { id: value.scope.id as string } : {}),
    },
    sensitivity: value.sensitivity as OwnerProposalMemorySummary["sensitivity"],
    confidence: value.confidence,
    version,
    updatedAt,
    contentIncluded: false,
  };
}

function parseWorkerOutput(
  output: Buffer,
  openedDirectory: fs.BigIntStats,
  requestedIds: ReadonlySet<string>,
): Map<string, OwnerProposalMemorySummary> | undefined {
  if (
    output.byteLength === 0 ||
    output.byteLength > MAX_OWNER_RELATED_RECORD_WORKER_OUTPUT_BYTES
  )
    return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(output),
    );
  } catch {
    return;
  }
  if (
    !isObject(parsed) ||
    !exactKeys(parsed, ["version", "ok", "cwd", "summaries"]) ||
    parsed.version !== OWNER_RELATED_RECORD_LOADER_PROTOCOL_VERSION ||
    parsed.ok !== true ||
    !isObject(parsed.cwd) ||
    !exactKeys(parsed.cwd, ["dev", "ino"]) ||
    parsed.cwd.dev !== openedDirectory.dev.toString() ||
    parsed.cwd.ino !== openedDirectory.ino.toString() ||
    !Array.isArray(parsed.summaries) ||
    parsed.summaries.length > MAX_OWNER_RELATED_RECORDS
  )
    return;
  const records = new Map<string, OwnerProposalMemorySummary>();
  for (const candidate of parsed.summaries) {
    const summary = summaryFromWorker(candidate);
    if (
      summary === undefined ||
      !requestedIds.has(summary.id) ||
      records.has(summary.id)
    )
      return;
    records.set(summary.id, summary);
  }
  return records;
}

/**
 * Reads only requested related memory leaves from a worker whose cwd is bound
 * to the opened memories inode. Any malformed/symlinked/changed authority
 * returns undefined for the owner-detail caller to fail closed.
 */
export function loadOwnerRelatedRecordsStrict(
  root: string,
  vaultId: string,
  ids: readonly string[],
): Map<string, OwnerProposalMemorySummary> | undefined {
  if (
    !isSafeId(vaultId) ||
    ids.length > MAX_OWNER_RELATED_RECORDS ||
    ids.some((id) => !isSafeId(id)) ||
    new Set(ids).size !== ids.length
  )
    return;
  if (ids.length === 0) return new Map();
  let rootDirectory: BoundDirectory | undefined;
  let memoriesDirectory: BoundDirectory | undefined;
  let result: Map<string, OwnerProposalMemorySummary> | undefined;
  let valid = false;
  try {
    rootDirectory = openBoundDirectory(root);
    const memoriesPath = vaultPaths(root).memories;
    assertBoundDirectory(rootDirectory);
    memoriesDirectory = openBoundDirectory(memoriesPath);
    assertBoundDirectory(rootDirectory);
    assertBoundDirectory(memoriesDirectory);
    const worker = spawnSync(process.execPath, workerArguments(), {
      cwd: memoriesDirectory.path,
      env: workerEnvironment(),
      encoding: "buffer",
      // Related IDs are owner-only metadata. Keep them off argv, which can
      // be visible to unrelated local processes, and bound the pipe input.
      input: workerInput(vaultId, ids),
      maxBuffer: MAX_OWNER_RELATED_RECORD_WORKER_OUTPUT_BYTES,
      timeout: OWNER_RELATED_RECORD_WORKER_TIMEOUT_MS,
      killSignal: "SIGKILL",
      windowsHide: true,
    });
    if (
      worker.error !== undefined ||
      worker.status !== 0 ||
      worker.signal !== null ||
      !Buffer.isBuffer(worker.stdout)
    )
      throw new Error("related-record loader failed");
    assertBoundDirectory(rootDirectory);
    assertBoundDirectory(memoriesDirectory);
    const records = parseWorkerOutput(
      worker.stdout,
      memoriesDirectory.stats,
      new Set(ids),
    );
    if (records === undefined) throw new Error("related-record loader failed");
    result = records;
    valid = true;
  } catch {
    valid = false;
  } finally {
    for (const directory of [memoriesDirectory, rootDirectory]) {
      if (directory === undefined) continue;
      try {
        fs.closeSync(directory.descriptor);
      } catch {
        valid = false;
      }
    }
  }
  return valid ? result : undefined;
}
