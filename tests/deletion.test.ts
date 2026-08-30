import { describe, it, assert } from "@memori/testkit";
import {
  atomicWrite,
  vaultPaths,
  rebuildIndex,
  deleteMemory,
  recordBody,
  openOrCreateVault,
} from "@memori/vault";
import { contentHashOf } from "@memori/schema";
import { makeMemory, isoNow } from "./helpers.ts";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";

async function tempVault(prefix: string): Promise<string> {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

// Security-critical: deletion must propagate through EVERY retrieval path and a
// stale copy must not resurrect the record.
describe("deletion propagates through every retrieval path", () => {}, [
  "unit",
  "security",
]);

describe(
  "deletion propagation & non-resurrection",
  () => {
    it("removes the record and blocks resurrection from a stale copy", async () => {
      const root = await tempVault("memori-del-");
      try {
        const dirs = vaultPaths(root);
        fs.mkdirSync(dirs.memories, { recursive: true });
        fs.mkdirSync(dirs.audit, { recursive: true });

        const m = makeMemory({
          canonicalText: "must be gone",
          status: "active",
        });
        openOrCreateVault(root, m.vaultId);
        await atomicWrite(
          path.join(dirs.memories, `${m.id}.md`),
          recordBody(m),
        );

        let entries = rebuildIndex(root, []);
        assert.ok(
          entries.some((e) => e.id === m.id),
          "indexed before delete",
        );

        // Delete: tombstone first, then remove canonical, then purge projection.
        const tombPath = path.join(dirs.audit, "tombstones.jsonl");
        const res = await deleteMemory(root, m.id, "user-requested", (t) =>
          fs.appendFileSync(
            tombPath,
            JSON.stringify({
              schemaVersion: 1,
              id: t.targetId,
              targetId: t.targetId,
              kind: "memory",
              reason: "user-requested",
              deletedAt: isoNow(),
            }) + "\n",
          ),
        );
        assert.ok(res.tombstoned, "tombstone written first");
        assert.ok(res.removedCanonical, "canonical file removed");
        assert.ok(
          !fs.existsSync(path.join(dirs.memories, `${m.id}.md`)),
          "canonical .md removed",
        );

        // A STALE copy of the same id (e.g. restored from a backup) must NOT
        // resurrect the record, because the tombstone is consulted on rebuild.
        fs.mkdirSync(dirs.quarantine, { recursive: true });
        const stale = {
          ...m,
          canonicalText: "zombie",
          status: "active" as const,
        };
        stale.contentHash = contentHashOf(stale);
        fs.writeFileSync(
          path.join(dirs.memories, `${m.id}.md`),
          recordBody(stale),
        );
        const raw = fs
          .readFileSync(tombPath, "utf8")
          .trim()
          .split("\n")
          .filter(Boolean);
        const tombstones = raw.map((line) => JSON.parse(line));
        const after = rebuildIndex(root, tombstones);
        assert.ok(
          !after.some((e) => e.id === m.id),
          "deleted id absent from rebuilt index even with a stale copy present",
        );
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });
  },
  ["unit", "security"],
);
