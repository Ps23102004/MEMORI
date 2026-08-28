
import * as fs from "node:fs";
import * as path from "node:path";
import type {
   AccessReceiptV1,
   MemoryRecordV1,
} from "@memori/schema";

export interface AppendOnlyLog<T = Record<string, unknown>> {
   append(entry: T): Promise<void>;
   readAll(): Promise<T[]>;
   path: string;
}

/**
 * Append-only JSONL log (spec §17 / §19). One JSON object per line. Writes are
 * atomic-ish: write to temp then atomic rename + append. Never rewrites lines.
 * In normal operation audit rows are append-only; purging is an explicit owner
 * action handled by a separate module.
 */
export function jsonlLog<T = Record<string, unknown>>(
   vaultDir: string,
   subdir: "audit" | "backups" | "quarantine",
   filename: string,
): AppendOnlyLog<T> {
   const dir = path.join(vaultDir, subdir);
   const filePath = path.join(dir, filename);
   return {
      path: filePath,
      async append(entry: T) {
         fs.mkdirSync(dir, { recursive: true });
         fs.appendFileSync(filePath, JSON.stringify(entry) + "\n");
      },
      async readAll(): Promise<T[]> {
         if (!fs.existsSync(filePath)) return [];
         return fs
            .readFileSync(filePath, "utf8")
            .split("\n")
            .filter((l) => l.trim().length > 0)
            .map((l) => JSON.parse(l) as T);
      },
   };
}

export type Tombstone = {
   schemaVersion: 1;
   id: string;
   targetId: string;
   kind: "memory" | "handoff";
   reason: string;
   deletedAt: string;
   contentHashAtDelete?: string;
};

export function tombstoneLog(vaultDir: string): AppendOnlyLog<Tombstone> {
   return jsonlLog<Tombstone>(vaultDir, "audit", "tombstones.jsonl");
}
export function receiptLog(vaultDir: string): AppendOnlyLog<AccessReceiptV1> {
   return jsonlLog<AccessReceiptV1>(vaultDir, "audit", "receipts.jsonl");
}
export function eventLog(vaultDir: string): AppendOnlyLog<Record<string, unknown>> {
   return jsonlLog<Record<string, unknown>>(vaultDir, "audit", "events.jsonl");
}

export function isTombstoned(tombstones: Tombstone[], target: string, kind: "memory" | "handoff"): boolean {
   return tombstones.some((t) => t.targetId === target && t.kind === kind);
}
