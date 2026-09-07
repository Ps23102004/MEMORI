import { describe, it, assert } from "@memori/testkit";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { createRequire, syncBuiltinESMExports } from "node:module";

import {
  Authority,
  AuthorityError,
  createDaemonServer,
  generateToken,
  readTokenFile,
  runDaemon,
  tokensDir,
  writeTokenFile,
  type CreateDaemonOptions,
  type DaemonServer,
} from "@memori/daemon";
import type { LocalInferenceProvider } from "@memori/inference";
import {
  contentHashOf,
  MAX_MEMORY_RECORD_BYTES,
  type MemoryProposalV1,
} from "@memori/schema";
import { tombstoneLog } from "@memori/audit";
import { vaultPaths } from "@memori/vault";
import { makeMemory, isoNow } from "./helpers.ts";

interface Fixture {
  base: string;
  root: string;
  authority: Authority;
  daemon: DaemonServer;
  ownerToken: string;
  assistantToken: string;
  close(): Promise<void>;
}

interface PortableFixture extends Fixture {
  inbox: string;
  outbox: string;
}

interface BackupFixture extends Fixture {
  restoreParent: string;
}

interface Response {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

const LOCAL_ORIGIN = "http://localhost:3210";
const ALT_LOCAL_ORIGIN = "http://127.0.0.1:3211";
const SECRET = "HTTP_FIXTURE_SECRET_7d7c9a";

async function fixture(options: CreateDaemonOptions = {}): Promise<Fixture> {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "memori-http-"));
  const root = path.join(base, "vault");
  let daemon: DaemonServer | undefined;
  try {
    const authority = new Authority({ root, createIfMissing: true });
    authority.open();
    const ownerToken = generateToken();
    writeTokenFile(root, "owner", ownerToken);
    const policy = await authority.createPolicy({
      assistantId: "assistant_http",
      displayName: "HTTP test assistant",
      sensitivityCeiling: "private",
      allowedPurposes: ["review"],
    });
    daemon = await createDaemonServer(authority, {
      host: "127.0.0.1",
      port: 0,
      ...options,
    });
    return {
      base,
      root,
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

async function portableFixture(
  options: CreateDaemonOptions = {},
): Promise<PortableFixture> {
  const base = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "memori-http-portable-")),
  );
  const root = path.join(base, "vault");
  const inbox = path.join(base, "portable inbox");
  const outbox = path.join(base, "portable outbox");
  fs.mkdirSync(inbox, { mode: 0o700 });
  fs.mkdirSync(outbox, { mode: 0o700 });
  if (process.platform !== "win32") {
    fs.chmodSync(inbox, 0o700);
    fs.chmodSync(outbox, 0o700);
  }
  let daemon: DaemonServer | undefined;
  try {
    const authority = new Authority({ root, createIfMissing: true });
    authority.open();
    const ownerToken = generateToken();
    writeTokenFile(root, "owner", ownerToken);
    const policy = await authority.createPolicy({
      assistantId: "assistant_http",
      displayName: "HTTP test assistant",
      sensitivityCeiling: "private",
      allowedPurposes: ["review"],
    });
    daemon = await createDaemonServer(authority, {
      host: "127.0.0.1",
      port: 0,
      ...options,
      portableInboxDirectory: inbox,
      portableOutboxDirectory: outbox,
    });
    return {
      base,
      root,
      inbox,
      outbox,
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

async function backupFixture(
  options: CreateDaemonOptions = {},
): Promise<BackupFixture> {
  const base = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "memori-http-backup-")),
  );
  const root = path.join(base, "vault");
  const restoreParent = path.join(base, "restore parent");
  fs.mkdirSync(restoreParent, { mode: 0o700 });
  if (process.platform !== "win32") fs.chmodSync(restoreParent, 0o700);
  let daemon: DaemonServer | undefined;
  try {
    const authority = new Authority({ root, createIfMissing: true });
    authority.open();
    const ownerToken = generateToken();
    writeTokenFile(root, "owner", ownerToken);
    const policy = await authority.createPolicy({
      assistantId: "assistant_http_backup",
      displayName: "HTTP backup test assistant",
      sensitivityCeiling: "private",
      allowedPurposes: ["review"],
    });
    daemon = await createDaemonServer(authority, {
      host: "127.0.0.1",
      port: 0,
      ...options,
      restoreParentDirectory: restoreParent,
    });
    return {
      base,
      root,
      restoreParent,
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

interface BackupRouteAuthority {
  backupStatus(
    caller: unknown,
    filename: string,
  ):
    | { status: "unknown" }
    | {
        status: "published";
        publication: {
          filename: string;
          vaultId: string;
          sourceRevision: number;
          byteLength: number;
          fileHash: string;
        };
      };
  previewIsolatedRestore(
    caller: unknown,
    input: {
      backupFilename: string;
      destinationParent: string;
      destinationName: string;
    },
    binding: { path: string; dev: bigint; ino: bigint },
  ): Promise<Record<string, unknown>>;
  commitIsolatedRestore(
    caller: unknown,
    input: {
      backupFilename: string;
      destinationParent: string;
      destinationName: string;
      planHash: string;
      backupHash: string;
      destinationHash: string;
      plaintextReviewApproved: true;
    },
    binding: { path: string; dev: bigint; ino: bigint },
  ): Promise<Record<string, unknown>>;
  recoverIsolatedRestoreDestination(
    caller: unknown,
    input: {
      destinationParent: string;
      destinationName: string;
      planHash: string;
      backupHash: string;
    },
    binding: { path: string; dev: bigint; ino: bigint },
  ): Promise<Record<string, unknown>>;
  isolatedRestoreStatus(
    caller: unknown,
    input: {
      destinationParent: string;
      destinationName: string;
      planHash: string;
      backupHash: string;
    },
    binding: { path: string; dev: bigint; ino: bigint },
  ):
    | { status: "unknown" | "pending" | "unavailable" }
    | {
        status: "committed" | "cleanup_pending";
        result: Record<string, unknown>;
      };
}

function backupRouteAuthority(authority: Authority): BackupRouteAuthority {
  return authority as unknown as BackupRouteAuthority;
}

function restorePreview(planHash = "a".repeat(64)): Record<string, unknown> {
  return {
    schema: "memori-backup-restore-plan/1",
    operation: "restore",
    vaultId: "vault_backup_http",
    sourceRevision: 2,
    backupByteLength: 2048,
    backupHash: "b".repeat(64),
    destinationHash: "c".repeat(64),
    planHash,
    counts: { records: 1, policies: 1, tombstones: 0 },
    encryption: "plaintext",
    contentIncluded: false,
    overwrite: false,
    committable: true,
  };
}

function restoreCommit(
  status: "committed" | "cleanup_pending" = "committed",
): Record<string, unknown> {
  return {
    status,
    result: {
      vaultId: "vault_backup_http",
      sourceRevision: 2,
      backupByteLength: 2048,
      backupHash: "b".repeat(64),
      recordCount: 1,
      policyCount: 1,
      tombstoneCount: 0,
    },
  };
}

async function cleanupAll(
  ...actions: Array<() => Promise<void>>
): Promise<void> {
  let failure: unknown;
  for (const action of actions) {
    try {
      await action();
    } catch (error) {
      failure ??= error;
    }
  }
  if (failure !== undefined) throw failure;
}

function auth(token: string): http.OutgoingHttpHeaders {
  return { authorization: `Bearer ${token}` };
}

function request(
  daemon: DaemonServer,
  method: string,
  pathname: string,
  headers: http.OutgoingHttpHeaders = {},
  body?: Buffer | string,
  addContentLength = true,
): Promise<Response> {
  const payload =
    body === undefined
      ? undefined
      : typeof body === "string"
        ? Buffer.from(body)
        : body;
  const outgoing = { ...headers };
  if (payload !== undefined) {
    outgoing["content-type"] ??= "application/json";
    if (addContentLength) outgoing["content-length"] ??= String(payload.length);
  }
  return new Promise((resolve, reject) => {
    const req = http.request(
      new URL(pathname, daemon.url),
      {
        method,
        headers: outgoing,
        agent: false,
      },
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

function jsonBody(response: Response): Record<string, unknown> {
  return JSON.parse(response.body.toString("utf8"));
}

function persistedProposal(
  id: string,
  over: Partial<MemoryProposalV1> = {},
): MemoryProposalV1 {
  return {
    schemaVersion: 1,
    id,
    operation: "create",
    candidate: {
      canonicalText: "OWNER_PROPOSAL_CANONICAL_SECRET",
      title: "Owner proposal title",
      type: "preference",
      scope: { kind: "global" },
      sensitivity: "private",
      tags: ["review"],
    },
    rationale: "OWNER_PROPOSAL_RATIONALE_SECRET",
    confidence: 0.75,
    source: {
      assistantId: "assistant_http",
      excerpt: "OWNER_PROPOSAL_EXCERPT_SECRET",
      sourceHash: "d".repeat(64),
      createdAt: isoNow(),
    },
    duplicateCandidateIds: [],
    conflictCandidateIds: [],
    sensitivityFlags: [],
    status: "pending",
    ...over,
  };
}

function writePersistedProposal(
  root: string,
  proposal: MemoryProposalV1,
): void {
  const file = path.join(vaultPaths(root).proposals, `${proposal.id}.json`);
  fs.writeFileSync(file, JSON.stringify(proposal), { mode: 0o600 });
}

function handoffBody(
  id: string,
  memoryIds: string[] = [],
): Record<string, unknown> {
  return {
    schemaVersion: 1,
    id,
    version: 1,
    projectId: "project_safe",
    title: "Safe handoff",
    goal: "Continue safely",
    currentState: "Ready",
    completed: [],
    decisions: [],
    openTasks: [],
    blockers: [],
    constraints: [],
    failedApproaches: [],
    relevantFiles: [],
    nextRecommendedAction: "Continue",
    memoryIds,
    tokenBudget: 200,
    status: "approved",
    createdAt: isoNow(),
    updatedAt: isoNow(),
  };
}

async function delay(milliseconds: number): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
}

function rawRequest(daemon: DaemonServer, wire: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(daemon.port, daemon.host);
    const chunks: Buffer[] = [];
    let settled = false;
    const finish = (error?: Error): void => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (error !== undefined) reject(error);
      else resolve(Buffer.concat(chunks).toString("latin1"));
    };
    socket.setTimeout(2_000, () => finish(new Error("raw request timed out")));
    socket.on("connect", () => socket.write(wire));
    socket.on("data", (chunk: Buffer) => chunks.push(chunk));
    socket.on("end", () => finish());
    socket.on("close", () => finish());
    socket.on("error", finish);
  });
}

async function ipv6Bindable(): Promise<boolean> {
  const server = net.createServer();
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "::1", () => {
        server.off("error", reject);
        resolve();
      });
    });
    return true;
  } catch (error) {
    const code =
      error instanceof Error && "code" in error ? String(error.code) : "";
    if (code === "EADDRNOTAVAIL" || code === "EAFNOSUPPORT") return false;
    throw error;
  } finally {
    if (server.listening)
      await new Promise<void>((resolve) => server.close(() => resolve()));
  }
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
  "daemon HTTP boundary",
  () => {
    it(
      "exposes only the compact local brain inventory without owner authorization",
      async () => {
        const f = await fixture();
        try {
          const localBrain = await request(f.daemon, "GET", "/local-brain");
          assert.eq(localBrain.status, 200);
          assert.eq(jsonBody(localBrain), {
            ok: false,
            provider: "none",
            activeModel: null,
            models: [],
            loopback: true,
          });
          const body = localBrain.body.toString("utf8");
          for (const forbidden of [
            f.ownerToken,
            f.assistantToken,
            "vaultId",
            "counts",
            "indexRevision",
          ])
            assert.ok(!body.includes(forbidden), `local brain leaked ${forbidden}`);

          const original = f.authority.localBrain.bind(f.authority);
          f.authority.localBrain = async () => {
            throw new Error("model-provider-secret-must-not-escape");
          };
          const failed = await request(f.daemon, "GET", "/local-brain");
          assert.eq(failed.status, 500);
          assert.ok(
            !failed.body.toString("utf8").includes("model-provider-secret"),
          );
          f.authority.localBrain = original;
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "canonicalizes provider model aliases before exposing the local brain inventory",
      async () => {
        const base = fs.mkdtempSync(path.join(os.tmpdir(), "memori-local-brain-"));
        const root = path.join(base, "vault");
        let daemon: DaemonServer | undefined;
        try {
          const provider: LocalInferenceProvider & { model: string } = {
            id: "ollama",
            model: "gemma4:e4b-mlx",
            async health() {
              return { ok: true, provider: "ollama" };
            },
            async listModels() {
              return [
                {
                  id: "gemma4:e4b-mlx:latest",
                  tag: "gemma4:e4b-mlx:latest",
                  kind: "generation" as const,
                },
                {
                  id: "internal-local-alias",
                  tag: "gemma4:e2b-mlx:owner-build",
                  kind: "generation" as const,
                },
                {
                  id: "unrelated-private-model",
                  tag: "unrelated-private-model",
                  kind: "generation" as const,
                },
              ];
            },
            async generateStructured<T>() {
              throw new Error("not used by public model discovery") as T;
            },
          };
          const authority = new Authority({
            root,
            createIfMissing: true,
            provider,
            providerHealth: { ok: true, provider: "ollama" },
          });
          authority.open();
          daemon = await createDaemonServer(authority, {
            host: "127.0.0.1",
            port: 0,
          });

          const response = await request(daemon, "GET", "/local-brain");
          assert.eq(response.status, 200);
          assert.eq(jsonBody(response), {
            ok: true,
            provider: "ollama",
            activeModel: "gemma4:e4b-mlx",
            models: [
              {
                id: "gemma4:e4b-mlx",
                tag: "gemma4:e4b-mlx",
                kind: "generation",
              },
              {
                id: "gemma4:e2b-mlx",
                tag: "gemma4:e2b-mlx",
                kind: "generation",
              },
            ],
            loopback: true,
          });
          const publicBody = response.body.toString("utf8");
          for (const forbidden of [
            ":latest",
            "owner-build",
            "internal-local-alias",
            "unrelated-private-model",
          ])
            assert.ok(
              !publicBody.includes(forbidden),
              `local brain disclosed provider alias ${forbidden}`,
            );
        } finally {
          if (daemon !== undefined) await daemon.stop();
          fs.rmSync(base, { recursive: true, force: true });
        }
      },
      ["integration", "security"],
    );

    it(
      "binds only exact loopback hosts and formats IPv6 URLs",
      async () => {
        const f = await fixture();
        let ipv6: DaemonServer | undefined;
        try {
          assert.eq(f.daemon.host, "127.0.0.1");
          assert.ok(f.daemon.url.startsWith("http://127.0.0.1:"));
          for (const hostile of [
            "0.0.0.0",
            "192.0.2.8",
            "localhost.attacker",
            SECRET,
          ]) {
            let message = "";
            try {
              await createDaemonServer(f.authority, { host: hostile });
            } catch (error) {
              message = error instanceof Error ? error.message : String(error);
            }
            assert.eq(message, "daemon configuration is invalid");
            assert.ok(!message.includes(hostile));
          }
          for (const options of [
            { allowedOrigins: ["http://user:password@localhost:3210"] },
            { allowedOrigins: ["http://localhost.attacker:3210"] },
            { requestTimeoutMs: 0 },
            { maxResponseBytes: 1 },
          ]) {
            let message = "";
            try {
              await createDaemonServer(f.authority, options);
            } catch (error) {
              message = error instanceof Error ? error.message : String(error);
            }
            assert.eq(message, "daemon configuration is invalid");
            assert.ok(!message.includes("password"));
          }

          if (await ipv6Bindable()) {
            ipv6 = await createDaemonServer(f.authority, {
              host: "::1",
              port: 0,
            });
            assert.ok(ipv6.url.startsWith("http://[::1]:"));
            const health = await request(ipv6, "GET", "/health");
            assert.eq(health.status, 200);
          }
        } finally {
          await cleanupAll(
            async () => {
              if (ipv6 !== undefined) await ipv6.stop();
            },
            () => f.close(),
          );
        }
      },
      ["integration", "security"],
    );

    it(
      "enforces exact Host syntax and the listener port on every route",
      async () => {
        const f = await fixture();
        try {
          for (const host of [
            "127.0.0.1",
            `127.0.0.1:${f.daemon.port}`,
            "localhost",
            `localhost:${f.daemon.port}`,
            "[::1]",
            `[::1]:${f.daemon.port}`,
          ]) {
            const result = await request(f.daemon, "GET", "/health", { host });
            assert.eq(result.status, 200, `accepted Host ${host}`);
          }
          for (const host of [
            "localhost.attacker",
            "[::1]evil",
            "user@localhost",
            "0.0.0.0",
            "192.0.2.9",
            "localhost:65536",
            "localhost:1",
            `localhost :${f.daemon.port}`,
            "localhost, attacker",
          ]) {
            const result = await request(f.daemon, "GET", "/health", { host });
            assert.eq(result.status, 403, `rejected Host ${host}`);
          }
          const duplicate = await rawRequest(
            f.daemon,
            `GET /health HTTP/1.1\r\nHost: localhost:${f.daemon.port}\r\n` +
              `Host: localhost:${f.daemon.port}\r\nConnection: close\r\n\r\n`,
          );
          assert.ok(/^HTTP\/1\.1 (?:400|403) /.test(duplicate));
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "rejects every unsafe filesystem resource ID before dispatch",
      async () => {
        const f = await fixture();
        const outsideGuard = path.join(f.base, "outside-guard");
        fs.writeFileSync(outsideGuard, "unchanged", { mode: 0o600 });
        const before = f.authority.status().counts;
        const unsafeIds = [
          "../outside",
          "../../outside",
          "..\\outside",
          ".",
          "..",
          "mem..outside",
          "%2e%2e%2foutside",
          "bad\u0000id",
          "bad\u001fid",
          "m\u0435m_safe",
          "CON",
          "lPt9",
          "tmp_resource",
          "resource_temp",
          " ",
          "x".repeat(129),
        ];
        try {
          for (const unsafeId of unsafeIds) {
            const record = { ...makeMemory(), id: unsafeId };
            const cases: Array<[string, Record<string, unknown>, string]> = [
              ["/v1/admin/record", record, f.ownerToken],
              ["/v1/admin/handoff", handoffBody(unsafeId), f.ownerToken],
              [
                "/v1/admin/delete",
                {
                  memoryId: unsafeId,
                  reason: "reject unsafe identifier",
                },
                f.ownerToken,
              ],
              [
                "/v1/admin/handoff",
                handoffBody("handoff_safe", [unsafeId]),
                f.ownerToken,
              ],
              ["/v1/handoff/read", { handoffId: unsafeId }, f.assistantToken],
              [
                "/v1/propose",
                {
                  canonicalText: "safe proposal text",
                  targetMemoryId: unsafeId,
                },
                f.assistantToken,
              ],
            ];
            for (const [pathname, body, token] of cases) {
              const response = await request(
                f.daemon,
                "POST",
                pathname,
                auth(token),
                JSON.stringify(body),
              );
              assert.eq(response.status, 400, pathname);
              assert.eq(
                response.body.toString("utf8"),
                '{"error":{"code":"invalid_request","message":"request rejected"}}',
              );
            }
          }
          assert.eq(f.authority.status().counts, before);
          assert.eq(fs.readFileSync(outsideGuard, "utf8"), "unchanged");
          assert.eq(fs.readdirSync(f.base).sort(), ["outside-guard", "vault"]);
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "rejects a sub-request-cap record above the canonical record byte cap",
      async () => {
        const f = await fixture();
        try {
          const record = makeMemory({
            vaultId: "vault_local",
            relations: {
              supersedes: [],
              supersededBy: [],
              contradicts: [],
              duplicates: [],
              derivedFrom: [],
              related: Array.from(
                { length: 4050 },
                (_, index) =>
                  `mem_${String(index).padStart(4, "0")}_${"x".repeat(118)}`,
              ),
            },
          });
          const payload = Buffer.from(JSON.stringify(record));
          assert.ok(payload.length > MAX_MEMORY_RECORD_BYTES);
          assert.ok(payload.length < 1024 * 1024);
          const response = await request(
            f.daemon,
            "POST",
            "/v1/admin/record",
            auth(f.ownerToken),
            payload,
          );
          assert.eq(response.status, 400);
          assert.eq(
            response.body.toString("utf8"),
            '{"error":{"code":"invalid_request","message":"request rejected"}}',
          );
          assert.ok(
            !fs.existsSync(
              path.join(vaultPaths(f.root).memories, `${record.id}.md`),
            ),
          );
          assert.eq(fs.readdirSync(vaultPaths(f.root).historyMemories), []);
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "recomputes omitted or supplied record hashes and reloads both records",
      async () => {
        const f = await fixture();
        try {
          const omittedRecord = {
            ...makeMemory({
              vaultId: "vault_local",
              canonicalText: "HTTP_HASH_OMITTED_RELOAD_MARKER",
            }),
            id: "mem_http_hash_omitted",
          };
          const { contentHash: _omittedHash, ...omittedBody } = omittedRecord;
          void _omittedHash;
          const omittedResponse = await request(
            f.daemon,
            "POST",
            "/v1/admin/record",
            auth(f.ownerToken),
            JSON.stringify(omittedBody),
          );
          assert.eq(omittedResponse.status, 201);

          const attackerHash = "f".repeat(64);
          const suppliedRecord = {
            ...makeMemory({
              vaultId: "vault_local",
              canonicalText: "HTTP_HASH_SUPPLIED_RELOAD_MARKER",
            }),
            id: "mem_http_hash_supplied",
            contentHash: attackerHash,
          };
          const suppliedResponse = await request(
            f.daemon,
            "POST",
            "/v1/admin/record",
            auth(f.ownerToken),
            JSON.stringify(suppliedRecord),
          );
          assert.eq(suppliedResponse.status, 201);
          const suppliedResult = JSON.parse(
            suppliedResponse.body.toString("utf8"),
          ) as {
            contentHash?: unknown;
          };
          assert.ok(
            typeof suppliedResult.contentHash === "string" &&
              suppliedResult.contentHash !== attackerHash,
            "supplied hash text is non-authoritative",
          );

          const reopened = new Authority({
            root: f.root,
            createIfMissing: false,
          });
          reopened.open();
          for (const [query, id] of [
            ["HTTP_HASH_OMITTED_RELOAD", omittedRecord.id],
            ["HTTP_HASH_SUPPLIED_RELOAD", suppliedRecord.id],
          ] as const) {
            const result = await reopened.search(
              { role: "owner" },
              { query, purpose: "review" },
            );
            assert.ok(JSON.stringify(result).includes(id));
          }
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "requires an explicitly configured exact Origin while adapters omit Origin",
      async () => {
        const denied = await fixture();
        const allowed = await fixture({ allowedOrigins: [LOCAL_ORIGIN] });
        try {
          assert.eq(
            (
              await request(denied.daemon, "GET", "/health", {
                origin: LOCAL_ORIGIN,
              })
            ).status,
            403,
          );
          assert.eq(
            (
              await request(allowed.daemon, "GET", "/health", {
                origin: "http://localhost.attacker:3210",
              })
            ).status,
            403,
          );
          const health = await request(allowed.daemon, "GET", "/health", {
            origin: LOCAL_ORIGIN,
          });
          assert.eq(health.status, 200);
          assert.eq(
            health.headers["access-control-allow-origin"],
            LOCAL_ORIGIN,
          );
          assert.eq(health.headers["access-control-allow-credentials"], "true");
          assert.eq(health.headers["cache-control"], "no-store");
          assert.ok(health.headers["access-control-allow-origin"] !== "*");

          const preflight = await request(
            allowed.daemon,
            "OPTIONS",
            "/v1/rebuild",
            {
              origin: LOCAL_ORIGIN,
              "access-control-request-method": "POST",
              "access-control-request-headers":
                "authorization, content-type, x-csrf-token",
            },
          );
          assert.eq(preflight.status, 204);
          assert.eq(
            preflight.headers["access-control-allow-origin"],
            LOCAL_ORIGIN,
          );
          assert.eq(preflight.headers["cache-control"], "no-store");
          assert.eq(
            (
              await request(denied.daemon, "GET", "/health", {
                origin: LOCAL_ORIGIN,
              })
            ).headers["cache-control"],
            "no-store",
          );

          const adapterOwner = await request(
            allowed.daemon,
            "GET",
            "/status",
            auth(allowed.ownerToken),
          );
          assert.eq(adapterOwner.status, 200);
          const adapterAssistant = await request(
            allowed.daemon,
            "POST",
            "/v1/search",
            auth(allowed.assistantToken),
            JSON.stringify({ purpose: "review" }),
          );
          assert.eq(adapterAssistant.status, 200);
        } finally {
          await cleanupAll(
            () => denied.close(),
            () => allowed.close(),
          );
        }
      },
      ["integration", "security"],
    );

    it(
      "binds bounded owner-only CSRF tokens and consumes each token once",
      async () => {
        const f = await fixture({
          allowedOrigins: [LOCAL_ORIGIN, ALT_LOCAL_ORIGIN],
          maxCsrfTokens: 2,
        });
        try {
          const origin = { origin: LOCAL_ORIGIN };
          const missing = await request(f.daemon, "GET", "/v1/csrf", origin);
          const invalid = await request(f.daemon, "GET", "/v1/csrf", {
            ...origin,
            ...auth("invalid-credential-that-is-long-enough"),
          });
          assert.eq(missing.status, 401);
          assert.eq(invalid.status, 401);
          assert.eq(missing.headers["cache-control"], "no-store");
          assert.eq(missing.body, invalid.body);
          assert.eq(missing.headers, invalid.headers);
          assert.eq(
            (
              await request(f.daemon, "GET", "/v1/csrf", {
                ...origin,
                ...auth(f.assistantToken),
              })
            ).status,
            403,
          );
          assert.eq(
            (
              await request(f.daemon, "GET", "/v1/csrf", {
                ...auth(f.ownerToken),
              })
            ).status,
            403,
          );

          const evicted = await request(f.daemon, "GET", "/v1/csrf", {
            ...origin,
            ...auth(f.ownerToken),
          });
          assert.eq(evicted.status, 200);
          const evictedToken = String(jsonBody(evicted).csrfToken);
          const evictedCookie =
            evicted.headers["set-cookie"]?.[0]?.split(";")[0] ?? "";
          await request(f.daemon, "GET", "/v1/csrf", {
            ...origin,
            ...auth(f.ownerToken),
          });
          const issued = await request(f.daemon, "GET", "/v1/csrf", {
            ...origin,
            ...auth(f.ownerToken),
          });
          const token = String(jsonBody(issued).csrfToken);
          const setCookie = issued.headers["set-cookie"]?.[0] ?? "";
          const cookie = setCookie.split(";")[0] ?? "";
          assert.ok(/^[0-9a-f]{64}$/.test(token));
          assert.ok(/^memoriCsrf_[0-9a-f]{32}=/.test(cookie));
          assert.ok(cookie.endsWith(token));
          assert.ok(setCookie.includes("; Max-Age=300"));
          assert.ok(setCookie.includes("; Path=/v1/"));
          assert.ok(setCookie.includes("; HttpOnly"));
          assert.ok(setCookie.includes("; SameSite=Strict"));
          assert.ok(!/;\s*Domain=/i.test(setCookie));
          assert.ok(!/;\s*Secure(?:;|$)/i.test(setCookie));
          assert.eq(issued.headers["cache-control"], "no-store");
          assert.eq(
            (
              await request(
                f.daemon,
                "POST",
                "/v1/rebuild",
                {
                  ...origin,
                  ...auth(f.ownerToken),
                  cookie: evictedCookie,
                  "x-csrf-token": evictedToken,
                },
                "{}",
              )
            ).status,
            403,
          );
          const boundHeaders = {
            ...auth(f.ownerToken),
            cookie,
            "x-csrf-token": token,
          };
          assert.eq(
            (
              await request(
                f.daemon,
                "POST",
                "/v1/rebuild",
                { ...boundHeaders, origin: ALT_LOCAL_ORIGIN },
                "{}",
              )
            ).status,
            403,
          );
          assert.eq(
            (
              await request(
                f.daemon,
                "POST",
                "/v1/rebuild",
                {
                  ...boundHeaders,
                  origin: LOCAL_ORIGIN,
                  cookie: `${cookie}; ${cookie}`,
                },
                "{}",
              )
            ).status,
            403,
          );
          const replacementOwnerToken = generateToken();
          writeTokenFile(f.root, "owner", replacementOwnerToken);
          assert.eq(
            (
              await request(
                f.daemon,
                "POST",
                "/v1/rebuild",
                {
                  ...origin,
                  ...auth(replacementOwnerToken),
                  cookie,
                  "x-csrf-token": token,
                },
                "{}",
              )
            ).status,
            403,
          );
          writeTokenFile(f.root, "owner", f.ownerToken);
          const csrfHeaders = {
            ...origin,
            ...auth(f.ownerToken),
            cookie,
            "x-csrf-token": token,
          };
          assert.eq(
            (await request(f.daemon, "POST", "/v1/rebuild", csrfHeaders, "{}"))
              .status,
            200,
          );
          assert.eq(
            (
              await request(f.daemon, "GET", "/status", {
                ...origin,
                ...auth(f.ownerToken),
              })
            ).headers["cache-control"],
            "no-store",
          );
          assert.eq(
            (await request(f.daemon, "POST", "/v1/rebuild", csrfHeaders, "{}"))
              .status,
            403,
          );
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "uses a cryptorandom CSRF cookie name for each daemon instance",
      async () => {
        const first = await fixture({ allowedOrigins: [LOCAL_ORIGIN] });
        const second = await fixture({ allowedOrigins: [LOCAL_ORIGIN] });
        try {
          const issue = async (f: Fixture): Promise<string> => {
            const response = await request(f.daemon, "GET", "/v1/csrf", {
              origin: LOCAL_ORIGIN,
              ...auth(f.ownerToken),
            });
            assert.eq(response.status, 200);
            const cookie = response.headers["set-cookie"]?.[0] ?? "";
            const name = cookie.slice(0, cookie.indexOf("="));
            assert.ok(/^memoriCsrf_[0-9a-f]{32}$/.test(name));
            return name;
          };
          assert.ok((await issue(first)) !== (await issue(second)));
        } finally {
          await cleanupAll(
            () => first.close(),
            () => second.close(),
          );
        }
      },
      ["integration", "security"],
    );

    it(
      "expires server-side CSRF state on its configured deadline",
      async () => {
        const f = await fixture({
          allowedOrigins: [LOCAL_ORIGIN],
          csrfTtlMs: 100,
        });
        try {
          const origin = { origin: LOCAL_ORIGIN };
          const issued = await request(f.daemon, "GET", "/v1/csrf", {
            ...origin,
            ...auth(f.ownerToken),
          });
          const token = String(jsonBody(issued).csrfToken);
          const cookie = issued.headers["set-cookie"]?.[0]?.split(";")[0] ?? "";
          assert.ok(
            (issued.headers["set-cookie"]?.[0] ?? "").includes("; Max-Age=1"),
          );
          await delay(150);
          const expired = await request(
            f.daemon,
            "POST",
            "/v1/rebuild",
            {
              ...origin,
              ...auth(f.ownerToken),
              cookie,
              "x-csrf-token": token,
            },
            "{}",
          );
          assert.eq(expired.status, 403);
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "keeps authentication indistinguishable and owner routes owner-only",
      async () => {
        const f = await fixture();
        try {
          const missing = await request(f.daemon, "GET", "/status");
          const invalid = await request(f.daemon, "GET", "/status", {
            ...auth("invalid-credential-that-is-long-enough"),
            "x-assistant-id": "owner",
          });
          assert.eq(missing.status, 401);
          assert.eq(invalid.status, 401);
          assert.eq(missing.body, invalid.body);
          assert.eq(missing.headers, invalid.headers);
          assert.ok(!missing.body.toString().includes(SECRET));
          assert.eq(
            (await request(f.daemon, "GET", "/status", auth(f.assistantToken)))
              .status,
            403,
          );
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "builds strict proposal-only shapes without creating durable memory",
      async () => {
        const f = await fixture();
        try {
          const dirs = vaultPaths(f.root);
          const manifestBefore = fs.readFileSync(
            path.join(f.root, "manifest.json"),
            "utf8",
          );
          const recordsBefore = fs.readdirSync(dirs.memories).sort();
          const submit = async (
            body: Record<string, unknown>,
          ): Promise<MemoryProposalV1> => {
            const response = await request(
              f.daemon,
              "POST",
              "/v1/propose",
              auth(f.assistantToken),
              JSON.stringify(body),
            );
            assert.eq(response.status, 200);
            const result = jsonBody(response);
            const id = (result.proposal as Record<string, unknown>).id;
            assert.ok(typeof id === "string");
            return JSON.parse(
              fs.readFileSync(path.join(dirs.proposals, `${id}.json`), "utf8"),
            ) as MemoryProposalV1;
          };

          const minimal = await submit({ canonicalText: "minimal create" });
          assert.eq(minimal.operation, "create");
          assert.ok(!Object.hasOwn(minimal, "targetMemoryId"));
          assert.eq(Object.keys(minimal.candidate).sort(), [
            "canonicalText",
            "sensitivity",
            "tags",
          ]);
          assert.eq(Object.keys(minimal.source).sort(), [
            "assistantId",
            "createdAt",
          ]);

          const populated = await submit({
            canonicalText: "populated create",
            title: "Proposal title",
            type: "preference",
            scope: {
              kind: "project",
              id: "project_proposal",
              label: "Project",
            },
            sourceExcerpt: "bounded source excerpt",
            sessionId: "session_proposal",
          });
          assert.eq(populated.operation, "create");
          assert.eq(populated.candidate.title, "Proposal title");
          assert.eq(populated.candidate.scope?.label, "Project");
          assert.eq(populated.source.sessionId, "session_proposal");
          assert.eq(populated.source.excerpt, "bounded source excerpt");

          const update = await submit({
            operation: "update",
            targetMemoryId: "mem_target_proposal",
            canonicalText: "valid update",
          });
          assert.eq(update.operation, "update");
          assert.eq(update.targetMemoryId, "mem_target_proposal");

          for (const rejected of [
            { operation: "update", canonicalText: "missing target" },
            {
              operation: "create",
              targetMemoryId: "mem_target_proposal",
              canonicalText: "create must not target",
            },
          ]) {
            const response = await request(
              f.daemon,
              "POST",
              "/v1/propose",
              auth(f.assistantToken),
              JSON.stringify(rejected),
            );
            assert.eq(response.status, 400);
          }
          assert.eq(fs.readdirSync(dirs.proposals).length, 3);
          assert.eq(fs.readdirSync(dirs.memories).sort(), recordsBefore);
          assert.eq(
            fs.readFileSync(path.join(f.root, "manifest.json"), "utf8"),
            manifestBefore,
          );
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "keeps owner detail projections non-mutating and tombstone-aware",
      async () => {
        const f = await fixture();
        try {
          const tombstoned = makeMemory({
            vaultId: "vault_local",
            canonicalText: "tombstoned related memory",
          });
          await f.authority.createDurableRecord(tombstoned);
          await tombstoneLog(f.root).append({
            schemaVersion: 1,
            id: "tomb_owner_related",
            targetId: tombstoned.id,
            kind: "memory",
            reason: "owner review fixture",
            deletedAt: isoNow(),
          });
          const tombstoneProposal = persistedProposal(
            "prop_tombstoned_related",
            {
              operation: "update",
              targetMemoryId: tombstoned.id,
            },
          );
          writePersistedProposal(f.root, tombstoneProposal);
          const tombstoneDetail = await request(
            f.daemon,
            "GET",
            `/v1/owner/proposals/${tombstoneProposal.id}`,
            auth(f.ownerToken),
          );
          assert.eq(tombstoneDetail.status, 200);
          assert.eq(jsonBody(tombstoneDetail).missingMemoryIds, [
            tombstoned.id,
          ]);

          const corrupt = makeMemory({
            vaultId: "vault_local",
            canonicalText: "corrupt related memory",
          });
          await f.authority.createDurableRecord(corrupt);
          const corruptProposal = persistedProposal("prop_corrupt_related", {
            operation: "update",
            targetMemoryId: corrupt.id,
          });
          writePersistedProposal(f.root, corruptProposal);
          const corruptPath = path.join(
            vaultPaths(f.root).memories,
            `${corrupt.id}.md`,
          );
          const quarantine = vaultPaths(f.root).quarantine;
          const quarantineBefore = fs.existsSync(quarantine)
            ? fs.readdirSync(quarantine).sort()
            : [];
          fs.writeFileSync(corruptPath, "{malformed related canonical", {
            mode: 0o600,
          });
          const corruptBefore = fs.readFileSync(corruptPath, "utf8");
          const closed = await request(
            f.daemon,
            "GET",
            `/v1/owner/proposals/${corruptProposal.id}`,
            auth(f.ownerToken),
          );
          assert.eq(closed.status, 500);
          assert.ok(
            !closed.body.toString("utf8").includes("malformed related"),
          );
          assert.eq(fs.readFileSync(corruptPath, "utf8"), corruptBefore);
          assert.eq(
            fs.existsSync(quarantine) ? fs.readdirSync(quarantine).sort() : [],
            quarantineBefore,
          );
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "fails detail closed for a symlinked related-memory parent without projection or quarantine",
      async () => {
        if (process.platform === "win32" || !fs.constants.O_DIRECTORY) return;
        const f = await fixture();
        try {
          const related = makeMemory({ vaultId: "vault_local" });
          await f.authority.createDurableRecord(related);
          const proposal = persistedProposal("prop_related_parent_link", {
            operation: "update",
            targetMemoryId: related.id,
          });
          writePersistedProposal(f.root, proposal);
          const memories = vaultPaths(f.root).memories;
          const attacker = path.join(f.base, "related-memory-attacker");
          fs.mkdirSync(attacker, { mode: 0o700 });
          const attackerRecord = makeMemory({
            vaultId: "vault_local",
            title: "ATTACKER_RELATED_TITLE_MUST_NOT_PROJECT",
            canonicalText: "ATTACKER_RELATED_CONTENT_MUST_NOT_PROJECT",
          });
          attackerRecord.id = related.id;
          attackerRecord.contentHash = contentHashOf(attackerRecord);
          fs.writeFileSync(
            path.join(attacker, `${related.id}.md`),
            JSON.stringify(attackerRecord),
            { mode: 0o600 },
          );
          const quarantine = vaultPaths(f.root).quarantine;
          const quarantineBefore = fs.existsSync(quarantine)
            ? fs.readdirSync(quarantine).sort()
            : [];
          fs.renameSync(memories, `${memories}-original`);
          fs.symlinkSync(attacker, memories, "dir");

          const closed = await request(
            f.daemon,
            "GET",
            `/v1/owner/proposals/${proposal.id}`,
            auth(f.ownerToken),
          );
          assert.eq(closed.status, 500);
          assert.ok(
            !closed.body
              .toString("utf8")
              .includes("ATTACKER_RELATED_TITLE_MUST_NOT_PROJECT"),
          );
          assert.ok(
            !closed.body
              .toString("utf8")
              .includes("ATTACKER_RELATED_CONTENT_MUST_NOT_PROJECT"),
          );
          assert.eq(
            fs.existsSync(quarantine) ? fs.readdirSync(quarantine).sort() : [],
            quarantineBefore,
          );
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "fails detail closed for a symlinked or nonregular related leaf without quarantine",
      async () => {
        if (process.platform === "win32" || !fs.constants.O_NOFOLLOW) return;
        for (const kind of ["symlink", "directory"] as const) {
          const f = await fixture();
          try {
            const related = makeMemory({ vaultId: "vault_local" });
            await f.authority.createDurableRecord(related);
            const proposal = persistedProposal(`prop_related_leaf_${kind}`, {
              operation: "update",
              targetMemoryId: related.id,
            });
            writePersistedProposal(f.root, proposal);
            const leaf = path.join(
              vaultPaths(f.root).memories,
              `${related.id}.md`,
            );
            const quarantine = vaultPaths(f.root).quarantine;
            const quarantineBefore = fs.existsSync(quarantine)
              ? fs.readdirSync(quarantine).sort()
              : [];
            fs.renameSync(leaf, `${leaf}-original`);
            if (kind === "symlink") {
              const attacker = path.join(f.base, "external-related-leaf.md");
              const attackerRecord = makeMemory({
                vaultId: "vault_local",
                title: "EXTERNAL_RELATED_TITLE_MUST_NOT_PROJECT",
                canonicalText: "EXTERNAL_RELATED_CONTENT_MUST_NOT_PROJECT",
              });
              attackerRecord.id = related.id;
              attackerRecord.contentHash = contentHashOf(attackerRecord);
              fs.writeFileSync(attacker, JSON.stringify(attackerRecord), {
                mode: 0o600,
              });
              fs.symlinkSync(attacker, leaf, "file");
            } else {
              fs.mkdirSync(leaf, { mode: 0o700 });
            }

            const closed = await request(
              f.daemon,
              "GET",
              `/v1/owner/proposals/${proposal.id}`,
              auth(f.ownerToken),
            );
            assert.eq(closed.status, 500);
            assert.ok(
              !closed.body
                .toString("utf8")
                .includes("EXTERNAL_RELATED_TITLE_MUST_NOT_PROJECT"),
            );
            assert.ok(
              !closed.body
                .toString("utf8")
                .includes("EXTERNAL_RELATED_CONTENT_MUST_NOT_PROJECT"),
            );
            assert.eq(
              fs.existsSync(quarantine)
                ? fs.readdirSync(quarantine).sort()
                : [],
              quarantineBefore,
            );
          } finally {
            await f.close();
          }
        }
      },
      ["integration", "security"],
    );

    it(
      "sends owner-only related IDs to the worker only through bounded stdin",
      async () => {
        const f = await fixture();
        const mutableChildProcess = createRequire(import.meta.url)(
          "node:child_process",
        ) as {
          spawnSync: typeof spawnSync;
        };
        const originalSpawn = mutableChildProcess.spawnSync;
        try {
          const related = makeMemory({ vaultId: "vault_local" });
          await f.authority.createDurableRecord(related);
          const proposal = persistedProposal("prop_related_stdin_only", {
            operation: "update",
            targetMemoryId: related.id,
          });
          writePersistedProposal(f.root, proposal);
          let relatedWorkerCalls = 0;
          mutableChildProcess.spawnSync = ((
            ...args: Parameters<typeof spawnSync>
          ): ReturnType<typeof spawnSync> => {
            const workerArgs = args[1];
            if (
              Array.isArray(workerArgs) &&
              workerArgs.some((arg) =>
                String(arg).includes("related-record-loader-worker"),
              )
            ) {
              relatedWorkerCalls += 1;
              assert.ok(
                !workerArgs.some((arg) => String(arg).includes(related.id)),
                "related memory IDs never enter the worker command line",
              );
              assert.ok(
                !workerArgs.some((arg) => String(arg).includes("vault_local")),
                "the vault ID never enters the worker command line",
              );
              const options = args[2] as { input?: unknown } | undefined;
              assert.ok(Buffer.isBuffer(options?.input));
              assert.ok(
                (options?.input as Buffer).includes(Buffer.from(related.id)),
                "the bounded stdin envelope carries the requested ID",
              );
            }
            return originalSpawn(...args);
          }) as typeof spawnSync;
          syncBuiltinESMExports();

          const detail = await request(
            f.daemon,
            "GET",
            `/v1/owner/proposals/${proposal.id}`,
            auth(f.ownerToken),
          );
          assert.eq(detail.status, 200);
          assert.eq(relatedWorkerCalls, 1);
        } finally {
          mutableChildProcess.spawnSync = originalSpawn;
          syncBuiltinESMExports();
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "fails detail closed when the bound related-memory parent is swapped",
      async () => {
        if (process.platform === "win32" || !fs.constants.O_DIRECTORY) return;
        const f = await fixture();
        const mutableFs = createRequire(import.meta.url)("node:fs") as {
          openSync: typeof fs.openSync;
        };
        const originalOpen = mutableFs.openSync;
        try {
          const related = makeMemory({ vaultId: "vault_local" });
          await f.authority.createDurableRecord(related);
          const proposal = persistedProposal("prop_related_parent_swap", {
            operation: "update",
            targetMemoryId: related.id,
          });
          writePersistedProposal(f.root, proposal);
          const memories = vaultPaths(f.root).memories;
          const attacker = path.join(f.base, "related-memory-swap-attacker");
          fs.mkdirSync(attacker, { mode: 0o700 });
          const attackerRecord = makeMemory({
            vaultId: "vault_local",
            title: "ATTACKER_RELATED_SWAP_MUST_NOT_PROJECT",
          });
          attackerRecord.id = related.id;
          attackerRecord.contentHash = contentHashOf(attackerRecord);
          fs.writeFileSync(
            path.join(attacker, `${related.id}.md`),
            JSON.stringify(attackerRecord),
            { mode: 0o600 },
          );
          const quarantine = vaultPaths(f.root).quarantine;
          const quarantineBefore = fs.existsSync(quarantine)
            ? fs.readdirSync(quarantine).sort()
            : [];
          let injected = false;
          mutableFs.openSync = ((file, flags, mode) => {
            const descriptor = originalOpen(file, flags, mode);
            if (
              !injected &&
              String(file) === memories &&
              typeof flags === "number" &&
              (flags & fs.constants.O_DIRECTORY) !== 0
            ) {
              injected = true;
              fs.renameSync(memories, `${memories}-original`);
              fs.symlinkSync(attacker, memories, "dir");
            }
            return descriptor;
          }) as typeof fs.openSync;
          syncBuiltinESMExports();

          const closed = await request(
            f.daemon,
            "GET",
            `/v1/owner/proposals/${proposal.id}`,
            auth(f.ownerToken),
          );
          assert.ok(injected);
          assert.eq(closed.status, 500);
          assert.ok(
            !closed.body
              .toString("utf8")
              .includes("ATTACKER_RELATED_SWAP_MUST_NOT_PROJECT"),
          );
          assert.eq(
            fs.existsSync(quarantine) ? fs.readdirSync(quarantine).sort() : [],
            quarantineBefore,
          );
        } finally {
          mutableFs.openSync = originalOpen;
          syncBuiltinESMExports();
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "serves a strict read-only owner proposal inbox without assistant leakage",
      async () => {
        const f = await fixture();
        try {
          const related = makeMemory({
            vaultId: "vault_local",
            title: "Related owner memory",
            canonicalText: "RELATED_MEMORY_CANONICAL_SECRET",
          });
          await f.authority.createDurableRecord(related);
          const proposal = persistedProposal("prop_owner_inbox", {
            operation: "update",
            targetMemoryId: related.id,
            duplicateCandidateIds: [related.id, "mem_missing_owner"],
            conflictCandidateIds: ["mem_conflict_owner"],
            sensitivityFlags: ["private"],
          });
          writePersistedProposal(f.root, proposal);

          const list = await request(
            f.daemon,
            "GET",
            "/v1/owner/proposals",
            auth(f.ownerToken),
          );
          assert.eq(list.status, 200);
          assert.eq(list.headers["cache-control"], "no-store");
          const listBody = jsonBody(list);
          assert.eq(listBody.kind, "owner_proposal_list");
          assert.eq(listBody.schema, "memori-owner-proposals/1");
          assert.eq(listBody.total, 1);
          assert.eq(listBody.truncated, false);
          assert.eq(listBody.contentIncluded, false);
          assert.eq(
            (listBody.proposals as Array<Record<string, unknown>>)[0]?.id,
            proposal.id,
          );
          const serializedList = list.body.toString("utf8");
          for (const secret of [
            proposal.candidate.canonicalText,
            proposal.rationale,
            proposal.source.excerpt!,
            proposal.source.sourceHash!,
          ])
            assert.ok(!serializedList.includes(secret));
          assert.ok(!serializedList.includes("canonicalText"));
          assert.ok(!serializedList.includes("sourceHash"));

          const detail = await request(
            f.daemon,
            "GET",
            `/v1/owner/proposals/${proposal.id}`,
            auth(f.ownerToken),
          );
          assert.eq(detail.status, 200);
          const detailBody = jsonBody(detail);
          assert.eq(detailBody.kind, "owner_proposal_detail");
          assert.eq(detailBody.schema, "memori-owner-proposal-detail/1");
          assert.eq(detailBody.contentIncluded, true);
          assert.eq(
            (detailBody.proposal as Record<string, unknown>).canonicalText,
            undefined,
            "proposal content remains nested in the full candidate DTO",
          );
          assert.eq(
            (
              (detailBody.proposal as Record<string, unknown>)
                .candidate as Record<string, unknown>
            ).canonicalText,
            proposal.candidate.canonicalText,
          );
          assert.eq(detailBody.relatedMemoryTotal, 3);
          assert.eq(detailBody.relatedMemoryTruncated, false);
          assert.eq(
            (
              detailBody.relatedMemorySummaries as Array<
                Record<string, unknown>
              >
            ).length,
            1,
          );
          assert.eq(detailBody.missingMemoryIds, [
            "mem_missing_owner",
            "mem_conflict_owner",
          ]);
          const serializedDetail = detail.body.toString("utf8");
          assert.ok(
            !serializedDetail.includes("RELATED_MEMORY_CANONICAL_SECRET"),
          );
          assert.ok(!serializedDetail.includes("provenance"));

          const unauthenticated = await request(
            f.daemon,
            "GET",
            "/v1/owner/proposals",
          );
          assert.eq(unauthenticated.status, 401);
          const assistantExisting = await request(
            f.daemon,
            "GET",
            `/v1/owner/proposals/${proposal.id}`,
            auth(f.assistantToken),
          );
          const assistantMissing = await request(
            f.daemon,
            "GET",
            "/v1/owner/proposals/prop_does_not_exist",
            auth(f.assistantToken),
          );
          const assistantMalformed = await request(
            f.daemon,
            "GET",
            "/v1/owner/proposals/prop!invalid",
            auth(f.assistantToken),
          );
          for (const response of [
            assistantExisting,
            assistantMissing,
            assistantMalformed,
          ])
            assert.eq(response.status, 403);
          assert.eq(assistantExisting.body, assistantMissing.body);
          assert.eq(assistantExisting.body, assistantMalformed.body);

          assert.eq(
            (
              await request(
                f.daemon,
                "GET",
                "/v1/owner/proposals/prop_does_not_exist",
                auth(f.ownerToken),
              )
            ).status,
            404,
          );
          assert.eq(
            (
              await request(
                f.daemon,
                "GET",
                "/v1/owner/proposals/prop!invalid",
                auth(f.ownerToken),
              )
            ).status,
            400,
          );
          for (const invalidRoute of [
            "/v1/owner/proposals/prop_owner_inbox%2Fextra",
            "/v1/owner/proposals/prop_owner_inbox%2e",
            "/v1/owner/proposals/prop_owner_inbox/extra",
          ])
            assert.eq(
              (await request(f.daemon, "GET", invalidRoute, auth(f.ownerToken)))
                .status,
              404,
            );
          assert.eq(
            (
              await request(
                f.daemon,
                "POST",
                "/v1/owner/proposals",
                auth(f.ownerToken),
                "{}",
              )
            ).status,
            404,
          );

          fs.writeFileSync(
            path.join(vaultPaths(f.root).proposals, "prop_corrupt.json"),
            "{malformed",
            { mode: 0o600 },
          );
          for (const pathname of [
            "/v1/owner/proposals",
            `/v1/owner/proposals/${proposal.id}`,
          ]) {
            const closed = await request(
              f.daemon,
              "GET",
              pathname,
              auth(f.ownerToken),
            );
            assert.eq(closed.status, 500);
            assert.ok(!closed.body.toString("utf8").includes("malformed"));
            assert.ok(!closed.body.toString("utf8").includes(proposal.id));
          }
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "fails proposal reads closed when the bound proposal directory is swapped",
      async () => {
        if (process.platform === "win32" || !fs.constants.O_DIRECTORY) return;
        const f = await fixture();
        const mutableFs = createRequire(import.meta.url)("node:fs") as {
          openSync: typeof fs.openSync;
        };
        const originalOpen = mutableFs.openSync;
        try {
          const proposals = vaultPaths(f.root).proposals;
          const attacker = path.join(f.base, "proposal-attacker");
          fs.mkdirSync(attacker, { mode: 0o700 });
          const attackerProposal = persistedProposal("prop_swap_attacker", {
            candidate: {
              canonicalText: "ATTACKER_PROPOSAL_BYTES_MUST_NOT_BE_READ",
              sensitivity: "private",
              tags: [],
            },
          });
          fs.writeFileSync(
            path.join(attacker, `${attackerProposal.id}.json`),
            JSON.stringify(attackerProposal),
            { mode: 0o600 },
          );
          let injected = false;
          mutableFs.openSync = ((file, flags, mode) => {
            const descriptor = originalOpen(file, flags, mode);
            if (
              !injected &&
              String(file) === proposals &&
              typeof flags === "number" &&
              (flags & fs.constants.O_DIRECTORY) !== 0
            ) {
              injected = true;
              fs.renameSync(proposals, `${proposals}-original`);
              fs.symlinkSync(attacker, proposals, "dir");
            }
            return descriptor;
          }) as typeof fs.openSync;
          syncBuiltinESMExports();

          const closed = await request(
            f.daemon,
            "GET",
            "/v1/owner/proposals",
            auth(f.ownerToken),
          );
          assert.ok(injected);
          assert.eq(closed.status, 500);
          assert.ok(
            !closed.body
              .toString("utf8")
              .includes("ATTACKER_PROPOSAL_BYTES_MUST_NOT_BE_READ"),
          );
        } finally {
          mutableFs.openSync = originalOpen;
          syncBuiltinESMExports();
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "creates and preserves only the canonical owner credential and cleans signals",
      async () => {
        const base = fs.mkdtempSync(
          path.join(os.tmpdir(), "memori-http-startup-"),
        );
        const root = path.join(base, "vault");
        const decoy = path.join(base, "owner-decoy");
        fs.writeFileSync(decoy, generateToken(), { mode: 0o600 });
        const priorOverride = process.env.MEMORI_OWNER_TOKEN_FILE;
        const beforeSigint = process.listenerCount("SIGINT");
        const beforeSigterm = process.listenerCount("SIGTERM");
        const logs: string[] = [];
        let first: DaemonServer | undefined;
        let second: DaemonServer | undefined;
        let cleanupFailure: unknown;
        try {
          process.env.MEMORI_OWNER_TOKEN_FILE = decoy;
          const env = {
            vaultDir: root,
            host: "127.0.0.1",
            port: 0,
            createVault: true,
            createOwnerToken: true,
            allowedOrigins: [],
          };
          first = await runDaemon(env, (message) => {
            logs.push(message);
          });
          assert.eq(process.listenerCount("SIGINT"), beforeSigint + 1);
          assert.eq(process.listenerCount("SIGTERM"), beforeSigterm + 1);
          const canonical = path.join(tokensDir(root), "owner");
          const initialToken = readTokenFile(canonical);
          const table = await first.authority.loadCredentials();
          assert.ok(table.size >= 1);
          assert.eq(table.resolve(initialToken)?.role, "owner");
          assert.eq(fs.readFileSync(decoy, "utf8").length, 64);

          await first.stop();
          first = undefined;
          assert.eq(process.listenerCount("SIGINT"), beforeSigint);
          assert.eq(process.listenerCount("SIGTERM"), beforeSigterm);

          second = await runDaemon(env, (message) => {
            logs.push(message);
          });
          assert.eq(
            readTokenFile(canonical),
            initialToken,
            "normal restart preserves the canonical owner credential",
          );
          await second.stop();
          second = undefined;
          assert.eq(process.listenerCount("SIGINT"), beforeSigint);
          assert.eq(process.listenerCount("SIGTERM"), beforeSigterm);
          assert.ok(!logs.join("\n").includes(root));
          assert.ok(!logs.join("\n").includes(initialToken));
        } finally {
          try {
            await cleanupAll(
              async () => {
                if (first !== undefined) await first.stop();
              },
              async () => {
                if (second !== undefined) await second.stop();
              },
            );
          } catch (error) {
            cleanupFailure = error;
          }
          if (priorOverride === undefined)
            delete process.env.MEMORI_OWNER_TOKEN_FILE;
          else process.env.MEMORI_OWNER_TOKEN_FILE = priorOverride;
          fs.rmSync(base, { recursive: true, force: true });
          if (cleanupFailure !== undefined) throw cleanupFailure;
        }
        assert.eq(process.listenerCount("SIGINT"), beforeSigint);
        assert.eq(process.listenerCount("SIGTERM"), beforeSigterm);
      },
      ["integration", "security"],
    );

    it(
      "reloads owner rotation live and fails sanitized on a corrupt canonical token",
      async () => {
        const f = await fixture();
        try {
          assert.eq(
            (await request(f.daemon, "GET", "/status", auth(f.ownerToken)))
              .status,
            200,
          );
          const rotated = generateToken();
          writeTokenFile(f.root, "owner", rotated);
          const oldResponse = await request(
            f.daemon,
            "GET",
            "/status",
            auth(f.ownerToken),
          );
          const newResponse = await request(
            f.daemon,
            "GET",
            "/status",
            auth(rotated),
          );
          assert.eq(oldResponse.status, 401);
          assert.eq(newResponse.status, 200);
          assert.ok(!oldResponse.body.toString().includes(f.ownerToken));
          assert.ok(!newResponse.body.toString().includes(rotated));
        } finally {
          await f.close();
        }

        const base = fs.mkdtempSync(
          path.join(os.tmpdir(), "memori-http-corrupt-owner-"),
        );
        const root = path.join(base, "vault");
        const authority = new Authority({ root, createIfMissing: true });
        authority.open();
        const canonical = writeTokenFile(root, "owner", generateToken());
        fs.writeFileSync(canonical, "short", { mode: 0o600 });
        const logs: string[] = [];
        let daemon: DaemonServer | undefined;
        let message = "";
        try {
          daemon = await runDaemon(
            {
              vaultDir: root,
              host: "127.0.0.1",
              port: 0,
              createVault: true,
              createOwnerToken: true,
              allowedOrigins: [],
            },
            (entry) => {
              logs.push(entry);
            },
          );
        } catch (error) {
          message = error instanceof Error ? error.message : String(error);
        } finally {
          if (daemon !== undefined) await daemon.stop().catch(() => {});
          fs.rmSync(base, { recursive: true, force: true });
        }
        assert.eq(message, "daemon startup failed");
        assert.ok(!message.includes(root));
        assert.ok(!logs.join("\n").includes(root));
        assert.ok(!logs.join("\n").includes("short"));
      },
      ["integration", "security"],
    );

    it(
      "rejects query parameters and identity, time, and unknown body fields",
      async () => {
        const f = await fixture();
        try {
          assert.eq(
            (await request(f.daemon, "GET", "/health?secret=1")).status,
            400,
          );
          const activeHandoffPreview = await request(
            f.daemon,
            "POST",
            "/v1/preview",
            auth(f.assistantToken),
            JSON.stringify({ purpose: "review", includeActiveHandoff: true }),
          );
          assert.eq(
            activeHandoffPreview.status,
            200,
            "the strict preview schema accepts the canonical boolean flag",
          );
          const assistantCases: Array<[string, Record<string, unknown>]> = [
            ["/v1/search", { purpose: "review", nowIso: "2099-01-01" }],
            ["/v1/preview", { purpose: "review", assistantId: "owner" }],
            [
              "/v1/preview",
              { purpose: "review", includeActiveHandoff: "true" },
            ],
            ["/v1/handoff/read", { role: "owner" }],
            ["/v1/propose", { canonicalText: "proposal", token: SECRET }],
          ];
          for (const [pathname, body] of assistantCases) {
            const result = await request(
              f.daemon,
              "POST",
              pathname,
              auth(f.assistantToken),
              JSON.stringify(body),
            );
            assert.eq(result.status, 400, pathname);
            assert.ok(!result.body.toString().includes(SECRET));
          }
          for (const pathname of [
            "/v1/verify",
            "/v1/rebuild",
            "/v1/admin/policy",
            "/v1/admin/record",
            "/v1/admin/handoff",
            "/v1/admin/delete",
          ]) {
            const result = await request(
              f.daemon,
              "POST",
              pathname,
              auth(f.ownerToken),
              JSON.stringify({ nowIso: "2099-01-01", owner: true }),
            );
            assert.eq(result.status, 400, pathname);
          }
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "returns truthful owner deletion state and keeps deleted content out of live reads",
      async () => {
        const f = await fixture();
        try {
          const marker = "http owner deletion marker";
          const record = makeMemory({
            vaultId: "vault_local",
            canonicalText: marker,
            sharing: {
              defaultDecision: "allow",
              allowedAssistantIds: ["assistant_http"],
              deniedAssistantIds: [],
              allowedPurposes: ["review"],
              deniedPurposes: [],
              allowedProjectIds: [],
            },
          });
          await f.authority.createDurableRecord(record);
          await f.authority.rebuild();
          const before = await request(
            f.daemon,
            "POST",
            "/v1/search",
            auth(f.assistantToken),
            JSON.stringify({ query: marker, purpose: "review" }),
          );
          assert.eq(before.status, 200);
          assert.ok(before.body.toString("utf8").includes(marker));

          const assistantDelete = await request(
            f.daemon,
            "POST",
            "/v1/admin/delete",
            auth(f.assistantToken),
            JSON.stringify({
              memoryId: record.id,
              reason: "assistant cannot delete",
            }),
          );
          assert.eq(assistantDelete.status, 403);

          const deleted = await request(
            f.daemon,
            "POST",
            "/v1/admin/delete",
            auth(f.ownerToken),
            JSON.stringify({
              memoryId: record.id,
              reason: "owner requested deletion",
            }),
          );
          assert.eq(deleted.status, 200);
          assert.eq(jsonBody(deleted), {
            tombstoned: true,
            alreadyTombstoned: false,
            removedCanonical: true,
            indexPurged: true,
            cleanupPending: false,
          });

          const statusBeforeRejectedWrites = f.authority.status();
          const manifestBeforeRejectedWrites = fs.readFileSync(
            path.join(f.root, "manifest.json"),
            "utf8",
          );
          const eventsPath = path.join(f.root, "audit", "events.jsonl");
          const eventsBeforeRejectedWrites = fs.readFileSync(
            eventsPath,
            "utf8",
          );
          const rejectedRecord = await request(
            f.daemon,
            "POST",
            "/v1/admin/record",
            auth(f.ownerToken),
            JSON.stringify(record),
          );
          assert.eq(rejectedRecord.status, 409);
          const rejectedTopHandoff = await request(
            f.daemon,
            "POST",
            "/v1/admin/handoff",
            auth(f.ownerToken),
            JSON.stringify(handoffBody("handoff_http_zombie_top", [record.id])),
          );
          assert.eq(rejectedTopHandoff.status, 409);
          const nestedHandoff = handoffBody("handoff_http_zombie_nested");
          nestedHandoff.decisions = [
            {
              decision: "must remain rejected",
              memoryIds: [record.id],
            },
          ];
          const rejectedNestedHandoff = await request(
            f.daemon,
            "POST",
            "/v1/admin/handoff",
            auth(f.ownerToken),
            JSON.stringify(nestedHandoff),
          );
          assert.eq(rejectedNestedHandoff.status, 409);
          for (const response of [
            rejectedRecord,
            rejectedTopHandoff,
            rejectedNestedHandoff,
          ]) {
            assert.ok(!response.body.toString("utf8").includes(record.id));
          }
          assert.eq(f.authority.status(), statusBeforeRejectedWrites);
          assert.eq(
            fs.readFileSync(path.join(f.root, "manifest.json"), "utf8"),
            manifestBeforeRejectedWrites,
          );
          assert.eq(
            fs.readFileSync(eventsPath, "utf8"),
            eventsBeforeRejectedWrites,
          );

          for (const pathname of ["/v1/search", "/v1/preview"]) {
            const response = await request(
              f.daemon,
              "POST",
              pathname,
              auth(f.assistantToken),
              JSON.stringify({ query: marker, purpose: "review" }),
            );
            assert.eq(response.status, 200);
            const visible = response.body.toString("utf8");
            assert.ok(!visible.includes(marker));
            assert.ok(!visible.includes(record.id));
          }

          const retried = await request(
            f.daemon,
            "POST",
            "/v1/admin/delete",
            auth(f.ownerToken),
            JSON.stringify({
              memoryId: record.id,
              reason: "owner retry",
            }),
          );
          assert.eq(retried.status, 200);
          assert.eq(jsonBody(retried), {
            tombstoned: false,
            alreadyTombstoned: true,
            removedCanonical: false,
            indexPurged: true,
            cleanupPending: false,
          });
          assert.eq(
            (await tombstoneLog(f.root).readAll()).filter(
              (entry) => entry.targetId === record.id,
            ).length,
            1,
          );
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "bounds and fatally decodes request bodies with a total input deadline",
      async () => {
        const f = await fixture({
          maxRequestBodyBytes: 64,
          requestTimeoutMs: 60,
        });
        try {
          assert.eq(
            (
              await request(
                f.daemon,
                "POST",
                "/v1/search",
                auth(f.assistantToken),
                "{",
              )
            ).status,
            400,
          );
          assert.eq(
            (
              await request(
                f.daemon,
                "POST",
                "/v1/search",
                auth(f.assistantToken),
                Buffer.from([0xc3, 0x28]),
              )
            ).status,
            400,
          );

          const prechecked = await request(f.daemon, "POST", "/v1/search", {
            ...auth(f.assistantToken),
            "content-length": "65",
          });
          assert.eq(prechecked.status, 413);

          const streamed = await request(
            f.daemon,
            "POST",
            "/v1/search",
            auth(f.assistantToken),
            Buffer.from(`{"query":"${"x".repeat(80)}"}`),
            false,
          );
          assert.eq(streamed.status, 413);

          const stalled = await rawRequest(
            f.daemon,
            `POST /v1/search HTTP/1.1\r\nHost: 127.0.0.1:${f.daemon.port}\r\n` +
              `Authorization: Bearer ${f.assistantToken}\r\n` +
              "Content-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{",
          );
          assert.ok(/^HTTP\/1\.1 408 /.test(stalled), stalled.slice(0, 32));
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "lets an already-dispatched delayed mutation complete instead of timing it out",
      async () => {
        const f = await fixture({ requestTimeoutMs: 25 });
        const revisionBefore = f.authority.manifest.indexRevision;
        const originalRebuild = f.authority.rebuild.bind(f.authority);
        f.authority.rebuild = async (): ReturnType<Authority["rebuild"]> => {
          await delay(80);
          return originalRebuild();
        };
        try {
          const started = Date.now();
          const response = await request(
            f.daemon,
            "POST",
            "/v1/rebuild",
            auth(f.ownerToken),
            "{}",
          );
          assert.eq(response.status, 200);
          assert.ok(
            Date.now() - started >= 70,
            "response waited for the dispatched mutation",
          );
          assert.ok(
            f.authority.manifest.indexRevision > revisionBefore,
            "the delayed rebuild mutation committed before the response",
          );
          assert.ok(
            (await f.authority.events()).some(
              (event) => event.event === "index_rebuild",
            ),
          );
        } finally {
          f.authority.rebuild = originalRebuild;
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "caps responses and maps authority failures to fixed sanitized envelopes",
      async () => {
        const f = await fixture({ maxResponseBytes: 128 });
        try {
          assert.eq(
            (
              await request(
                f.daemon,
                "GET",
                "/does-not-exist",
                auth(f.ownerToken),
              )
            ).status,
            404,
          );

          f.authority.propose = async () => {
            throw new AuthorityError("conflict", `conflict ${SECRET}`);
          };
          const conflict = await request(
            f.daemon,
            "POST",
            "/v1/propose",
            auth(f.assistantToken),
            JSON.stringify({ canonicalText: "safe proposal" }),
          );
          assert.eq(conflict.status, 409);
          assert.ok(!conflict.body.toString().includes(SECRET));

          f.authority.propose = async () => {
            throw new AuthorityError("upstream_timeout", `provider ${SECRET}`);
          };
          assert.eq(
            (
              await request(
                f.daemon,
                "POST",
                "/v1/propose",
                auth(f.assistantToken),
                JSON.stringify({ canonicalText: "safe proposal" }),
              )
            ).status,
            504,
          );

          f.authority.propose = async () => {
            throw new AuthorityError("attacker_defined_code", SECRET);
          };
          const internal = await request(
            f.daemon,
            "POST",
            "/v1/propose",
            auth(f.assistantToken),
            JSON.stringify({ canonicalText: "safe proposal" }),
          );
          assert.eq(internal.status, 500);
          assert.ok(!internal.body.toString().includes(SECRET));

          const status = f.authority.status();
          f.authority.status = () => ({
            ...status,
            provider: { id: SECRET.repeat(40), ok: true },
          });
          const capped = await request(f.daemon, "GET", "/health");
          assert.eq(capped.status, 500);
          assert.ok(!capped.body.toString().includes(SECRET));
          assert.eq(
            capped.headers["content-length"],
            String(capped.body.length),
          );
          assert.eq(capped.headers["x-content-type-options"], "nosniff");
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "serves the strict owner-only portable surface without exposing review content",
      async () => {
        const f = await portableFixture();
        try {
          const record = makeMemory({
            vaultId: f.authority.manifest.vaultId,
            canonicalText: `${SECRET} portable plaintext`,
          });
          await f.authority.createDurableRecord(record);

          const unavailable = await fixture();
          try {
            const response = await request(
              unavailable.daemon,
              "POST",
              "/v1/admin/portable/export/preview",
              auth(unavailable.ownerToken),
              JSON.stringify({ filename: "review.mem" }),
            );
            assert.eq(response.status, 503);
            assert.eq(jsonBody(response), {
              error: {
                code: "portable_unavailable",
                message: "request rejected",
              },
            });
          } finally {
            await unavailable.close();
          }

          const assistant = await request(
            f.daemon,
            "POST",
            "/v1/admin/portable/export/preview",
            auth(f.assistantToken),
            JSON.stringify({ filename: "review.mem" }),
          );
          assert.eq(assistant.status, 403);
          const unknown = await request(
            f.daemon,
            "POST",
            "/v1/admin/portable/export/preview",
            auth(f.ownerToken),
            JSON.stringify({ filename: "review.mem", directory: f.outbox }),
          );
          assert.eq(unknown.status, 400);
          const oversized = await request(
            f.daemon,
            "POST",
            "/v1/admin/portable/export/preview",
            auth(f.ownerToken),
            JSON.stringify({
              filename: "oversized.mem",
              padding: "x".repeat(4096),
            }),
          );
          assert.eq(oversized.status, 413);
          assert.eq(jsonBody(oversized), {
            error: { code: "payload_too_large", message: "request rejected" },
          });
          assert.ok(!fs.existsSync(path.join(f.outbox, "oversized.mem")));
          const csrfDenied = await request(
            f.daemon,
            "POST",
            "/v1/admin/portable/export/preview",
            { ...auth(f.ownerToken), origin: LOCAL_ORIGIN },
            JSON.stringify({ filename: "csrf.mem" }),
          );
          assert.eq(csrfDenied.status, 403);
          assert.eq(jsonBody(csrfDenied), {
            error: { code: "csrf_rejected", message: "request rejected" },
          });
          assert.ok(!fs.existsSync(path.join(f.outbox, "csrf.mem")));

          const preview = await request(
            f.daemon,
            "POST",
            "/v1/admin/portable/export/preview",
            auth(f.ownerToken),
            JSON.stringify({ filename: "review.mem" }),
          );
          assert.eq(preview.status, 200);
          assert.ok(preview.body.length <= 512 * 1024);
          const plan = jsonBody(preview);
          assert.eq(plan.reviewContentIncluded, false);
          assert.ok(!("review" in plan));
          assert.ok(!("bundle" in plan));
          assert.ok(!("ext" in plan));
          assert.ok(!("locationHash" in plan));
          assert.ok(!preview.body.toString("utf8").includes(SECRET));
          assert.ok(!preview.body.toString("utf8").includes(f.base));

          const approval = {
            filename: "review.mem",
            planHash: plan.planHash,
            sourceHash: plan.sourceHash,
            destinationHash: plan.destinationHash,
            secretReviewApproved: true,
          };
          const committed = await request(
            f.daemon,
            "POST",
            "/v1/admin/portable/export/commit",
            auth(f.ownerToken),
            JSON.stringify(approval),
          );
          assert.eq(committed.status, 200);
          const exportResult = jsonBody(committed);
          assert.eq(exportResult.outputHash, plan.outputHash);

          const exportStatus = await request(
            f.daemon,
            "POST",
            "/v1/admin/portable/status",
            auth(f.ownerToken),
            JSON.stringify({
              operation: "export",
              filename: "review.mem",
              planHash: plan.planHash,
              outputHash: plan.outputHash,
            }),
          );
          assert.eq(exportStatus.status, 200);
          assert.eq(jsonBody(exportStatus), { status: "committed" });
          const forgedExportStatus = await request(
            f.daemon,
            "POST",
            "/v1/admin/portable/status",
            auth(f.ownerToken),
            JSON.stringify({
              operation: "export",
              filename: "review.mem",
              planHash: "f".repeat(64),
              outputHash: plan.outputHash,
            }),
          );
          assert.eq(forgedExportStatus.status, 200);
          assert.eq(jsonBody(forgedExportStatus), { status: "unknown" });

          fs.copyFileSync(
            path.join(f.outbox, "review.mem"),
            path.join(f.inbox, "incoming.mem"),
          );
          const importPreview = await request(
            f.daemon,
            "POST",
            "/v1/admin/portable/import/preview",
            auth(f.ownerToken),
            JSON.stringify({ filename: "incoming.mem" }),
          );
          assert.eq(importPreview.status, 200);
          const importPlan = jsonBody(importPreview);
          const importCommit = await request(
            f.daemon,
            "POST",
            "/v1/admin/portable/import/commit",
            auth(f.ownerToken),
            JSON.stringify({
              filename: "incoming.mem",
              planHash: importPlan.planHash,
              sourceHash: importPlan.sourceHash,
              destinationHash: importPlan.destinationHash,
              secretReviewApproved: true,
            }),
          );
          assert.eq(importCommit.status, 200);
          const importStatus = await request(
            f.daemon,
            "POST",
            "/v1/admin/portable/status",
            auth(f.ownerToken),
            JSON.stringify({
              operation: "import",
              planHash: importPlan.planHash,
            }),
          );
          assert.eq(importStatus.status, 200);
          assert.eq(jsonBody(importStatus), { status: "committed" });

          const recovered = await request(
            f.daemon,
            "POST",
            "/v1/admin/portable/recover",
            auth(f.ownerToken),
            "{}",
          );
          assert.eq(recovered.status, 200);
          assert.ok(!recovered.body.toString("utf8").includes(SECRET));
          assert.ok(!recovered.body.toString("utf8").includes(f.base));

          await f.daemon.stop();
          const restartedAuthority = new Authority({
            root: f.root,
            createIfMissing: false,
          });
          restartedAuthority.open();
          restartedAuthority.recoverPortableTransactionsForStartup();
          const restarted = await createDaemonServer(restartedAuthority, {
            host: "127.0.0.1",
            port: 0,
            portableInboxDirectory: f.inbox,
            portableOutboxDirectory: f.outbox,
          });
          try {
            const restartedExport = await request(
              restarted,
              "POST",
              "/v1/admin/portable/status",
              auth(f.ownerToken),
              JSON.stringify({
                operation: "export",
                filename: "review.mem",
                planHash: plan.planHash,
                outputHash: plan.outputHash,
              }),
            );
            assert.eq(restartedExport.status, 200);
            assert.eq(jsonBody(restartedExport), { status: "committed" });
            const restartedImport = await request(
              restarted,
              "POST",
              "/v1/admin/portable/status",
              auth(f.ownerToken),
              JSON.stringify({
                operation: "import",
                planHash: importPlan.planHash,
              }),
            );
            assert.eq(restartedImport.status, 200);
            assert.eq(jsonBody(restartedImport), { status: "committed" });
          } finally {
            await restarted.stop();
          }
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "returns unknown outcome at the portable mutation deadline and resolves it through status",
      async () => {
        const f = await portableFixture({
          requestTimeoutMs: 50,
          shutdownGraceMs: 1_000,
        });
        const original = f.authority.commitPortableExport.bind(f.authority);
        let operationSettled = false;
        try {
          const preview = await request(
            f.daemon,
            "POST",
            "/v1/admin/portable/export/preview",
            auth(f.ownerToken),
            JSON.stringify({ filename: "delayed.mem" }),
          );
          assert.eq(preview.status, 200);
          const plan = jsonBody(preview);
          f.authority.commitPortableExport = async (...args) => {
            await new Promise<void>((resolve) => setTimeout(resolve, 150));
            try {
              return await original(...args);
            } finally {
              operationSettled = true;
            }
          };
          const commit = await request(
            f.daemon,
            "POST",
            "/v1/admin/portable/export/commit",
            auth(f.ownerToken),
            JSON.stringify({
              filename: "delayed.mem",
              planHash: plan.planHash,
              sourceHash: plan.sourceHash,
              destinationHash: plan.destinationHash,
              secretReviewApproved: true,
            }),
          );
          assert.eq(commit.status, 504);
          assert.eq(jsonBody(commit), {
            error: { code: "outcome_unknown", message: "request rejected" },
          });
          assert.ok(!operationSettled);

          let resolved = false;
          const resolveDeadline = Date.now() + 1_000;
          while (!resolved && Date.now() < resolveDeadline) {
            const status = await request(
              f.daemon,
              "POST",
              "/v1/admin/portable/status",
              auth(f.ownerToken),
              JSON.stringify({
                operation: "export",
                filename: "delayed.mem",
                planHash: plan.planHash,
                outputHash: plan.outputHash,
              }),
            );
            assert.eq(status.status, 200);
            resolved = jsonBody(status).status === "committed";
            if (!resolved)
              await new Promise<void>((resolve) => setTimeout(resolve, 20));
          }
          assert.ok(resolved);

          const shutdownPreview = await request(
            f.daemon,
            "POST",
            "/v1/admin/portable/export/preview",
            auth(f.ownerToken),
            JSON.stringify({ filename: "shutdown-delayed.mem" }),
          );
          assert.eq(shutdownPreview.status, 200);
          const shutdownPlan = jsonBody(shutdownPreview);
          operationSettled = false;
          const shutdownCommit = await request(
            f.daemon,
            "POST",
            "/v1/admin/portable/export/commit",
            auth(f.ownerToken),
            JSON.stringify({
              filename: "shutdown-delayed.mem",
              planHash: shutdownPlan.planHash,
              sourceHash: shutdownPlan.sourceHash,
              destinationHash: shutdownPlan.destinationHash,
              secretReviewApproved: true,
            }),
          );
          assert.eq(shutdownCommit.status, 504);
          assert.ok(!operationSettled);
          await f.daemon.stop();
          assert.ok(operationSettled);
          assert.ok(fs.existsSync(path.join(f.outbox, "shutdown-delayed.mem")));
        } finally {
          f.authority.commitPortableExport = original;
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "carries the configured inbox inode through the transaction location check",
      async () => {
        const f = await portableFixture();
        const mutableFs = createRequire(import.meta.url)("node:fs") as {
          closeSync: typeof fs.closeSync;
        };
        const originalClose = mutableFs.closeSync;
        try {
          const exportPreview = await request(
            f.daemon,
            "POST",
            "/v1/admin/portable/export/preview",
            auth(f.ownerToken),
            JSON.stringify({ filename: "replacement.mem" }),
          );
          const exportPlan = jsonBody(exportPreview);
          const exportCommit = await request(
            f.daemon,
            "POST",
            "/v1/admin/portable/export/commit",
            auth(f.ownerToken),
            JSON.stringify({
              filename: "replacement.mem",
              planHash: exportPlan.planHash,
              sourceHash: exportPlan.sourceHash,
              destinationHash: exportPlan.destinationHash,
              secretReviewApproved: true,
            }),
          );
          assert.eq(exportCommit.status, 200);

          const originalInbox = fs.lstatSync(f.inbox);
          const replacement = `${f.inbox}-replacement`;
          fs.mkdirSync(replacement, { mode: 0o700 });
          if (process.platform !== "win32") fs.chmodSync(replacement, 0o700);
          fs.copyFileSync(
            path.join(f.outbox, "replacement.mem"),
            path.join(replacement, "replacement.mem"),
          );
          let injected = false;
          mutableFs.closeSync = ((descriptor: number) => {
            const stats = fs.fstatSync(descriptor);
            originalClose(descriptor);
            if (
              !injected &&
              stats.dev === originalInbox.dev &&
              stats.ino === originalInbox.ino
            ) {
              injected = true;
              fs.renameSync(f.inbox, `${f.inbox}-original`);
              fs.renameSync(replacement, f.inbox);
            }
          }) as typeof fs.closeSync;
          syncBuiltinESMExports();
          const preview = await request(
            f.daemon,
            "POST",
            "/v1/admin/portable/import/preview",
            auth(f.ownerToken),
            JSON.stringify({ filename: "replacement.mem" }),
          );
          assert.ok(injected);
          assert.ok(preview.status === 400 || preview.status === 409);
          assert.ok(!preview.body.toString("utf8").includes(f.base));
        } finally {
          mutableFs.closeSync = originalClose;
          syncBuiltinESMExports();
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "validates portable roots at startup and rechecks their bound inode before use",
      async () => {
        const base = fs.realpathSync(
          fs.mkdtempSync(
            path.join(os.tmpdir(), "memori-http-portable-config-"),
          ),
        );
        const root = path.join(base, "vault");
        const inbox = path.join(base, "inbox");
        const outbox = path.join(base, "outbox");
        fs.mkdirSync(inbox, { mode: 0o700 });
        fs.mkdirSync(outbox, { mode: 0o700 });
        if (process.platform !== "win32") {
          fs.chmodSync(inbox, 0o700);
          fs.chmodSync(outbox, 0o700);
        }
        const authority = new Authority({ root, createIfMissing: true });
        authority.open();
        const reject = async (options: CreateDaemonOptions): Promise<void> => {
          let message = "";
          let started: DaemonServer | undefined;
          try {
            started = await createDaemonServer(authority, options);
          } catch (error) {
            message = error instanceof Error ? error.message : String(error);
          } finally {
            await started?.stop();
          }
          assert.eq(message, "daemon configuration is invalid");
          assert.ok(!message.includes(base));
        };
        try {
          await reject({ portableInboxDirectory: inbox });
          await reject({
            portableInboxDirectory: path.join(base, "missing"),
            portableOutboxDirectory: outbox,
          });
          await reject({
            portableInboxDirectory: inbox,
            portableOutboxDirectory: inbox,
          });
          const nestedOutbox = path.join(inbox, "nested-outbox");
          fs.mkdirSync(nestedOutbox, { mode: 0o700 });
          if (process.platform !== "win32") fs.chmodSync(nestedOutbox, 0o700);
          await reject({
            portableInboxDirectory: inbox,
            portableOutboxDirectory: nestedOutbox,
          });
          await reject({
            portableInboxDirectory: path.join(root, "memories"),
            portableOutboxDirectory: outbox,
          });

          const linked = path.join(base, "linked-inbox");
          fs.symlinkSync(inbox, linked);
          await reject({
            portableInboxDirectory: linked,
            portableOutboxDirectory: outbox,
          });
          if (process.platform !== "win32") {
            fs.chmodSync(inbox, 0o755);
            await reject({
              portableInboxDirectory: inbox,
              portableOutboxDirectory: outbox,
            });
            fs.chmodSync(inbox, 0o700);
            fs.chmodSync(inbox, 0o1700);
            await reject({
              portableInboxDirectory: inbox,
              portableOutboxDirectory: outbox,
            });
            fs.chmodSync(inbox, 0o700);
          }
        } finally {
          fs.rmSync(base, { recursive: true, force: true });
        }

        const f = await portableFixture();
        try {
          const preview = await request(
            f.daemon,
            "POST",
            "/v1/admin/portable/export/preview",
            auth(f.ownerToken),
            JSON.stringify({ filename: "bound.mem" }),
          );
          assert.eq(preview.status, 200);
          const plan = jsonBody(preview);
          const original = `${f.outbox}-original`;
          fs.renameSync(f.outbox, original);
          fs.mkdirSync(f.outbox, { mode: 0o700 });
          if (process.platform !== "win32") fs.chmodSync(f.outbox, 0o700);
          const commit = await request(
            f.daemon,
            "POST",
            "/v1/admin/portable/export/commit",
            auth(f.ownerToken),
            JSON.stringify({
              filename: "bound.mem",
              planHash: plan.planHash,
              sourceHash: plan.sourceHash,
              destinationHash: plan.destinationHash,
              secretReviewApproved: true,
            }),
          );
          assert.eq(commit.status, 400);
          assert.eq(jsonBody(commit), {
            error: {
              code: "portable_invalid_request",
              message: "request rejected",
            },
          });
          assert.ok(!fs.existsSync(path.join(original, "bound.mem")));
          assert.ok(!fs.existsSync(path.join(f.outbox, "bound.mem")));
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "serves owner-only backup creation and isolated restore routes without exposing content",
      async () => {
        const f = await backupFixture();
        const marker = `${SECRET} backup plaintext`;
        const planHash = "a".repeat(64);
        const backupHash = "b".repeat(64);
        const destinationHash = "c".repeat(64);
        const routeAuthority = backupRouteAuthority(f.authority);
        try {
          await f.authority.createDurableRecord(
            makeMemory({
              vaultId: f.authority.manifest.vaultId,
              canonicalText: marker,
            }),
          );
          routeAuthority.backupStatus = (_caller, filename) => {
            assert.eq(filename, "owner backup.mbak");
            return {
              status: "published",
              publication: {
                filename: "owner backup.mbak",
                vaultId: "vault_backup_http",
                sourceRevision: 2,
                byteLength: 2048,
                fileHash: backupHash,
              },
            };
          };
          routeAuthority.previewIsolatedRestore = async (
            _caller,
            input,
            binding,
          ) => {
            assert.eq(input, {
              backupFilename: "owner backup.mbak",
              destinationParent: f.restoreParent,
              destinationName: "restored_safe",
            });
            assert.eq(binding.path, f.restoreParent);
            assert.eq(typeof binding.dev, "bigint");
            assert.eq(typeof binding.ino, "bigint");
            return restorePreview(planHash);
          };
          routeAuthority.commitIsolatedRestore = async (
            _caller,
            input,
            binding,
          ) => {
            assert.eq(input, {
              backupFilename: "owner backup.mbak",
              destinationParent: f.restoreParent,
              destinationName: "restored_safe",
              planHash,
              backupHash,
              destinationHash,
              plaintextReviewApproved: true,
            });
            assert.eq(binding.path, f.restoreParent);
            return restoreCommit("committed");
          };
          routeAuthority.recoverIsolatedRestoreDestination = async (
            _caller,
            input,
            binding,
          ) => {
            assert.eq(input, {
              destinationParent: f.restoreParent,
              destinationName: "restored_safe",
              planHash,
              backupHash,
            });
            assert.eq(binding.path, f.restoreParent);
            return restoreCommit("cleanup_pending");
          };
          routeAuthority.isolatedRestoreStatus = (_caller, input, binding) => {
            assert.eq(input, {
              destinationParent: f.restoreParent,
              destinationName: "restored_safe",
              planHash,
              backupHash,
            });
            assert.eq(binding.path, f.restoreParent);
            return restoreCommit("committed") as {
              status: "committed";
              result: Record<string, unknown>;
            };
          };

          const unavailable = await fixture();
          const unavailableRoutes = backupRouteAuthority(unavailable.authority);
          unavailableRoutes.backupStatus = (_caller, filename) => {
            assert.eq(filename, "no restore root.mbak");
            return { status: "unknown" };
          };
          try {
            const backupWithoutRestoreRoot = await request(
              unavailable.daemon,
              "POST",
              "/v1/admin/backup/create",
              auth(unavailable.ownerToken),
              JSON.stringify({ filename: "no restore root.mbak" }),
            );
            assert.eq(backupWithoutRestoreRoot.status, 200);
            assert.ok(
              fs.existsSync(
                path.join(
                  vaultPaths(unavailable.root).backups,
                  "no restore root.mbak",
                ),
              ),
            );
            const backupStatusWithoutRestoreRoot = await request(
              unavailable.daemon,
              "POST",
              "/v1/admin/backup/status",
              auth(unavailable.ownerToken),
              JSON.stringify({ filename: "no restore root.mbak" }),
            );
            assert.eq(backupStatusWithoutRestoreRoot.status, 200);
            assert.eq(jsonBody(backupStatusWithoutRestoreRoot), {
              status: "unknown",
            });
            const response = await request(
              unavailable.daemon,
              "POST",
              "/v1/admin/restore/preview",
              auth(unavailable.ownerToken),
              JSON.stringify({
                filename: "owner backup.mbak",
                destinationName: "restored_safe",
              }),
            );
            assert.eq(response.status, 503);
            assert.eq(jsonBody(response), {
              error: {
                code: "backup_unavailable",
                message: "request rejected",
              },
            });
          } finally {
            await unavailable.close();
          }

          const assistant = await request(
            f.daemon,
            "POST",
            "/v1/admin/backup/create",
            auth(f.assistantToken),
            JSON.stringify({ filename: "assistant.mbak" }),
          );
          assert.eq(assistant.status, 403);
          assert.ok(
            !fs.existsSync(
              path.join(vaultPaths(f.root).backups, "assistant.mbak"),
            ),
          );

          const unknown = await request(
            f.daemon,
            "POST",
            "/v1/admin/backup/create",
            auth(f.ownerToken),
            JSON.stringify({ filename: "owner backup.mbak", path: f.base }),
          );
          assert.eq(unknown.status, 400);
          const getPreview = await request(
            f.daemon,
            "GET",
            "/v1/admin/restore/preview",
            auth(f.ownerToken),
          );
          assert.eq(getPreview.status, 404);
          const oversized = await request(
            f.daemon,
            "POST",
            "/v1/admin/backup/create",
            auth(f.ownerToken),
            JSON.stringify({
              filename: "oversized.mbak",
              padding: "x".repeat(4096),
            }),
          );
          assert.eq(oversized.status, 413);
          assert.eq(jsonBody(oversized), {
            error: { code: "payload_too_large", message: "request rejected" },
          });
          assert.ok(
            !fs.existsSync(
              path.join(vaultPaths(f.root).backups, "oversized.mbak"),
            ),
          );
          const oversizedRestore = await request(
            f.daemon,
            "POST",
            "/v1/admin/restore/preview",
            auth(f.ownerToken),
            JSON.stringify({
              filename: "oversized.mbak",
              destinationName: "restored_safe",
              padding: "x".repeat(4096),
            }),
          );
          assert.eq(oversizedRestore.status, 413);
          assert.eq(jsonBody(oversizedRestore), {
            error: { code: "payload_too_large", message: "request rejected" },
          });
          const csrfDenied = await request(
            f.daemon,
            "POST",
            "/v1/admin/backup/create",
            { ...auth(f.ownerToken), origin: LOCAL_ORIGIN },
            JSON.stringify({ filename: "csrf.mbak" }),
          );
          assert.eq(csrfDenied.status, 403);
          assert.eq(jsonBody(csrfDenied), {
            error: { code: "csrf_rejected", message: "request rejected" },
          });
          assert.ok(
            !fs.existsSync(path.join(vaultPaths(f.root).backups, "csrf.mbak")),
          );
          const restoreCsrfDenied = await request(
            f.daemon,
            "POST",
            "/v1/admin/restore/commit",
            { ...auth(f.ownerToken), origin: LOCAL_ORIGIN },
            JSON.stringify({
              filename: "owner backup.mbak",
              destinationName: "restored_safe",
              planHash,
              backupHash,
              destinationHash,
              plaintextReviewApproved: true,
            }),
          );
          assert.eq(restoreCsrfDenied.status, 403);
          assert.eq(jsonBody(restoreCsrfDenied), {
            error: { code: "csrf_rejected", message: "request rejected" },
          });

          for (const [route, body] of [
            ["/v1/admin/backup/create", { filename: "../outside.mbak" }],
            ["/v1/admin/backup/create", { filename: "CON.mbak" }],
            ["/v1/admin/backup/create", { filename: "wrong.mem" }],
            [
              "/v1/admin/restore/preview",
              {
                filename: "owner backup.mbak",
                destinationName: "../restored",
              },
            ],
            [
              "/v1/admin/restore/commit",
              {
                filename: "owner backup.mbak",
                destinationName: "restored_safe",
                planHash,
                backupHash,
                destinationHash,
                plaintextReviewApproved: false,
              },
            ],
          ] as const) {
            const invalid = await request(
              f.daemon,
              "POST",
              route,
              auth(f.ownerToken),
              JSON.stringify(body),
            );
            assert.eq(invalid.status, 400);
            assert.eq(jsonBody(invalid), {
              error: {
                code: "backup_invalid_request",
                message: "request rejected",
              },
            });
          }

          const created = await request(
            f.daemon,
            "POST",
            "/v1/admin/backup/create",
            auth(f.ownerToken),
            JSON.stringify({ filename: "owner backup.mbak" }),
          );
          assert.eq(created.status, 200);
          assert.ok(
            fs.existsSync(
              path.join(vaultPaths(f.root).backups, "owner backup.mbak"),
            ),
          );
          const createWire = created.body.toString("utf8");
          assert.ok(!createWire.includes(marker));
          assert.ok(!createWire.includes(f.base));
          assert.ok(!createWire.includes(f.ownerToken));
          const backupStatus = await request(
            f.daemon,
            "POST",
            "/v1/admin/backup/status",
            auth(f.ownerToken),
            JSON.stringify({ filename: "owner backup.mbak" }),
          );
          assert.eq(backupStatus.status, 200);
          assert.eq(jsonBody(backupStatus), {
            status: "published",
            publication: {
              filename: "owner backup.mbak",
              vaultId: "vault_backup_http",
              sourceRevision: 2,
              byteLength: 2048,
              fileHash: backupHash,
            },
          });

          const preview = await request(
            f.daemon,
            "POST",
            "/v1/admin/restore/preview",
            auth(f.ownerToken),
            JSON.stringify({
              filename: "owner backup.mbak",
              destinationName: "restored_safe",
            }),
          );
          assert.eq(preview.status, 200);
          assert.ok(preview.body.length <= 512 * 1024);
          const previewWire = preview.body.toString("utf8");
          assert.ok(!previewWire.includes(marker));
          assert.ok(!previewWire.includes(f.base));
          assert.ok(!previewWire.includes(f.ownerToken));
          assert.eq(jsonBody(preview).contentIncluded, false);

          const committed = await request(
            f.daemon,
            "POST",
            "/v1/admin/restore/commit",
            auth(f.ownerToken),
            JSON.stringify({
              filename: "owner backup.mbak",
              destinationName: "restored_safe",
              planHash,
              backupHash,
              destinationHash,
              plaintextReviewApproved: true,
            }),
          );
          assert.eq(committed.status, 200);
          assert.eq(jsonBody(committed).status, "committed");

          const status = await request(
            f.daemon,
            "POST",
            "/v1/admin/restore/status",
            auth(f.ownerToken),
            JSON.stringify({
              destinationName: "restored_safe",
              planHash,
              backupHash,
            }),
          );
          assert.eq(status.status, 200);
          assert.eq(jsonBody(status), restoreCommit("committed"));

          const recovered = await request(
            f.daemon,
            "POST",
            "/v1/admin/restore/recover",
            auth(f.ownerToken),
            JSON.stringify({
              destinationName: "restored_safe",
              planHash,
              backupHash,
            }),
          );
          assert.eq(recovered.status, 200);
          assert.eq(jsonBody(recovered).status, "cleanup_pending");
          assert.ok(!recovered.body.toString("utf8").includes(marker));
          assert.ok(!recovered.body.toString("utf8").includes(f.base));
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "validates backup restore roots at startup and rejects inode replacement before use",
      async () => {
        const base = fs.realpathSync(
          fs.mkdtempSync(path.join(os.tmpdir(), "memori-http-backup-config-")),
        );
        const root = path.join(base, "vault");
        const restoreParent = path.join(base, "restore-parent");
        const inbox = path.join(base, "inbox");
        const outbox = path.join(base, "outbox");
        fs.mkdirSync(restoreParent, { mode: 0o700 });
        fs.mkdirSync(inbox, { mode: 0o700 });
        fs.mkdirSync(outbox, { mode: 0o700 });
        if (process.platform !== "win32") {
          fs.chmodSync(restoreParent, 0o700);
          fs.chmodSync(inbox, 0o700);
          fs.chmodSync(outbox, 0o700);
        }
        const authority = new Authority({ root, createIfMissing: true });
        authority.open();
        const reject = async (options: CreateDaemonOptions): Promise<void> => {
          let message = "";
          let started: DaemonServer | undefined;
          try {
            started = await createDaemonServer(authority, options);
          } catch (error) {
            message = error instanceof Error ? error.message : String(error);
          } finally {
            await started?.stop();
          }
          assert.eq(message, "daemon configuration is invalid");
          assert.ok(!message.includes(base));
        };
        try {
          await reject({ restoreParentDirectory: "relative" });
          await reject({ restoreParentDirectory: path.join(base, "missing") });
          await reject({ restoreParentDirectory: root });
          await reject({
            restoreParentDirectory: vaultPaths(root).backups,
          });
          const nested = path.join(inbox, "nested");
          fs.mkdirSync(nested, { mode: 0o700 });
          if (process.platform !== "win32") fs.chmodSync(nested, 0o700);
          await reject({
            portableInboxDirectory: inbox,
            portableOutboxDirectory: outbox,
            restoreParentDirectory: inbox,
          });
          await reject({
            portableInboxDirectory: inbox,
            portableOutboxDirectory: outbox,
            restoreParentDirectory: nested,
          });
          const linked = path.join(base, "linked-restore-parent");
          fs.symlinkSync(restoreParent, linked);
          await reject({ restoreParentDirectory: linked });
          if (process.platform !== "win32") {
            fs.chmodSync(restoreParent, 0o755);
            await reject({ restoreParentDirectory: restoreParent });
            fs.chmodSync(restoreParent, 0o700);
            fs.chmodSync(restoreParent, 0o1700);
            await reject({ restoreParentDirectory: restoreParent });
            fs.chmodSync(restoreParent, 0o700);
          }
        } finally {
          fs.rmSync(base, { recursive: true, force: true });
        }

        const f = await backupFixture();
        const routeAuthority = backupRouteAuthority(f.authority);
        let invoked = false;
        routeAuthority.previewIsolatedRestore = async () => {
          invoked = true;
          return restorePreview();
        };
        try {
          const original = `${f.restoreParent}-original`;
          fs.renameSync(f.restoreParent, original);
          fs.mkdirSync(f.restoreParent, { mode: 0o700 });
          if (process.platform !== "win32")
            fs.chmodSync(f.restoreParent, 0o700);
          const preview = await request(
            f.daemon,
            "POST",
            "/v1/admin/restore/preview",
            auth(f.ownerToken),
            JSON.stringify({
              filename: "owner backup.mbak",
              destinationName: "restored_safe",
            }),
          );
          assert.eq(preview.status, 400);
          assert.eq(jsonBody(preview), {
            error: {
              code: "backup_invalid_request",
              message: "request rejected",
            },
          });
          assert.ok(
            !invoked,
            "replaced restore parent is rejected pre-dispatch",
          );
          assert.ok(!preview.body.toString("utf8").includes(f.base));
          assert.ok(
            !fs.existsSync(path.join(f.restoreParent, "restored_safe")),
          );
          fs.rmSync(f.restoreParent, { recursive: true, force: true });
          fs.renameSync(original, f.restoreParent);
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "sanitizes startup diagnostics and shuts down idempotently within its grace",
      async () => {
        const secretRoot = path.join(os.tmpdir(), SECRET);
        const logs: string[] = [];
        let startupMessage = "";
        try {
          await runDaemon(
            { vaultDir: secretRoot, host: `${SECRET}.invalid` },
            (message) => {
              logs.push(message);
              return true;
            },
          );
        } catch (error) {
          startupMessage =
            error instanceof Error ? error.message : String(error);
        }
        assert.eq(startupMessage, "daemon configuration is invalid");
        assert.ok(!logs.join("\n").includes(SECRET));
        assert.ok(!startupMessage.includes(secretRoot));

        const f = await fixture({
          shutdownGraceMs: 150,
          requestTimeoutMs: 5_000,
        });
        let held: net.Socket | undefined;
        try {
          held = net.createConnection(f.daemon.port, f.daemon.host);
          await new Promise<void>((resolve, reject) => {
            held!.once("connect", resolve);
            held!.once("error", reject);
          });
          held.write(
            `POST /v1/search HTTP/1.1\r\nHost: 127.0.0.1:${f.daemon.port}\r\n` +
              `Authorization: Bearer ${f.assistantToken}\r\n` +
              "Content-Length: 100\r\n\r\n{",
          );
          const started = Date.now();
          const first = f.daemon.stop();
          const second = f.daemon.stop();
          assert.ok(first === second, "stop returns one idempotent promise");
          await first;
          assert.ok(
            Date.now() - started < 1_000,
            "shutdown stayed within its proven bound",
          );
          await assertPortReusable(f.daemon.port);
          const persisted = JSON.parse(
            fs.readFileSync(path.join(f.root, "manifest.json"), "utf8"),
          );
          assert.ok(
            typeof persisted.lastCleanShutdown === "string",
            "clean shutdown marker is persisted after port release",
          );
        } finally {
          held?.destroy();
          await f.close();
        }
      },
      ["integration", "security"],
    );
  },
  ["integration", "security"],
);

it(
  "rejects direct HTTP import traversal and symlink candidates without changing the vault",
  async () => {
    const f = await portableFixture();
    try {
      const record = makeMemory({
        vaultId: f.authority.manifest.vaultId,
        canonicalText: "data",
      });
      await f.authority.createDurableRecord(record);

      const preview = await request(
        f.daemon,
        "POST",
        "/v1/admin/portable/export/preview",
        auth(f.ownerToken),
        JSON.stringify({ filename: "outside.mem" }),
      );
      assert.eq(preview.status, 200);
      const plan = jsonBody(preview);
      const commit = await request(
        f.daemon,
        "POST",
        "/v1/admin/portable/export/commit",
        auth(f.ownerToken),
        JSON.stringify({
          filename: "outside.mem",
          planHash: plan.planHash,
          sourceHash: plan.sourceHash,
          destinationHash: plan.destinationHash,
          secretReviewApproved: true,
        }),
      );
      assert.eq(commit.status, 200);

      const outsideFile = path.join(f.outbox, "outside.mem");
      const outsideBytes = fs.readFileSync(outsideFile);

      if (process.platform !== "win32") {
        fs.symlinkSync(outsideFile, path.join(f.inbox, "linked.mem"));
      }

      const inboxEntries = fs.readdirSync(f.inbox).sort();
      const outboxEntries = fs.readdirSync(f.outbox).sort();
      const vaultRevision = f.authority.vaultRevision;

      const attacks = [
        outsideFile,
        "../portable outbox/outside.mem",
        "../../escape.mem",
      ];
      if (process.platform !== "win32") attacks.push("linked.mem");

      for (const filename of attacks) {
        const attack = await request(
          f.daemon,
          "POST",
          "/v1/admin/portable/import/preview",
          auth(f.ownerToken),
          JSON.stringify({ filename }),
        );
        assert.eq(attack.status, 400);
        assert.eq(
          (jsonBody(attack).error as { message?: unknown } | undefined)
            ?.message,
          "request rejected",
        );
        assert.ok(!attack.body.toString("utf8").includes(filename));
        assert.ok(!attack.body.toString("utf8").includes(f.root));
        assert.ok(!attack.body.toString("utf8").includes(f.ownerToken));
        assert.eq(fs.readFileSync(outsideFile), outsideBytes);
        assert.eq(fs.readdirSync(f.inbox).sort(), inboxEntries);
        assert.eq(fs.readdirSync(f.outbox).sort(), outboxEntries);
        assert.eq(f.authority.vaultRevision, vaultRevision);
      }
    } finally {
      await f.close();
    }
  },
  ["integration", "security"],
);
