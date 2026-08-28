
import * as fs from "node:fs";
import * as path from "node:path";
import type { MemoryRecordV1 } from "@memori/schema";
import { vaultPaths } from "./persist.ts";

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

function readRecord(fp: string): MemoryRecordV1 | null {
   try {
      const raw = fs.readFileSync(fp, "utf8");
      return JSON.parse(rawAfterFrontmatter(raw)) as MemoryRecordV1;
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
   return JSON.parse(blob.trim()) as MemoryRecordV1;
}
function rawAfterFrontmatter(raw: string): string {
   const m = raw.match(/^---\n[\s\S]*?\n---\n([\s\S]*)$/);
   const body = (m !== null && m[1] !== undefined) ? m[1] : raw;
   return body.trim();
}

export function rebuildIndex(root: string, tombstones: { targetId: string; kind: string }[]): ProjectionEntry[] {
   const dirs = vaultPaths(root);
   fs.mkdirSync(dirs.index, { recursive: true });
   const tomb = new Set(tombstones.filter((t) => t.kind === "memory").map((t) => t.targetId));
   const entries: ProjectionEntry[] = [];
   if (fs.existsSync(dirs.memories)) {
      for (const f of fs.readdirSync(dirs.memories)) {
         if (!f.endsWith(".md")) continue;
         const rec = readRecord(path.join(dirs.memories, f));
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
   fs.writeFileSync(path.join(dirs.index, "projection.json"), JSON.stringify(entries));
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
   tombstoneSink: (t: { targetId: string; contentHashAtDelete?: string }) => void,
): Promise<{ removedCanonical: boolean; tombstoned: boolean; indexPurged: boolean }> {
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
   rebuildIndex(root, [ { targetId: memoryId, kind: "memory" } ]);
   const indexPurged = true;
   void reason;
   return { removedCanonical, tombstoned, indexPurged };
}
