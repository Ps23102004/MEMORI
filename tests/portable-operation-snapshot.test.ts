import { assert, describe, it } from "@memori/testkit";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Authority } from "@memori/daemon";
import {
  preparePortableExport,
  preparePortableImport,
  commitPortableExportFile,
  commitPreparedPortableImport,
  readPortableOperationSnapshot,
  recordPortableExportAttempt,
} from "../apps/daemon/src/portable-transaction.ts";

function fixture() {
  const base = fs.mkdtempSync(
    path.join(os.tmpdir(), "memori-portable-snapshot-"),
  );
  const root = path.join(base, "vault");
  const transfer = path.join(base, "transfer");
  fs.mkdirSync(transfer);
  const authority = new Authority({
    root,
    vaultId: "vault_snapshot",
    createIfMissing: true,
    now: () => "2026-01-01T00:00:00.000Z",
  });
  authority.open();
  return {
    root,
    transfer,
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  };
}

describe("portable operation snapshot", () => {
  it("reports durable export admission as a frozen recorded attempt without path fields", () => {
    const f = fixture();
    try {
      const prepared = preparePortableExport({
        root: f.root,
        directory: f.transfer,
        filename: "snapshot.mem",
        preparedAt: "2026-01-01T00:00:00.000Z",
      });
      recordPortableExportAttempt(f.root, prepared);
      const before = fs.readFileSync(
        path.join(f.root, ".portable-export-outcomes.jsonl"),
      );
      const snapshot = readPortableOperationSnapshot(f.root);
      const after = fs.readFileSync(
        path.join(f.root, ".portable-export-outcomes.jsonl"),
      );
      assert.eq(after.toString("hex"), before.toString("hex"));
      assert.eq(snapshot.exports.length, 1);
      assert.eq(snapshot.exports[0]?.state, "recorded_attempt");
      assert.ok(Object.isFrozen(snapshot));
      assert.ok(Object.isFrozen(snapshot.exports));
      assert.ok(!JSON.stringify(snapshot).includes(f.transfer));
      assert.ok(!JSON.stringify(snapshot).includes("filenameHash"));
    } finally {
      f.cleanup();
    }
  });

  it("returns fresh immutable empty import evidence with explicit bounded coverage", () => {
    const f = fixture();
    try {
      const first = readPortableOperationSnapshot(f.root);
      const second = readPortableOperationSnapshot(f.root);
      assert.eq(first.imports, []);
      assert.eq(first.coverage, {
        exports: "recent_recorded_attempts",
        exportLimit: 32,
        imports: "current_journal_plus_recent_checkpoint",
        importRecentLimit: 32,
        importPendingLimit: 1,
      });
      assert.ok(first !== second);
      assert.ok(Object.isFrozen(first.coverage));
    } finally {
      f.cleanup();
    }
  });

  it("projects a proven current import commit by transaction identity", () => {
    const f = fixture();
    try {
      const exported = preparePortableExport({
        root: f.root,
        directory: f.transfer,
        filename: "incoming.mem",
        preparedAt: "2026-01-01T00:00:00.000Z",
      });
      commitPortableExportFile(exported);
      const imported = preparePortableImport({
        root: f.root,
        directory: f.transfer,
        filename: "incoming.mem",
        preparedAt: "2026-01-01T00:00:01.000Z",
      });
      const result = commitPreparedPortableImport({
        root: f.root,
        prepared: imported,
        admittedAt: "2026-01-01T00:00:02.000Z",
      });
      const row = readPortableOperationSnapshot(f.root).imports[0];
      assert.eq(row?.kind, "portable_import");
      assert.eq(row?.transactionId, result.transactionId);
      assert.eq(row?.state, "committed");
      assert.ok(row !== undefined && "committedAt" in row);
    } finally {
      f.cleanup();
    }
  });

  it("retains only the bounded durable export-attempt suffix in append order", () => {
    const f = fixture();
    try {
      for (let index = 0; index < 33; index++) {
        const prepared = preparePortableExport({
          root: f.root,
          directory: f.transfer,
          filename: `attempt-${index}.mem`,
          preparedAt: `2026-01-01T00:00:${String(index).padStart(2, "0")}.000Z`,
        });
        recordPortableExportAttempt(f.root, prepared);
      }
      const snapshot = readPortableOperationSnapshot(f.root);
      assert.eq(snapshot.exports.length, 32);
      assert.eq(
        snapshot.exports.every((entry) => entry.state === "recorded_attempt"),
        true,
      );
      assert.ok(snapshot.exports[0]!.preparedAt.endsWith("01.000Z"));
      assert.ok(snapshot.exports[31]!.preparedAt.endsWith("32.000Z"));
    } finally {
      f.cleanup();
    }
  });
});
