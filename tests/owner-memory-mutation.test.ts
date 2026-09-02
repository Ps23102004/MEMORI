import { assert, describe, it } from "@memori/testkit";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";

import {
  Authority,
  AuthorityError,
  createDaemonServer,
  generateToken,
  writeTokenFile,
  type DaemonServer,
} from "@memori/daemon";
import {
  type OwnerMemoryCreateRequest,
  type OwnerMemoryMutationRequest,
  type OwnerMemoryHistoryRequest,
  type MemoryRecordV1,
} from "@memori/schema";
import { LoopbackDaemonClient, MemoriClientError } from "@memori/api-client";
import {
  openBrowserOwnerSession,
  type BrowserOwnerSession,
} from "@memori/api-client/browser-owner";

const LOCAL_ORIGIN = "http://127.0.0.1:3211";

interface Fixture {
  base: string;
  root: string;
  vaultId: string;
  authority: Authority;
  daemon: DaemonServer;
  ownerToken: string;
  assistantToken: string;
  close(): Promise<void>;
}

async function fixture(
  options: {
    allowedOrigins?: string[];
    failureHooks?: any;
  } = {},
): Promise<Fixture> {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "memori-mutation-"));
  const root = path.join(base, "vault");
  let daemon: DaemonServer | undefined;
  try {
    const authority = new Authority({
      root,
      createIfMissing: true,
      failureHooks: options.failureHooks,
    });
    authority.open();
    const ownerToken = generateToken();
    writeTokenFile(root, "owner", ownerToken);
    const policy = await authority.createPolicy({
      assistantId: "asst_test",
      displayName: "Mutation test assistant",
      sensitivityCeiling: "private",
      allowedPurposes: ["chat"],
    });
    daemon = await createDaemonServer(authority, {
      host: "127.0.0.1",
      port: 0,
      allowedOrigins: options.allowedOrigins ?? [LOCAL_ORIGIN],
    });
    return {
      base,
      root,
      vaultId: authority.status().vault.id,
      authority,
      daemon,
      ownerToken,
      assistantToken: policy.token,
      async close(): Promise<void> {
        try {
          await daemon!.stop();
        } finally {
          fs.rmSync(base, { recursive: true, force: true });
        }
      },
    };
  } catch (error) {
    if (daemon !== undefined) await daemon.stop().catch(() => {});
    fs.rmSync(base, { recursive: true, force: true });
    throw error;
  }
}

interface HttpResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

function request(
  daemon: DaemonServer,
  method: string,
  pathname: string,
  headers: http.OutgoingHttpHeaders = {},
  body?: Buffer | string,
): Promise<HttpResponse> {
  const payload =
    body === undefined
      ? undefined
      : typeof body === "string"
        ? Buffer.from(body)
        : body;
  const outgoing = { ...headers };
  if (payload !== undefined) {
    outgoing["content-type"] ??= "application/json";
    outgoing["content-length"] ??= String(payload.length);
  }
  return new Promise((resolve, reject) => {
    const req = http.request(
      new URL(pathname, daemon.url),
      { method, headers: outgoing, agent: false },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          }),
        );
      },
    );
    req.on("error", reject);
    req.end(payload);
  });
}

function jsonOf(response: HttpResponse): Record<string, unknown> {
  return JSON.parse(response.body.toString("utf8")) as Record<string, unknown>;
}

function errorCodeOf(body: Record<string, unknown>): string | undefined {
  const error = body.error;
  if (error === null || typeof error !== "object") return undefined;
  const code = (error as Record<string, unknown>).code;
  return typeof code === "string" ? code : undefined;
}

describe(
  "owner memory mutations and history",
  () => {
    // 1. Direct Authority Lifecycle: Create, Update, Supersede, Expire, Delete
    it("creates, updates, supersedes, expires, and deletes memories with versioned history", async () => {
      const f = await fixture();
      try {
        const owner = { id: "owner_0", role: "owner" as const };
        const initialRevision = f.authority.status().vault.indexRevision;

        // 1.1 Create memory
        const createRes = await f.authority.ownerCreateMemory(owner, {
          mutationId: "mut_create_1",
          title: "Editor Theme",
          canonicalText: "User prefers dark high-contrast theme.",
          type: "preference",
          tags: ["ui", "editor"],
          sensitivity: "normal",
        });
        assert.eq(createRes.status, "committed");
        assert.eq(createRes.operation, "create");
        assert.eq(createRes.version, 1);
        assert.eq(createRes.replay, false);
        const memId = createRes.memoryId!;
        assert.ok(typeof memId === "string" && memId.length > 0);

        // Verify indexRevision bumped
        assert.eq(
          f.authority.status().vault.indexRevision,
          initialRevision + 1,
        );

        // Verify record in vault
        const markdownPath = path.join(f.root, "memories", `${memId}.md`);
        assert.ok(fs.existsSync(markdownPath));
        const record = (f.authority as any).strictMemoryRecord(memId);
        assert.eq(record.version, 1);
        assert.eq(record.title, "Editor Theme");
        assert.eq(record.status, "active");

        // Verify search finds it
        const searchRes = await f.authority.search(owner, {
          query: "high-contrast theme",
        });
        assert.ok(
          searchRes.passport.items.some((m) =>
            m.text.includes("high-contrast theme"),
          ),
        );

        // 1.2 Replay identical create request
        const replayRes = await f.authority.ownerCreateMemory(owner, {
          mutationId: "mut_create_1",
          title: "Editor Theme",
          canonicalText: "User prefers dark high-contrast theme.",
          type: "preference",
          tags: ["ui", "editor"],
          sensitivity: "normal",
        });
        assert.eq(replayRes.status, "committed");
        assert.eq(replayRes.replay, true);
        assert.eq(replayRes.memoryId, memId);

        // 1.3 Replay conflict throws conflict
        await assert.rejects(async () => {
          await f.authority.ownerCreateMemory(owner, {
            mutationId: "mut_create_1",
            title: "Different Theme", // Conflicting title
            canonicalText: "User prefers dark high-contrast theme.",
            type: "preference",
          });
        }, "conflict");

        // 1.4 Update memory
        const updateRes = await f.authority.ownerMutateMemory(owner, memId, {
          operation: "update",
          mutationId: "mut_update_1",
          expectedVersion: 1,
          patch: {
            title: "Editor Theme Updated",
            canonicalText:
              "User prefers dark high-contrast theme with warm amber highlights.",
          },
          editNote: "Added amber highlight note",
        });
        assert.eq(updateRes.status, "committed");
        assert.eq(updateRes.operation, "update");
        assert.eq(updateRes.version, 2);

        // Verify history file exists for v1
        const historyV1Path = path.join(
          f.root,
          "history",
          "memories",
          `${memId}.v1.json`,
        );
        assert.ok(fs.existsSync(historyV1Path));
        const histV1 = JSON.parse(fs.readFileSync(historyV1Path, "utf8"));
        assert.eq(histV1.version, 1);
        assert.eq(histV1.title, "Editor Theme");

        // 1.5 Update with stale expectedVersion returns conflict
        await assert.rejects(async () => {
          await f.authority.ownerMutateMemory(owner, memId, {
            operation: "update",
            mutationId: "mut_update_stale",
            expectedVersion: 1, // Stale! Current version is 2
            patch: { title: "Stale Update" },
          });
        }, "version_conflict");

        // 1.6 Sensitivity downgrade rejected
        // Create a highly_sensitive memory first
        const sensRes = await f.authority.ownerCreateMemory(owner, {
          mutationId: "mut_create_sens",
          title: "Secret Key Note",
          canonicalText: "Keep this secret safe.",
          type: "boundary",
          sensitivity: "highly_sensitive",
        });
        const sensId = sensRes.memoryId!;
        // Attempt downgrade to normal
        await assert.rejects(async () => {
          await f.authority.ownerMutateMemory(owner, sensId, {
            operation: "update",
            mutationId: "mut_downgrade",
            expectedVersion: 1,
            patch: { sensitivity: "normal" },
          });
        }, "sensitivity_downgrade");

        // 1.7 Supersede memory
        const superRes = await f.authority.ownerMutateMemory(owner, memId, {
          operation: "supersede",
          mutationId: "mut_super_1",
          expectedVersion: 2,
          replacement: {
            title: "Editor Theme 2026",
            canonicalText:
              "User migrated to system-default light/dark auto switching.",
            type: "preference",
          },
          supersedeNote: "Modernized theme preference",
        });
        assert.eq(superRes.status, "committed");
        assert.eq(superRes.operation, "supersede");
        const replacementId = superRes.memoryId!;
        assert.ok(replacementId !== memId);

        // Verify symmetric links
        const priorRecord = (f.authority as any).strictMemoryRecord(memId);
        assert.eq(priorRecord.status, "superseded");
        assert.ok(priorRecord.relations.supersededBy.includes(replacementId));

        const replacementRecord = (f.authority as any).strictMemoryRecord(
          replacementId,
        );
        assert.eq(replacementRecord.status, "active");
        assert.ok(replacementRecord.relations.supersedes.includes(memId));

        // 1.8 Expire memory
        const expRes = await f.authority.ownerMutateMemory(
          owner,
          replacementId,
          {
            operation: "expire",
            mutationId: "mut_exp_1",
            expectedVersion: 1,
            expiresAt: "2026-12-31T23:59:59.000Z",
            expireNote: "Temporary replacement preference expired",
          },
        );
        assert.eq(expRes.status, "committed");
        assert.eq(expRes.operation, "expire");
        const expiredRecord = (f.authority as any).strictMemoryRecord(
          replacementId,
        );
        assert.eq(expiredRecord.status, "expired");

        // 1.9 Delete memory
        const delRes = await f.authority.ownerMutateMemory(
          owner,
          replacementId,
          {
            operation: "delete",
            mutationId: "mut_del_1",
            reason: "Owner requested permanent deletion",
          },
        );
        assert.eq(delRes.status, "committed");
        assert.eq(delRes.operation, "delete");
        assert.eq(delRes.deleted, true);

        // Verify active markdown removed
        assert.eq(
          fs.existsSync(path.join(f.root, "memories", `${replacementId}.md`)),
          false,
        );
        // Verify history preserved
        assert.ok(
          fs.existsSync(
            path.join(
              f.root,
              "history",
              "memories",
              `${replacementId}.v1.json`,
            ),
          ),
        );

        // 1.10 History reader for original memory (v1 and v2)
        const histResult = await f.authority.ownerMemoryHistory(owner, memId);
        assert.eq(histResult.kind, "owner_memory_history");
        assert.eq(histResult.memoryId, memId);
        assert.eq(histResult.contentIncluded, false);
        assert.eq(histResult.versions.length, 3);
        // Strictly descending order
        assert.eq(histResult.versions[0]!.version, 3);
        assert.eq(histResult.versions[0]!.isCurrent, true);
        assert.eq(histResult.versions[1]!.version, 2);
        assert.eq(histResult.versions[1]!.isCurrent, false);
        assert.eq(histResult.versions[2]!.version, 1);
        assert.eq(histResult.versions[2]!.isCurrent, false);
      } finally {
        await f.close();
      }
    });

    // 2. History Reader: Fail-Closed Semantics on Corrupted Leaves
    it("fails closed (history_unavailable) when historical leaf is corrupted or tampered", async () => {
      const f = await fixture();
      try {
        const owner = { id: "owner_0", role: "owner" as const };
        // Create and update to get a history leaf
        const createRes = await f.authority.ownerCreateMemory(owner, {
          mutationId: "mut_failclosed_1",
          title: "Base Memory",
          canonicalText: "Initial text",
          type: "preference",
        });
        const memId = createRes.memoryId!;
        await f.authority.ownerMutateMemory(owner, memId, {
          operation: "update",
          mutationId: "mut_failclosed_2",
          expectedVersion: 1,
          patch: { title: "Updated Base" },
        });

        const leafPath = path.join(
          f.root,
          "history",
          "memories",
          `${memId}.v1.json`,
        );
        assert.ok(fs.existsSync(leafPath));

        // Corrupt content of leaf
        fs.writeFileSync(leafPath, "not valid json{{{");

        await assert.rejects(async () => {
          await f.authority.ownerMemoryHistory(owner, memId);
        }, "history_unavailable");

        // Corrupted file was NOT deleted or quarantined
        assert.ok(fs.existsSync(leafPath));
      } finally {
        await f.close();
      }
    });

    // 3. FTS Projection Fallback
    it("gracefully falls back to committed_with_index_rebuild_required on FTS projection failure", async () => {
      const f = await fixture({
        failureHooks: {
          failFtsUpdate: true,
        },
      });
      try {
        const owner = { id: "owner_0", role: "owner" as const };
        const res = await f.authority.ownerCreateMemory(owner, {
          mutationId: "mut_fts_fail",
          title: "Fallback Test",
          canonicalText: "Record is committed but index failed",
          type: "preference",
        });
        assert.eq(res.status, "committed_with_index_rebuild_required");
        assert.ok(
          fs.existsSync(path.join(f.root, "memories", `${res.memoryId}.md`)),
        );
      } finally {
        await f.close();
      }
    });

    // 4. HTTP Routes & Status Codes
    it("dispatches owner memory routes over HTTP with strict auth and error codes", async () => {
      const f = await fixture();
      try {
        const ownerAuth = { authorization: `Bearer ${f.ownerToken}` };
        const asstAuth = { authorization: `Bearer ${f.assistantToken}` };

        // 4.1 Unauthenticated rejected
        const unauth = await request(
          f.daemon,
          "POST",
          "/v1/owner/memories/create",
          {},
          JSON.stringify({}),
        );
        assert.eq(unauth.status, 401);

        // 4.2 Assistant caller rejected with 403 owner_required
        const asstReq = await request(
          f.daemon,
          "POST",
          "/v1/owner/memories/create",
          asstAuth,
          JSON.stringify({
            mutationId: "mut_asst_forbidden",
            title: "Assistant Memory",
            canonicalText: "Should not be allowed",
            type: "preference",
          }),
        );
        assert.eq(asstReq.status, 403);
        assert.eq(errorCodeOf(jsonOf(asstReq)), "owner_required");

        // 4.3 Owner Create Memory via HTTP
        const createHttp = await request(
          f.daemon,
          "POST",
          "/v1/owner/memories/create",
          ownerAuth,
          JSON.stringify({
            mutationId: "mut_http_1",
            title: "HTTP Memory",
            canonicalText: "Created over HTTP endpoint",
            type: "procedure",
          }),
        );
        assert.eq(createHttp.status, 200);
        const createBody = jsonOf(createHttp);
        assert.eq(createBody.kind, "owner_memory_mutation");
        assert.eq(createBody.status, "committed");
        const memId = createBody.memoryId as string;

        // Assistant caller rejected on mutate, history, and mutation status
        const asstMutate = await request(
          f.daemon,
          "POST",
          `/v1/owner/memories/${memId}/mutation`,
          asstAuth,
          JSON.stringify({
            operation: "update",
            mutationId: "mut_asst_2",
            expectedVersion: 1,
            patch: { title: "x" },
          }),
        );
        assert.eq(asstMutate.status, 403);
        assert.eq(errorCodeOf(jsonOf(asstMutate)), "owner_required");

        const asstHist = await request(
          f.daemon,
          "GET",
          `/v1/owner/memories/${memId}/history`,
          asstAuth,
        );
        assert.eq(asstHist.status, 403);
        assert.eq(errorCodeOf(jsonOf(asstHist)), "owner_required");

        const asstStatus = await request(
          f.daemon,
          "GET",
          "/v1/owner/memory-mutations/mut_http_1",
          asstAuth,
        );
        assert.eq(asstStatus.status, 403);
        assert.eq(errorCodeOf(jsonOf(asstStatus)), "owner_required");

        // 4.4 Owner Mutation via HTTP
        const mutateHttp = await request(
          f.daemon,
          "POST",
          `/v1/owner/memories/${memId}/mutation`,
          ownerAuth,
          JSON.stringify({
            operation: "update",
            mutationId: "mut_http_2",
            expectedVersion: 1,
            patch: { title: "HTTP Memory Updated" },
          }),
        );
        assert.eq(mutateHttp.status, 200);
        const mutateBody = jsonOf(mutateHttp);
        assert.eq(mutateBody.version, 2);

        // 4.5 Version conflict returns 409
        const conflictHttp = await request(
          f.daemon,
          "POST",
          `/v1/owner/memories/${memId}/mutation`,
          ownerAuth,
          JSON.stringify({
            operation: "update",
            mutationId: "mut_http_conflict",
            expectedVersion: 1, // Stale!
            patch: { title: "Stale" },
          }),
        );
        assert.eq(conflictHttp.status, 409);
        assert.eq(errorCodeOf(jsonOf(conflictHttp)), "version_conflict");

        // 4.6 History via HTTP
        const historyHttp = await request(
          f.daemon,
          "GET",
          `/v1/owner/memories/${memId}/history?limit=10`,
          ownerAuth,
        );
        assert.eq(historyHttp.status, 200);
        const histBody = jsonOf(historyHttp);
        assert.eq(histBody.kind, "owner_memory_history");
        assert.eq(histBody.contentIncluded, false);

        // 4.7 Mutation Status via HTTP
        const statusHttp = await request(
          f.daemon,
          "GET",
          "/v1/owner/memory-mutations/mut_http_1",
          ownerAuth,
        );
        assert.eq(statusHttp.status, 200);
        const statusBody = jsonOf(statusHttp);
        assert.eq(statusBody.kind, "owner_memory_mutation_status");
        assert.eq(statusBody.mutationId, "mut_http_1");
        assert.eq(statusBody.status, "committed");
      } finally {
        await f.close();
      }
    });

    // 5. Node Client SDK Integration
    it("runs mutations and history queries seamlessly through LoopbackDaemonClient", async () => {
      const f = await fixture();
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: f.daemon.url,
          testOnlyToken: f.ownerToken,
        });

        // Create
        const created = await client.ownerCreateMemory({
          mutationId: "mut_node_client_1",
          title: "Node Client Memory",
          canonicalText: "Written by LoopbackDaemonClient",
          type: "commitment",
        });
        assert.eq(created.status, "committed");
        const memId = created.memoryId!;

        // Mutate
        const updated = await client.ownerMutateMemory(memId, {
          operation: "update",
          mutationId: "mut_node_client_2",
          expectedVersion: 1,
          patch: { title: "Node Client Memory Updated" },
        });
        assert.eq(updated.version, 2);

        // History
        const history = await client.ownerMemoryHistory(memId);
        assert.eq(history.total, 2);
        assert.eq(history.versions[0]!.version, 2);

        // Mutation Status
        const status =
          await client.ownerMemoryMutationStatus("mut_node_client_1");
        assert.eq(status.status, "committed");
      } finally {
        await f.close();
      }
    });

    // 6. Browser Owner Transport: CSRF & Session Isolation
    it("enforces CSRF and handles mutations safely in openBrowserOwnerSession", async () => {
      const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
      let csrfIssue = 0;
      const STATUS = {
        vault: { id: "vault_browser", indexRevision: 1, available: true },
        counts: {
          records: 0,
          policies: 0,
          handoffs: 0,
          tombstones: 0,
          proposals: 0,
          receipts: 0,
        },
        provider: { id: "local", ok: true },
        loopback: true,
      };

      const opened = await openBrowserOwnerSession(
        "http://127.0.0.1:8787",
        "0".repeat(64),
        {
          pageOrigin: "http://127.0.0.1:4173",
          serviceWorkerControlled: false,
          fetchImpl: async (input, init) => {
            const url = String(input);
            calls.push({ url, init });
            if (url.endsWith("/status")) {
              return new Response(JSON.stringify(STATUS), {
                status: 200,
                headers: { "content-type": "application/json" },
              });
            }
            if (url.endsWith("/v1/csrf")) {
              csrfIssue++;
              return new Response(
                JSON.stringify({ csrfToken: "c".repeat(64) }),
                {
                  status: 200,
                  headers: { "content-type": "application/json" },
                },
              );
            }
            if (url.endsWith("/v1/owner/memories/create")) {
              const headers = (init?.headers as Record<string, string>) ?? {};
              if (headers["x-csrf-token"] !== "c".repeat(64)) {
                return new Response(
                  JSON.stringify({
                    error: { code: "csrf_rejected", message: "csrf invalid" },
                  }),
                  {
                    status: 403,
                    headers: { "content-type": "application/json" },
                  },
                );
              }
              return new Response(
                JSON.stringify({
                  kind: "owner_memory_mutation",
                  schema: "memori-owner-memory-mutation/1",
                  vaultId: "vault_browser",
                  vaultRevision: "1",
                  mutationId: "mut_browser_1",
                  operation: "create",
                  status: "committed",
                  memoryId: "mem_browser_1",
                  version: 1,
                  contentHash: "c".repeat(64),
                  replay: false,
                  appliedAt: "2026-01-01T00:00:00.000Z",
                }),
                {
                  status: 200,
                  headers: { "content-type": "application/json" },
                },
              );
            }
            if (url.includes("/history")) {
              return new Response(
                JSON.stringify({
                  kind: "owner_memory_history",
                  schema: "memori-owner-memory-history/1",
                  vaultId: "vault_browser",
                  vaultRevision: "1",
                  memoryId: "mem_browser_1",
                  total: 1,
                  truncated: false,
                  versions: [
                    {
                      version: 1,
                      status: "active",
                      title: "Browser Memory",
                      scope: { kind: "global" },
                      sensitivity: "normal",
                      updatedAt: "2026-01-01T00:00:00.000Z",
                      contentHash: "c".repeat(64),
                      provenanceType: "user_mutation",
                      supersedes: [],
                      supersededBy: [],
                      isCurrent: true,
                    },
                  ],
                  contentIncluded: false,
                }),
                {
                  status: 200,
                  headers: { "content-type": "application/json" },
                },
              );
            }
            if (url.includes("/memory-mutations/")) {
              return new Response(
                JSON.stringify({
                  kind: "owner_memory_mutation_status",
                  schema: "memori-owner-memory-mutation-status/1",
                  vaultId: "vault_browser",
                  vaultRevision: "1",
                  mutationId: "mut_browser_1",
                  operation: "create",
                  status: "committed",
                  memoryId: "mem_browser_1",
                  version: 1,
                  contentHash: "c".repeat(64),
                  appliedAt: "2026-01-01T00:00:00.000Z",
                }),
                {
                  status: 200,
                  headers: { "content-type": "application/json" },
                },
              );
            }
            return new Response("{}", { status: 404 });
          },
        },
      );
      assert.ok(opened.ok);
      if (!opened.ok) throw new Error("session open failed");
      const session = opened.value.session;

      // Create triggers CSRF fetch and POST
      const createRes = await session.createMemory({
        mutationId: "mut_browser_1",
        title: "Browser Memory",
        canonicalText: "Created inside browser session",
        type: "preference",
      });
      assert.ok(createRes.ok);
      if (!createRes.ok) throw new Error("createRes failed");
      assert.eq(createRes.value.status, "committed");

      // History is GET, no CSRF
      const histRes = await session.memoryHistory("mem_browser_1");
      assert.ok(histRes.ok);
      if (!histRes.ok) throw new Error("histRes failed");
      assert.eq(histRes.value.total, 1);

      // Status is GET, no CSRF
      const statRes = await session.memoryMutationStatus("mut_browser_1");
      assert.ok(statRes.ok);
      if (!statRes.ok) throw new Error("statRes failed");
      assert.eq(statRes.value.status, "committed");

      // Close session
      session.close();
      const afterClose = await session.createMemory({
        mutationId: "mut_after_close",
        title: "Closed",
        canonicalText: "Fail",
        type: "preference",
      });
      assert.eq(afterClose.ok, false);
      if (afterClose.ok) throw new Error("expected afterClose to fail");
      assert.eq(afterClose.error.code, "session_closed");
    });

    // 7. Daemon Restart & Mutation Log Persistence
    it("persists mutation outcomes to audit/mutations.jsonl across daemon restarts", async () => {
      const f = await fixture();
      try {
        const owner = { id: "owner_0", role: "owner" as const };
        const createRes = await f.authority.ownerCreateMemory(owner, {
          mutationId: "mut_restart_1",
          title: "Restart Persistence",
          canonicalText: "Verifying outcome registry reload",
          type: "decision",
        });
        assert.eq(createRes.status, "committed");

        // Verify mutations.jsonl exists
        const mutLogPath = path.join(f.root, "audit", "mutations.jsonl");
        assert.ok(fs.existsSync(mutLogPath));
        const lines = fs.readFileSync(mutLogPath, "utf8").trim().split("\n");
        assert.ok(lines.length >= 1);
        const lastEntry = JSON.parse(lines[lines.length - 1]!);
        assert.eq(lastEntry.mutationId, "mut_restart_1");
        assert.eq(lastEntry.status, "committed");

        // Stop current daemon
        await f.daemon.stop();

        // Start new authority on same vault
        const authority2 = new Authority({
          root: f.root,
          createIfMissing: false,
        });
        authority2.open();
        const daemon2 = await createDaemonServer(authority2, {
          host: "127.0.0.1",
          port: 0,
          allowedOrigins: [LOCAL_ORIGIN],
        });

        try {
          // Status check on reloaded registry
          const statusRes = await authority2.ownerMemoryMutationStatus(
            owner,
            "mut_restart_1",
          );
          assert.eq(statusRes.mutationId, "mut_restart_1");
          assert.eq(statusRes.status, "committed");
        } finally {
          await daemon2.stop();
        }
      } finally {
        await f.close();
      }
    });

    // 8. Outcome-Sensitive Dispatch & Recovery on Timeout
    it("recovers outcome when HTTP deadline expires before dispatch finishes", async () => {
      let completeCreation: (() => void) | undefined;
      const pausePromise = new Promise<void>((resolve) => {
        completeCreation = resolve;
      });

      const f = await fixture();

      try {
        const ownerAuth = { authorization: `Bearer ${f.ownerToken}` };

        // Delay execution until released
        const originalCreate = f.authority.ownerCreateMemory.bind(f.authority);
        (f.authority as any).ownerCreateMemory = async (...args: any[]) => {
          await pausePromise;
          return (originalCreate as any)(...args);
        };

        const clientReq = http.request(
          new URL("/v1/owner/memories/create", f.daemon.url),
          {
            method: "POST",
            headers: {
              ...ownerAuth,
              "content-type": "application/json",
            },
            timeout: 100,
          },
        );

        clientReq.on("error", () => {
          // Swallow expected client abort error
        });

        const payload = JSON.stringify({
          mutationId: "mut_timeout_recover_1",
          title: "Timeout Memory",
          canonicalText: "Will complete in background",
          type: "preference",
        });

        let clientTimedOut = false;
        clientReq.on("timeout", () => {
          clientTimedOut = true;
          clientReq.destroy();
        });

        clientReq.write(payload);
        clientReq.end();

        // Wait for client to time out
        await new Promise((resolve) => setTimeout(resolve, 300));
        assert.ok(clientTimedOut);

        // Now allow background dispatch to finish
        completeCreation!();

        // Allow tick for background dispatch to commit
        await new Promise((resolve) => setTimeout(resolve, 200));

        // Client queries status endpoint
        const statusHttp = await request(
          f.daemon,
          "GET",
          "/v1/owner/memory-mutations/mut_timeout_recover_1",
          ownerAuth,
        );
        assert.eq(statusHttp.status, 200);
        const statusBody = jsonOf(statusHttp);
        assert.eq(statusBody.status, "committed");
        assert.ok(typeof statusBody.memoryId === "string");
      } finally {
        if (completeCreation) completeCreation();
        await f.close();
      }
    });
  },
  ["integration", "security"],
);
