import * as fs from "node:fs";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { validateMemoryProposal, type MemoryProposalV1 } from "@memori/schema";
import { vaultPaths } from "@memori/vault";
import {
  compareAsciiOrdinal,
  MAX_OWNER_PROPOSAL_COUNT,
  MAX_OWNER_PROPOSAL_WORKER_OUTPUT_BYTES,
  OWNER_PROPOSAL_LOADER_PROTOCOL_VERSION,
  OWNER_PROPOSAL_WORKER_TIMEOUT_MS,
} from "./proposal-loader-protocol.ts";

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

function openBoundDirectory(directory: string): BoundDirectory {
  const noFollow = fs.constants.O_NOFOLLOW;
  const directoryOnly = fs.constants.O_DIRECTORY;
  if (
    typeof noFollow !== "number" ||
    noFollow === 0 ||
    typeof directoryOnly !== "number" ||
    directoryOnly === 0
  )
    throw new Error("secure proposal reads are unavailable");
  const before = fs.lstatSync(directory, { bigint: true });
  if (before.isSymbolicLink() || !before.isDirectory())
    throw new Error("proposal directory is invalid");
  const descriptor = fs.openSync(
    directory,
    fs.constants.O_RDONLY | noFollow | directoryOnly,
  );
  try {
    const opened = fs.fstatSync(descriptor, { bigint: true });
    if (!opened.isDirectory() || !sameFile(before, opened))
      throw new Error("proposal directory changed");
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
    throw new Error("proposal directory changed");
}

function errorCode(error: unknown): string | undefined {
  return error !== null && typeof error === "object" && "code" in error
    ? (error as NodeJS.ErrnoException).code
    : undefined;
}

/** Resolve an absent child only after binding its parent on both observations. */
function childAbsent(parent: BoundDirectory, child: string): boolean {
  assertBoundDirectory(parent);
  try {
    fs.lstatSync(child, { bigint: true });
    return false;
  } catch (error) {
    if (errorCode(error) !== "ENOENT") throw error;
  }
  assertBoundDirectory(parent);
  try {
    fs.lstatSync(child, { bigint: true });
    return false;
  } catch (error) {
    if (errorCode(error) !== "ENOENT") throw error;
  }
  assertBoundDirectory(parent);
  return true;
}

function workerArguments(): string[] {
  const extension = path.extname(fileURLToPath(import.meta.url));
  const workerExtension = extension === ".ts" ? ".ts" : ".js";
  const file = fileURLToPath(
    new URL(`./proposal-loader-worker${workerExtension}`, import.meta.url),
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
): MemoryProposalV1[] | undefined {
  if (
    output.byteLength === 0 ||
    output.byteLength > MAX_OWNER_PROPOSAL_WORKER_OUTPUT_BYTES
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
    !exactKeys(parsed, ["version", "ok", "cwd", "proposals"]) ||
    parsed.version !== OWNER_PROPOSAL_LOADER_PROTOCOL_VERSION ||
    parsed.ok !== true ||
    !isObject(parsed.cwd) ||
    !exactKeys(parsed.cwd, ["dev", "ino"]) ||
    parsed.cwd.dev !== openedDirectory.dev.toString() ||
    parsed.cwd.ino !== openedDirectory.ino.toString() ||
    !Array.isArray(parsed.proposals) ||
    parsed.proposals.length > MAX_OWNER_PROPOSAL_COUNT
  )
    return;
  const proposals: MemoryProposalV1[] = [];
  let previousId: string | undefined;
  try {
    for (const candidate of parsed.proposals) {
      validateMemoryProposal(candidate);
      if (
        previousId !== undefined &&
        compareAsciiOrdinal(previousId, candidate.id) >= 0
      )
        return;
      previousId = candidate.id;
      proposals.push(candidate);
    }
  } catch {
    return;
  }
  return proposals;
}

/**
 * Strict proposal authority reader. The worker's cwd is the already-opened
 * proposal inode; the protocol binds that cwd back to the parent descriptors.
 */
export function loadOwnerProposalsStrict(
  root: string,
): MemoryProposalV1[] | undefined {
  let rootDirectory: BoundDirectory | undefined;
  let proposalDirectory: BoundDirectory | undefined;
  let result: MemoryProposalV1[] | undefined;
  let valid = false;
  try {
    rootDirectory = openBoundDirectory(root);
    const proposalsPath = vaultPaths(root).proposals;
    if (childAbsent(rootDirectory, proposalsPath)) {
      result = [];
      valid = true;
    } else {
      assertBoundDirectory(rootDirectory);
      proposalDirectory = openBoundDirectory(proposalsPath);
      assertBoundDirectory(rootDirectory);
      assertBoundDirectory(proposalDirectory);
      const worker = spawnSync(process.execPath, workerArguments(), {
        cwd: proposalDirectory.path,
        env: workerEnvironment(),
        encoding: "buffer",
        input: Buffer.alloc(0),
        maxBuffer: MAX_OWNER_PROPOSAL_WORKER_OUTPUT_BYTES,
        timeout: OWNER_PROPOSAL_WORKER_TIMEOUT_MS,
        killSignal: "SIGKILL",
        windowsHide: true,
      });
      if (
        worker.error !== undefined ||
        worker.status !== 0 ||
        worker.signal !== null ||
        !Buffer.isBuffer(worker.stdout)
      )
        throw new Error("proposal loader failed");
      // Revalidate both pathname identities before decoding worker-controlled
      // output; a swapped parent/child never reaches the proposal parser.
      assertBoundDirectory(rootDirectory);
      assertBoundDirectory(proposalDirectory);
      const proposals = parseWorkerOutput(
        worker.stdout,
        proposalDirectory.stats,
      );
      if (proposals === undefined) throw new Error("proposal loader failed");
      result = proposals;
      valid = true;
    }
  } catch {
    valid = false;
  } finally {
    for (const directory of [proposalDirectory, rootDirectory]) {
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
