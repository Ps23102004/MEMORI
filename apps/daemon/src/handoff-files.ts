import * as fs from "node:fs";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { validateHandoffCapsule, type HandoffCapsuleV1 } from "@memori/schema";
import { vaultPaths } from "@memori/vault";
import {
  HANDOFF_LOADER_PROTOCOL_VERSION,
  HANDOFF_WORKER_TIMEOUT_MS,
  MAX_HANDOFF_DIRECTORY_ENTRIES,
  MAX_HANDOFF_TOTAL_RAW_BYTES,
  MAX_HANDOFF_WORKER_OUTPUT_BYTES,
  compareAsciiOrdinal,
} from "./handoff-loader-protocol.ts";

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

function workerArguments(): string[] {
  const extension = path.extname(fileURLToPath(import.meta.url));
  const workerExtension = extension === ".ts" ? ".ts" : ".js";
  const file = fileURLToPath(
    new URL(`./handoff-loader-worker${workerExtension}`, import.meta.url),
  );
  return workerExtension === ".ts"
    ? ["--experimental-strip-types", file]
    : [file];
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
