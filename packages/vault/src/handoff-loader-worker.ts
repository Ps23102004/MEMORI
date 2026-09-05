import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import {
  MAX_HANDOFF_CAPSULE_BYTES,
  validateHandoffCapsule,
  type HandoffCapsuleV1,
} from "@memori/schema";
import {
  HANDOFF_LOADER_PROTOCOL_VERSION,
  OWNER_HANDOFF_LOADER_PROTOCOL_VERSION,
  MAX_HANDOFF_WORKER_WRITE_CALLS,
  MAX_HANDOFF_DIRECTORY_ENTRIES,
  MAX_HANDOFF_ENTRY_NAME_BYTES,
  MAX_HANDOFF_TOTAL_RAW_BYTES,
  MAX_HANDOFF_WORKER_OUTPUT_BYTES,
  type HandoffLoaderFailure,
  type HandoffLoaderSuccess,
  type HandoffLoaderMessage,
  type OwnerHandoffLoaderMessage,
  type OwnerHandoffLoaderMode,
  type OwnerHandoffLoaderFileIdentity,
  compareAsciiOrdinal,
} from "./handoff-loader-protocol.ts";

const READ_CHUNK_BYTES = 16 * 1024;
const SAFE_ENTRY_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}\.json$/;
const SAFE_HISTORY_ENTRY_NAME =
  /^([A-Za-z0-9][A-Za-z0-9_-]{0,127})\.v([1-9][0-9]*)\.json$/;

class WorkerBoundaryError extends Error {
  readonly bytesRead: number;

  constructor(bytesRead = 0) {
    super();
    this.bytesRead = bytesRead;
  }
}
class AggregateBoundaryError extends Error {}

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

/** Read one cwd-relative regular file without decoding or losing its raw byte charge. */
export function readBoundedRegularFile(
  name: string,
  perFileMaxBytes: number,
  aggregateRemainingBytes: number,
  namePattern = SAFE_ENTRY_NAME,
  observe?: (identity: Omit<OwnerHandoffLoaderFileIdentity, "id">) => void,
): Buffer {
  if (
    !namePattern.test(name) ||
    Buffer.byteLength(name, "utf8") > MAX_HANDOFF_ENTRY_NAME_BYTES ||
    !Number.isSafeInteger(perFileMaxBytes) ||
    perFileMaxBytes < 1 ||
    !Number.isSafeInteger(aggregateRemainingBytes) ||
    aggregateRemainingBytes < 0
  )
    throw new WorkerBoundaryError();
  const noFollow = fs.constants.O_NOFOLLOW;
  if (typeof noFollow !== "number" || noFollow === 0)
    throw new WorkerBoundaryError();

  const relative = `./${name}`;
  let before: fs.BigIntStats;
  try {
    before = fs.lstatSync(relative, { bigint: true });
  } catch {
    throw new WorkerBoundaryError();
  }
  if (
    before.isSymbolicLink() ||
    !before.isFile() ||
    before.size < 0n ||
    before.size > BigInt(perFileMaxBytes)
  )
    throw new WorkerBoundaryError();

  let descriptor: number | undefined;
  let valid = false;
  let aggregateExceeded = false;
  let result: Buffer | undefined;
  let total = 0;
  try {
    descriptor = fs.openSync(relative, fs.constants.O_RDONLY | noFollow);
    const opened = fs.fstatSync(descriptor, { bigint: true });
    if (
      !opened.isFile() ||
      !sameFile(before, opened) ||
      opened.size < 0n ||
      opened.size > BigInt(perFileMaxBytes)
    )
      throw new WorkerBoundaryError();
    if (opened.size > BigInt(aggregateRemainingBytes)) {
      aggregateExceeded = true;
      throw new AggregateBoundaryError();
    }

    const chunks: Buffer[] = [];
    let position = 0;
    while (true) {
      const perFileRemaining = perFileMaxBytes - total;
      const aggregateRemaining = aggregateRemainingBytes - total;
      const chunk = Buffer.allocUnsafe(
        Math.min(
          READ_CHUNK_BYTES,
          perFileRemaining + 1,
          aggregateRemaining + 1,
        ),
      );
      const bytesRead = fs.readSync(
        descriptor,
        chunk,
        0,
        chunk.byteLength,
        position,
      );
      if (bytesRead === 0) break;
      total += bytesRead;
      if (total > aggregateRemainingBytes) {
        aggregateExceeded = true;
        throw new AggregateBoundaryError();
      }
      if (total > perFileMaxBytes) throw new WorkerBoundaryError();
      chunks.push(chunk.subarray(0, bytesRead));
      position += bytesRead;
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
      throw new WorkerBoundaryError();
    observe?.({
      dev: after.dev.toString(),
      ino: after.ino.toString(),
      size: after.size.toString(),
      mtimeNs: after.mtimeNs.toString(),
      ctimeNs: after.ctimeNs.toString(),
    });
    result = Buffer.concat(chunks, total);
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
  if (aggregateExceeded) throw new AggregateBoundaryError();
  if (!valid || result === undefined) throw new WorkerBoundaryError(total);
  return result;
}

function discoverNames(strictPattern?: RegExp): string[] {
  const names: string[] = [];
  let count = 0;
  const directory = fs.opendirSync(".");
  let closed = false;
  try {
    while (true) {
      const entry = directory.readSync();
      if (entry === null) break;
      count += 1;
      if (
        count > MAX_HANDOFF_DIRECTORY_ENTRIES ||
        Buffer.byteLength(entry.name, "utf8") > MAX_HANDOFF_ENTRY_NAME_BYTES
      )
        throw new WorkerBoundaryError();
      if (!entry.name.endsWith(".json")) continue;
      if (strictPattern !== undefined && !strictPattern.test(entry.name))
        throw new WorkerBoundaryError();
      if (strictPattern === undefined) {
        if (SAFE_ENTRY_NAME.test(entry.name)) names.push(entry.name);
      } else {
        names.push(entry.name);
      }
    }
    directory.closeSync();
    closed = true;
  } finally {
    if (!closed) {
      try {
        directory.closeSync();
      } catch {
        /* fixed fail-closed response below */
      }
    }
  }
  return names.sort(compareAsciiOrdinal);
}

interface Candidate {
  name: string;
  capsule: HandoffCapsuleV1;
}

function load(): HandoffLoaderSuccess {
  const cwd = fs.statSync(".", { bigint: true });
  if (!cwd.isDirectory()) throw new WorkerBoundaryError();
  const names = discoverNames();
  const candidates: Candidate[] = [];
  let totalRawBytes = 0;

  for (const name of names) {
    let raw: Buffer;
    try {
      raw = readBoundedRegularFile(
        name,
        MAX_HANDOFF_CAPSULE_BYTES,
        MAX_HANDOFF_TOTAL_RAW_BYTES - totalRawBytes,
      );
    } catch (error) {
      if (error instanceof AggregateBoundaryError) throw error;
      if (error instanceof WorkerBoundaryError) {
        totalRawBytes += error.bytesRead;
        if (totalRawBytes > MAX_HANDOFF_TOTAL_RAW_BYTES)
          throw new AggregateBoundaryError();
      }
      continue;
    }
    totalRawBytes += raw.byteLength;
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
      const parsed: unknown = JSON.parse(text);
      candidates.push({ name, capsule: validateHandoffCapsule(parsed) });
    } catch {
      // Individual invalid entries are non-deliverable and do not affect peers.
    }
  }

  const byId = new Map<string, Candidate[]>();
  for (const candidate of candidates) {
    const group = byId.get(candidate.capsule.id) ?? [];
    group.push(candidate);
    byId.set(candidate.capsule.id, group);
  }

  const accepted: Candidate[] = [];
  for (const id of [...byId.keys()].sort(compareAsciiOrdinal)) {
    const group = byId.get(id)!;
    if (group.length === 1 && group[0]!.name === `${id}.json`)
      accepted.push(group[0]!);
  }
  return {
    version: HANDOFF_LOADER_PROTOCOL_VERSION,
    ok: true,
    cwd: { dev: cwd.dev.toString(), ino: cwd.ino.toString() },
    capsules: accepted
      .sort((left, right) =>
        compareAsciiOrdinal(left.capsule.id, right.capsule.id),
      )
      .map((candidate) => candidate.capsule),
  };
}

function loadOwner(mode: OwnerHandoffLoaderMode): OwnerHandoffLoaderMessage {
  const cwd = fs.statSync(".", { bigint: true });
  if (!cwd.isDirectory()) throw new WorkerBoundaryError();
  const history = mode === "owner-history";
  const names = discoverNames(
    history ? SAFE_HISTORY_ENTRY_NAME : SAFE_ENTRY_NAME,
  );
  const capsules: HandoffCapsuleV1[] = [];
  const files: OwnerHandoffLoaderFileIdentity[] = [];
  let totalRawBytes = 0;

  for (const name of names) {
    let observed: Omit<OwnerHandoffLoaderFileIdentity, "id"> | undefined;
    const raw = readBoundedRegularFile(
      name,
      MAX_HANDOFF_CAPSULE_BYTES,
      MAX_HANDOFF_TOTAL_RAW_BYTES - totalRawBytes,
      history ? SAFE_HISTORY_ENTRY_NAME : SAFE_ENTRY_NAME,
      (identity) => {
        observed = identity;
      },
    );
    totalRawBytes += raw.byteLength;
    const text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
    const capsule = validateHandoffCapsule(JSON.parse(text));
    if (history) {
      if (name !== `${capsule.id}.v${String(capsule.version)}.json`)
        throw new WorkerBoundaryError();
    } else if (name !== `${capsule.id}.json`) {
      throw new WorkerBoundaryError();
    }
    capsules.push(capsule);
    if (!history) {
      if (observed === undefined) throw new WorkerBoundaryError();
      files.push({ id: capsule.id, ...observed });
    }
  }

  if (!history) {
    return {
      version: OWNER_HANDOFF_LOADER_PROTOCOL_VERSION,
      ok: true,
      mode,
      source: "current",
      cwd: { dev: cwd.dev.toString(), ino: cwd.ino.toString() },
      capsules: capsules.sort((left, right) =>
        compareAsciiOrdinal(left.id, right.id),
      ),
      files: files.sort((left, right) =>
        compareAsciiOrdinal(left.id, right.id),
      ),
    };
  }
  const entries = capsules
    .map((capsule) => ({ id: capsule.id, version: capsule.version, capsule }))
    .sort(
      (left, right) =>
        compareAsciiOrdinal(left.id, right.id) || right.version - left.version,
    );
  return {
    version: OWNER_HANDOFF_LOADER_PROTOCOL_VERSION,
    ok: true,
    mode,
    source: "history",
    cwd: { dev: cwd.dev.toString(), ino: cwd.ino.toString() },
    entries,
  };
}

function failure(): HandoffLoaderFailure {
  return { version: HANDOFF_LOADER_PROTOCOL_VERSION, ok: false };
}

function ownerFailure(mode: OwnerHandoffLoaderMode): OwnerHandoffLoaderMessage {
  return { version: OWNER_HANDOFF_LOADER_PROTOCOL_VERSION, ok: false, mode };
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
    if (calls > MAX_HANDOFF_WORKER_WRITE_CALLS) return false;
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
  message: HandoffLoaderMessage | OwnerHandoffLoaderMessage,
  writer: WorkerWriter,
): boolean {
  const encoded = Buffer.from(JSON.stringify(message), "utf8");
  const output =
    encoded.byteLength > MAX_HANDOFF_WORKER_OUTPUT_BYTES
      ? Buffer.from(JSON.stringify(failure()), "utf8")
      : encoded;
  return writeAll(1, output, writer);
}

export function runWorker(
  loader: () => HandoffLoaderSuccess | OwnerHandoffLoaderMessage,
  writer: WorkerWriter,
): number {
  let message: HandoffLoaderMessage | OwnerHandoffLoaderMessage;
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
  if (entry === undefined) return false;
  return path.resolve(entry) === path.resolve(fileURLToPath(import.meta.url));
}

if (isDirectExecution()) {
  const mode = process.argv[2];
  if (mode === "owner-current" || mode === "owner-history") {
    process.exitCode = runWorker(
      () => {
        try {
          return loadOwner(mode);
        } catch {
          return ownerFailure(mode);
        }
      },
      (descriptor, buffer, offset, length) =>
        fs.writeSync(descriptor, buffer, offset, length),
    );
  } else {
    process.exitCode = runWorker(load, (descriptor, buffer, offset, length) =>
      fs.writeSync(descriptor, buffer, offset, length),
    );
  }
}
