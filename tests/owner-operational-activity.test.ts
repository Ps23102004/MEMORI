import { assert, describe, it } from "@memori/testkit";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { eventLog, receiptLog } from "@memori/audit";
import { Authority } from "@memori/daemon";
import {
  validateOwnerOperationalActivityListResult,
  type AccessReceiptV1,
} from "@memori/schema";
import {
  preparePortableExport,
  recordPortableExportAttempt,
} from "../apps/daemon/src/portable-transaction.ts";

function receipt(id: string, second: number): AccessReceiptV1 {
  return {
    schemaVersion: 1,
    id,
    timestamp: `2026-01-01T00:${String(Math.floor(second / 60)).padStart(2, "0")}:${String(second % 60).padStart(2, "0")}.000Z`,
    assistantId: "assistant_activity",
    operation: "preview",
    declaredPurpose: "owner review",
    policyId: "policy_activity",
    policyVersion: 1,
    vaultRevision: "1",
    returnedMemoryIds: [],
    returnedVersions: [],
    redactedMemoryIds: [],
    omittedReasonCounts: {},
    payloadHash: "a".repeat(64),
    estimatedTokens: 0,
    durationMs: 1,
  };
}

function fixture() {
  const base = fs.mkdtempSync(
    path.join(os.tmpdir(), "memori-operational-activity-"),
  );
  const root = path.join(base, "vault");
  const transfer = path.join(base, "transfer");
  fs.mkdirSync(transfer);
  const authority = new Authority({ root, createIfMissing: true });
  authority.open();
  return {
    authority,
    root,
    transfer,
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  };
}

describe("owner operational activity", () => {
  it("requires an explicit v2 selector for mutation filters", async () => {
    const f = fixture();
    try {
      await assert.rejects(async () => {
        await f.authority.ownerOperationalActivityList({
          mutationOperation: "create",
        });
      }, "mutationOperation alone must not select v2");
      await assert.rejects(async () => {
        await f.authority.ownerOperationalActivityList({
          includeOperational: false,
          mutationOperation: "create",
        });
      }, "false selector must reject mutationOperation");
    } finally {
      f.cleanup();
    }
  });

  it("uses exact frozen coverage and accepted owning snapshots", async () => {
    const f = fixture();
    try {
      const prepared = preparePortableExport({
        root: f.root,
        directory: f.transfer,
        filename: "activity.mem",
        preparedAt: "2026-01-01T01:00:00.000Z",
      });
      recordPortableExportAttempt(f.root, prepared);
      await f.authority.createBackup({ role: "owner" }, "activity.mbak");
      const result = await f.authority.ownerOperationalActivityList({
        includeOperational: true,
      });
      validateOwnerOperationalActivityListResult(result);
      assert.eq(result.coverage.isolatedRestore, { scope: "unavailable" });
      assert.eq(result.coverage.portableExport, {
        scope: "recent_recorded_attempts",
        limit: 32,
      });
      const coverage = result.coverage as unknown as {
        backupArtifact: { directory: string };
        receipts: object;
      };
      assert.eq(coverage.backupArtifact.directory, "present");
      assert.ok(Object.isFrozen(result.coverage));
      assert.ok(Object.isFrozen(coverage.receipts));
      const portable = result.activities.find(
        (row) => row.kind === "portable_export",
      );
      assert.ok(portable !== undefined);
      assert.ok(!Object.hasOwn(portable!, "compositeId"));
      assert.ok(!Object.hasOwn(portable!, "status"));
      assert.ok(Object.hasOwn(portable!, "outputHash"));
      const backup = result.activities.find(
        (row) => row.kind === "backup_artifact",
      );
      assert.ok(backup !== undefined && Object.hasOwn(backup, "filenameHash"));
    } finally {
      f.cleanup();
    }
  });

  it("composes more than 100 receipts plus events without truncation", async () => {
    const f = fixture();
    try {
      for (let index = 0; index < 105; index++)
        await receiptLog(f.root).append(receipt(`receipt_${index}`, index));
      await eventLog(f.root).append({
        event: "index_rebuild",
        at: "2026-01-01T02:00:00.000Z",
        entries: 105,
      });
      const ids: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await f.authority.ownerOperationalActivityList({
          includeOperational: true,
          limit: 100,
          ...(cursor === undefined ? {} : { cursor }),
        });
        ids.push(...page.activities.map((row) => row.id));
        cursor = page.nextCursor;
      } while (cursor !== undefined);
      assert.eq(ids.length, 106);
      assert.ok(ids.includes("receipt_0"));
      assert.ok(ids.includes("receipt_104"));
    } finally {
      f.cleanup();
    }
  });
});
