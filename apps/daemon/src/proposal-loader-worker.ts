import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import {
  MAX_MEMORY_PROPOSAL_BYTES,
  validateMemoryProposal,
  type MemoryProposalV1,
} from "@memori/schema";
import {
  compareAsciiOrdinal,
  MAX_OWNER_PROPOSAL_AGGREGATE_BYTES,
  MAX_OWNER_PROPOSAL_COUNT,
  MAX_OWNER_PROPOSAL_WORKER_OUTPUT_BYTES,
  MAX_OWNER_PROPOSAL_WORKER_WRITE_CALLS,
  OWNER_PROPOSAL_LOADER_PROTOCOL_VERSION,
  type OwnerProposalLoaderFailure,
  type OwnerProposalLoaderMessage,
  type OwnerProposalLoaderSuccess,
} from "./proposal-loader-protocol.ts";

const SAFE_PROPOSAL_FILENAME =
  /^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?\.json$/;
const MAX_PROPOSAL_FILENAME_BYTES = 128 + ".json".length;

class ProposalWorkerError extends Error {}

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

/** Read one cwd-relative canonical proposal leaf without following links. */
function readProposalFile(name: string, aggregateRemaining: number): Buffer {
  if (
    !SAFE_PROPOSAL_FILENAME.test(name) ||
    Buffer.byteLength(name, "utf8") > MAX_PROPOSAL_FILENAME_BYTES ||
    !Number.isSafeInteger(aggregateRemaining) ||
    aggregateRemaining < 0
  )
    throw new ProposalWorkerError();
  const noFollow = fs.constants.O_NOFOLLOW;
  if (typeof noFollow !== "number" || noFollow === 0)
    throw new ProposalWorkerError();

  const relative = `./${name}`;
  let before: fs.BigIntStats;
  try {
    before = fs.lstatSync(relative, { bigint: true });
  } catch {
    throw new ProposalWorkerError();
  }
  if (
    before.isSymbolicLink() ||
    !before.isFile() ||
    before.size < 0n ||
    before.size > BigInt(MAX_MEMORY_PROPOSAL_BYTES) ||
    before.size > BigInt(aggregateRemaining)
  )
    throw new ProposalWorkerError();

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
      opened.size > BigInt(MAX_MEMORY_PROPOSAL_BYTES) ||
      opened.size > BigInt(aggregateRemaining)
    )
      throw new ProposalWorkerError();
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
        throw new ProposalWorkerError();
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
      throw new ProposalWorkerError();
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
  if (!valid || bytes === undefined) throw new ProposalWorkerError();
  return bytes;
}

function discoverNames(): string[] {
  const names: string[] = [];
  const directory = fs.opendirSync(".");
  let closed = false;
  try {
    while (true) {
      const entry = directory.readSync();
      if (entry === null) break;
      if (
        names.length >= MAX_OWNER_PROPOSAL_COUNT ||
        !SAFE_PROPOSAL_FILENAME.test(entry.name) ||
        Buffer.byteLength(entry.name, "utf8") > MAX_PROPOSAL_FILENAME_BYTES
      )
        throw new ProposalWorkerError();
      names.push(entry.name);
    }
    directory.closeSync();
    closed = true;
  } finally {
    if (!closed) {
      try {
        directory.closeSync();
      } catch {
        /* the fixed failure response below remains authoritative */
      }
    }
  }
  return names.sort(compareAsciiOrdinal);
}

function load(): OwnerProposalLoaderSuccess {
  const cwd = fs.statSync(".", { bigint: true });
  if (!cwd.isDirectory()) throw new ProposalWorkerError();
  const names = discoverNames();
  const proposals: MemoryProposalV1[] = [];
  const ids = new Set<string>();
  let aggregateBytes = 0;
  for (const name of names) {
    const raw = readProposalFile(
      name,
      MAX_OWNER_PROPOSAL_AGGREGATE_BYTES - aggregateBytes,
    );
    aggregateBytes += raw.byteLength;
    const text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
    const candidate: unknown = JSON.parse(text);
    validateMemoryProposal(candidate);
    if (name !== `${candidate.id}.json` || ids.has(candidate.id))
      throw new ProposalWorkerError();
    ids.add(candidate.id);
    proposals.push(candidate);
  }
  return {
    version: OWNER_PROPOSAL_LOADER_PROTOCOL_VERSION,
    ok: true,
    cwd: { dev: cwd.dev.toString(), ino: cwd.ino.toString() },
    proposals,
  };
}

function failure(): OwnerProposalLoaderFailure {
  return { version: OWNER_PROPOSAL_LOADER_PROTOCOL_VERSION, ok: false };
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
    if (calls > MAX_OWNER_PROPOSAL_WORKER_WRITE_CALLS) return false;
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
  message: OwnerProposalLoaderMessage,
  writer: WorkerWriter,
): boolean {
  const encoded = Buffer.from(JSON.stringify(message), "utf8");
  const output =
    encoded.byteLength > MAX_OWNER_PROPOSAL_WORKER_OUTPUT_BYTES
      ? Buffer.from(JSON.stringify(failure()), "utf8")
      : encoded;
  return writeAll(1, output, writer);
}

export function runWorker(
  loader: () => OwnerProposalLoaderSuccess,
  writer: WorkerWriter,
): number {
  let message: OwnerProposalLoaderMessage;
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
