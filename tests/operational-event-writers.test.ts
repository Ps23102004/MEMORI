import { assert, describe, it } from "@memori/testkit";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { eventLog, type OwnerOperationalTransitionV1 } from "@memori/audit";
import { Authority } from "@memori/daemon";

const OWNER = { role: "owner" } as const;

function fixture() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "memori-event-writers-"));
  const root = path.join(base, "vault");
  const transfer = path.join(base, "transfer");
  fs.mkdirSync(transfer);
  let second = 0;
  const authority = new Authority({
    root,
    createIfMissing: true,
    now: () => `2026-09-01T00:00:${String(second++).padStart(2, "0")}.000Z`,
  });
  authority.open();
  return {
    authority,
    root,
    transfer,
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  };
}

function transitions(rows: Array<Record<string, unknown>>) {
  return rows.filter(
    (row): row is OwnerOperationalTransitionV1 =>
      row.event === "owner_operational_transition",
  );
}

describe("operational event writers", () => {
  it("observes only successful portable export and local backup publication", async () => {
    const f = fixture();
    try {
      const plan = await f.authority.previewPortableExport(OWNER, {
        directory: f.transfer,
        filename: "observed.mem",
      });
      assert.eq(transitions(await eventLog(f.root).readAll()), []);

      const exported = await f.authority.commitPortableExport(OWNER, {
        directory: f.transfer,
        filename: "observed.mem",
        planHash: plan.planHash,
        sourceHash: plan.sourceHash,
        destinationHash: plan.destinationHash,
        secretReviewApproved: true,
      });
      const backup = await f.authority.createBackup(OWNER, "observed.mbak");
      const rows = transitions(await eventLog(f.root).readAll());

      assert.eq(rows.length, 2);
      assert.eq(rows[0], {
        event: "owner_operational_transition",
        transitionId: rows[0]!.transitionId,
        operationKind: "portable_export",
        operationId: rows[0]!.operationId,
        state: "published",
        at: rows[0]!.at,
        planHash: plan.planHash,
        outputHash: exported.outputHash,
      });
      assert.eq(rows[1], {
        event: "owner_operational_transition",
        transitionId: rows[1]!.transitionId,
        operationKind: "backup_artifact",
        operationId: rows[1]!.operationId,
        state: "published",
        at: rows[1]!.at,
        artifactId: rows[1]!.operationId,
        fileHash: backup.fileHash,
        sourceRevision: backup.sourceRevision,
        byteLength: backup.byteLength,
      });

      f.authority.backupStatus(OWNER, backup.filename);
      await f.authority.ownerOperationalActivityList({
        includeOperational: true,
      });
      assert.eq(transitions(await eventLog(f.root).readAll()).length, 2);
    } finally {
      f.cleanup();
    }
  });
});
