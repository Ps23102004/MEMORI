import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { TextDecoder } from "node:util";

import {
  canonicalStringify,
  MAX_HANDOFF_CAPSULE_BYTES,
  validateHandoffCapsule,
  type HandoffCapsuleV1,
} from "@memori/schema";
import { vaultPaths } from "@memori/vault";

export class HandoffWriterError extends Error {
  constructor() {
    super("handoff storage is unavailable");
    this.name = "HandoffWriterError";
  }
}

/** The current rename returned; only durability bookkeeping subsequently failed. */
export class HandoffWriterCommittedError extends Error {
  constructor() {
    super("handoff was committed; reread before retrying");
    this.name = "HandoffWriterCommittedError";
  }
}

interface BoundDirectory {
  path: string;
  descriptor: number;
  identity: fs.BigIntStats;
}

function sameFile(left: fs.BigIntStats, right: fs.BigIntStats): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}
function sameDirectory(left: fs.BigIntStats, right: fs.BigIntStats): boolean {
  return (
    left.isDirectory() &&
    !left.isSymbolicLink() &&
    right.isDirectory() &&
    !right.isSymbolicLink() &&
    sameFile(left, right)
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
function isCode(error: unknown, code: string): boolean {
  return (
    error !== null &&
    typeof error === "object" &&
    "code" in error &&
    error.code === code
  );
}
function isEnoent(error: unknown): boolean {
  return isCode(error, "ENOENT");
}

function secureDirectoryFlags(): number {
  const noFollow = fs.constants.O_NOFOLLOW,
    directory = fs.constants.O_DIRECTORY;
  if (
    typeof noFollow !== "number" ||
    noFollow === 0 ||
    typeof directory !== "number" ||
    directory === 0
  )
    throw new HandoffWriterError();
  return fs.constants.O_RDONLY | noFollow | directory;
}
function secureFileFlags(): number {
  const noFollow = fs.constants.O_NOFOLLOW,
    nonBlock = fs.constants.O_NONBLOCK;
  if (
    typeof noFollow !== "number" ||
    noFollow === 0 ||
    typeof nonBlock !== "number" ||
    nonBlock === 0
  )
    throw new HandoffWriterError();
  return fs.constants.O_RDONLY | noFollow | nonBlock;
}
function bindDirectory(target: string, flags: number): BoundDirectory {
  const before = fs.lstatSync(target, { bigint: true });
  if (!before.isDirectory() || before.isSymbolicLink())
    throw new HandoffWriterError();
  let descriptor: number | undefined;
  try {
    descriptor = fs.openSync(target, flags);
    const opened = fs.fstatSync(descriptor, { bigint: true });
    if (!sameDirectory(before, opened)) throw new HandoffWriterError();
    return { path: target, descriptor, identity: opened };
  } catch (error) {
    if (descriptor !== undefined)
      try {
        fs.closeSync(descriptor);
      } catch {
        /* preserve primary failure */
      }
    if (error instanceof HandoffWriterError) throw error;
    throw new HandoffWriterError();
  }
}
function assertBound(directory: BoundDirectory): void {
  if (
    !sameDirectory(
      directory.identity,
      fs.fstatSync(directory.descriptor, { bigint: true }),
    ) ||
    !sameDirectory(
      directory.identity,
      fs.lstatSync(directory.path, { bigint: true }),
    )
  )
    throw new HandoffWriterError();
}
function closeBound(directory: BoundDirectory | undefined): boolean {
  if (directory === undefined) return true;
  try {
    fs.closeSync(directory.descriptor);
    return true;
  } catch {
    return false;
  }
}
function ensureChildDirectory(
  parent: BoundDirectory,
  child: string,
  flags: number,
): BoundDirectory {
  assertBound(parent);
  try {
    const bound = bindDirectory(child, flags);
    assertBound(parent);
    return bound;
  } catch (error) {
    if (!isEnoent(error)) throw error;
  }
  assertBound(parent);
  fs.mkdirSync(child, { mode: 0o700 });
  assertBound(parent);
  const bound = bindDirectory(child, flags);
  assertBound(parent);
  return bound;
}
function removeTemporary(temporary: string | undefined): void {
  if (temporary === undefined) return;
  try {
    fs.unlinkSync(temporary);
  } catch (error) {
    if (!isEnoent(error)) throw new HandoffWriterError();
  }
}

/** Bind a regular path to its opened inode and read at most MAX + 1 bytes. */
function exactBytes(target: string, expected?: string): Buffer | undefined {
  let descriptor: number | undefined,
    valid = false,
    result: Buffer | undefined;
  try {
    const before = fs.lstatSync(target, { bigint: true });
    if (
      !before.isFile() ||
      before.isSymbolicLink() ||
      before.size > BigInt(MAX_HANDOFF_CAPSULE_BYTES)
    )
      return undefined;
    descriptor = fs.openSync(target, secureFileFlags());
    const opened = fs.fstatSync(descriptor, { bigint: true });
    if (
      !opened.isFile() ||
      !sameFile(before, opened) ||
      opened.size > BigInt(MAX_HANDOFF_CAPSULE_BYTES)
    )
      return undefined;
    const data = Buffer.allocUnsafe(MAX_HANDOFF_CAPSULE_BYTES + 1);
    let offset = 0;
    while (offset < data.length) {
      const read = fs.readSync(
        descriptor,
        data,
        offset,
        data.length - offset,
        null,
      );
      if (read === 0) break;
      offset += read;
    }
    if (offset > MAX_HANDOFF_CAPSULE_BYTES) return undefined;
    const value = data.subarray(0, offset);
    if (expected !== undefined && !value.equals(Buffer.from(expected, "utf8")))
      return undefined;
    const after = fs.fstatSync(descriptor, { bigint: true }),
      rebound = fs.lstatSync(target, { bigint: true });
    if (!unchangedFile(opened, after) || !unchangedFile(opened, rebound))
      return undefined;
    result = value;
    valid = true;
  } catch {
    valid = false;
  } finally {
    if (descriptor !== undefined)
      try {
        fs.closeSync(descriptor);
      } catch {
        valid = false;
      }
  }
  return valid ? result : undefined;
}
function stagedFile(
  directory: BoundDirectory,
  basename: string,
  data: string,
): string {
  const temporary = path.join(
    directory.path,
    `.${basename}.${process.pid}.${crypto.randomBytes(12).toString("hex")}.tmp`,
  );
  let descriptor: number | undefined;
  try {
    assertBound(directory);
    descriptor = fs.openSync(
      temporary,
      fs.constants.O_WRONLY |
        fs.constants.O_CREAT |
        fs.constants.O_EXCL |
        (fs.constants.O_NOFOLLOW ?? 0),
      0o600,
    );
    fs.writeFileSync(descriptor, data, "utf8");
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
    if (exactBytes(temporary, data) === undefined)
      throw new HandoffWriterError();
    assertBound(directory);
    return temporary;
  } catch (error) {
    if (descriptor !== undefined)
      try {
        fs.closeSync(descriptor);
      } catch {
        /* cleanup still required */
      }
    try {
      removeTemporary(temporary);
    } catch {
      /* preserve public failure */
    }
    if (error instanceof HandoffWriterError) throw error;
    throw new HandoffWriterError();
  }
}
function exactCapsule(target: string, expected: HandoffCapsuleV1): boolean {
  const bytes = exactBytes(target);
  if (bytes === undefined) return false;
  try {
    return (
      canonicalStringify(
        validateHandoffCapsule(
          JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
        ),
      ) === canonicalStringify(expected)
    );
  } catch {
    return false;
  }
}

/** Publish a handoff replacement; current rename is the commit point. */
export function publishHandoffReplacement(
  root: string,
  previous: HandoffCapsuleV1 | undefined,
  replacement: HandoffCapsuleV1,
): void {
  const dirs = vaultPaths(root),
    serialized = JSON.stringify(replacement);
  if (Buffer.byteLength(serialized, "utf8") > MAX_HANDOFF_CAPSULE_BYTES)
    throw new HandoffWriterError();
  const flags = secureDirectoryFlags();
  let rootDirectory: BoundDirectory | undefined,
    handoffsDirectory: BoundDirectory | undefined,
    historyDirectory: BoundDirectory | undefined,
    historyHandoffsDirectory: BoundDirectory | undefined;
  let archiveTemporary: string | undefined,
    currentTemporary: string | undefined,
    committed = false,
    failure: unknown;
  try {
    rootDirectory = bindDirectory(dirs.root, flags);
    handoffsDirectory = bindDirectory(dirs.handoffs, flags);
    if (
      previous !== undefined &&
      !exactCapsule(path.join(dirs.handoffs, `${previous.id}.json`), previous)
    )
      throw new HandoffWriterError();
    if (previous !== undefined) {
      historyDirectory = ensureChildDirectory(
        rootDirectory,
        path.join(dirs.root, "history"),
        flags,
      );
      historyHandoffsDirectory = ensureChildDirectory(
        historyDirectory,
        dirs.historyHandoffs,
        flags,
      );
      const archiveName = `${previous.id}.v${String(previous.version)}.json`,
        archivePath = path.join(historyHandoffsDirectory.path, archiveName);
      archiveTemporary = stagedFile(
        historyHandoffsDirectory,
        archiveName,
        JSON.stringify(previous),
      );
      assertBound(historyHandoffsDirectory);
      try {
        fs.linkSync(archiveTemporary, archivePath);
      } catch (error) {
        if (!isCode(error, "EEXIST") || !exactCapsule(archivePath, previous))
          throw error;
      }
      // A directory-sync failure is never evidence of an identical retry.
      fs.fsyncSync(historyHandoffsDirectory.descriptor);
      removeTemporary(archiveTemporary);
      archiveTemporary = undefined;
      if (!exactCapsule(archivePath, previous)) throw new HandoffWriterError();
    }
    currentTemporary = stagedFile(
      handoffsDirectory,
      `${replacement.id}.json`,
      serialized,
    );
    assertBound(handoffsDirectory);
    assertBound(rootDirectory);
    if (historyDirectory !== undefined) assertBound(historyDirectory);
    if (historyHandoffsDirectory !== undefined)
      assertBound(historyHandoffsDirectory);
    fs.renameSync(
      currentTemporary,
      path.join(dirs.handoffs, `${replacement.id}.json`),
    );
    committed = true;
    currentTemporary = undefined;
    fs.fsyncSync(handoffsDirectory.descriptor);
    assertBound(handoffsDirectory);
    assertBound(rootDirectory);
    if (historyDirectory !== undefined) assertBound(historyDirectory);
    if (historyHandoffsDirectory !== undefined)
      assertBound(historyHandoffsDirectory);
  } catch (error) {
    failure = error;
  }
  try {
    removeTemporary(archiveTemporary);
    removeTemporary(currentTemporary);
  } catch {
    if (failure === undefined) failure = new HandoffWriterError();
  }
  for (const directory of [
    historyHandoffsDirectory,
    historyDirectory,
    handoffsDirectory,
    rootDirectory,
  ])
    if (!closeBound(directory) && failure === undefined)
      failure = new HandoffWriterError();
  if (failure !== undefined) {
    if (committed) throw new HandoffWriterCommittedError();
    if (failure instanceof HandoffWriterError) throw failure;
    throw new HandoffWriterError();
  }
}
