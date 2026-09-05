import { assert, describe, it } from "@memori/testkit";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { eventLog, type OwnerOperationalTransitionV1 } from "@memori/audit";
import { Authority } from "@memori/daemon";

const OWNER = { role: "owner" } as const;

function fixture() {
  const base = fs.mkdtempSync(
    path.join(os.tmpdir(), "memori-writer-security-"),
  );
  const root = path.join(base, "vault");
  const transfer = path.join(base, "transfer");
  fs.mkdirSync(transfer);
  let tick = 0;
  const authority = new Authority({
    root,
    vaultId: "vault_writer_security",
    createIfMissing: true,
    now: () => `2026-09-02T00:00:${String(tick++).padStart(2, "0")}.000Z`,
  });
  authority.open();
  return { base, root, transfer, authority };
}

function transitions(rows: Array<Record<string, unknown>>) {
  return rows.filter(
    (row): row is OwnerOperationalTransitionV1 =>
      row.event === "owner_operational_transition",
  );
}

describe("operational event writer security", () => {
  it("observes a real portable import commit but never its previews or status reads", async () => {
    const f = fixture();
    try {
      const exportedPlan = await f.authority.previewPortableExport(OWNER, {
        directory: f.transfer,
        filename: "roundtrip.mem",
      });
      assert.eq(transitions(await eventLog(f.root).readAll()), []);
      await f.authority.commitPortableExport(OWNER, {
        directory: f.transfer,
        filename: "roundtrip.mem",
        planHash: exportedPlan.planHash,
        sourceHash: exportedPlan.sourceHash,
        destinationHash: exportedPlan.destinationHash,
        secretReviewApproved: true,
      });
      const beforePreview = transitions(
        await eventLog(f.root).readAll(),
      ).length;
      const importedPlan = await f.authority.previewPortableImport(OWNER, {
        directory: f.transfer,
        filename: "roundtrip.mem",
      });
      f.authority.portableImportStatus(OWNER, importedPlan.planHash);
      assert.eq(
        transitions(await eventLog(f.root).readAll()).length,
        beforePreview,
      );
      const result = await f.authority.commitPortableImport(OWNER, {
        directory: f.transfer,
        filename: "roundtrip.mem",
        planHash: importedPlan.planHash,
        sourceHash: importedPlan.sourceHash,
        destinationHash: importedPlan.destinationHash,
        secretReviewApproved: true,
      });
      const imports = transitions(await eventLog(f.root).readAll()).filter(
        (row) => row.operationKind === "portable_import",
      );
      assert.eq(imports.length, 1);
      assert.eq(imports[0]?.transactionId, result.transactionId);
      assert.eq(imports[0]?.planHash, importedPlan.planHash);
      assert.eq(
        imports[0]?.state,
        result.cleanupPending ? "cleanup_pending" : "committed",
      );
      const serialized = JSON.stringify(imports[0]);
      assert.ok(!serialized.includes(f.base));
      assert.ok(!serialized.includes("roundtrip.mem"));
      assert.ok(!serialized.includes("secretReviewApproved"));
    } finally {
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });
});
