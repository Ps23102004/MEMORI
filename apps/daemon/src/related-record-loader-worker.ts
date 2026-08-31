import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import {
  MAX_MEMORY_RECORD_BYTES,
  validateMemoryRecord,
  verifyMemoryRecordHash,
  type MemoryRecordV1,
  type OwnerProposalMemorySummary,
} from "@memori/schema";
import {
  MAX_OWNER_RELATED_RECORD_AGGREGATE_BYTES,
  MAX_OWNER_RELATED_RECORD_WORKER_INPUT_BYTES,
  MAX_OWNER_RELATED_RECORD_WORKER_OUTPUT_BYTES,
  MAX_OWNER_RELATED_RECORD_WORKER_WRITE_CALLS,
  MAX_OWNER_RELATED_RECORDS,
  OWNER_RELATED_RECORD_LOADER_PROTOCOL_VERSION,
  type OwnerRelatedRecordLoaderInput,
  type OwnerRelatedRecordLoaderFailure,
  type OwnerRelatedRecordLoaderMessage,
  type OwnerRelatedRecordLoaderSuccess,
} from "./related-record-loader-protocol.ts";

class RelatedRecordWorkerError extends Error {}

export type WorkerWriter = (
  descriptor: number,
  buffer: Buffer,
  offset: number,
  length: number,
) => number;

function sameFile(left: fs.BigIntStats, right: fs.BigIntStats): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

function unchangedFile(left: fs.BigIntStats, right: fs.BigIntStats): boolean {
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

function bodyOf(raw: string): string {
  const match = raw.match(/^---\n[\s\S]*?\n---\n([\s\S]*)$/);
  return (match?.[1] ?? raw).trim();
}

/** Reads one cwd-relative related record, or only verified ENOENT as missing. */
function readRecordFile(
  id: string,
  aggregateRemaining: number,
): Buffer | undefined {
  if (!isSafeId(id) || !Number.isSafeInteger(aggregateRemaining))
    throw new RelatedRecordWorkerError();
  const noFollow = fs.constants.O_NOFOLLOW;
  if (typeof noFollow !== "number" || noFollow === 0)
    throw new RelatedRecordWorkerError();
  const relative = `./${id}.md`;
  let before: fs.BigIntStats;
  try {
    before = fs.lstatSync(relative, { bigint: true });
  } catch (error) {
    if (
      error !== null &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ENOENT"
    )
      return;
    throw new RelatedRecordWorkerError();
  }
  if (
    before.isSymbolicLink() ||
    !before.isFile() ||
    before.size < 0n ||
    before.size > BigInt(MAX_MEMORY_RECORD_BYTES) ||
    before.size > BigInt(aggregateRemaining)
  )
    throw new RelatedRecordWorkerError();

  let descriptor: number | undefined;
  let bytes: Buffer | undefined;
  let valid = false;
  try {
    descriptor = fs.openSync(relative, fs.constants.O_RDONLY | noFollow);
    const opened = fs.fstatSync(descriptor, { bigint: true });
    if (
      !opened.isFile() ||
      !sameFile(before, opened) ||
      opened.size < 0n ||
      opened.size > BigInt(MAX_MEMORY_RECORD_BYTES) ||
      opened.size > BigInt(aggregateRemaining)
    )
      throw new RelatedRecordWorkerError();
    bytes = Buffer.alloc(Number(opened.size));
    let offset = 0;
    while (offset < bytes.byteLength) {
      const read = fs.readSync(
        descriptor,
        bytes,
        offset,
        bytes.byteLength - offset,
        offset,
      );
      if (!Number.isSafeInteger(read) || read < 1)
        throw new RelatedRecordWorkerError();
      offset += read;
    }
    const after = fs.fstatSync(descriptor, { bigint: true });
    const pathAfter = fs.lstatSync(relative, { bigint: true });
    if (
      !after.isFile() ||
      pathAfter.isSymbolicLink() ||
      !pathAfter.isFile() ||
      !unchangedFile(opened, after) ||
      !sameFile(after, pathAfter)
    )
      throw new RelatedRecordWorkerError();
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
  if (!valid || bytes === undefined) throw new RelatedRecordWorkerError();
  return bytes;
}

function summaryOf(record: MemoryRecordV1): OwnerProposalMemorySummary {
  return {
    id: record.id,
    title: record.title,
    type: record.type,
    status: record.status,
    scope: {
      kind: record.scope.kind,
      ...(record.scope.id === undefined ? {} : { id: record.scope.id }),
    },
    sensitivity: record.sensitivity,
    confidence: record.confidence,
    version: record.version,
    updatedAt: record.updatedAt,
    contentIncluded: false,
  };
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

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function workerInput(): OwnerRelatedRecordLoaderInput {
  if (process.argv.length !== 2) throw new RelatedRecordWorkerError();
  const bytes = Buffer.alloc(MAX_OWNER_RELATED_RECORD_WORKER_INPUT_BYTES + 1);
  let length = 0;
  while (length < bytes.byteLength) {
    let read: number;
    try {
      read = fs.readSync(0, bytes, length, bytes.byteLength - length, null);
    } catch {
      throw new RelatedRecordWorkerError();
    }
    if (!Number.isSafeInteger(read) || read < 0)
      throw new RelatedRecordWorkerError();
    if (read === 0) break;
    length += read;
  }
  if (length === 0 || length > MAX_OWNER_RELATED_RECORD_WORKER_INPUT_BYTES)
    throw new RelatedRecordWorkerError();
  let raw: string;
  let input: unknown;
  try {
    raw = new TextDecoder("utf-8", { fatal: true }).decode(
      bytes.subarray(0, length),
    );
    input = JSON.parse(raw);
  } catch {
    throw new RelatedRecordWorkerError();
  }
  if (
    !isObject(input) ||
    !exactKeys(input, ["version", "vaultId", "ids"]) ||
    input.version !== OWNER_RELATED_RECORD_LOADER_PROTOCOL_VERSION ||
    !isSafeId(input.vaultId) ||
    !Array.isArray(input.ids) ||
    input.ids.length > MAX_OWNER_RELATED_RECORDS ||
    input.ids.some((id) => !isSafeId(id))
  )
    throw new RelatedRecordWorkerError();
  const normalized = input.ids as string[];
  if (new Set(normalized).size !== normalized.length)
    throw new RelatedRecordWorkerError();
  return {
    version: OWNER_RELATED_RECORD_LOADER_PROTOCOL_VERSION,
    vaultId: input.vaultId,
    ids: normalized,
  };
}

function load(): OwnerRelatedRecordLoaderSuccess {
  const cwd = fs.statSync(".", { bigint: true });
  if (!cwd.isDirectory()) throw new RelatedRecordWorkerError();
  const { vaultId, ids } = workerInput();
  let aggregateBytes = 0;
  const summaries: OwnerProposalMemorySummary[] = [];
  for (const id of ids) {
    const raw = readRecordFile(
      id,
      MAX_OWNER_RELATED_RECORD_AGGREGATE_BYTES - aggregateBytes,
    );
    if (raw === undefined) continue;
    aggregateBytes += raw.byteLength;
    const text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
    const record: unknown = JSON.parse(bodyOf(text));
    validateMemoryRecord(record);
    verifyMemoryRecordHash(record);
    if (record.id !== id || record.vaultId !== vaultId)
      throw new RelatedRecordWorkerError();
    summaries.push(summaryOf(record));
  }
  return {
    version: OWNER_RELATED_RECORD_LOADER_PROTOCOL_VERSION,
    ok: true,
    cwd: { dev: cwd.dev.toString(), ino: cwd.ino.toString() },
    summaries,
  };
}

function failure(): OwnerRelatedRecordLoaderFailure {
  return { version: OWNER_RELATED_RECORD_LOADER_PROTOCOL_VERSION, ok: false };
}

export function writeAll(
  descriptor: number,
  encoded: Buffer,
  writer: WorkerWriter,
): boolean {
  let offset = 0;
  let calls = 0;
  while (offset < encoded.byteLength) {
    calls += 1;
    if (calls > MAX_OWNER_RELATED_RECORD_WORKER_WRITE_CALLS) return false;
    let written: number;
    try {
      written = writer(
        descriptor,
        encoded,
        offset,
        encoded.byteLength - offset,
      );
    } catch {
      return false;
    }
    if (
      !Number.isSafeInteger(written) ||
      written <= 0 ||
      written > encoded.byteLength - offset
    )
      return false;
    offset += written;
  }
  return true;
}

function writeMessage(
  message: OwnerRelatedRecordLoaderMessage,
  writer: WorkerWriter,
): boolean {
  const encoded = Buffer.from(JSON.stringify(message), "utf8");
  const output =
    encoded.byteLength > MAX_OWNER_RELATED_RECORD_WORKER_OUTPUT_BYTES
      ? Buffer.from(JSON.stringify(failure()), "utf8")
      : encoded;
  return writeAll(1, output, writer);
}

export function runWorker(
  loader: () => OwnerRelatedRecordLoaderSuccess,
  writer: WorkerWriter,
): number {
  let message: OwnerRelatedRecordLoaderMessage;
  try {
    message = loader();
  } catch {
    message = failure();
  }
  try {
    return writeMessage(message, writer) ? 0 : 1;
  } catch {
    return 1;
  }
}

function isDirectExecution(): boolean {
  const entry = process.argv[1];
  return (
    entry !== undefined &&
    path.resolve(entry) === path.resolve(fileURLToPath(import.meta.url))
  );
}

if (isDirectExecution()) {
  process.exitCode = runWorker(load, (descriptor, buffer, offset, length) =>
    fs.writeSync(descriptor, buffer, offset, length),
  );
}
