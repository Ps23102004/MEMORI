import { assert, describe, it } from "@memori/testkit";
import { createHash } from "node:crypto";

import {
  ownerOperationalTransitionId,
  validateBackupAuditEvent,
} from "@memori/audit";
import {
  validateOwnerOperationalActivityDetailResult,
  validateOwnerOperationalActivityListResult,
} from "@memori/schema";
import {
  portableExportActivityId,
  portableImportActivityId,
} from "../apps/daemon/src/portable-transaction.ts";
import { backupArtifactActivityId } from "@memori/vault";

const H = (value: string) => createHash("sha256").update(value).digest("hex");
const AT = "2026-08-01T00:00:00.000Z";

function rejects(fn: () => unknown): void {
  let error: unknown;
  try {
    fn();
  } catch (caught) {
    error = caught;
  }
  assert.ok(error instanceof Error);
}

function coverage(eventCount: number) {
  return {
    historicalComplete: false,
    receipts: {
      scope: "full_bounded_log",
      capturedCount: 0,
      entryLimit: 10_000,
      byteLimit: 8_388_608,
    },
    auditEvents: {
      scope: "full_bounded_log",
      capturedCount: eventCount,
      entryLimit: 10_000,
      byteLimit: 8_388_608,
    },
    portableExport: { scope: "recent_recorded_attempts", limit: 32 },
    portableImport: {
      scope: "current_journal_plus_recent_checkpoint",
      recentLimit: 32,
      pendingLimit: 1,
    },
    backupArtifact: {
      scope: "current_artifacts",
      directory: "absent",
      artifactLimit: 32,
      aggregateByteLimit: 67_108_864,
    },
    isolatedRestore: { scope: "unavailable" },
    ownerMemoryMutation: { scope: "recent_durable_outcomes", limit: 32 },
    ownerAssistantMutation: { scope: "recent_durable_outcomes", limit: 32 },
  };
}

describe("operational event proof security", () => {
  it("binds private transition identity while allowing only observation time to differ", () => {
    const operationId = portableImportActivityId(`ptx_${"1".repeat(32)}`);
    const transitionId = ownerOperationalTransitionId({
      operationKind: "portable_import",
      operationId,
      state: "committed",
    });
    const row = {
      event: "owner_operational_transition",
      transitionId,
      operationKind: "portable_import",
      operationId,
      state: "committed",
      at: AT,
      transactionId: `ptx_${"1".repeat(32)}`,
      planHash: H("plan"),
    };
    validateBackupAuditEvent(row);
    validateBackupAuditEvent({ ...row, at: "2026-08-01T00:00:01.000Z" });
    for (const hostile of [
      { ...row, transitionId: H("wrong") },
      { ...row, operationId: `ptx_${"1".repeat(32)}` },
      { ...row, transactionId: `ptx_${"2".repeat(32)}` },
      { ...row, at: "2026-02-30T00:00:00.000Z" },
      { ...row, path: "/SECRET_TRANSITION_PATH" },
    ])
      rejects(() => validateBackupAuditEvent(hostile));
  });

  it("rejects accessor and prototype helper inputs and preserves exact owning hashes", () => {
    const exportInput = {
      filename: "proof.mem",
      locationHash: H("location"),
      outputHash: H("output"),
      planHash: H("plan"),
    };
    assert.eq(portableExportActivityId(exportInput).length, 64);
    assert.eq(
      backupArtifactActivityId({ filename: "proof.mbak", fileHash: H("file") })
        .length,
      64,
    );
    rejects(() =>
      portableExportActivityId(
        Object.assign(Object.create({ secret: true }), exportInput),
      ),
    );
    const accessor = Object.defineProperty(
      { filename: "proof.mbak" },
      "fileHash",
      { enumerable: true, get: () => H("file") },
    );
    rejects(() =>
      backupArtifactActivityId(
        accessor as { filename: string; fileHash: string },
      ),
    );
  });

  it("requires observedAt, exact relationships, and shared physical event coverage", () => {
    const operationId = H("artifact");
    const row = {
      kind: "operational_event",
      id: H("transition"),
      observedAt: AT,
      operationKind: "backup_artifact",
      operationId,
      state: "published",
      artifactId: operationId,
      fileHash: H("file"),
      sourceRevision: 0,
      byteLength: 1,
    };
    const page = {
      kind: "owner_activity_list",
      schema: "memori-owner-activity-list/2",
      vaultId: "vault_security",
      vaultRevision: "1",
      normalizedFilters: { kind: "operational_event" },
      coverage: coverage(1),
      activities: [row],
    };
    validateOwnerOperationalActivityListResult(page);
    validateOwnerOperationalActivityDetailResult({
      kind: "owner_activity_detail",
      schema: "memori-owner-activity-detail/2",
      vaultId: "vault_security",
      vaultRevision: "1",
      activity: row,
    });
    rejects(() =>
      validateOwnerOperationalActivityListResult({
        ...page,
        coverage: coverage(0),
      }),
    );
    rejects(() =>
      validateOwnerOperationalActivityListResult({
        ...page,
        activities: [{ ...row, observedAt: undefined, timestamp: AT }],
      }),
    );
    rejects(() =>
      validateOwnerOperationalActivityListResult({
        ...page,
        activities: [{ ...row, artifactId: H("other") }],
      }),
    );
  });
});
