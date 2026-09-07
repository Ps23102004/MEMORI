import { assert, describe, it } from "@memori/testkit";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import type { AddressInfo } from "node:net";

import {
  Authority,
  createDaemonServer,
  generateToken,
  writeTokenFile,
  type DaemonServer,
} from "@memori/daemon";
import { contentHashOf, type MemoryRecordV1 } from "@memori/schema";
import {
  LoopbackDaemonClient,
  MemoriClientError,
  type ClientErrorCode,
  type OwnerMemoryDetailResult,
  type OwnerMemoryListResult,
} from "@memori/api-client";
import { openBrowserOwnerSession } from "@memori/api-client/browser-owner";
import { makeMemory, isoNow } from "./helpers.ts";

const TOKEN = "test-token-00000000-00000000";
const VAULT = "vault_memread";

// ---- shared client-test plumbing (stub daemon) -----------------------------

interface RunningServer {
  baseUrl: string;
  close(): Promise<void>;
}

type Handler = (req: http.IncomingMessage, res: http.ServerResponse) => unknown;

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

function syncClientError(
  code: ClientErrorCode,
  fn: () => unknown,
): MemoriClientError {
  try {
    fn();
  } catch (error) {
    if (!(error instanceof MemoriClientError))
      throw new Error("expected a typed client error");
    assert.eq(error.code, code);
    return error;
  }
  throw new Error(`expected client error ${code}`);
}

// ---- valid wire fixtures ---------------------------------------------------

function memorySummaryRow(id = "mem_row_001"): Record<string, unknown> {
  return {
    id,
    title: `Memory ${id}`,
    type: "preference",
    status: "active",
    scope: { kind: "global" },
    sensitivity: "normal",
    verification: "user_confirmed",
    tags: ["review"],
    tagsTruncated: false,
    version: 1,
    updatedAt: isoNow(),
    contentIncluded: false,
  };
}

function memoryList(
  rows: Record<string, unknown>[] = [memorySummaryRow()],
  over: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    kind: "owner_memory_list",
    schema: "memori-owner-memories/1",
    vaultId: VAULT,
    vaultRevision: "3",
    total: rows.length,
    truncated: false,
    contentIncluded: false,
    memories: rows,
    ...over,
  };
}

function memoryRecord(id = "mem_row_001"): MemoryRecordV1 {
  const record = makeMemory({ vaultId: VAULT });
  record.id = id;
  record.title = `Memory ${id}`;
  record.contentHash = contentHashOf(record);
  return record;
}

function memoryDetail(
  record: MemoryRecordV1 = memoryRecord(),
): Record<string, unknown> {
  return {
    kind: "owner_memory_detail",
    schema: "memori-owner-memory-detail/1",
    vaultId: record.vaultId,
    vaultRevision: "3",
    memory: record,
    contentIncluded: true,
  };
}

describe("owner memory read: strict Node client parsers", () => {
  it("accepts a valid empty list response", async () => {
    const server = await startServer("127.0.0.1", (_req, res) =>
      sendJson(res, memoryList([])),
    );
    try {
      const client = new LoopbackDaemonClient({
        baseUrl: server.baseUrl,
        testOnlyToken: TOKEN,
      });
      const list = await client.ownerMemoryLibraryList();
      assert.eq(list.kind, "owner_memory_list");
      assert.eq(list.total, 0);
      assert.eq(list.memories.length, 0);
      assert.eq(list.truncated, false);
      assert.eq(list.contentIncluded, false);
      assert.eq(list.schema, "memori-owner-memories/1");
    } finally {
      await server.close();
    }
  });

  it("accepts a valid populated list and pins one explicit bounded request", async () => {
    const seen: unknown[] = [];
    const rows = [
      memorySummaryRow("mem_row_001"),
      memorySummaryRow("mem_row_002"),
    ];
    const server = await startServer("127.0.0.1", async (req, res) => {
      seen.push({
        method: req.method,
        route: req.url,
        body: JSON.parse((await requestBody(req)) || "{}"),
      });
      sendJson(res, memoryList([...rows]));
    });
    try {
      const client = new LoopbackDaemonClient({
        baseUrl: server.baseUrl,
        testOnlyToken: TOKEN,
      });
      const list = await client.ownerMemoryLibraryList({ limit: 2 });
      assert.eq(list.total, 2);
      assert.eq(list.memories.length, 2);
      assert.eq(list.memories[0]?.id, "mem_row_001");
      assert.eq(list.memories[1]?.id, "mem_row_002");
      assert.ok(!("nextCursor" in list));
      assert.eq(
        JSON.stringify(seen),
        JSON.stringify([
          {
            method: "POST",
            route: "/v1/owner/memories",
            body: { limit: 2 },
          },
        ]),
      );
    } finally {
      await server.close();
    }
  });

  it("rejects unknown top-level fields", async () => {
    const server = await startServer("127.0.0.1", (_req, res) =>
      sendJson(res, { ...memoryList(), extra: "unknown" }),
    );
    try {
      const client = new LoopbackDaemonClient({
        baseUrl: server.baseUrl,
        testOnlyToken: TOKEN,
      });
      await asyncClientError("invalid_response", () =>
        client.ownerMemoryLibraryList(),
      );
    } finally {
      await server.close();
    }
  });

  it("rejects canonicalText inside a content-free row", async () => {
    const row = {
      ...memorySummaryRow(),
      canonicalText: "must never cross the list wire",
    };
    const server = await startServer("127.0.0.1", (_req, res) =>
      sendJson(res, memoryList([row])),
    );
    try {
      const client = new LoopbackDaemonClient({
        baseUrl: server.baseUrl,
        testOnlyToken: TOKEN,
      });
      await asyncClientError(
        "invalid_response",
        () => client.ownerMemoryLibraryList(),
        ["must never cross the list wire"],
      );
    } finally {
      await server.close();
    }
  });

  it("rejects oversized titles, tags, and lists", async () => {
    const oversizedTitle = { ...memorySummaryRow(), title: "x".repeat(513) };
    const oversizedTag = {
      ...memorySummaryRow(),
      tags: ["y".repeat(129)],
    };
    const oversizedTags = {
      ...memorySummaryRow(),
      tags: ["a", "b", "c", "d", "e", "f", "g", "h", "i"],
    };
    const oversizedList = Array.from({ length: 129 }, (_unused, index) =>
      memorySummaryRow(`mem_row_${(index + 1).toString().padStart(3, "0")}`),
    );
    const payloads = [
      memoryList([oversizedTitle]),
      memoryList([oversizedTag]),
      memoryList([oversizedTags]),
      memoryList(oversizedList, { total: 129 }),
    ];
    for (const payload of payloads) {
      const server = await startServer("127.0.0.1", (_req, res) =>
        sendJson(res, payload),
      );
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });
        await asyncClientError("invalid_response", () =>
          client.ownerMemoryLibraryList({ limit: 128 }),
        );
      } finally {
        await server.close();
      }
    }
  });

  it("rejects malformed identifiers and cursors", async () => {
    const badId = memoryList([{ ...memorySummaryRow(), id: "bad id!" }]);
    const inconsistentCursor = memoryList([memorySummaryRow()], {
      total: 2,
      truncated: true,
      nextCursor: "mem_row_999",
    });
    const descending = memoryList([
      memorySummaryRow("mem_row_002"),
      memorySummaryRow("mem_row_001"),
    ]);
    for (const payload of [badId, inconsistentCursor, descending]) {
      const server = await startServer("127.0.0.1", (_req, res) =>
        sendJson(res, payload),
      );
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });
        await asyncClientError("invalid_response", () =>
          client.ownerMemoryLibraryList({ limit: 50 }),
        );
      } finally {
        await server.close();
      }
    }
  });

  it("rejects malformed dates and enums", async () => {
    const badDate = memoryList([
      { ...memorySummaryRow(), updatedAt: "2026-01-01T00:00:00Z" },
    ]);
    const badStatus = memoryList([
      { ...memorySummaryRow(), status: "archived" },
    ]);
    const badVerification = memoryList([
      { ...memorySummaryRow(), verification: "maybe" },
    ]);
    const badScope = memoryList([
      { ...memorySummaryRow(), scope: { kind: "global", id: "mem_x" } },
    ]);
    for (const payload of [badDate, badStatus, badVerification, badScope]) {
      const server = await startServer("127.0.0.1", (_req, res) =>
        sendJson(res, payload),
      );
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });
        await asyncClientError("invalid_response", () =>
          client.ownerMemoryLibraryList(),
        );
      } finally {
        await server.close();
      }
    }
  });

  it("keeps first-page totals and truncation truthful", async () => {
    const rows = [
      memorySummaryRow("mem_row_001"),
      memorySummaryRow("mem_row_002"),
      memorySummaryRow("mem_row_003"),
    ];
    const truthful = memoryList(rows.slice(0, 2), {
      total: 3,
      truncated: true,
      nextCursor: "mem_row_002",
    });
    const wrongCount = memoryList(rows.slice(0, 2), {
      total: 3,
      truncated: true,
      nextCursor: "mem_row_002",
    });
    const lyingTruncation = memoryList(rows, { total: 3, truncated: false });
    const server = await startServer("127.0.0.1", (req, res) => {
      const url = req.url ?? "";
      if (url.includes("cursor=void")) sendJson(res, wrongCount);
      else if (url.includes("cursor=lie")) sendJson(res, lyingTruncation);
      else sendJson(res, truthful);
    });
    try {
      const client = new LoopbackDaemonClient({
        baseUrl: server.baseUrl,
        testOnlyToken: TOKEN,
      });
      const page = await client.ownerMemoryLibraryList({ limit: 2 });
      assert.eq(page.total, 3);
      assert.eq(page.truncated, true);
      assert.eq(page.nextCursor, "mem_row_002");
      const next = await client.ownerMemoryLibraryList({
        limit: 2,
        cursor: "mem_row_002",
      });
      assert.eq(
        next.memories.length,
        2,
        "cursor pages carry weaker invariants",
      );
    } finally {
      await server.close();
    }
    // The strict first-page invariant itself is enforced elsewhere via wrong
    // counts; verify a short page claiming no truncation is rejected.
    const strictServer = await startServer("127.0.0.1", (_req, res) =>
      sendJson(
        res,
        memoryList(rows.slice(0, 2), { total: 3, truncated: false }),
      ),
    );
    try {
      const client = new LoopbackDaemonClient({
        baseUrl: strictServer.baseUrl,
        testOnlyToken: TOKEN,
      });
      await asyncClientError("invalid_response", () =>
        client.ownerMemoryLibraryList({ limit: 2 }),
      );
    } finally {
      await strictServer.close();
    }
  });

  it("accepts a valid bounded detail and revalidates the canonical record", async () => {
    const record = memoryRecord("mem_row_001");
    const server = await startServer("127.0.0.1", (req, res) => {
      if (req.url === "/v1/owner/memories/mem_row_001")
        sendJson(res, memoryDetail(record));
      else sendJson(res, { error: { code: "not_found" } }, 404);
    });
    try {
      const client = new LoopbackDaemonClient({
        baseUrl: server.baseUrl,
        testOnlyToken: TOKEN,
      });
      const detail: OwnerMemoryDetailResult =
        await client.ownerMemoryLibraryDetail("mem_row_001");
      assert.eq(detail.kind, "owner_memory_detail");
      assert.eq(detail.contentIncluded, true);
      assert.eq(JSON.stringify(detail.memory), JSON.stringify(record));
    } finally {
      await server.close();
    }
  });

  it("rejects a returned record whose id differs from the request", async () => {
    const record = memoryRecord("mem_row_002");
    const server = await startServer("127.0.0.1", (_req, res) =>
      sendJson(res, memoryDetail(record)),
    );
    try {
      const client = new LoopbackDaemonClient({
        baseUrl: server.baseUrl,
        testOnlyToken: TOKEN,
      });
      await asyncClientError(
        "invalid_response",
        () => client.ownerMemoryLibraryDetail("mem_row_001"),
        ["mem_row_002"],
      );
    } finally {
      await server.close();
    }
  });

  it("rejects malformed canonical record data and unknown detail fields", async () => {
    const tampered = memoryRecord("mem_row_001");
    tampered.canonicalText = "tampered without rehashing";
    const unknownProvenance = memoryRecord("mem_row_001");
    unknownProvenance.provenance = [
      ...unknownProvenance.provenance,
      { sourceType: "manual", observedAt: isoNow(), extra: true },
    ] as MemoryRecordV1["provenance"];
    const payloads: unknown[] = [
      memoryDetail(tampered),
      memoryDetail(unknownProvenance),
      { ...memoryDetail(), extra: "unknown" },
    ];
    for (const payload of payloads) {
      const server = await startServer("127.0.0.1", (_req, res) =>
        sendJson(res, payload),
      );
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: server.baseUrl,
          testOnlyToken: TOKEN,
        });
        await asyncClientError("invalid_response", () =>
          client.ownerMemoryLibraryDetail("mem_row_001"),
        );
      } finally {
        await server.close();
      }
    }
  });

  it("rejects unsafe detail paths and forbidden request fields locally", async () => {
    let requests = 0;
    const server = await startServer("127.0.0.1", (req) => {
      requests++;
      req.resume();
    });
    try {
      const client = new LoopbackDaemonClient({
        baseUrl: server.baseUrl,
        testOnlyToken: TOKEN,
      });
      await asyncClientError("invalid_client_options", () =>
        client.ownerMemoryLibraryDetail("../route-escape"),
      );
      await asyncClientError("invalid_client_options", () =>
        client.ownerMemoryLibraryDetail("mem/separator"),
      );
      await asyncClientError("invalid_client_options", () =>
        client.ownerMemoryLibraryList({
          assistantId: "assistant_attacker",
        } as never),
      );
      await asyncClientError("invalid_client_options", () =>
        client.ownerMemoryLibraryList({ nowIso: isoNow() } as never),
      );
      await asyncClientError("invalid_client_options", () =>
        client.ownerMemoryLibraryList({ limit: 129 }),
      );
      assert.eq(requests, 0, "invalid requests never dispatch");
    } finally {
      await server.close();
    }
  });

  it("leaves the browser-owner session surface unchanged in this slice", async () => {
    const fetchImpl = async (
      _input: unknown,
      init?: RequestInit,
    ): Promise<Response> => {
      const method = init?.method ?? "GET";
      if (method === "GET")
        return new Response(
          JSON.stringify({
            vault: { id: VAULT, indexRevision: 0, available: true },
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
          { status: 200, headers: { "content-type": "application/json" } },
        );
      return new Response("{}", {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const opened = await openBrowserOwnerSession(
      "http://127.0.0.1:8787",
      "credential-for-browser-surface-probe",
      {
        pageOrigin: "http://127.0.0.1:4173",
        serviceWorkerControlled: false,
        fetchImpl,
      },
    );
    assert.eq(opened.ok, true);
    if (!opened.ok) return;
    const session = opened.value.session;
    assert.eq("ownerMemoryLibraryList" in session, false);
    assert.eq("ownerMemoryLibraryDetail" in session, false);
    assert.eq(typeof session.ownerMemoryMap, "function");
    assert.eq(typeof session.ownerMemoryRerank, "function");
    assert.eq(typeof session.proposalList, "function");
    session.close();
  });

  it("exposes the authenticated owner memory map and rerank methods", async () => {
    const calls: Array<{ method: string; path: string; body?: string }> = [];
    const map = {
      kind: "owner_memory_map",
      schema: "memori-owner-memory-map/1",
      schemaVersion: 1,
      vaultId: VAULT,
      vaultRevision: "3",
      total: 1,
      counts: {
        byType: { preference: 1 },
        byScope: { global: 1 },
        bySensitivity: { normal: 1 },
        byStatus: { active: 1 },
      },
      clusters: {
        "type-0123456789abcdef": {
          clusterId: "type-0123456789abcdef",
          label: "Preferences",
          count: 1,
          typeCounts: { preference: 1 },
          scopeCounts: { global: 1 },
          sensitivityCounts: { normal: 1 },
          statusCounts: { active: 1 },
          recency: {
            newestCreatedAt: null,
            oldestCreatedAt: null,
            newestUpdatedAt: null,
            oldestUpdatedAt: null,
          },
          importance: { min: 0.2, max: 0.8, avg: 0.5 },
        },
      },
    };
    const rerank = {
      kind: "owner_memory_rerank",
      schema: "memori-owner-memory-rerank/1",
      vaultId: VAULT,
      vaultRevision: "3",
      query: "Test",
      items: [
        {
          id: "mem_row_001",
          score: 0.5,
          deterministicScore: 0.5,
        },
      ],
      diagnostic: {
        applied: false,
        provider: "none",
        candidateCount: 1,
        fallbackReason: "provider_disabled",
        durationMs: 0,
      },
    };
    const fetchImpl = async (
      input: unknown,
      init?: RequestInit,
    ): Promise<Response> => {
      const url = new URL(String(input));
      calls.push({
        method: init?.method ?? "GET",
        path: url.pathname,
        ...(init?.body === undefined ? {} : { body: String(init.body) }),
      });
      if (url.pathname === "/status")
        return new Response(
          JSON.stringify({
            vault: { id: VAULT, indexRevision: 3, available: true },
            counts: {
              records: 1,
              policies: 0,
              handoffs: 0,
              tombstones: 0,
              proposals: 0,
              receipts: 0,
            },
            provider: { id: "none", ok: true },
            loopback: true,
          }),
          { status: 200 },
        );
      if (url.pathname === "/v1/csrf")
        return new Response(JSON.stringify({ csrfToken: "a".repeat(64) }), {
          status: 200,
        });
      if (url.pathname === "/v1/owner/memory-map")
        return new Response(JSON.stringify(map), { status: 200 });
      if (url.pathname === "/v1/owner/memory-rerank")
        return new Response(JSON.stringify(rerank), { status: 200 });
      return new Response("{}", { status: 404 });
    };
    const opened = await openBrowserOwnerSession(
      "http://127.0.0.1:8787",
      "credential-for-browser-memory-methods",
      {
        pageOrigin: "http://127.0.0.1:4173",
        serviceWorkerControlled: false,
        fetchImpl,
      },
    );
    assert.eq(opened.ok, true);
    if (!opened.ok) return;
    try {
      const mapResult = await opened.value.session.ownerMemoryMap();
      assert.eq(mapResult.ok, true);
      if (!mapResult.ok) return;
      assert.eq(mapResult.value.total, 1);
      const rerankResult = await opened.value.session.ownerMemoryRerank({
        query: "Test",
        candidateIds: ["mem_row_001"],
        model: "gemma4:e2b-mlx",
      });
      assert.eq(rerankResult.ok, true);
      if (!rerankResult.ok) return;
      assert.eq(rerankResult.value.items[0]?.id, "mem_row_001");
      assert.eq(
        JSON.stringify(calls.map(({ method, path }) => ({ method, path }))),
        JSON.stringify([
          { method: "GET", path: "/status" },
          { method: "GET", path: "/v1/owner/memory-map" },
          { method: "GET", path: "/v1/csrf" },
          { method: "POST", path: "/v1/owner/memory-rerank" },
        ]),
      );
      const rerankCall = calls.find(
        (call) => call.path === "/v1/owner/memory-rerank",
      );
      assert.eq(
        rerankCall?.body,
        JSON.stringify({
          query: "Test",
          candidateIds: ["mem_row_001"],
          model: "gemma4:e2b-mlx",
        }),
      );
    } finally {
      opened.value.session.close();
    }
  });
});

// ---- integration against a real disposable daemon ---------------------------

interface Fixture {
  base: string;
  root: string;
  vaultId: string; // fixed "vault_local" default used by every fixture
  authority: Authority;
  daemon: DaemonServer;
  ownerToken: string;
  assistantToken: string;
  close(): Promise<void>;
}

const LOCAL_ORIGIN = "http://127.0.0.1:3211";

async function fixture(
  options: { allowedOrigins?: string[] } = {},
): Promise<Fixture> {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "memori-memread-"));
  const root = path.join(base, "vault");
  let daemon: DaemonServer | undefined;
  try {
    const authority = new Authority({ root, createIfMissing: true });
    authority.open();
    const ownerToken = generateToken();
    writeTokenFile(root, "owner", ownerToken);
    const policy = await authority.createPolicy({
      assistantId: "assistant_memread",
      displayName: "Memory read test assistant",
      sensitivityCeiling: "private",
      allowedPurposes: ["review"],
    });
    daemon = await createDaemonServer(authority, {
      host: "127.0.0.1",
      port: 0,
      ...(options.allowedOrigins === undefined
        ? {}
        : { allowedOrigins: options.allowedOrigins }),
    });
    return {
      base,
      root,
      vaultId: "vault_local",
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

async function createRecord(
  f: Fixture,
  over: Partial<MemoryRecordV1> & { canonicalText: string },
): Promise<MemoryRecordV1> {
  const record = makeMemory({ vaultId: f.vaultId, ...over });
  await f.authority.createDurableRecord(record);
  return record;
}

async function assertPortReusable(port: number): Promise<void> {
  const server = net.createServer();
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", () => {
        server.off("error", reject);
        resolve();
      });
    });
  } finally {
    if (server.listening)
      await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe(
  "owner memory read: daemon integration",
  () => {
    it("lists content-free summaries for the owner", async () => {
      const f = await fixture();
      try {
        const first = await createRecord(f, {
          canonicalText: "owner list probe alpha marker",
          tags: [
            "alpha",
            "beta",
            "gamma",
            "delta",
            "epsilon",
            "zeta",
            "eta",
            "theta",
            "iota",
          ],
        });
        const second = await createRecord(f, {
          canonicalText: "owner list probe beta marker",
        });
        const client = new LoopbackDaemonClient({
          baseUrl: f.daemon.url,
          testOnlyToken: f.ownerToken,
        });
        const list = await client.ownerMemoryLibraryList();
        assert.eq(list.total, 2);
        assert.eq(list.truncated, false);
        assert.eq(list.vaultRevision, f.authority.vaultRevision);
        const ids = list.memories.map((memory) => memory.id);
        assert.eq(JSON.stringify(ids), JSON.stringify([...ids].sort()));
        const row = list.memories.find((memory) => memory.id === first.id);
        if (row === undefined)
          throw new Error("expected the created record row");
        assert.eq(row.title, first.title);
        assert.eq(row.type, first.type);
        assert.eq(row.status, first.status);
        assert.eq(row.sensitivity, first.sensitivity);
        assert.eq(row.verification, first.verification);
        assert.eq(row.version, first.version);
        assert.eq(row.updatedAt, first.updatedAt);
        assert.eq(
          JSON.stringify(row.tags),
          JSON.stringify([
            "alpha",
            "beta",
            "gamma",
            "delta",
            "epsilon",
            "zeta",
            "eta",
            "theta",
          ]),
        );
        assert.eq(row.tagsTruncated, true);
        assert.eq(row.contentIncluded, false);
        const serialized = JSON.stringify(list.memories);
        assert.ok(
          !serialized.includes("owner list probe alpha marker"),
          "the list projection is content-free",
        );
        assert.ok(!serialized.includes("canonicalText"));
        const other = list.memories.find((memory) => memory.id === second.id);
        if (other === undefined) throw new Error("expected the second row");
        assert.eq(other.tagsTruncated, false);
      } finally {
        await f.close();
      }
    });

    it("searches through the FTS projection and filters deterministically", async () => {
      const f = await fixture();
      try {
        const hit = await createRecord(f, {
          canonicalText: "zephyr lexical marker for owner search",
          tags: ["review"],
        });
        await createRecord(f, {
          canonicalText: "unrelated shoreline weather",
          tags: ["review"],
        });
        const client = new LoopbackDaemonClient({
          baseUrl: f.daemon.url,
          testOnlyToken: f.ownerToken,
        });
        const search = await client.ownerMemoryLibraryList({
          query: "zephyr",
        });
        assert.eq(search.total, 1);
        assert.eq(search.memories[0]?.id, hit.id);
        const miss = await client.ownerMemoryLibraryList({
          query: "nonexistent-term",
        });
        assert.eq(miss.total, 0);
        assert.eq(miss.memories.length, 0);
        const filtered = await client.ownerMemoryLibraryList({
          type: "preference",
          sensitivity: "normal",
          status: "active",
          tag: "review",
        });
        assert.eq(filtered.total, 2, "all synthetic records match the filter");
        const scopedMiss = await client.ownerMemoryLibraryList({
          scope: { kind: "project", id: "project_none" },
        });
        assert.eq(scopedMiss.total, 0);
      } finally {
        await f.close();
      }
    });

    it("paginates truthfully with deterministic cursors", async () => {
      const f = await fixture();
      try {
        const records = [
          await createRecord(f, { canonicalText: "pagination probe one" }),
          await createRecord(f, { canonicalText: "pagination probe two" }),
          await createRecord(f, { canonicalText: "pagination probe three" }),
        ];
        const expected = records.map((record) => record.id).sort();
        const client = new LoopbackDaemonClient({
          baseUrl: f.daemon.url,
          testOnlyToken: f.ownerToken,
        });
        const pageOne = await client.ownerMemoryLibraryList({ limit: 2 });
        assert.eq(pageOne.total, 3);
        assert.eq(pageOne.truncated, true);
        assert.eq(
          JSON.stringify(pageOne.memories.map((memory) => memory.id)),
          JSON.stringify(expected.slice(0, 2)),
        );
        assert.eq(pageOne.nextCursor, expected[1]);
        const pageTwo = await client.ownerMemoryLibraryList({
          limit: 2,
          cursor: pageOne.nextCursor,
        });
        assert.eq(pageTwo.total, 3);
        assert.eq(pageTwo.truncated, false);
        assert.eq(
          JSON.stringify(pageTwo.memories.map((memory) => memory.id)),
          JSON.stringify(expected.slice(2)),
        );
        assert.ok(!("nextCursor" in pageTwo));
      } finally {
        await f.close();
      }
    });

    it("returns exactly the explicitly requested record through detail", async () => {
      const f = await fixture();
      try {
        const target = await createRecord(f, {
          canonicalText: "explicit owner detail disclosure text",
        });
        const client = new LoopbackDaemonClient({
          baseUrl: f.daemon.url,
          testOnlyToken: f.ownerToken,
        });
        const detail = await client.ownerMemoryLibraryDetail(target.id);
        assert.eq(detail.memory.id, target.id);
        assert.eq(detail.memory.canonicalText, target.canonicalText);
        assert.eq(detail.contentIncluded, true);
        assert.eq(detail.vaultId, f.vaultId);
        const missing = await request(
          f.daemon,
          "GET",
          `/v1/owner/memories/mem_does_not_exist`,
          { authorization: `Bearer ${f.ownerToken}` },
        );
        assert.eq(missing.status, 404);
        assert.eq(errorCodeOf(jsonOf(missing)), "not_found");
      } finally {
        await f.close();
      }
    });

    it("omits tombstoned records from list, search, and detail", async () => {
      const f = await fixture();
      try {
        const doomed = await createRecord(f, {
          canonicalText: "doomed quantum filament tombstone probe",
        });
        const survivor = await createRecord(f, {
          canonicalText: "surviving quantum filament record",
        });
        const client = new LoopbackDaemonClient({
          baseUrl: f.daemon.url,
          testOnlyToken: f.ownerToken,
        });
        const before = await client.ownerMemoryLibraryList({
          query: "quantum",
        });
        assert.eq(before.total, 2);
        const deletion = await f.authority.deleteMemory(
          doomed.id,
          "owner memory read test deletion",
        );
        assert.ok(deletion.tombstoned);
        assert.ok(deletion.indexPurged);
        const afterList = await client.ownerMemoryLibraryList();
        assert.eq(afterList.total, 1);
        assert.eq(afterList.memories[0]?.id, survivor.id);
        const afterSearch = await client.ownerMemoryLibraryList({
          query: "doomed",
        });
        assert.eq(afterSearch.total, 0);
        const tombstonedDetail = await request(
          f.daemon,
          "GET",
          `/v1/owner/memories/${doomed.id}`,
          { authorization: `Bearer ${f.ownerToken}` },
        );
        assert.eq(tombstonedDetail.status, 404);
        assert.eq(errorCodeOf(jsonOf(tombstonedDetail)), "not_found");
      } finally {
        await f.close();
      }
    });

    it("requires owner authentication before existence disclosure", async () => {
      const f = await fixture();
      try {
        const secret = await createRecord(f, {
          canonicalText: "authentication ordering probe record",
        });
        const missingAuth = await request(
          f.daemon,
          "GET",
          `/v1/owner/memories/${secret.id}`,
        );
        assert.eq(missingAuth.status, 401);
        assert.eq(errorCodeOf(jsonOf(missingAuth)), "unauthenticated");
        const invalidAuth = await request(
          f.daemon,
          "GET",
          `/v1/owner/memories/${secret.id}`,
          {
            authorization: "Bearer wrong-token",
          },
        );
        assert.eq(invalidAuth.status, 401);
        const assistantDetail = await request(
          f.daemon,
          "GET",
          `/v1/owner/memories/${secret.id}`,
          { authorization: `Bearer ${f.assistantToken}` },
        );
        assert.eq(assistantDetail.status, 403);
        assert.eq(errorCodeOf(jsonOf(assistantDetail)), "owner_required");
        const assistantList = await request(
          f.daemon,
          "POST",
          "/v1/owner/memories",
          { authorization: `Bearer ${f.assistantToken}` },
          "{}",
        );
        assert.eq(assistantList.status, 403);
        assert.eq(errorCodeOf(jsonOf(assistantList)), "owner_required");
        const anonymousList = await request(
          f.daemon,
          "POST",
          "/v1/owner/memories",
          {},
          "{}",
        );
        assert.eq(anonymousList.status, 401);
        // Existence is disclosed only after owner authentication succeeded.
        const nonexistent = await request(
          f.daemon,
          "GET",
          "/v1/owner/memories/mem_not_present",
          { authorization: `Bearer ${f.ownerToken}` },
        );
        assert.eq(nonexistent.status, 404);
        const nonexistentNoAuth = await request(
          f.daemon,
          "GET",
          "/v1/owner/memories/mem_not_present",
        );
        assert.eq(nonexistentNoAuth.status, 401);
        // An unconfigured browser origin is rejected before authentication.
        const browserOriginNoCsrf = await request(
          f.daemon,
          "POST",
          "/v1/owner/memories",
          {
            authorization: `Bearer ${f.ownerToken}`,
            origin: LOCAL_ORIGIN,
          },
          "{}",
        );
        assert.eq(browserOriginNoCsrf.status, 403);
        assert.eq(errorCodeOf(jsonOf(browserOriginNoCsrf)), "csrf_rejected");
      } finally {
        await f.close();
      }
    });

    it("rejects invalid request bodies, oversized requests, and malformed JSON", async () => {
      const f = await fixture();
      try {
        const ownerHeaders = { authorization: `Bearer ${f.ownerToken}` };
        for (const body of [
          JSON.stringify({ unknown: true }),
          JSON.stringify({ assistantId: "assistant_attacker" }),
          JSON.stringify({ nowIso: isoNow() }),
          JSON.stringify({ query: "" }),
          JSON.stringify({ limit: 0 }),
          JSON.stringify({ limit: 129 }),
          JSON.stringify({ scope: { kind: "project" } }),
          JSON.stringify({ type: "diary" }),
        ]) {
          const rejected = await request(
            f.daemon,
            "POST",
            "/v1/owner/memories",
            ownerHeaders,
            body,
          );
          assert.eq(rejected.status, 400, body);
          assert.eq(errorCodeOf(jsonOf(rejected)), "invalid_request");
        }
        const oversized = await request(
          f.daemon,
          "POST",
          "/v1/owner/memories",
          ownerHeaders,
          JSON.stringify({ query: "x".repeat(4097) }),
        );
        assert.eq(oversized.status, 413);
        assert.eq(errorCodeOf(jsonOf(oversized)), "payload_too_large");
        const malformed = await request(
          f.daemon,
          "POST",
          "/v1/owner/memories",
          ownerHeaders,
          "{",
        );
        assert.eq(malformed.status, 400);
        assert.eq(errorCodeOf(jsonOf(malformed)), "malformed_json");
        const tooManyTokens = Array.from(
          { length: 65 },
          (_unused, index) => `tok${index}`,
        ).join(" ");
        const hostileQuery = await request(
          f.daemon,
          "POST",
          "/v1/owner/memories",
          ownerHeaders,
          JSON.stringify({ query: tooManyTokens }),
        );
        assert.eq(hostileQuery.status, 400);
        assert.eq(errorCodeOf(jsonOf(hostileQuery)), "invalid_request");
      } finally {
        await f.close();
      }
    });

    it("rejects unsafe memory identifiers without leaking", async () => {
      const f = await fixture();
      try {
        const ownerHeaders = { authorization: `Bearer ${f.ownerToken}` };
        for (const unsafe of [
          "/v1/owner/memories/bad..id",
          "/v1/owner/memories/mem%2Fescape",
          "/v1/owner/memories/",
          "/v1/owner/memories/owner",
          "/v1/owner/memories/tmpfile",
        ]) {
          const response = await request(f.daemon, "GET", unsafe, ownerHeaders);
          assert.ok(
            response.status === 400 || response.status === 404,
            `${unsafe} must be rejected safely`,
          );
          const body = response.body.toString("utf8");
          assert.ok(!body.includes(".."), "no path detail leaks");
          assert.ok(!body.includes("/"), "no route detail leaks");
        }
        // GET on the list route is not the accepted search method.
        const wrongMethod = await request(
          f.daemon,
          "GET",
          "/v1/owner/memories",
          ownerHeaders,
        );
        assert.eq(wrongMethod.status, 404);
      } finally {
        await f.close();
      }
    });

    it("closes corrupted record detail without leaking memory text", async () => {
      const f = await fixture();
      try {
        const record = await createRecord(f, {
          canonicalText: "corruption probe canonical text zqx",
        });
        const file = path.join(f.root, "memories", `${record.id}.md`);
        const rendered = fs.readFileSync(file, "utf8");
        const tampered = rendered.replace(
          "corruption probe canonical text zqx",
          "tampered canonical text zqx",
        );
        fs.writeFileSync(file, tampered, "utf8");
        const response = await request(
          f.daemon,
          "GET",
          `/v1/owner/memories/${record.id}`,
          {
            authorization: `Bearer ${f.ownerToken}`,
          },
        );
        assert.eq(response.status, 503);
        assert.eq(errorCodeOf(jsonOf(response)), "memory_unavailable");
        const body = response.body.toString("utf8");
        assert.ok(!body.includes("zqx"), "no canonical text leaks");
        assert.ok(!body.includes(record.id), "no identifier leaks");
      } finally {
        await f.close();
      }
    });

    it("requires the browser CSRF ceremony on the search POST", async () => {
      const f = await fixture({ allowedOrigins: [LOCAL_ORIGIN] });
      try {
        const browserHeaders = {
          authorization: `Bearer ${f.ownerToken}`,
          origin: LOCAL_ORIGIN,
        };
        const noToken = await request(
          f.daemon,
          "POST",
          "/v1/owner/memories",
          browserHeaders,
          "{}",
        );
        assert.eq(noToken.status, 403);
        assert.eq(errorCodeOf(jsonOf(noToken)), "csrf_rejected");
        const ceremony = await request(
          f.daemon,
          "GET",
          "/v1/csrf",
          browserHeaders,
        );
        assert.eq(ceremony.status, 200);
        const csrfToken = (jsonOf(ceremony) as { csrfToken?: unknown })
          .csrfToken;
        assert.eq(typeof csrfToken, "string");
        const firstCookie = ceremony.headers["set-cookie"]?.[0];
        if (firstCookie === undefined)
          throw new Error("csrf ceremony set no cookie");
        const cookieHeader = firstCookie.split(";")[0] ?? "";
        if (!cookieHeader.includes("memoriCsrf_"))
          throw new Error("csrf cookie is not the expected name");
        const authorized = await request(
          f.daemon,
          "POST",
          "/v1/owner/memories",
          {
            ...browserHeaders,
            cookie: cookieHeader,
            "x-csrf-token": String(csrfToken),
          },
          JSON.stringify({ limit: 10 }),
        );
        assert.eq(authorized.status, 200);
        const body = jsonOf(authorized);
        assert.eq(body.kind, "owner_memory_list");
        // The CSRF value is single-use: replay is rejected.
        const replay = await request(
          f.daemon,
          "POST",
          "/v1/owner/memories",
          {
            ...browserHeaders,
            cookie: cookieHeader,
            "x-csrf-token": String(csrfToken),
          },
          JSON.stringify({ limit: 10 }),
        );
        assert.eq(replay.status, 403);
        assert.eq(errorCodeOf(jsonOf(replay)), "csrf_rejected");
      } finally {
        await f.close();
      }
    });

    it("shuts down cleanly and releases the port", async () => {
      const f = await fixture();
      const port = f.daemon.port;
      await f.close();
      await assertPortReusable(port);
    });
  },
  ["integration", "security"],
);
