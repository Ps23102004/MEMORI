import * as fs from "node:fs";
import * as path from "node:path";
import { randomUUID } from "node:crypto";
import { TextDecoder } from "node:util";
import {
  MAX_MEMORY_RECORD_BYTES,
  canonicalStringify,
  validateMemoryRecord,
  validateVaultManifest,
  verifyMemoryRecordHash,
  type MemoryRecordV1,
} from "@memori/schema";
import { vaultPaths } from "./persist.ts";

const MAX_VAULT_MANIFEST_BYTES = 64 * 1024;

/**
 * A rebuildable lexical projection standing in for SQLite FTS5 at the core layer.
 * The canonical Markdown records remain the source of truth; this projection is
 * disposable and must always be reconstructable from canonical files + tombstones.
 * (spec §17 "SQLite is a disposable projection and can always be rebuilt".)
 */
export interface ProjectionEntry {
  id: string;
  version: number;
  title: string;
  type: string;
  scope: string;
  status: string;
  tokenKey: string;
}

/** Build the disposable projection from already-validated canonical authority. */
export function projectionEntriesForRecords(
  records: readonly MemoryRecordV1[],
  tombstones: readonly { targetId: string; kind: string }[],
): ProjectionEntry[] {
  const deleted = new Set(
    tombstones
      .filter((tombstone) => tombstone.kind === "memory")
      .map((tombstone) => tombstone.targetId),
  );
  return [...records]
    .sort((left, right) =>
      left.id < right.id ? -1 : left.id > right.id ? 1 : 0,
    )
    .filter((record) => record.status !== "deleted" && !deleted.has(record.id))
    .map((record) => ({
      id: record.id,
      version: record.version,
      title: record.title,
      type: record.type,
      scope: record.scope.kind,
      status: record.status,
      tokenKey: `${record.title} ${record.canonicalText}`.toLowerCase(),
    }));
}

function isUnlinkedDirectory(directory: string): boolean {
  try {
    const stats = fs.lstatSync(directory);
    return stats.isDirectory() && !stats.isSymbolicLink();
  } catch {
    return false;
  }
}

function errorCode(error: unknown): string | undefined {
  if (error === null || typeof error !== "object" || !("code" in error))
    return undefined;
  return typeof error.code === "string" ? error.code : undefined;
}

function sameInode(left: fs.Stats, right: fs.Stats): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

function openIndexDirectory(directory: string): {
  descriptor: number;
  stats: fs.Stats;
} {
  try {
    fs.mkdirSync(directory, { mode: 0o700 });
  } catch (error) {
    if (errorCode(error) !== "EEXIST") throw error;
  }
  const noFollow = fs.constants.O_NOFOLLOW;
  if (typeof noFollow !== "number" || noFollow === 0)
    throw new Error("index projection requires no-follow support");
  const before = fs.lstatSync(directory);
  if (before.isSymbolicLink() || !before.isDirectory())
    throw new Error("index projection directory is invalid");
  const descriptor = fs.openSync(
    directory,
    fs.constants.O_RDONLY | noFollow | (fs.constants.O_DIRECTORY ?? 0),
  );
  try {
    const opened = fs.fstatSync(descriptor);
    if (!opened.isDirectory() || !sameInode(before, opened))
      throw new Error("index projection directory changed");
    return { descriptor, stats: opened };
  } catch (error) {
    fs.closeSync(descriptor);
    throw error;
  }
}

function assertIndexDirectory(directory: string, expected: fs.Stats): void {
  const current = fs.lstatSync(directory);
  if (
    current.isSymbolicLink() ||
    !current.isDirectory() ||
    !sameInode(current, expected)
  )
    throw new Error("index projection directory changed");
}

function writeAll(descriptor: number, bytes: Buffer): void {
  let offset = 0;
  while (offset < bytes.length) {
    const written = fs.writeSync(
      descriptor,
      bytes,
      offset,
      bytes.length - offset,
      offset,
    );
    if (written <= 0) throw new Error("index projection write failed");
    offset += written;
  }
}

function cleanupProjectionTemp(tempPath: string, expected?: fs.Stats): void {
  if (expected === undefined) return;
  try {
    const current = fs.lstatSync(tempPath);
    if (
      !current.isSymbolicLink() &&
      current.isFile() &&
      sameInode(current, expected)
    )
      fs.unlinkSync(tempPath);
  } catch {
    // Exact best-effort cleanup; never follow or remove a replacement.
  }
}

function writeProjectionFile(
  directory: string,
  entries: ProjectionEntry[],
): void {
  const openedDirectory = openIndexDirectory(directory);
  const target = path.join(directory, "projection.json");
  const temp = path.join(
    directory,
    `.projection.${process.pid}.${randomUUID()}.tmp`,
  );
  let descriptor: number | undefined;
  let tempStats: fs.Stats | undefined;
  try {
    assertIndexDirectory(directory, openedDirectory.stats);
    descriptor = fs.openSync(
      temp,
      fs.constants.O_WRONLY |
        fs.constants.O_CREAT |
        fs.constants.O_EXCL |
        fs.constants.O_NOFOLLOW,
      0o600,
    );
    tempStats = fs.fstatSync(descriptor);
    if (!tempStats.isFile())
      throw new Error("index projection temporary file is invalid");
    if (process.platform !== "win32") fs.fchmodSync(descriptor, 0o600);
    const bytes = Buffer.from(JSON.stringify(entries), "utf8");
    assertIndexDirectory(directory, openedDirectory.stats);
    writeAll(descriptor, bytes);
    const final = fs.fstatSync(descriptor);
    if (!sameInode(final, tempStats) || final.size !== bytes.length)
      throw new Error("index projection write changed");
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
    assertIndexDirectory(directory, openedDirectory.stats);
    const currentTemp = fs.lstatSync(temp);
    if (
      currentTemp.isSymbolicLink() ||
      !currentTemp.isFile() ||
      !sameInode(currentTemp, tempStats)
    )
      throw new Error("index projection temporary file changed");
    // rename replaces a destination symlink directory entry; it never opens or
    // writes through that link to its target.
    fs.renameSync(temp, target);
    tempStats = undefined;
    assertIndexDirectory(directory, openedDirectory.stats);
    fs.fsyncSync(openedDirectory.descriptor);
  } finally {
    if (descriptor !== undefined) {
      try {
        fs.closeSync(descriptor);
      } catch {
        // Already closed on an exceptional platform path.
      }
    }
    cleanupProjectionTemp(temp, tempStats);
    fs.closeSync(openedDirectory.descriptor);
  }
}

function readBoundedFile(fp: string, maxBytes: number): string {
  const before = fs.lstatSync(fp);
  if (before.isSymbolicLink() || !before.isFile() || before.size > maxBytes)
    throw new Error("invalid persisted file");
  const descriptor = fs.openSync(
    fp,
    fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0),
  );
  try {
    const opened = fs.fstatSync(descriptor);
    if (
      !opened.isFile() ||
      opened.size > maxBytes ||
      opened.dev !== before.dev ||
      opened.ino !== before.ino
    )
      throw new Error("invalid record file");
    const bytes = Buffer.alloc(maxBytes + 1);
    let length = 0;
    while (length < bytes.length) {
      const read = fs.readSync(
        descriptor,
        bytes,
        length,
        bytes.length - length,
        null,
      );
      if (read === 0) break;
      length += read;
    }
    const final = fs.fstatSync(descriptor);
    if (
      length > maxBytes ||
      final.dev !== opened.dev ||
      final.ino !== opened.ino ||
      final.size !== length
    )
      throw new Error("invalid record file");
    return new TextDecoder("utf-8", { fatal: true }).decode(
      bytes.subarray(0, length),
    );
  } finally {
    fs.closeSync(descriptor);
  }
}

function readRecord(
  fp: string,
  expectedVaultId: string,
): MemoryRecordV1 | null {
  try {
    const raw = readBoundedFile(fp, MAX_MEMORY_RECORD_BYTES);
    const value: unknown = JSON.parse(rawAfterFrontmatter(raw));
    validateMemoryRecord(value);
    verifyMemoryRecordHash(value);
    if (path.basename(fp) !== `${value.id}.md`) return null;
    if (value.vaultId !== expectedVaultId) return null;
    return value;
  } catch {
    return null;
  }
}

// Canonical record stored as Markdown with YAML-ish frontmatter. For the core
// projection we store JSON in the body to keep the dependency-free core simple;
// a Markdown renderer wraps this at the UI/CLI layer.
export function recordBody(rec: MemoryRecordV1): string {
  return JSON.stringify(JSON.parse(canonicalStringify(rec)), null, 2);
}
/** Exact Markdown representation shared by every canonical memory writer. */
export function renderCanonicalRecordMarkdown(rec: MemoryRecordV1): string {
  const frontmatter = [
    `id: ${rec.id}`,
    `title: ${JSON.stringify(rec.title)}`,
    `type: ${rec.type}`,
    `sensitivity: ${rec.sensitivity}`,
    `status: ${rec.status}`,
    `version: ${rec.version}`,
  ].join("\n");
  return `---\n${frontmatter}\n---\n${recordBody(rec)}\n`;
}
export function parseRecordBody(blob: string): MemoryRecordV1 {
  const value: unknown = JSON.parse(rawAfterFrontmatter(blob));
  validateMemoryRecord(value);
  verifyMemoryRecordHash(value);
  return value;
}
function rawAfterFrontmatter(raw: string): string {
  const m = raw.match(/^---\n[\s\S]*?\n---\n([\s\S]*)$/);
  const body = m !== null && m[1] !== undefined ? m[1] : raw;
  return body.trim();
}

export function rebuildIndex(
  root: string,
  tombstones: { targetId: string; kind: string }[],
): ProjectionEntry[] {
  const dirs = vaultPaths(root);
  const tomb = new Set(
    tombstones.filter((t) => t.kind === "memory").map((t) => t.targetId),
  );
  const entries: ProjectionEntry[] = [];
  let manifest: unknown;
  try {
    manifest = JSON.parse(
      readBoundedFile(
        path.join(root, "manifest.json"),
        MAX_VAULT_MANIFEST_BYTES,
      ),
    );
    validateVaultManifest(manifest);
  } catch {
    writeProjectionFile(dirs.index, entries);
    return entries;
  }
  const expectedVaultId = manifest.vaultId;
  if (isUnlinkedDirectory(dirs.memories)) {
    for (const f of fs.readdirSync(dirs.memories).sort()) {
      if (!f.endsWith(".md")) continue;
      const rec = readRecord(path.join(dirs.memories, f), expectedVaultId);
      if (!rec || rec.status === "deleted") continue;
      if (tomb.has(rec.id)) continue; // tombstone wins over any residual file
      entries.push({
        id: rec.id,
        version: rec.version,
        title: rec.title,
        type: rec.type,
        scope: rec.scope.kind,
        status: rec.status,
        tokenKey: `${rec.title} ${rec.canonicalText}`.toLowerCase(),
      });
    }
  }
  writeProjectionFile(dirs.index, entries);
  return entries;
}

export interface MemoryDeletionCleanupResult {
  removedCanonical: boolean;
  indexPurged: boolean;
  cleanupPending: boolean;
}

function isSafeMemoryId(value: string): boolean {
  if (
    value.length === 0 ||
    value.length > 128 ||
    !/^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/.test(value)
  )
    return false;
  const lower = value.toLowerCase();
  if (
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
    /^(?:com|lpt)[1-9]$/.test(lower)
  )
    return false;
  return (
    !lower.startsWith("tmp") &&
    !lower.startsWith("temp") &&
    !lower.endsWith("tmp") &&
    !lower.endsWith("temp")
  );
}

function sameEntry(left: fs.Stats, right: fs.Stats): boolean {
  return (
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.size === right.size &&
    left.mtimeMs === right.mtimeMs
  );
}

function removeCanonicalRecord(
  canonicalPath: string,
  memoryId: string,
): { removed: boolean; pending: boolean } {
  let before: fs.Stats;
  try {
    before = fs.lstatSync(canonicalPath);
  } catch (error) {
    if (
      error !== null &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ENOENT"
    )
      return { removed: false, pending: false };
    return { removed: false, pending: true };
  }
  if (before.isSymbolicLink() || !before.isFile())
    return { removed: false, pending: true };

  try {
    const record = parseRecordBody(
      readBoundedFile(canonicalPath, MAX_MEMORY_RECORD_BYTES),
    );
    if (record.id !== memoryId) return { removed: false, pending: true };
    const final = fs.lstatSync(canonicalPath);
    if (final.isSymbolicLink() || !final.isFile() || !sameEntry(before, final))
      return { removed: false, pending: true };
    // unlink removes the exact directory entry and never follows a final
    // symbolic link. The identity checks above reject observed replacements.
    fs.unlinkSync(canonicalPath);
    return { removed: true, pending: false };
  } catch {
    return { removed: false, pending: true };
  }
}

/**
 * Post-tombstone physical cleanup. The caller must supply the complete durable
 * tombstone set; this function never creates logical deletion evidence itself.
 */
export async function deleteMemory(
  root: string,
  memoryId: string,
  tombstones: { targetId: string; kind: string }[],
): Promise<MemoryDeletionCleanupResult> {
  if (!isSafeMemoryId(memoryId)) throw new Error("invalid memory identifier");
  const dirs = vaultPaths(root);
  const canonical = removeCanonicalRecord(
    path.join(dirs.memories, `${memoryId}.md`),
    memoryId,
  );
  let indexPurged = false;
  try {
    const entries = rebuildIndex(root, tombstones);
    indexPurged = !entries.some((entry) => entry.id === memoryId);
  } catch {
    indexPurged = false;
  }
  return {
    removedCanonical: canonical.removed,
    indexPurged,
    cleanupPending: canonical.pending || !indexPurged,
  };
}
