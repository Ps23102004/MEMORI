import { describe, it, assert } from "@memori/testkit";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import type { AddressInfo } from "node:net";

import {
  assertLoopbackBaseUrl,
  LoopbackDaemonClient,
  MAX_TOKEN_FILE_BYTES,
  MemoriClientError,
  type ClientErrorCode,
} from "@memori/api-client";
import { runCli } from "@memori/cli";
import { clientFromEnv as mcpClientFromEnv } from "@memori/mcp";

const TOKEN = "test-token-00000000-00000000";
const SERVER_SECRET = "SERVER_SECRET_MEMORY_CONTENT";
const HASHES = {
  source: "1".repeat(64),
  destination: "2".repeat(64),
  action: "3".repeat(64),
  output: "4".repeat(64),
  plan: "5".repeat(64),
};

function portableSummary(operation: "export" | "import") {
  return {
    schema: "memori-portable-plan/1",
    operation,
    vaultId: "vault_portable",
    preparedAt: "2026-01-01T00:00:00.000Z",
    sourceHash: HASHES.source,
    destinationHash: HASHES.destination,
    actionDigest: HASHES.action,
    outputHash: HASHES.output,
    counts: { records: 0, tombstones: 0, actions: 0, conflicts: 0 },
    actions: [],
    conflicts: [],
    committable: true,
    secretReviewRequired: true,
    planHash: HASHES.plan,
    reviewContentIncluded: false,
  };
}

function backupPublication(filename = "owner backup.mbak") {
  return {
    filename,
    vaultId: "vault_backup_public",
    sourceRevision: 3,
    byteLength: 2048,
    fileHash: "6".repeat(64),
  };
}

function restorePlan() {
  return {
    schema: "memori-backup-restore-plan/1",
    operation: "restore",
    vaultId: "vault_backup_public",
    sourceRevision: 3,
    backupByteLength: 2048,
    backupHash: HASHES.source,
    destinationHash: HASHES.destination,
    planHash: HASHES.plan,
    counts: { records: 1, policies: 1, tombstones: 0 },
    encryption: "plaintext",
    contentIncluded: false,
    overwrite: false,
    committable: true,
  } as const;
}

function restoreOutcome(status: "committed" | "cleanup_pending" = "committed") {
  return {
    status,
    result: {
      vaultId: "vault_backup_public",
      sourceRevision: 3,
      backupByteLength: 2048,
      backupHash: HASHES.source,
      recordCount: 1,
      policyCount: 1,
      tombstoneCount: 0,
    },
  };
}

function ownerProposal(id = "prop_owner_client") {
  return {
    schemaVersion: 1,
    id,
    operation: "create",
    candidate: {
      canonicalText: "owner proposal canonical text",
      title: "Owner proposal",
      type: "preference",
      scope: { kind: "global", label: "Global owner scope" },
      sensitivity: "private",
      tags: ["review"],
    },
    rationale: "owner proposal rationale",
    confidence: 0.5,
    source: {
      assistantId: "assistant_client",
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    duplicateCandidateIds: [],
    conflictCandidateIds: [],
    sensitivityFlags: [],
    status: "pending",
  } as const;
}

function ownerProposalList() {
  return {
    kind: "owner_proposal_list",
    schema: "memori-owner-proposals/1",
    vaultId: "vault_client",
    vaultRevision: "3",
    total: 1,
    truncated: false,
    contentIncluded: false,
    proposals: [
      {
        id: "prop_owner_client",
        operation: "create",
        candidate: {
          type: "preference",
          scope: { kind: "global" },
          sensitivity: "private",
        },
        confidence: 0.5,
        source: {
          assistantId: "assistant_client",
          createdAt: "2026-01-01T00:00:00.000Z",
        },
        duplicateCandidateCount: 0,
        conflictCandidateCount: 0,
        sensitivityFlagCount: 0,
        status: "pending",
      },
    ],
  } as const;
}

function ownerProposalDetail(id = "prop_owner_client") {
  return {
    kind: "owner_proposal_detail",
    schema: "memori-owner-proposal-detail/1",
    vaultId: "vault_client",
    vaultRevision: "3",
    proposal: ownerProposal(id),
    relatedMemoryTotal: 0,
    relatedMemoryTruncated: false,
    relatedMemorySummaries: [],
    missingMemoryIds: [],
    contentIncluded: true,
  } as const;
}

/** Every field is individually valid; only escaped JSON aggregation overflows. */
function aggregateOverflowProposal(id = "prop_owner_client") {
  const proposal = ownerProposal(id);
  const escaped = "\u0001".repeat(124);
  return {
    ...proposal,
    candidate: {
      ...proposal.candidate,
      tags: Array.from(
        { length: 256 },
        (_, index) => `${escaped}${String(index).padStart(3, "0")}`,
      ),
    },
    duplicateCandidateIds: Array.from(
      { length: 256 },
      (_, index) =>
        `mem_dup_${String(index).padStart(3, "0")}_${"x".repeat(116)}`,
    ),
    conflictCandidateIds: Array.from(
      { length: 256 },
      (_, index) =>
        `mem_conflict_${String(index).padStart(3, "0")}_${"y".repeat(111)}`,
    ),
    sensitivityFlags: Array.from(
      { length: 64 },
      (_, index) => `${"\u0002".repeat(253)}${String(index).padStart(3, "0")}`,
    ),
  };
}

function aggregateOverflowDetail(id = "prop_owner_client") {
  return {
    ...ownerProposalDetail(id),
    proposal: aggregateOverflowProposal(id),
  };
}

interface RunningServer {
  baseUrl: string;
  close(): Promise<void>;
}

type Handler = (
  req: http.IncomingMessage,
  res: http.ServerResponse,
) => void | Promise<void>;

async function startServer(
  host: string,
  handler: Handler,
): Promise<RunningServer> {
  const server = http.createServer((req, res) => {
    void Promise.resolve(handler(req, res)).catch(() => res.destroy());
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, host, () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address() as AddressInfo;
  const urlHost = host.includes(":") ? `[${host}]` : host;
  return {
    baseUrl: `http://${urlHost}:${address.port}`,
    async close(): Promise<void> {
      if (!server.listening) return;
      const closed = new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
      server.closeAllConnections();
      await closed;
    },
  };
}

function sendJson(
  res: http.ServerResponse,
  value: unknown,
  status = 200,
): void {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

async function requestBody(req: http.IncomingMessage): Promise<string> {
  let body = "";
  for await (const chunk of req) body += chunk.toString();
  return body;
}

function syncClientError(
  code: ClientErrorCode,
  fn: () => unknown,
  forbidden: string[] = [],
): MemoriClientError {
  try {
    fn();
  } catch (error) {
    if (!(error instanceof MemoriClientError))
      throw new Error("expected a typed client error");
    assert.eq(error.code, code);
    for (const text of forbidden)
      assert.ok(
        !error.message.includes(text),
        "sanitized error leaked forbidden text",
      );
    return error;
  }
  throw new Error(`expected client error ${code}`);
}

async function asyncClientError(
  code: ClientErrorCode,
  fn: () => Promise<unknown>,
  forbidden: string[] = [],
): Promise<MemoriClientError> {
  try {
    await fn();
  } catch (error) {
    if (!(error instanceof MemoriClientError))
      throw new Error("expected a typed client error");
    assert.eq(error.code, code);
    for (const text of forbidden)
      assert.ok(
        !error.message.includes(text),
        "sanitized error leaked forbidden text",
      );
    return error;
  }
  throw new Error(`expected client error ${code}`);
}

describe(
  "api-client: loopback and credential boundary",
  () => {
    it("accepts exact loopback URL forms and rejects unsafe shapes without echoing them", () => {
      for (const url of [
        "http://127.0.0.1:8787",
        "http://localhost:8787/",
        "http://[::1]:8787",
        "https://localhost",
      ])
        assertLoopbackBaseUrl(url);

      const rejected: Array<[string, ClientErrorCode]> = [
        ["http://0.0.0.0:8787", "non_loopback_base"],
        ["http://192.0.2.44:8787", "non_loopback_base"],
        ["http://[2001:db8::1]:8787", "non_loopback_base"],
        ["http://localhost.attacker.invalid:8787", "non_loopback_base"],
        ["ftp://localhost:8787", "invalid_base_url"],
        ["http://user:password@localhost:8787", "invalid_base_url"],
        ["http://localhost:8787/path", "invalid_base_url"],
        ["http://localhost:8787/?query=secret", "invalid_base_url"],
        ["http://localhost:8787/#secret", "invalid_base_url"],
        ["http://2130706433:8787", "invalid_base_url"],
        [" http://localhost:8787", "invalid_base_url"],
      ];
      for (const [url, code] of rejected)
        syncClientError(code, () => assertLoopbackBaseUrl(url), [
          url,
          "password",
          "secret",
        ]);
    });

    it("loads only secure regular credential files and sanitizes every failure", () => {
      const root = fs.mkdtempSync(
        path.join(os.tmpdir(), "memori-client-token-"),
      );
      try {
        const secure = path.join(root, "secure-token");
        fs.writeFileSync(secure, TOKEN, { mode: 0o600 });
        fs.chmodSync(secure, 0o600);
        const client = new LoopbackDaemonClient({
          baseUrl: "http://127.0.0.1:8787",
          tokenFile: secure,
        });
        assert.eq(client.loopback, true);

        syncClientError(
          "missing_token_file",
          () =>
            new LoopbackDaemonClient({
              baseUrl: "http://127.0.0.1:8787",
              tokenFile: "",
            }),
        );
        const missing = path.join(root, "missing-secret-path");
        syncClientError(
          "token_file_unreadable",
          () =>
            new LoopbackDaemonClient({
              baseUrl: "http://127.0.0.1:8787",
              tokenFile: missing,
            }),
          [root, missing],
        );

        const link = path.join(root, "token-link");
        fs.symlinkSync(secure, link);
        syncClientError(
          "token_file_symlink",
          () =>
            new LoopbackDaemonClient({
              baseUrl: "http://127.0.0.1:8787",
              tokenFile: link,
            }),
          [root, link],
        );
        syncClientError(
          "token_file_not_regular",
          () =>
            new LoopbackDaemonClient({
              baseUrl: "http://127.0.0.1:8787",
              tokenFile: root,
            }),
          [root],
        );

        const large = path.join(root, "large-token");
        fs.writeFileSync(large, "x".repeat(MAX_TOKEN_FILE_BYTES + 1), {
          mode: 0o600,
        });
        syncClientError(
          "token_file_too_large",
          () =>
            new LoopbackDaemonClient({
              baseUrl: "http://127.0.0.1:8787",
              tokenFile: large,
            }),
          [root, large],
        );

        if (process.platform !== "win32") {
          const openMode = path.join(root, "open-mode-token");
          fs.writeFileSync(openMode, TOKEN, { mode: 0o600 });
          fs.chmodSync(openMode, 0o644);
          syncClientError(
            "token_file_insecure_mode",
            () =>
              new LoopbackDaemonClient({
                baseUrl: "http://127.0.0.1:8787",
                tokenFile: openMode,
              }),
            [root, openMode],
          );
        }

        const short = path.join(root, "short-token");
        fs.writeFileSync(short, "short", { mode: 0o600 });
        syncClientError(
          "short_token",
          () =>
            new LoopbackDaemonClient({
              baseUrl: "http://127.0.0.1:8787",
              tokenFile: short,
            }),
          [root, short],
        );

        const control = path.join(root, "control-token");
        fs.writeFileSync(control, `${TOKEN}\n`, { mode: 0o600 });
        syncClientError(
          "invalid_token",
          () =>
            new LoopbackDaemonClient({
              baseUrl: "http://127.0.0.1:8787",
              tokenFile: control,
            }),
          [root, control, TOKEN],
        );

        const invalidUtf8 = path.join(root, "invalid-utf8-token");
        fs.writeFileSync(invalidUtf8, Buffer.alloc(20, 0xff), { mode: 0o600 });
        syncClientError(
          "invalid_token",
          () =>
            new LoopbackDaemonClient({
              baseUrl: "http://127.0.0.1:8787",
              tokenFile: invalidUtf8,
            }),
          [root, invalidUtf8],
        );
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });
  },
  ["unit", "security"],
);

describe(
  "api-client: isolated loopback HTTP behavior",
  () => {
    it("ignores legacy raw-token environment input in production adapters", async () => {
      const env = {
        MEMORI_DAEMON_URL: "http://127.0.0.1:8787",
        MEMORI_TOKEN: TOKEN,
      } as NodeJS.ProcessEnv;

      syncClientError("missing_token_file", () => mcpClientFromEnv(env), [
        TOKEN,
      ]);

      let diagnostic = "";
      const result = await runCli(["search", "query"], {
        env,
        out: () => undefined,
        err: (text) => {
          diagnostic += text;
        },
      });
      assert.eq(result.code, 1);
      assert.eq(
        result.err,
        "client[missing_token_file]: credential file setting is required",
      );
      assert.ok(
        !diagnostic.includes(TOKEN),
        "legacy raw credential is never exposed",
      );
    });

    it("connects through IPv4, localhost, and IPv6 loopback when bindable", async () => {
      for (const host of ["127.0.0.1", "localhost"]) {
        const server = await startServer(host, (_req, res) =>
          sendJson(res, {
            ok: true,
            provider: host,
            vaultState: "available",
            version: "test",
            loopback: true,
          }),
        );
        try {
          const client = new LoopbackDaemonClient({
            baseUrl: server.baseUrl,
            testOnlyToken: TOKEN,
          });
          assert.eq((await client.health()).ok, true);
        } finally {
          await server.close();
        }
      }

      let ipv6: RunningServer;
      try {
        ipv6 = await startServer("::1", (_req, res) =>
          sendJson(res, {
            ok: true,
            provider: "ipv6",
            vaultState: "available",
            version: "test",
            loopback: true,
          }),
        );
      } catch (error) {
        const code = isNodeError(error) ? error.code : undefined;
        if (code === "EADDRNOTAVAIL" || code === "EAFNOSUPPORT") return;
        throw error;
      }
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: ipv6.baseUrl,
          testOnlyToken: TOKEN,
        });
        assert.eq((await client.health()).provider, "ipv6");
      } finally {
        await ipv6.close();
      }
    });

    it("uses one bearer identity and exact canonical methods without request identity", async () => {
      const calls: Array<{
        method: string;
        route: string;
        authorization?: string;
        body?: unknown;
      }> = [];
      const server = await startServer("127.0.0.1", async (req, res) => {
        const rawBody = await requestBody(req);
        calls.push({
          method: req.method ?? "",
          route: req.url ?? "",
          authorization: req.headers.authorization,
          body: rawBody === "" ? undefined : JSON.parse(rawBody),
        });
        if (req.url === "/v1/receipts") sendJson(res, []);
        else if (req.url === "/v1/owner/proposals")
          sendJson(res, ownerProposalList());
        else if (req.url === "/v1/owner/proposals/prop_owner_client")
          sendJson(res, ownerProposalDetail());
        else if (req.url === "/v1/owner/assistants/create") {
          const request = JSON.parse(String(rawBody)) as {
            mutationId: string;
            assistantId: string;
          };
          sendJson(res, {
            kind: "owner_assistant_mutation",
            schema: "memori-owner-assistant-mutation/1",
            vaultId: "vault_client",
            vaultRevision: "1",
            mutationId: request.mutationId,
            assistantId: request.assistantId,
            operation: "create",
            policyVersion: 1,
            status: "committed",
            replay: false,
            appliedAt: "2026-01-01T00:00:00.000Z",
          });
        } else sendJson(res, {});
      });
      try {
        const root = fs.mkdtempSync(
          path.join(os.tmpdir(), "memori-client-bearer-"),
        );
        try {
          const tokenFile = path.join(root, "credential");
          fs.writeFileSync(tokenFile, TOKEN, { mode: 0o600 });
          fs.chmodSync(tokenFile, 0o600);
          const client = new LoopbackDaemonClient({
            baseUrl: server.baseUrl,
            tokenFile,
          });
          const signal = new AbortController().signal;
          await client.health({ signal });
          await client.search({ query: "q" }, { signal });
          await client.contextPreview(
            {
              query: "q",
              includeActiveHandoff: true,
            },
            { signal },
          );
          await client.proposeMemory({ canonicalText: "proposal" }, { signal });
          await client.readHandoff({ projectId: "p" }, { signal });
          await client.ownerStatus({ signal });
          await client.ownerVerify({ signal });
          await client.ownerRebuild({ signal });
          await client.ownerReceipts({ signal });
          await client.ownerProposalList({ signal });
          await client.ownerProposalDetail("prop_owner_client", { signal });
          await client.ownerCreateAssistantProfile(
            {
              mutationId: "mut_client_create",
              assistantId: "a",
              displayName: "A",
              sensitivityCeiling: "normal",
            },
            { signal },
          );
        } finally {
          fs.rmSync(root, { recursive: true, force: true });
        }
      } finally {
        await server.close();
      }

      assert.eq(
        calls.map((call) => `${call.method} ${call.route}`),
        [
          "GET /health",
          "POST /v1/search",
          "POST /v1/preview",
          "POST /v1/propose",
          "POST /v1/handoff/read",
          "GET /status",
          "POST /v1/verify",
          "POST /v1/rebuild",
          "GET /v1/receipts",
          "GET /v1/owner/proposals",
          "GET /v1/owner/proposals/prop_owner_client",
          "POST /v1/owner/assistants/create",
        ],
      );
      assert.eq(
        calls[2]?.body,
        {
          query: "q",
          includeActiveHandoff: true,
        },
        "the API client carries the canonical active-handoff preview flag",
      );
      for (const call of calls) {
        assert.eq(call.authorization, `Bearer ${TOKEN}`);
        if (call.body !== undefined) {
          const body = call.body as Record<string, unknown>;
          assert.ok(
            !("assistantId" in body) ||
              call.route === "/v1/owner/assistants/create",
            "caller identity is never injected into access requests",
          );
          assert.ok(
            !("role" in body) && !("token" in body),
            "credential metadata is never serialized",
          );
        }
      }
    });

    it("strictly parses bounded owner proposal reads without retries or route escape", async () => {
      let listCalls = 0;
      let detailCalls = 0;
      let mode:
        | "valid"
        | "malformed"
        | "forbidden_list_scope"
        | "oversized"
        | "mismatch"
        | "malformed_detail"
        | "aggregate_detail"
        | "oversized_detail" = "valid";
      const aggregateDetail = aggregateOverflowDetail();
      assert.ok(
        Buffer.byteLength(JSON.stringify(aggregateDetail.proposal), "utf8") >
          256 * 1024,
      );
      assert.ok(
        Buffer.byteLength(JSON.stringify(aggregateDetail), "utf8") < 512 * 1024,
      );
      const server = await startServer("127.0.0.1", (req, res) => {
        if (req.url === "/v1/owner/proposals") {
          listCalls++;
          if (mode === "oversized") {
            res.writeHead(200, {
              "content-type": "application/json",
              "content-length": String(512 * 1024 + 1),
            });
            res.end("{}");
            return;
          }
          if (mode === "malformed") {
            sendJson(res, {
              ...ownerProposalList(),
              contentIncluded: true,
            });
            return;
          }
          if (mode === "forbidden_list_scope") {
            sendJson(res, {
              ...ownerProposalList(),
              proposals: [
                {
                  ...ownerProposalList().proposals[0],
                  candidate: {
                    ...ownerProposalList().proposals[0].candidate,
                    scope: { kind: "global", label: "must not be projected" },
                  },
                },
              ],
            });
            return;
          }
          sendJson(res, ownerProposalList());
          return;
        }
        if (req.url === "/v1/owner/proposals/prop_owner_client") {
          detailCalls++;
          if (mode === "oversized_detail") {
            res.writeHead(200, {
              "content-type": "application/json",
              "content-length": String(512 * 1024 + 1),
            });
            res.end("{}");
            return;
          }
          if (mode === "malformed_detail") {
            sendJson(res, {
              ...ownerProposalDetail(),
              proposal: {
                ...ownerProposal(),
                candidate: {
                  ...ownerProposal().candidate,
                  scope: { kind: "global", id: "invalid_global_scope" },
                },
              },
            });
            return;
          }
          if (mode === "aggregate_detail") {
            sendJson(res, aggregateDetail);
            return;
          }
          sendJson(
            res,
            mode === "mismatch"
              ? ownerProposalDetail("prop_wrong_detail")
              : ownerProposalDetail(),
          );
          return;
        }
        sendJson(
          res,
          { error: { code: "not_found", message: "request rejected" } },
          404,
        );
      });
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });
        const list = await client.ownerProposalList();
        const detail = await client.ownerProposalDetail("prop_owner_client");
        assert.eq(list, ownerProposalList());
        assert.eq(detail, ownerProposalDetail());
        assert.eq(listCalls, 1);
        assert.eq(detailCalls, 1);

        mode = "malformed";
        await asyncClientError(
          "invalid_response",
          () => client.ownerProposalList(),
          [TOKEN, "contentIncluded"],
        );
        assert.eq(listCalls, 2, "a malformed read response is never retried");

        mode = "forbidden_list_scope";
        await asyncClientError("invalid_response", () =>
          client.ownerProposalList(),
        );
        assert.eq(listCalls, 3, "a forbidden list scope is never retried");

        mode = "oversized";
        await asyncClientError("response_too_large", () =>
          client.ownerProposalList(),
        );
        assert.eq(listCalls, 4, "the per-endpoint list cap is enforced once");

        mode = "mismatch";
        await asyncClientError(
          "invalid_response",
          () => client.ownerProposalDetail("prop_owner_client"),
          ["prop_wrong_detail"],
        );
        assert.eq(detailCalls, 2, "detail mismatches are never retried");
        mode = "malformed_detail";
        await asyncClientError("invalid_response", () =>
          client.ownerProposalDetail("prop_owner_client"),
        );
        assert.eq(detailCalls, 3, "a malformed detail is never retried");
        mode = "aggregate_detail";
        await asyncClientError("invalid_response", () =>
          client.ownerProposalDetail("prop_owner_client"),
        );
        assert.eq(
          detailCalls,
          4,
          "an under-endpoint-cap proposal aggregate is rejected once",
        );
        mode = "oversized_detail";
        await asyncClientError("response_too_large", () =>
          client.ownerProposalDetail("prop_owner_client"),
        );
        assert.eq(detailCalls, 5, "the detail endpoint cap is enforced once");
        await asyncClientError("invalid_client_options", () =>
          client.ownerProposalDetail("../route-escape"),
        );
        assert.eq(detailCalls, 5, "invalid detail ids never dispatch");
      } finally {
        await server.close();
      }
    });

    it("distinguishes timeout, Node TimeoutError signals, caller abort, and lifetime abort", async () => {
      let requests = 0;
      const server = await startServer("127.0.0.1", (req) => {
        requests++;
        req.resume();
      });
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
          timeoutMs: 500,
        });
        await asyncClientError("timeout", () =>
          client.health({ timeoutMs: 15 }),
        );
        await asyncClientError("timeout", () =>
          client.health({
            signal: AbortSignal.timeout(15),
            timeoutMs: 500,
          }),
        );

        const caller = new AbortController();
        const abortTimer = setTimeout(() => caller.abort(), 15);
        try {
          await asyncClientError("aborted", () =>
            client.health({
              signal: caller.signal,
              timeoutMs: 500,
            }),
          );
        } finally {
          clearTimeout(abortTimer);
        }

        const lifetime = new AbortController();
        lifetime.abort();
        const stopped = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
          signal: lifetime.signal,
        });
        await asyncClientError("aborted", () => stopped.ownerStatus());
        assert.eq(requests, 3, "pre-aborted lifetime signal makes no request");
      } finally {
        await server.close();
      }
    });

    it("decodes split multibyte UTF-8 with one streaming decoder", async () => {
      const server = await startServer("127.0.0.1", (_req, res) => {
        const body = Buffer.from(
          JSON.stringify({
            ok: true,
            provider: "split-🙂-utf8",
            vaultState: "available",
            version: "test",
            loopback: true,
          }),
        );
        const emoji = Buffer.from("🙂");
        const start = body.indexOf(emoji);
        res.writeHead(200, { "content-type": "application/json" });
        res.write(body.subarray(0, start + 1));
        setImmediate(() => res.end(body.subarray(start + 1)));
      });
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });
        assert.eq((await client.health()).provider, "split-🙂-utf8");
      } finally {
        await server.close();
      }
    });

    it("enforces response caps from Content-Length and while streaming", async () => {
      let request = 0;
      const server = await startServer("127.0.0.1", (_req, res) => {
        request++;
        if (request === 1) {
          res.writeHead(200, {
            "content-type": "application/json",
            "content-length": "1024",
          });
          res.end("{}");
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.write(`{"data":"${"x".repeat(80)}`);
        res.end('"}');
      });
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
          maxResponseBytes: 64,
        });
        await asyncClientError("response_too_large", () => client.health());
        await asyncClientError("response_too_large", () => client.search({}));
        assert.eq(request, 2);
      } finally {
        await server.close();
      }
    });

    it("rejects malformed encoding, JSON, and non-object envelopes without content leaks", async () => {
      let request = 0;
      const server = await startServer("127.0.0.1", (_req, res) => {
        request++;
        if (request === 1) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            Buffer.from([
              0x7b, 0x22, 0x78, 0x22, 0x3a, 0x22, 0xc3, 0x28, 0x22, 0x7d,
            ]),
          );
        } else if (request === 2) {
          res.end("not-json");
        } else if (request === 3) {
          sendJson(res, []);
        } else if (request === 4) {
          sendJson(res, SERVER_SECRET, 500);
        } else {
          sendJson(
            res,
            { error: { code: "secret", message: SERVER_SECRET } },
            500,
          );
        }
      });
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });
        await asyncClientError("malformed_utf8", () => client.health(), [
          SERVER_SECRET,
        ]);
        await asyncClientError("malformed_json", () => client.health(), [
          "not-json",
        ]);
        await asyncClientError("invalid_response", () => client.health());
        await asyncClientError("invalid_response", () => client.health(), [
          SERVER_SECRET,
        ]);
        await asyncClientError("http_error", () => client.health(), [
          SERVER_SECRET,
        ]);
      } finally {
        await server.close();
      }
    });

    it("sanitizes network failure details", async () => {
      const server = await startServer("127.0.0.1", (_req, res) =>
        sendJson(res, {}),
      );
      const baseUrl = server.baseUrl;
      await server.close();
      const client = new LoopbackDaemonClient({
        baseUrl,
        testOnlyToken: TOKEN,
        timeoutMs: 200,
      });
      await asyncClientError("http_error", () => client.health(), [
        baseUrl,
        TOKEN,
      ]);
    });

    it("rejects 302, 307, and 308 without following or resending private bodies", async () => {
      let targetRequests = 0;
      const target = await startServer("127.0.0.1", (_req, res) => {
        targetRequests++;
        sendJson(res, { reached: true });
      });
      try {
        let redirectRequests = 0;
        const receivedBodies: string[] = [];
        const statuses = [302, 307, 308] as const;
        const hostileLocation = `${target.baseUrl}/redirect-target?token=${TOKEN}&memory=${SERVER_SECRET}`;
        const redirector = await startServer("127.0.0.1", async (req, res) => {
          receivedBodies.push(await requestBody(req));
          const status = statuses[redirectRequests];
          redirectRequests++;
          if (status === undefined)
            throw new Error("unexpected redirect request");
          res.writeHead(status, {
            location: hostileLocation,
            "content-type": "text/plain; charset=utf-8",
          });
          res.end(`${SERVER_SECRET}:${TOKEN}`);
        });
        try {
          const client = new LoopbackDaemonClient({
            baseUrl: redirector.baseUrl,
            testOnlyToken: TOKEN,
          });
          const privateProposal = "PRIVATE_PROPOSAL_CONTENT";
          const forbidden = [
            hostileLocation,
            target.baseUrl,
            SERVER_SECRET,
            TOKEN,
            privateProposal,
          ];

          await asyncClientError(
            "redirect_rejected",
            () => client.health(),
            forbidden,
          );
          await asyncClientError(
            "redirect_rejected",
            () => client.proposeMemory({ canonicalText: privateProposal }),
            forbidden,
          );
          await asyncClientError(
            "redirect_rejected",
            () => client.proposeMemory({ canonicalText: privateProposal }),
            forbidden,
          );

          assert.eq(redirectRequests, 3);
          assert.eq(
            targetRequests,
            0,
            "no redirect target receives any request",
          );
          assert.eq(receivedBodies[0], "");
          assert.eq(receivedBodies.slice(1), [
            JSON.stringify({ canonicalText: privateProposal }),
            JSON.stringify({ canonicalText: privateProposal }),
          ]);
        } finally {
          await redirector.close();
        }
      } finally {
        await target.close();
      }
    });

    it("makes a single attempt for proposal mutations and sanitizes server errors", async () => {
      let requests = 0;
      const server = await startServer("127.0.0.1", async (req, res) => {
        requests++;
        const body = await requestBody(req);
        assert.ok(body.includes("proposal-text"));
        sendJson(
          res,
          { error: { code: "secret", message: SERVER_SECRET } },
          503,
        );
      });
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });
        await asyncClientError(
          "http_error",
          () =>
            client.proposeMemory({
              canonicalText: "proposal-text",
            }),
          [SERVER_SECRET],
        );
        assert.eq(requests, 1, "proposal mutation is never retried");
      } finally {
        await server.close();
      }
    });

    it("routes the exact portable owner surface and validates content-free results", async () => {
      const calls: Array<{ route: string; body: unknown }> = [];
      const server = await startServer("127.0.0.1", async (req, res) => {
        const body = JSON.parse(await requestBody(req)) as unknown;
        calls.push({ route: req.url ?? "", body });
        switch (req.url) {
          case "/v1/admin/portable/export/preview":
            sendJson(res, portableSummary("export"));
            return;
          case "/v1/admin/portable/export/commit":
            sendJson(res, {
              outputHash: HASHES.output,
              recordCount: 0,
              tombstoneCount: 0,
            });
            return;
          case "/v1/admin/portable/import/preview":
            sendJson(res, portableSummary("import"));
            return;
          case "/v1/admin/portable/import/commit":
            sendJson(res, {
              transactionId: `ptx_${"6".repeat(32)}`,
              actionsApplied: 0,
              recordsAdded: 0,
              recordsUpdated: 0,
              recordsDeleted: 0,
              tombstonesAdded: 0,
              indexRevision: 1,
              cleanupPending: false,
            });
            return;
          case "/v1/admin/portable/recover":
            sendJson(res, {
              recovered: false,
              committed: false,
              cleanupPending: false,
            });
            return;
          case "/v1/admin/portable/status":
            sendJson(res, { status: "committed" });
            return;
          default:
            sendJson(
              res,
              { error: { code: "missing", message: "missing" } },
              404,
            );
        }
      });
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });
        const commit = {
          filename: "review.mem",
          planHash: HASHES.plan,
          sourceHash: HASHES.source,
          destinationHash: HASHES.destination,
          secretReviewApproved: true as const,
        };
        const exportPlan = await client.ownerPreviewPortableExport({
          filename: "review.mem",
        });
        assert.eq(exportPlan.reviewContentIncluded, false);
        assert.ok(!("review" in exportPlan));
        assert.ok(!("bundle" in exportPlan));
        assert.ok(!("locationHash" in exportPlan));
        await client.ownerCommitPortableExport(commit);
        await client.ownerPreviewPortableImport({ filename: "incoming.mem" });
        await client.ownerCommitPortableImport({
          ...commit,
          filename: "incoming.mem",
        });
        await client.ownerRecoverPortableTransactions();
        await client.ownerPortableStatus({
          operation: "import",
          planHash: HASHES.plan,
        });
        await client.ownerPortableStatus({
          operation: "export",
          filename: "review.mem",
          planHash: HASHES.plan,
          outputHash: HASHES.output,
        });
      } finally {
        await server.close();
      }
      assert.eq(
        calls.map((call) => call.route),
        [
          "/v1/admin/portable/export/preview",
          "/v1/admin/portable/export/commit",
          "/v1/admin/portable/import/preview",
          "/v1/admin/portable/import/commit",
          "/v1/admin/portable/recover",
          "/v1/admin/portable/status",
          "/v1/admin/portable/status",
        ],
      );
      assert.eq(calls[0]?.body, { filename: "review.mem" });
      assert.eq(calls[5]?.body, {
        operation: "import",
        planHash: HASHES.plan,
      });
      assert.eq(calls[6]?.body, {
        operation: "export",
        filename: "review.mem",
        planHash: HASHES.plan,
        outputHash: HASHES.output,
      });
    });

    it("routes the exact backup and isolated-restore owner surface", async () => {
      const calls: Array<{ route: string; body: unknown }> = [];
      const server = await startServer("127.0.0.1", async (req, res) => {
        const body = JSON.parse(await requestBody(req)) as unknown;
        calls.push({ route: req.url ?? "", body });
        switch (req.url) {
          case "/v1/admin/backup/create":
            sendJson(res, backupPublication());
            return;
          case "/v1/admin/backup/status":
            sendJson(res, {
              status: "published",
              publication: backupPublication(),
            });
            return;
          case "/v1/admin/restore/preview":
            sendJson(res, restorePlan());
            return;
          case "/v1/admin/restore/commit":
            sendJson(res, restoreOutcome());
            return;
          case "/v1/admin/restore/recover":
            sendJson(res, restoreOutcome("cleanup_pending"));
            return;
          case "/v1/admin/restore/status":
            sendJson(res, { status: "pending" });
            return;
          default:
            sendJson(
              res,
              { error: { code: "missing", message: "missing" } },
              404,
            );
        }
      });
      const file = { filename: "owner backup.mbak" };
      const preview = {
        ...file,
        destinationName: "restored vault",
      };
      const outcome = {
        destinationName: "restored vault",
        planHash: HASHES.plan,
        backupHash: HASHES.source,
      };
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });
        assert.eq(await client.ownerCreateBackup(file), backupPublication());
        assert.eq(await client.ownerBackupStatus(file), {
          status: "published",
          publication: backupPublication(),
        });
        assert.eq(
          await client.ownerPreviewIsolatedRestore(preview),
          restorePlan(),
        );
        assert.eq(
          await client.ownerCommitIsolatedRestore({
            ...preview,
            planHash: HASHES.plan,
            backupHash: HASHES.source,
            destinationHash: HASHES.destination,
            plaintextReviewApproved: true,
          }),
          restoreOutcome(),
        );
        assert.eq(
          await client.ownerRecoverIsolatedRestore(outcome),
          restoreOutcome("cleanup_pending"),
        );
        assert.eq(await client.ownerIsolatedRestoreStatus(outcome), {
          status: "pending",
        });
      } finally {
        await server.close();
      }
      assert.eq(
        calls.map((call) => call.route),
        [
          "/v1/admin/backup/create",
          "/v1/admin/backup/status",
          "/v1/admin/restore/preview",
          "/v1/admin/restore/commit",
          "/v1/admin/restore/recover",
          "/v1/admin/restore/status",
        ],
      );
      assert.eq(calls[0]?.body, file);
      assert.eq(calls[1]?.body, file);
      assert.eq(calls[2]?.body, preview);
      assert.eq(calls[3]?.body, {
        ...preview,
        planHash: HASHES.plan,
        backupHash: HASHES.source,
        destinationHash: HASHES.destination,
        plaintextReviewApproved: true,
      });
      assert.eq(calls[4]?.body, outcome);
      assert.eq(calls[5]?.body, outcome);
    });

    it("strictly validates backup responses and never retries mutations", async () => {
      let requests = 0;
      const server = await startServer("127.0.0.1", async (req, res) => {
        requests++;
        await requestBody(req);
        if (requests === 1) {
          sendJson(res, {
            ...backupPublication("leaky.mbak"),
            absolutePath: `/tmp/${SERVER_SECRET}/leaky.mbak`,
          });
          return;
        }
        if (requests === 2) {
          sendJson(res, {
            status: "unknown",
            publication: backupPublication(),
          });
          return;
        }
        if (requests === 3) {
          sendJson(res, { ...restorePlan(), memoryText: SERVER_SECRET });
          return;
        }
        if (requests === 4) {
          sendJson(res, { status: "unknown", result: restoreOutcome().result });
          return;
        }
        if (requests === 5) {
          sendJson(
            res,
            { error: { code: "restore_failed", message: SERVER_SECRET } },
            500,
          );
          return;
        }
        req.resume();
      });
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
          timeoutMs: 500,
        });
        await asyncClientError(
          "outcome_unknown",
          () => client.ownerCreateBackup({ filename: "leaky.mbak" }),
          [SERVER_SECRET],
        );
        await asyncClientError("invalid_response", () =>
          client.ownerBackupStatus({ filename: "owner.mbak" }),
        );
        await asyncClientError(
          "invalid_response",
          () =>
            client.ownerPreviewIsolatedRestore({
              filename: "owner.mbak",
              destinationName: "restored",
            }),
          [SERVER_SECRET],
        );
        await asyncClientError("outcome_unknown", () =>
          client.ownerCommitIsolatedRestore({
            filename: "owner.mbak",
            destinationName: "restored",
            planHash: HASHES.plan,
            backupHash: HASHES.source,
            destinationHash: HASHES.destination,
            plaintextReviewApproved: true,
          }),
        );
        await asyncClientError(
          "http_error",
          () =>
            client.ownerRecoverIsolatedRestore({
              destinationName: "restored",
              planHash: HASHES.plan,
              backupHash: HASHES.source,
            }),
          [SERVER_SECRET],
        );
        await asyncClientError("outcome_unknown", () =>
          client.ownerCreateBackup(
            { filename: "timeout.mbak" },
            { timeoutMs: 20 },
          ),
        );
        assert.eq(
          requests,
          6,
          "backup and restore mutations are single-attempt",
        );

        const preAborted = new AbortController();
        preAborted.abort();
        await asyncClientError("aborted", () =>
          client.ownerCommitIsolatedRestore(
            {
              filename: "owner.mbak",
              destinationName: "restored",
              planHash: HASHES.plan,
              backupHash: HASHES.source,
              destinationHash: HASHES.destination,
              plaintextReviewApproved: true,
            },
            { signal: preAborted.signal },
          ),
        );
        assert.eq(requests, 6, "pre-dispatch abort sends no request");
      } finally {
        await server.close();
      }
    });

    it("accepts bounded portable samples while rejecting unstructured conflict text", async () => {
      let requests = 0;
      const sampledActions = Array.from({ length: 512 }, (_, index) => ({
        kind: "add" as const,
        id: `memory_${String(index).padStart(3, "0")}`,
        postHash: HASHES.output,
        postVersion: 1,
      }));
      const server = await startServer("127.0.0.1", async (req, res) => {
        requests++;
        await requestBody(req);
        if (requests === 1) {
          sendJson(res, {
            ...portableSummary("import"),
            counts: {
              records: 700,
              tombstones: 0,
              actions: 700,
              conflicts: 1,
            },
            actions: sampledActions,
            conflicts: ["action_limit"],
            committable: false,
          });
          return;
        }
        sendJson(res, {
          ...portableSummary("import"),
          counts: { records: 0, tombstones: 0, actions: 0, conflicts: 1 },
          conflicts: [SERVER_SECRET],
          committable: false,
        });
      });
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });
        const sampled = await client.ownerPreviewPortableImport({
          filename: "sampled.mem",
        });
        assert.eq(sampled.counts.actions, 700);
        assert.eq(sampled.actions.length, 512);
        assert.eq(sampled.conflicts, ["action_limit"]);
        await asyncClientError(
          "invalid_response",
          () => client.ownerPreviewPortableImport({ filename: "hostile.mem" }),
          [SERVER_SECRET],
        );
      } finally {
        await server.close();
      }
      assert.eq(requests, 2);
    });

    it("enforces method-exact plans, positive versions, and mutation-result invariants", async () => {
      let requests = 0;
      const server = await startServer("127.0.0.1", async (req, res) => {
        requests++;
        await requestBody(req);
        if (requests === 1) {
          sendJson(res, portableSummary("import"));
          return;
        }
        if (requests === 2) {
          sendJson(res, {
            ...portableSummary("import"),
            counts: { records: 1, tombstones: 0, actions: 1, conflicts: 0 },
            actions: [
              {
                kind: "add",
                id: "memory_invalid_version",
                postHash: HASHES.output,
                postVersion: 0,
              },
            ],
          });
          return;
        }
        if (requests === 3) {
          sendJson(res, {
            transactionId: `ptx_${"6".repeat(32)}`,
            actionsApplied: 1,
            recordsAdded: 0,
            recordsUpdated: 0,
            recordsDeleted: 0,
            tombstonesAdded: 0,
            indexRevision: 1,
            cleanupPending: false,
          });
          return;
        }
        sendJson(res, {
          recovered: true,
          committed: false,
          cleanupPending: false,
        });
      });
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });
        await asyncClientError("invalid_response", () =>
          client.ownerPreviewPortableExport({ filename: "wrong.mem" }),
        );
        await asyncClientError("invalid_response", () =>
          client.ownerPreviewPortableImport({ filename: "version.mem" }),
        );
        const commit = {
          filename: "result.mem",
          planHash: HASHES.plan,
          sourceHash: HASHES.source,
          destinationHash: HASHES.destination,
          secretReviewApproved: true as const,
        };
        await asyncClientError("outcome_unknown", () =>
          client.ownerCommitPortableImport(commit),
        );
        await asyncClientError("outcome_unknown", () =>
          client.ownerRecoverPortableTransactions(),
        );
      } finally {
        await server.close();
      }
      assert.eq(requests, 4);
    });

    it("rejects hostile portable responses and reports post-dispatch ambiguity without retry", async () => {
      let requests = 0;
      const server = await startServer("127.0.0.1", async (req, res) => {
        requests++;
        await requestBody(req);
        if (requests === 1) {
          sendJson(res, {
            ...portableSummary("export"),
            review: { bundle: SERVER_SECRET },
          });
          return;
        }
        if (requests === 2) {
          sendJson(res, {
            outputHash: HASHES.output,
            recordCount: 0,
            tombstoneCount: 0,
            bundle: SERVER_SECRET,
          });
          return;
        }
        if (requests === 3) {
          sendJson(
            res,
            { error: { code: "portable_conflict", message: SERVER_SECRET } },
            409,
          );
          return;
        }
        req.resume();
      });
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
          timeoutMs: 500,
        });
        await asyncClientError(
          "invalid_response",
          () => client.ownerPreviewPortableExport({ filename: "review.mem" }),
          [SERVER_SECRET],
        );
        const commit = {
          filename: "review.mem",
          planHash: HASHES.plan,
          sourceHash: HASHES.source,
          destinationHash: HASHES.destination,
          secretReviewApproved: true as const,
        };
        await asyncClientError(
          "outcome_unknown",
          () => client.ownerCommitPortableExport(commit),
          [SERVER_SECRET],
        );
        await asyncClientError(
          "http_error",
          () => client.ownerCommitPortableExport(commit),
          [SERVER_SECRET],
        );
        await asyncClientError("outcome_unknown", () =>
          client.ownerCommitPortableExport(commit, { timeoutMs: 20 }),
        );
        assert.eq(requests, 4, "portable mutations make exactly one attempt");

        const preAborted = new AbortController();
        preAborted.abort();
        await asyncClientError("aborted", () =>
          client.ownerCommitPortableExport(commit, {
            signal: preAborted.signal,
          }),
        );
        assert.eq(requests, 4, "pre-dispatch abort sends no request");
      } finally {
        await server.close();
      }

      const commit = {
        filename: "review.mem",
        planHash: HASHES.plan,
        sourceHash: HASHES.source,
        destinationHash: HASHES.destination,
        secretReviewApproved: true as const,
      };
      let targetRequests = 0;
      const target = await startServer("127.0.0.1", (_req, res) => {
        targetRequests++;
        sendJson(res, { reached: true });
      });
      const redirector = await startServer("127.0.0.1", (_req, res) => {
        res.writeHead(307, {
          location: `${target.baseUrl}/${SERVER_SECRET}?token=${TOKEN}`,
        });
        res.end();
      });
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: redirector.baseUrl,
          testOnlyToken: TOKEN,
        });
        await asyncClientError(
          "outcome_unknown",
          () => client.ownerCommitPortableExport(commit),
          [SERVER_SECRET, TOKEN, target.baseUrl],
        );
        assert.eq(
          targetRequests,
          0,
          "portable commit redirect is not followed",
        );
      } finally {
        await redirector.close();
        await target.close();
      }

      const unavailable = await startServer("127.0.0.1", (_req, res) =>
        sendJson(res, {}),
      );
      const unavailableUrl = unavailable.baseUrl;
      await unavailable.close();
      const unavailableClient = new LoopbackDaemonClient({
        baseUrl: unavailableUrl,
        testOnlyToken: TOKEN,
      });
      await asyncClientError(
        "outcome_unknown",
        () => unavailableClient.ownerCommitPortableExport(commit),
        [unavailableUrl, TOKEN],
      );

      let daemonUnknownRequests = 0;
      const daemonUnknown = await startServer("127.0.0.1", async (req, res) => {
        daemonUnknownRequests++;
        await requestBody(req);
        sendJson(
          res,
          {
            error: {
              code: "outcome_unknown",
              message: "request rejected",
            },
          },
          504,
        );
      });
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: daemonUnknown.baseUrl,
          testOnlyToken: TOKEN,
        });
        await asyncClientError("outcome_unknown", () =>
          client.ownerCommitPortableExport(commit),
        );
        assert.eq(daemonUnknownRequests, 1);
      } finally {
        await daemonUnknown.close();
      }
    });
  },
  ["integration", "security"],
);

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}
