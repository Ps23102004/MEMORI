import { assert, describe, it } from "@memori/testkit";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";

import { LoopbackDaemonClient, MemoriClientError } from "@memori/api-client";
import { openBrowserOwnerSession } from "@memori/api-client/browser-owner";
import { eventLog, ownerOperationalTransitionId } from "@memori/audit";
import { Authority, AuthorityError } from "@memori/daemon";
import { portableImportOperationIdentity } from "@memori/schema";

const A = "a".repeat(64);
const B = "b".repeat(64);
const C = "c".repeat(64);
const TX = `ptx_${"d".repeat(32)}`;
const IMPORT_ID = portableImportOperationIdentity(TX);
const AT = "2026-01-02T03:04:05.678Z";

function id(
  operationKind:
    | "portable_export"
    | "portable_import"
    | "backup_artifact"
    | "isolated_restore",
  operationId: string,
  state: "published" | "committed" | "cleanup_pending" | "complete",
) {
  return ownerOperationalTransitionId({ operationKind, operationId, state });
}

const rows = [
  {
    event: "owner_operational_transition",
    transitionId: id("portable_export", A, "published"),
    operationKind: "portable_export",
    operationId: A,
    state: "published",
    at: AT,
    planHash: B,
    outputHash: C,
  },
  {
    event: "owner_operational_transition",
    transitionId: id("portable_import", IMPORT_ID, "committed"),
    operationKind: "portable_import",
    operationId: IMPORT_ID,
    state: "committed",
    at: AT,
    transactionId: TX,
    planHash: B,
  },
  {
    event: "owner_operational_transition",
    transitionId: id("backup_artifact", A, "published"),
    operationKind: "backup_artifact",
    operationId: A,
    state: "published",
    at: AT,
    artifactId: A,
    fileHash: B,
    sourceRevision: 0,
    byteLength: 1,
  },
  {
    event: "owner_operational_transition",
    transitionId: id("isolated_restore", A, "complete"),
    operationKind: "isolated_restore",
    operationId: A,
    state: "complete",
    at: AT,
    planHash: A,
    restorePlanHash: B,
    fileHash: C,
    sourceRevision: 0,
  },
] as const;

function fixture() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "memori-event-reader-"));
  const root = path.join(base, "vault");
  const authority = new Authority({ root, createIfMissing: true });
  authority.open();
  const log = eventLog(root).path;
  return {
    base,
    root,
    log,
    authority,
    append(row: unknown) {
      fs.appendFileSync(log, `${JSON.stringify(row)}\n`);
    },
  };
}

async function authorityCode(
  action: () => Promise<unknown>,
  code: AuthorityError["code"],
) {
  try {
    await action();
    assert.ok(false, `expected ${code}`);
  } catch (error) {
    if (!(error instanceof AuthorityError)) throw error;
    assert.eq(error.code, code);
  }
}

describe("operational event reader security", () => {
  it("projects all private branches, keeps v1 closed, and validates suffixes without writes", async () => {
    const f = fixture();
    try {
      for (const row of rows) f.append(row);
      const before = fs.readFileSync(f.log);
      const list = await f.authority.ownerOperationalActivityList({
        kind: "operational_event",
      });
      assert.eq(
        list.activities.map((row) =>
          row.kind === "operational_event" ? row.operationKind : "unexpected",
        ),
        [
          "portable_export",
          "portable_import",
          "backup_artifact",
          "isolated_restore",
        ],
      );
      for (const row of list.activities) {
        const detail = await f.authority.ownerOperationalActivityDetail(
          "operational_event",
          row.id,
        );
        assert.eq(detail.activity, row);
      }
      assert.eq((await f.authority.ownerActivityList()).activities, []);
      f.append({ ...rows[0], destination: "/private/canary" });
      await authorityCode(
        () => f.authority.ownerActivityList(),
        "audit_unavailable",
      );
      await authorityCode(
        () => f.authority.ownerActivityDetail("audit_event", A),
        "audit_unavailable",
      );
      assert.eq(fs.readFileSync(f.log).subarray(0, before.length), before);
    } finally {
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });

  it("binds duplicate physical rows into cursors and rejects tamper or conflicting suffixes", async () => {
    const f = fixture();
    try {
      f.append(rows[0]);
      f.append(rows[1]);
      const first = await f.authority.ownerOperationalActivityList({
        kind: "operational_event",
        limit: 1,
      });
      assert.ok(first.nextCursor !== undefined);
      f.append({ ...rows[0], at: "2026-01-03T03:04:05.678Z" });
      const continued = await f.authority.ownerOperationalActivityList({
        kind: "operational_event",
        limit: 1,
        cursor: first.nextCursor,
      });
      assert.eq(continued.coverage.auditEvents.capturedCount, 2);
      await authorityCode(
        () =>
          f.authority.ownerOperationalActivityList({
            kind: "operational_event",
            limit: 1,
            cursor: `${first.nextCursor}x`,
          }),
        "invalid_cursor",
      );
      f.append({ ...rows[0], outputHash: B });
      await authorityCode(
        () =>
          f.authority.ownerOperationalActivityList({
            kind: "operational_event",
            limit: 1,
            cursor: first.nextCursor,
          }),
        "invalid_cursor",
      );
      await authorityCode(
        () => f.authority.ownerActivityList(),
        "audit_unavailable",
      );
    } finally {
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });

  it("projects legacy private metadata away while binding its raw bytes into the cursor", async () => {
    const f = fixture();
    try {
      f.append({
        event: "index_rebuild",
        at: AT,
        entries: 1,
        privateMarker: "ALPHA",
      });
      f.append({
        event: "index_rebuild",
        at: "2026-01-02T03:04:06.678Z",
        entries: 2,
      });
      const first = await f.authority.ownerActivityList({ limit: 1 });
      assert.ok(first.nextCursor !== undefined);
      assert.ok(!JSON.stringify(first).includes("ALPHA"));
      const raw = fs.readFileSync(f.log, "utf8");
      fs.writeFileSync(f.log, raw.replace("ALPHA", "BRAVO"));
      await authorityCode(
        () =>
          f.authority.ownerActivityList({
            limit: 1,
            cursor: first.nextCursor,
          }),
        "invalid_cursor",
      );
    } finally {
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });

  it("makes both clients reject incoherent responses once without echoing hostile data", async () => {
    let requests = 0;
    const canary = "PRIVATE_READER_CANARY";
    const bad = {
      kind: "operational_event",
      id: rows[1].transitionId,
      observedAt: AT,
      operationKind: "portable_import",
      operationId: A,
      state: "committed",
      transactionId: TX,
      planHash: B,
      canary,
    };
    const coverage = {
      historicalComplete: false,
      receipts: {
        scope: "full_bounded_log",
        capturedCount: 0,
        entryLimit: 10000,
        byteLimit: 8388608,
      },
      auditEvents: {
        scope: "full_bounded_log",
        capturedCount: 1,
        entryLimit: 10000,
        byteLimit: 8388608,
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
        aggregateByteLimit: 67108864,
      },
      isolatedRestore: { scope: "unavailable" },
      ownerMemoryMutation: { scope: "recent_durable_outcomes", limit: 32 },
      ownerAssistantMutation: { scope: "recent_durable_outcomes", limit: 32 },
    };
    const server = http.createServer((request, response) => {
      requests += 1;
      const body =
        request.url === "/status"
          ? {
              vault: { id: "vault_reader", indexRevision: 1, available: true },
              counts: {
                records: 0,
                policies: 0,
                handoffs: 0,
                tombstones: 0,
                proposals: 0,
                receipts: 0,
              },
              provider: { id: "none", ok: true },
              loopback: true,
            }
          : {
              kind: "owner_activity_list",
              schema: "memori-owner-activity-list/2",
              vaultId: "vault_reader",
              vaultRevision: "1",
              normalizedFilters: { kind: "operational_event" },
              coverage,
              activities: [bad],
            };
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(body));
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    try {
      const address = server.address();
      if (address === null || typeof address === "string")
        throw new Error("listen");
      const baseUrl = `http://127.0.0.1:${address.port}`;
      const node = new LoopbackDaemonClient({
        baseUrl,
        testOnlyToken: "t".repeat(32),
      });
      let nodeError: unknown;
      try {
        await node.ownerActivityList!({ kind: "operational_event" });
      } catch (error) {
        nodeError = error;
      }
      assert.ok(nodeError instanceof MemoriClientError);
      if (nodeError instanceof MemoriClientError)
        assert.ok(!nodeError.message.includes(canary));
      const opened = await openBrowserOwnerSession(baseUrl, "t".repeat(32), {
        pageOrigin: "http://127.0.0.1:4173",
        serviceWorkerControlled: false,
      });
      assert.eq(opened.ok, true);
      if (!opened.ok) return;
      const before = requests;
      const result = await opened.value.session.activityList({
        kind: "operational_event",
      });
      assert.eq(result.ok, false);
      assert.eq(requests, before + 1);
      if (!result.ok) assert.ok(!result.error.message.includes(canary));
      opened.value.session.close();
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) =>
          error === undefined ? resolve() : reject(error),
        ),
      );
    }
  });

  it("enforces the owning source-revision ceiling in both clients", async () => {
    const maximum = 2_147_483_647;
    const cases = [
      {
        kind: "operational_event",
        row: {
          kind: "operational_event",
          id: id("backup_artifact", A, "published"),
          observedAt: AT,
          operationKind: "backup_artifact",
          operationId: A,
          state: "published",
          artifactId: A,
          fileHash: B,
          sourceRevision: maximum,
          byteLength: 1,
        },
      },
      {
        kind: "operational_event",
        row: {
          kind: "operational_event",
          id: id("isolated_restore", A, "complete"),
          observedAt: AT,
          operationKind: "isolated_restore",
          operationId: A,
          state: "complete",
          planHash: A,
          restorePlanHash: B,
          fileHash: C,
          sourceRevision: maximum,
        },
      },
      {
        kind: "backup_artifact",
        row: {
          kind: "backup_artifact",
          id: A,
          filenameHash: B,
          fileHash: C,
          vaultId: "vault_reader",
          sourceRevision: maximum,
          byteLength: 1,
        },
      },
      {
        kind: "isolated_restore",
        row: {
          kind: "isolated_restore",
          id: A,
          planHash: A,
          restorePlanHash: B,
          fileHash: C,
          sourceRevision: maximum,
          recordCount: 0,
          policyCount: 0,
          tombstoneCount: 0,
          status: "complete",
        },
      },
    ] as const;
    for (const fixtureCase of cases) {
      for (const invalid of [false, true]) {
        const canary = "SOURCE_REVISION_CANARY";
        const row = {
          ...fixtureCase.row,
          sourceRevision: invalid ? maximum + 1 : maximum,
        };
        let listRequests = 0;
        const event = fixtureCase.kind === "operational_event";
        const caseCoverage = {
          historicalComplete: false,
          receipts: {
            scope: "full_bounded_log",
            capturedCount: 0,
            entryLimit: 10_000,
            byteLimit: 8_388_608,
          },
          auditEvents: {
            scope: "full_bounded_log",
            capturedCount: event ? 1 : 0,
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
            directory: "present",
            artifactLimit: 32,
            aggregateByteLimit: 67_108_864,
          },
          isolatedRestore: {
            scope: "current_prepared_registry",
            registry: "present",
            planLimit: 32,
            statuses: "current_configured_destination_proof",
          },
          ownerMemoryMutation: {
            scope: "recent_durable_outcomes",
            limit: 32,
          },
          ownerAssistantMutation: {
            scope: "recent_durable_outcomes",
            limit: 32,
          },
        };
        const server = http.createServer((request, response) => {
          if (request.url !== "/status") listRequests += 1;
          const body =
            request.url === "/status"
              ? {
                  vault: {
                    id: "vault_reader",
                    indexRevision: 1,
                    available: true,
                  },
                  counts: {
                    records: 0,
                    policies: 0,
                    handoffs: 0,
                    tombstones: 0,
                    proposals: 0,
                    receipts: 0,
                  },
                  provider: { id: "none", ok: true },
                  loopback: true,
                }
              : {
                  kind: "owner_activity_list",
                  schema: "memori-owner-activity-list/2",
                  vaultId: "vault_reader",
                  vaultRevision: "1",
                  normalizedFilters: { kind: fixtureCase.kind },
                  coverage: caseCoverage,
                  activities: [row],
                };
          response.setHeader("content-type", "application/json");
          response.end(JSON.stringify(body));
        });
        await new Promise<void>((resolve) =>
          server.listen(0, "127.0.0.1", resolve),
        );
        try {
          const address = server.address();
          if (address === null || typeof address === "string")
            throw new Error("listen");
          const baseUrl = `http://127.0.0.1:${address.port}`;
          const node = new LoopbackDaemonClient({
            baseUrl,
            testOnlyToken: "t".repeat(32),
          });
          let nodeError: unknown;
          try {
            await node.ownerActivityList!({ kind: fixtureCase.kind });
          } catch (error) {
            nodeError = error;
          }
          assert.eq(nodeError === undefined, !invalid);
          if (nodeError instanceof MemoriClientError)
            assert.ok(!nodeError.message.includes(canary));
          const opened = await openBrowserOwnerSession(
            baseUrl,
            "t".repeat(32),
            {
              pageOrigin: "http://127.0.0.1:4173",
              serviceWorkerControlled: false,
            },
          );
          assert.eq(opened.ok, true);
          if (!opened.ok) continue;
          const result = await opened.value.session.activityList({
            kind: fixtureCase.kind,
          });
          assert.eq(result.ok, !invalid);
          if (!result.ok) assert.ok(!result.error.message.includes(canary));
          opened.value.session.close();
          assert.eq(listRequests, 2);
        } finally {
          await new Promise<void>((resolve, reject) =>
            server.close((error) =>
              error === undefined ? resolve() : reject(error),
            ),
          );
        }
      }
    }
  });
});
