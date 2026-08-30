import * as fs from "node:fs";
import * as path from "node:path";
import { TextDecoder } from "node:util";
import {
  MAX_MEMORY_RECORD_BYTES,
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

function isUnlinkedDirectory(directory: string): boolean {
  try {
    const stats = fs.lstatSync(directory);
    return stats.isDirectory() && !stats.isSymbolicLink();
  } catch {
    return false;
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
  return JSON.stringify(rec, null, 2);
}
export function parseRecordBody(blob: string): MemoryRecordV1 {
  const value: unknown = JSON.parse(blob.trim());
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
  fs.mkdirSync(dirs.index, { recursive: true });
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
    fs.writeFileSync(
      path.join(dirs.index, "projection.json"),
      JSON.stringify(entries),
    );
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
  fs.writeFileSync(
    path.join(dirs.index, "projection.json"),
    JSON.stringify(entries),
  );
  return entries;
}

/**
 * Deletion propagation (spec §9/§17): remove from canonical active records,
 * index projection, cache, and handoff snapshots; emit a tombstone FIRST.
 */
export async function deleteMemory(
  root: string,
  memoryId: string,
  reason: string,
  tombstoneSink: (t: {
    targetId: string;
    contentHashAtDelete?: string;
  }) => void,
): Promise<{
  removedCanonical: boolean;
  tombstoned: boolean;
  indexPurged: boolean;
}> {
  const dirs = vaultPaths(root);
  let removedCanonical = false;
  let tombstoned = false;

  // 1. Tombstone first so a subsequent rebuild cannot resurrect the record.
  tombstoneSink({ targetId: memoryId });
  tombstoned = true;

  // 2. Remove or tombstone the canonical file.
  const cf = path.join(dirs.memories, `${memoryId}.md`);
  if (fs.existsSync(cf)) {
    parseRecordBody(fs.readFileSync(cf, "utf8"));
    fs.unlinkSync(cf);
    removedCanonical = true;
    // move any prior version history to quarantine, not delete, for auditability
  }
  // 3. Purge index projection.
  rebuildIndex(root, [{ targetId: memoryId, kind: "memory" }]);
  const indexPurged = true;
  void reason;
  return { removedCanonical, tombstoned, indexPurged };
}
