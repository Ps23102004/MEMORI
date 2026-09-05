import { assert, describe, it } from "@memori/testkit";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";

import {
  Authority,
  createDaemonServer,
  generateToken,
  writeTokenFile,
  type DaemonServer,
} from "@memori/daemon";
import { eventLog, receiptLog } from "@memori/audit";
import { LoopbackDaemonClient, MemoriClientError } from "@memori/api-client";
import { openBrowserOwnerSession } from "@memori/api-client/browser-owner";
import {
  validateOwnerActivityDetailResult,
  validateOwnerActivityListResult,
  type AccessReceiptV1,
} from "@memori/schema";

const ORIGIN = "http://127.0.0.1:4173";

function receipt(id: string, timestamp: string): AccessReceiptV1 {
  return {
    schemaVersion: 1,
    id,
    timestamp,
    assistantId: "assistant_activity",
    operation: "preview",
    declaredPurpose: "security_review",
    projectId: "project_activity",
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

function request(
  daemon: DaemonServer,
  method: string,
  pathname: string,
  headers: http.OutgoingHttpHeaders = {},
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      new URL(pathname, daemon.url),
      { method, headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });
}

async function fixture(): Promise<{
  base: string;
  root: string;
  authority: Authority;
  ownerToken: string;
  assistantToken: string;
  daemon: DaemonServer;
  cleanup(): Promise<void>;
}> {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "memori-activity-sec-"));
  const root = path.join(base, "vault");
  const authority = new Authority({ root, createIfMissing: true });
  authority.open();
  const ownerToken = generateToken();
  writeTokenFile(root, "owner", ownerToken);
  const assistant = await authority.createPolicy({
    assistantId: "assistant_activity",
    displayName: "Activity security assistant",
    sensitivityCeiling: "private",
    allowedPurposes: ["security_review"],
  });
  await receiptLog(root).append(
    receipt("receipt_first", "2026-01-01T00:00:00.000Z"),
  );
  await receiptLog(root).append(
    receipt("receipt_second", "2026-01-02T00:00:00.000Z"),
  );
  const daemon = await createDaemonServer(authority, {
    host: "127.0.0.1",
    port: 0,
    allowedOrigins: [ORIGIN],
  });
  return {
    base,
    root,
    authority,
    ownerToken,
    assistantToken: assistant.token,
    daemon,
    cleanup: async () => {
      await daemon.stop();
      fs.rmSync(base, { recursive: true, force: true });
    },
  };
}

function errorCode(body: string): string {
  return (JSON.parse(body) as { error: { code: string } }).error.code;
}

function canonicalList(activity: Record<string, unknown>) {
  return {
    kind: "owner_activity_list",
    schema: "memori-owner-activity-list/1",
    vaultId: "vault_activity",
    vaultRevision: "1",
    normalizedFilters: { limit: 50 },
    activities: [activity],
  };
}

function eventActivity(): Record<string, unknown> {
  return {
    kind: "audit_event",
    id: "b".repeat(64),
    timestamp: "2026-01-01T00:00:00.000Z",
    eventType: "index_rebuild",
    actor: "owner",
    counts: { entries: 1 },
    booleans: { complete: true },
  };
}

function receiptActivity(): Record<string, unknown> {
  return {
    kind: "receipt",
    id: "receipt_detail",
    timestamp: "2026-01-01T00:00:00.000Z",
    assistantId: "assistant_activity",
    operation: "preview",
    declaredPurpose: "security_review",
    projectId: "project_activity",
    policyId: "policy_activity",
    policyVersion: 1,
    vaultRevision: "1",
    returnedCount: 1,
    redactedCount: 1,
    omittedCount: 1,
    payloadHash: "a".repeat(64),
    estimatedTokens: 1,
    durationMs: 1,
  };
}

describe("owner activity security boundary", () => {
  it("enforces owner authentication, exact method/query, Host/Origin, and inert reads", async () => {
    const f = await fixture();
    try {
      const beforeReceipts = receiptLog(f.root).count();
      const beforeEvents = eventLog(f.root).count();
      const owner = await request(f.daemon, "GET", "/v1/owner/activity", {
        authorization: `Bearer ${f.ownerToken}`,
        origin: ORIGIN,
      });
      assert.eq(owner.status, 200);
      assert.eq(receiptLog(f.root).count(), beforeReceipts);
      assert.eq(eventLog(f.root).count(), beforeEvents);
      const missing = await request(
        f.daemon,
        "GET",
        "/v1/owner/activity/receipt/receipt_missing",
        { authorization: `Bearer ${f.ownerToken}` },
      );
      assert.eq(missing.status, 404);
      assert.eq(errorCode(missing.body), "not_found");
      assert.eq(receiptLog(f.root).count(), beforeReceipts);
      assert.eq(eventLog(f.root).count(), beforeEvents);
      assert.eq(
        (
          await request(f.daemon, "GET", "/v1/receipts", {
            authorization: `Bearer ${f.ownerToken}`,
          })
        ).status,
        200,
        "legacy owner receipt route remains available",
      );

      const assistant = await request(f.daemon, "GET", "/v1/owner/activity", {
        authorization: `Bearer ${f.assistantToken}`,
      });
      assert.eq(assistant.status, 403);
      assert.eq(errorCode(assistant.body), "owner_required");
      assert.eq(
        (await request(f.daemon, "GET", "/v1/owner/activity")).status,
        401,
      );
      assert.eq(
        (
          await request(f.daemon, "GET", "/v1/owner/activity?limit=1&limit=2", {
            authorization: `Bearer ${f.ownerToken}`,
          })
        ).status,
        400,
      );
      assert.eq(
        (
          await request(f.daemon, "POST", "/v1/owner/activity", {
            authorization: `Bearer ${f.ownerToken}`,
          })
        ).status,
        404,
      );
      assert.eq(
        (
          await request(f.daemon, "GET", "/v1/owner/activity", {
            authorization: `Bearer ${f.ownerToken}`,
            host: "localhost.attacker",
          })
        ).status,
        403,
      );
      assert.eq(
        (
          await request(f.daemon, "GET", "/v1/owner/activity", {
            authorization: `Bearer ${f.ownerToken}`,
            origin: "https://attacker.invalid",
          })
        ).status,
        403,
      );
    } finally {
      await f.cleanup();
    }
  });

  it("binds cursors to captured whole prefixes, filters, and one Authority invocation", async () => {
    const f = await fixture();
    try {
      const first = await f.authority.ownerActivityList({ limit: 1 });
      assert.ok(first.nextCursor !== undefined);
      assert.ok(Buffer.byteLength(first.nextCursor!, "utf8") <= 512);
      const captured = await f.authority.ownerActivityList({ limit: 100 });

      await receiptLog(f.root).append(
        receipt("receipt_historical", "2025-01-01T00:00:00.000Z"),
      );
      const paged = [...first.activities];
      let cursor = first.nextCursor;
      while (cursor !== undefined) {
        const page = await f.authority.ownerActivityList({ limit: 1, cursor });
        paged.push(...page.activities);
        cursor = page.nextCursor;
      }
      assert.eq(
        paged.map((row) => row.id),
        captured.activities.map((row) => row.id),
      );
      assert.ok(!paged.some((row) => row.id === "receipt_historical"));

      await assert.rejects(async () => {
        await f.authority.ownerActivityList({
          kind: "receipt",
          limit: 1,
          cursor: first.nextCursor,
        });
      }, "cursor must not be reusable with another filter");

      const restarted = new Authority({ root: f.root });
      restarted.open();
      await assert.rejects(async () => {
        await restarted.ownerActivityList({
          limit: 1,
          cursor: first.nextCursor,
        });
      }, "cursor must be invocation-local");

      const fresh = await f.authority.ownerActivityList({ limit: 1 });
      const logPath = receiptLog(f.root).path;
      const lines = fs.readFileSync(logPath, "utf8").trimEnd().split("\n");
      const changed = JSON.parse(lines[0]!) as AccessReceiptV1;
      changed.timestamp = "2026-01-01T00:00:01.000Z";
      lines[0] = JSON.stringify(changed);
      fs.writeFileSync(logPath, `${lines.join("\n")}\n`, { mode: 0o600 });
      await assert.rejects(async () => {
        await f.authority.ownerActivityList({
          limit: 1,
          cursor: fresh.nextCursor,
        });
      }, "valid prefix replacement must invalidate the cursor");
    } finally {
      await f.cleanup();
    }
  });

  it("fails closed on noncanonical request dates", async () => {
    const f = await fixture();
    try {
      await assert.rejects(async () => {
        await f.authority.ownerActivityList({
          from: "2026-01-01T01:00:00.000+01:00",
        });
      }, "request dates must use the canonical wire representation");
    } finally {
      await f.cleanup();
    }
  });

  it("fails closed on malformed required fields in allowlisted events", async () => {
    const f = await fixture();
    try {
      await eventLog(f.root).append({
        event: "durable_upsert",
        at: "2026-01-03T00:00:00.000Z",
        memoryId: "memory_activity",
        version: 1,
        contentHash: "SECRET_CANARY_INVALID_HASH",
        query: "SECRET_CANARY_QUERY",
      });
      await assert.rejects(async () => {
        await f.authority.ownerActivityList();
      }, "a malformed required event hash must fail the source closed");
    } finally {
      await f.cleanup();
    }
  });

  it("binds Node detail responses to the requested kind and identity", async () => {
    let requests = 0;
    const server = http.createServer((_req, res) => {
      requests++;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          kind: "owner_activity_detail",
          schema: "memori-owner-activity-detail/1",
          vaultId: "vault_activity",
          vaultRevision: "1",
          activity: eventActivity(),
        }),
      );
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    try {
      const address = server.address();
      if (address === null || typeof address === "string")
        throw new Error("hostile detail server did not bind");
      const client = new LoopbackDaemonClient({
        baseUrl: `http://127.0.0.1:${address.port}`,
        testOnlyToken: "c".repeat(64),
      });
      let caught: unknown;
      try {
        await client.ownerActivityDetail("audit_event", "a".repeat(64));
      } catch (error) {
        caught = error;
      }
      assert.ok(caught instanceof MemoriClientError);
      assert.eq((caught as MemoriClientError).code, "invalid_response");
      assert.eq(requests, 1, "identity mismatch is not retried");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("requires complete and internally consistent receipt detail metadata", () => {
    const envelope = {
      kind: "owner_activity_detail",
      schema: "memori-owner-activity-detail/1",
      vaultId: "vault_activity",
      vaultRevision: "1",
      activity: receiptActivity(),
    };
    assert.throws(
      () => validateOwnerActivityDetailResult(envelope),
      "receipt detail must include references, redactions, and omission reasons",
    );
    assert.throws(
      () =>
        validateOwnerActivityDetailResult({
          ...envelope,
          activity: {
            ...receiptActivity(),
            returnedRefs: [{ memoryId: "memory_returned", version: 1 }],
            redactedMemoryIds: [],
            omittedReasonCounts: {},
          },
        }),
      "receipt detail counts must equal their structured metadata",
    );
  });

  it("rejects event metadata that is missing or associated with the wrong event kind", () => {
    assert.throws(
      () =>
        validateOwnerActivityListResult(
          canonicalList({
            ...eventActivity(),
            counts: { arbitrary_count: 1 },
            booleans: { arbitrary_flag: true },
            decision: "merge",
            decisionNotePresent: false,
          }),
        ),
      "index rebuild accepts only its explicit entries count",
    );
    assert.throws(
      () =>
        validateOwnerActivityListResult(
          canonicalList({
            ...eventActivity(),
            eventType: "delete_memory",
            logicalTargetKind: "memory",
            logicalTargetId: "memory_deleted",
            counts: undefined,
            booleans: undefined,
          }),
        ),
      "delete events require their complete explicit outcome booleans",
    );
    const mutation = {
      kind: "audit_event",
      id: "e".repeat(64),
      timestamp: "2026-01-01T00:00:00.000Z",
      eventType: "owner_memory_mutation",
      actor: "owner",
      operation: "create",
      logicalTargetKind: "mutation",
      logicalTargetId: "mutation_create",
      mutationId: "mutation_create",
      targetMemoryId: "memory_unrelated",
      version: 1,
      hash: "c".repeat(64),
    };
    assert.throws(
      () => validateOwnerActivityListResult(canonicalList(mutation)),
      "create/update mutations must not claim a target memory association",
    );
    const decision = {
      kind: "audit_event",
      id: "f".repeat(64),
      timestamp: "2026-01-01T00:00:00.000Z",
      eventType: "proposal_decision",
      actor: "owner",
      operation: "create",
      status: "merged",
      logicalTargetKind: "proposal",
      logicalTargetId: "proposal_approved",
      decision: "approve",
      decisionNotePresent: false,
      targetMemoryId: "memory_approved",
      version: 1,
      hash: "d".repeat(64),
    };
    assert.throws(
      () => validateOwnerActivityListResult(canonicalList(decision)),
      "decision status must correspond to the decision",
    );
    assert.throws(
      () =>
        validateOwnerActivityListResult(
          canonicalList({
            ...decision,
            status: "approved",
            counts: { duplicateIds: 1 },
          }),
        ),
      "only merge decisions may report linked duplicate counts",
    );
  });

  it("preserves the applied memory association on proposal decisions", async () => {
    const f = await fixture();
    try {
      await eventLog(f.root).append({
        event: "proposal_decision",
        at: "2026-01-03T00:00:00.000Z",
        proposalId: "proposal_applied",
        decision: "approve",
        operation: "create",
        status: "approved",
        decisionNotePresent: false,
        memoryId: "memory_applied",
        version: 1,
        contentHash: "d".repeat(64),
      });
      const page = await f.authority.ownerActivityList({
        eventType: "proposal_decision",
      });
      assert.eq(page.activities.length, 1);
      const activity = page.activities[0];
      assert.eq(activity?.kind, "audit_event");
      if (activity?.kind === "audit_event") {
        assert.eq(activity.logicalTargetKind, "proposal");
        assert.eq(activity.logicalTargetId, "proposal_applied");
        assert.eq(activity.targetMemoryId, "memory_applied");
      }
    } finally {
      await f.cleanup();
    }
  });

  it("makes Node and browser clients reject hostile responses once without echo", async () => {
    const event = eventActivity();
    const hostile = [
      canonicalList({ ...event, counts: { entries: 2 ** 40 } }),
      canonicalList({ ...event, booleans: { complete: "yes" } }),
      canonicalList({ ...event, timestamp: "2026-01-01T01:00:00.000+01:00" }),
      canonicalList({ ...event, SECRET_CANARY_RESPONSE: "must-not-cross" }),
      canonicalList({
        kind: "audit_event",
        id: "8".repeat(64),
        timestamp: "2026-01-01T00:00:00.000Z",
        eventType: "proposal_decision",
        actor: "owner",
        operation: "create",
        status: "merged",
        logicalTargetKind: "proposal",
        logicalTargetId: "proposal_merge",
        decision: "merge",
        decisionNotePresent: false,
        targetMemoryId: "memory_merged",
        version: 1,
        hash: "9".repeat(64),
        counts: { duplicateIds: 1 },
        originalCanonicalHash: "7".repeat(64),
      }),
      canonicalList({
        kind: "audit_event",
        id: "6".repeat(64),
        timestamp: "2026-01-01T00:00:00.000Z",
        eventType: "proposal_decision",
        actor: "owner",
        operation: "delete_request",
        status: "approved",
        logicalTargetKind: "proposal",
        logicalTargetId: "proposal_delete",
        decision: "approve",
        decisionNotePresent: false,
        targetMemoryId: "memory_deleted",
        booleans: { deleted: true },
        originalCanonicalHash: "5".repeat(64),
      }),
    ];
    let responseIndex = 0;
    let nodeRequests = 0;
    const server = http.createServer((_req, res) => {
      nodeRequests++;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(hostile[responseIndex]));
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    try {
      const address = server.address();
      if (address === null || typeof address === "string")
        throw new Error("hostile server did not bind");
      const client = new LoopbackDaemonClient({
        baseUrl: `http://127.0.0.1:${address.port}`,
        testOnlyToken: "c".repeat(64),
      });
      for (let index = 0; index < hostile.length; index++) {
        responseIndex = index;
        let caught: unknown;
        try {
          await client.ownerActivityList();
        } catch (error) {
          caught = error;
        }
        assert.ok(caught instanceof MemoriClientError);
        assert.eq((caught as MemoriClientError).code, "invalid_response");
        assert.ok(!String((caught as Error).message).includes("SECRET_CANARY"));
        assert.eq(
          nodeRequests,
          index + 1,
          "malformed responses are not retried",
        );
      }
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    let browserRequests = 0;
    for (const body of hostile) {
      const opened = await openBrowserOwnerSession(
        "http://127.0.0.1:8787",
        "d".repeat(64),
        {
          pageOrigin: ORIGIN,
          serviceWorkerControlled: false,
          fetchImpl: async (input) => {
            if (String(input).endsWith("/status"))
              return new Response(
                JSON.stringify({
                  vault: {
                    id: "vault_activity",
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
                }),
              );
            browserRequests++;
            return new Response(JSON.stringify(body));
          },
        },
      );
      assert.eq(opened.ok, true);
      if (!opened.ok) continue;
      const result = await opened.value.session.activityList();
      assert.eq(result.ok, false, "browser rejects hostile nested activity");
      if (!result.ok) {
        assert.eq(result.error.code, "malformed_response");
        assert.ok(!result.error.message.includes("SECRET_CANARY"));
      }
      opened.value.session.close();
    }
    assert.eq(browserRequests, hostile.length, "browser sends exactly once");
  });
});
