import { assert, describe, it } from "@memori/testkit";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";

import {
  Authority,
  createDaemonServer,
  generateToken,
  type DaemonServer,
  writeTokenFile,
} from "@memori/daemon";
import type { AuthorityFailureHooks } from "../apps/daemon/src/authority.ts";
import { ownerHandoffDeterministicId } from "../apps/daemon/src/owner-handoff-mutations.ts";
import {
  type OwnerHandoffCreateRequest,
  type OwnerHandoffMutateRequest,
  type OwnerHandoffDraft,
  validateOwnerHandoffMutationResult,
  validateOwnerHandoffMutationStatusResult,
  validateOwnerHandoffDetailResult,
} from "@memori/schema";
import { vaultPaths } from "@memori/vault";

const ALLOWED_ORIGIN = "http://127.0.0.1:3000";

interface HttpResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Record<string, any>;
  rawBody: string;
}

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "OPTIONS";
  token?: string;
  origin?: string;
  cookie?: string;
  csrfToken?: string;
  headers?: Record<string, string>;
  body?: unknown;
  rawBody?: string;
}

interface Fixture {
  base: string;
  root: string;
  authority: Authority;
  daemon: DaemonServer;
  ownerToken: string;
  assistantToken: string;
  allowedOrigin: string;
  close(): Promise<void>;
  restart(hooks?: AuthorityFailureHooks): Promise<void>;
}

function sampleDraft(
  overrides: Partial<OwnerHandoffDraft> = {},
): OwnerHandoffDraft {
  return {
    projectId: "project_http_test",
    title: "HTTP Integration Plan",
    goal: "Verify owner handoff mutation HTTP lifecycle and safety",
    currentState: "In progress",
    completed: ["Setup fixture"],
    decisions: [],
    openTasks: [{ text: "Run HTTP mutation suite", status: "todo" }],
    blockers: [],
    constraints: ["Loopback only"],
    failedApproaches: [],
    relevantFiles: [
      {
        path: "tests/owner-handoff-mutation-http.test.ts",
        contentIncluded: false,
      },
    ],
    nextRecommendedAction: "Verify assertions",
    memoryIds: [],
    tokenBudget: 1000,
    targetAssistantId: "assistant_target",
    ...overrides,
  };
}

async function createFixture(options?: {
  failureHooks?: AuthorityFailureHooks;
  allowedOrigins?: string[];
}): Promise<Fixture> {
  const base = fs.mkdtempSync(
    path.join(os.tmpdir(), "memori-owner-handoff-http-"),
  );
  const root = path.join(base, "vault");
  let authority = new Authority({
    root,
    createIfMissing: true,
    failureHooks: options?.failureHooks,
  });
  authority.open();

  const ownerToken = generateToken();
  writeTokenFile(root, "owner", ownerToken);

  // Create an assistant policy for caller boundary testing (review only, no handoff)
  const clientPolicy = await authority.createPolicy({
    assistantId: "assistant_client",
    displayName: "Handoff Client Assistant",
    sensitivityCeiling: "private",
    allowedPurposes: ["review"],
    allowedScopes: [{ kind: "project", id: "project_http_test" }],
  });

  // Create target assistant policy configured with allowedPurposes: ["handoff"]
  await authority.createPolicy({
    assistantId: "assistant_target",
    displayName: "Target Approval Assistant",
    sensitivityCeiling: "private",
    allowedPurposes: ["handoff", "review"],
    allowedScopes: [{ kind: "project", id: "project_http_test" }],
    tokenBudget: 2000,
  });

  const allowedOrigin = options?.allowedOrigins?.[0] ?? ALLOWED_ORIGIN;
  let daemon = await createDaemonServer(authority, {
    host: "127.0.0.1",
    port: 0,
    allowedOrigins: options?.allowedOrigins ?? [allowedOrigin],
  });

  return {
    base,
    root,
    get authority() {
      return authority;
    },
    get daemon() {
      return daemon;
    },
    ownerToken,
    assistantToken: clientPolicy.token,
    allowedOrigin,
    async restart(hooks?: AuthorityFailureHooks) {
      await daemon.stop();
      authority = new Authority({
        root,
        createIfMissing: false,
        failureHooks: hooks,
      });
      authority.open();
      daemon = await createDaemonServer(authority, {
        host: "127.0.0.1",
        port: 0,
        allowedOrigins: options?.allowedOrigins ?? [allowedOrigin],
      });
    },
    async close() {
      await daemon.stop();
      fs.rmSync(base, { recursive: true, force: true });
    },
  };
}

function httpRequest(
  daemon: DaemonServer,
  pathname: string,
  options: RequestOptions = {},
): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = {
      ...(options.headers ?? {}),
    };
    if (options.token !== undefined) {
      headers["authorization"] = `Bearer ${options.token}`;
    }
    if (options.origin !== undefined) {
      headers["origin"] = options.origin;
    }
    if (options.cookie !== undefined) {
      headers["cookie"] = options.cookie;
    }
    if (options.csrfToken !== undefined) {
      headers["x-csrf-token"] = options.csrfToken;
    }

    let payload: string | undefined;
    if (options.rawBody !== undefined) {
      payload = options.rawBody;
      if (!headers["content-type"]) {
        headers["content-type"] = "application/json";
      }
    } else if (options.body !== undefined) {
      payload = JSON.stringify(options.body);
      if (!headers["content-type"]) {
        headers["content-type"] = "application/json";
      }
    }

    if (payload !== undefined && !headers["content-length"]) {
      headers["content-length"] = String(Buffer.byteLength(payload, "utf8"));
    }

    const url = new URL(pathname, daemon.url);
    const req = http.request(
      url,
      {
        method:
          options.method ??
          (options.body !== undefined || options.rawBody !== undefined
            ? "POST"
            : "GET"),
        headers,
        agent: false,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          let parsed: any;
          try {
            parsed = raw.length > 0 ? JSON.parse(raw) : {};
          } catch {
            parsed = { _raw: raw };
          }
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: parsed,
            rawBody: raw,
          });
        });
      },
    );
    req.on("error", reject);
    if (payload !== undefined) {
      req.write(payload);
    }
    req.end();
  });
}

async function obtainCsrf(
  daemon: DaemonServer,
  ownerToken: string,
  origin: string = ALLOWED_ORIGIN,
): Promise<{ csrfToken: string; cookie: string }> {
  const res = await httpRequest(daemon, "/v1/csrf", {
    method: "GET",
    token: ownerToken,
    origin,
  });
  assert.eq(res.status, 200, "obtainCsrf status must be 200");
  const csrfToken = res.body.csrfToken as string;
  assert.ok(
    typeof csrfToken === "string" && csrfToken.length === 64,
    "csrfToken must be a 64-character hex string",
  );
  const setCookie = res.headers["set-cookie"];
  assert.ok(setCookie !== undefined, "set-cookie header must be present");
  const cookieHeader = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  const cookieMatch = /^(memoriCsrf_[a-f0-9]+=[a-f0-9]{64})/.exec(
    cookieHeader ?? "",
  );
  assert.ok(cookieMatch !== null, "set-cookie must contain memoriCsrf cookie");
  return {
    csrfToken,
    cookie: cookieMatch![1]!,
  };
}

function vaultSnapshot(root: string): Map<string, string> {
  const map = new Map<string, string>();
  function walk(current: string) {
    if (!fs.existsSync(current)) return;
    const entries = fs
      .readdirSync(current, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const rel = path.relative(root, full);
        map.set(rel, fs.readFileSync(full, "utf8"));
      }
    }
  }
  walk(root);
  return map;
}

function assertVaultUnchanged(
  before: Map<string, string>,
  after: Map<string, string>,
  message = "vault state should remain strictly unchanged",
) {
  assert.eq(
    after.size,
    before.size,
    `${message}: file count changed (${after.size} vs ${before.size})`,
  );
  for (const [file, content] of before.entries()) {
    assert.ok(after.has(file), `${message}: missing file ${file}`);
    assert.eq(
      after.get(file),
      content,
      `${message}: file content changed for ${file}`,
    );
  }
}

describe("owner handoff mutations HTTP integration", () => {
  // Group 1: Authentication and Authorization Boundaries
  describe("Group 1: Authentication and Authorization Boundaries", () => {
    it(
      "denies unauthenticated requests on create, mutate, and status endpoints",
      async () => {
        const f = await createFixture();
        try {
          const snapshotBefore = vaultSnapshot(f.root);

          const createReq: OwnerHandoffCreateRequest = {
            mutationId: "mut_anon_create",
            draft: sampleDraft(),
          };
          const unauthCreate = await httpRequest(
            f.daemon,
            "/v1/owner/handoffs",
            {
              method: "POST",
              body: createReq,
            },
          );
          assert.eq(unauthCreate.status, 401);
          assert.eq(unauthCreate.body.error?.code, "unauthenticated");

          const mutateReq: OwnerHandoffMutateRequest = {
            mutationId: "mut_anon_rev",
            operation: "revise",
            expectedVersion: 1,
            expectedContentHash: "0".repeat(64),
            draft: sampleDraft(),
          };
          const unauthMutate = await httpRequest(
            f.daemon,
            "/v1/owner/handoffs/handoff_target/mutations",
            {
              method: "POST",
              body: mutateReq,
            },
          );
          assert.eq(unauthMutate.status, 401);
          assert.eq(unauthMutate.body.error?.code, "unauthenticated");

          const unauthStatus = await httpRequest(
            f.daemon,
            "/v1/owner/handoff-mutations/mut_anon_check",
            {
              method: "GET",
            },
          );
          assert.eq(unauthStatus.status, 401);
          assert.eq(unauthStatus.body.error?.code, "unauthenticated");

          const badBearer = await httpRequest(f.daemon, "/v1/owner/handoffs", {
            method: "POST",
            token: "invalid_secret_token_12345",
            body: createReq,
          });
          assert.eq(badBearer.status, 401);
          assert.eq(badBearer.body.error?.code, "unauthenticated");

          const snapshotAfter = vaultSnapshot(f.root);
          assertVaultUnchanged(
            snapshotBefore,
            snapshotAfter,
            "unauthenticated denials must not mutate vault",
          );
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "denies assistant callers before writing any state or mutation records",
      async () => {
        const f = await createFixture();
        try {
          const snapshotBefore = vaultSnapshot(f.root);

          const createReq: OwnerHandoffCreateRequest = {
            mutationId: "mut_asst_create",
            draft: sampleDraft(),
          };
          const asstCreate = await httpRequest(f.daemon, "/v1/owner/handoffs", {
            method: "POST",
            token: f.assistantToken,
            body: createReq,
          });
          assert.eq(asstCreate.status, 403);
          assert.eq(asstCreate.body.error?.code, "owner_required");

          const mutateReq: OwnerHandoffMutateRequest = {
            mutationId: "mut_asst_rev",
            operation: "revise",
            expectedVersion: 1,
            expectedContentHash: "0".repeat(64),
            draft: sampleDraft(),
          };
          const asstMutate = await httpRequest(
            f.daemon,
            "/v1/owner/handoffs/handoff_target/mutations",
            {
              method: "POST",
              token: f.assistantToken,
              body: mutateReq,
            },
          );
          assert.eq(asstMutate.status, 403);
          assert.eq(asstMutate.body.error?.code, "owner_required");

          const asstStatus = await httpRequest(
            f.daemon,
            "/v1/owner/handoff-mutations/mut_asst_status",
            {
              method: "GET",
              token: f.assistantToken,
            },
          );
          assert.eq(asstStatus.status, 403);
          assert.eq(asstStatus.body.error?.code, "owner_required");

          const snapshotAfter = vaultSnapshot(f.root);
          assertVaultUnchanged(
            snapshotBefore,
            snapshotAfter,
            "assistant denials must produce zero writes",
          );
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );
  });

  // Group 2: Browser Origin and CSRF Protection
  describe("Group 2: Browser Origin and CSRF Protection", () => {
    it(
      "permits mutating requests without Origin header as non-browser callers",
      async () => {
        const f = await createFixture();
        try {
          const createReq: OwnerHandoffCreateRequest = {
            mutationId: "mut_no_origin",
            draft: sampleDraft({ title: "No Origin CLI Mutation" }),
          };
          const res = await httpRequest(f.daemon, "/v1/owner/handoffs", {
            method: "POST",
            token: f.ownerToken,
            body: createReq,
          });
          assert.eq(res.status, 200);
          assert.eq(res.body.operation, "create");
          assert.eq(res.body.status, "committed");
          assert.eq(res.body.mutationId, "mut_no_origin");
          validateOwnerHandoffMutationResult(res.body);
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "rejects mutating requests from untrusted browser origins",
      async () => {
        const f = await createFixture();
        try {
          const snapshotBefore = vaultSnapshot(f.root);

          const createReq: OwnerHandoffCreateRequest = {
            mutationId: "mut_untrusted_origin",
            draft: sampleDraft(),
          };
          const evilOrigin = await httpRequest(f.daemon, "/v1/owner/handoffs", {
            method: "POST",
            token: f.ownerToken,
            origin: "http://evil.com",
            body: createReq,
          });
          assert.eq(evilOrigin.status, 403);
          assert.eq(evilOrigin.body.error?.code, "csrf_rejected");

          const unconfiguredOrigin = await httpRequest(
            f.daemon,
            "/v1/owner/handoffs",
            {
              method: "POST",
              token: f.ownerToken,
              origin: "http://127.0.0.1:9999",
              body: createReq,
            },
          );
          assert.eq(unconfiguredOrigin.status, 403);
          assert.eq(unconfiguredOrigin.body.error?.code, "csrf_rejected");

          const snapshotAfter = vaultSnapshot(f.root);
          assertVaultUnchanged(
            snapshotBefore,
            snapshotAfter,
            "rejected origins must not modify vault",
          );
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "enforces complete CSRF token exchange for allowed browser origins",
      async () => {
        const f = await createFixture();
        try {
          const createReq: OwnerHandoffCreateRequest = {
            mutationId: "mut_csrf_exchange",
            draft: sampleDraft({ title: "Browser CSRF Creation" }),
          };

          // 1. Browser Origin present, but missing CSRF headers/cookie -> 403
          const noCsrf = await httpRequest(f.daemon, "/v1/owner/handoffs", {
            method: "POST",
            token: f.ownerToken,
            origin: f.allowedOrigin,
            body: createReq,
          });
          assert.eq(noCsrf.status, 403);
          assert.eq(noCsrf.body.error?.code, "csrf_rejected");

          // 2. Obtain valid CSRF token and cookie via GET /v1/csrf
          const { csrfToken, cookie } = await obtainCsrf(
            f.daemon,
            f.ownerToken,
            f.allowedOrigin,
          );

          // 3. Mismatched token: valid cookie, but altered header token -> 403
          const badToken =
            csrfToken.slice(0, -2) + (csrfToken.endsWith("0") ? "1" : "0");
          const mismatched = await httpRequest(f.daemon, "/v1/owner/handoffs", {
            method: "POST",
            token: f.ownerToken,
            origin: f.allowedOrigin,
            cookie,
            csrfToken: badToken,
            body: createReq,
          });
          assert.eq(mismatched.status, 403);
          assert.eq(mismatched.body.error?.code, "csrf_rejected");

          // 4. Missing cookie: valid x-csrf-token header, but no Cookie header -> 403
          const missingCookie = await httpRequest(
            f.daemon,
            "/v1/owner/handoffs",
            {
              method: "POST",
              token: f.ownerToken,
              origin: f.allowedOrigin,
              csrfToken,
              body: createReq,
            },
          );
          assert.eq(missingCookie.status, 403);
          assert.eq(missingCookie.body.error?.code, "csrf_rejected");

          // 5. Valid full exchange: Origin + Cookie + x-csrf-token -> 200
          const fresh = await obtainCsrf(
            f.daemon,
            f.ownerToken,
            f.allowedOrigin,
          );
          const ok = await httpRequest(f.daemon, "/v1/owner/handoffs", {
            method: "POST",
            token: f.ownerToken,
            origin: f.allowedOrigin,
            cookie: fresh.cookie,
            csrfToken: fresh.csrfToken,
            body: createReq,
          });
          assert.eq(ok.status, 200);
          assert.eq(ok.body.status, "committed");
          assert.eq(ok.body.mutationId, "mut_csrf_exchange");
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "prevents replay of consumed CSRF tokens (single-use semantics)",
      async () => {
        const f = await createFixture();
        try {
          const { csrfToken, cookie } = await obtainCsrf(
            f.daemon,
            f.ownerToken,
            f.allowedOrigin,
          );

          const req1: OwnerHandoffCreateRequest = {
            mutationId: "mut_csrf_single_1",
            draft: sampleDraft({ title: "First with CSRF" }),
          };
          const first = await httpRequest(f.daemon, "/v1/owner/handoffs", {
            method: "POST",
            token: f.ownerToken,
            origin: f.allowedOrigin,
            cookie,
            csrfToken,
            body: req1,
          });
          assert.eq(first.status, 200);

          // Second attempt with the SAME CSRF token must fail (token was consumed)
          const req2: OwnerHandoffCreateRequest = {
            mutationId: "mut_csrf_single_2",
            draft: sampleDraft({ title: "Second with same CSRF" }),
          };
          const second = await httpRequest(f.daemon, "/v1/owner/handoffs", {
            method: "POST",
            token: f.ownerToken,
            origin: f.allowedOrigin,
            cookie,
            csrfToken,
            body: req2,
          });
          assert.eq(second.status, 403);
          assert.eq(second.body.error?.code, "csrf_rejected");

          // Acquiring a fresh CSRF token succeeds
          const fresh = await obtainCsrf(
            f.daemon,
            f.ownerToken,
            f.allowedOrigin,
          );
          const retrySecond = await httpRequest(
            f.daemon,
            "/v1/owner/handoffs",
            {
              method: "POST",
              token: f.ownerToken,
              origin: f.allowedOrigin,
              cookie: fresh.cookie,
              csrfToken: fresh.csrfToken,
              body: req2,
            },
          );
          assert.eq(retrySecond.status, 200);
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );
  });

  // Group 3: Owner Handoff Lifecycle - Create, Detail, Revise, and Approve
  describe("Group 3: Owner Handoff Lifecycle - Create, Detail, Revise, and Approve", () => {
    it(
      "creates draft handoff with deterministic ID and durable audit outcome",
      async () => {
        const f = await createFixture();
        try {
          const createReq: OwnerHandoffCreateRequest = {
            mutationId: "mut_life_create",
            draft: sampleDraft({
              title: "Initial Lifecycle Title",
              sourceAssistantId: "assistant_client",
            }),
          };
          const createRes = await httpRequest(f.daemon, "/v1/owner/handoffs", {
            method: "POST",
            token: f.ownerToken,
            body: createReq,
          });
          assert.eq(createRes.status, 200);
          validateOwnerHandoffMutationResult(createRes.body);

          assert.eq(createRes.body.operation, "create");
          assert.eq(createRes.body.status, "committed");
          assert.eq(createRes.body.version, 1);
          assert.eq(createRes.body.replay, false);
          assert.eq(createRes.body.mutationId, "mut_life_create");

          const expectedId = ownerHandoffDeterministicId(
            f.authority.status().vault.id,
            "mut_life_create",
          );
          assert.eq(createRes.body.handoffId, expectedId);

          // Verify handoff detail read endpoint
          const detailRes = await httpRequest(
            f.daemon,
            `/v1/owner/handoffs/${expectedId}`,
            {
              method: "GET",
              token: f.ownerToken,
            },
          );
          assert.eq(detailRes.status, 200);
          validateOwnerHandoffDetailResult(detailRes.body);
          assert.eq(detailRes.body.handoff.id, expectedId);
          assert.eq(detailRes.body.handoff.version, 1);
          assert.eq(detailRes.body.handoff.status, "draft");
          assert.eq(detailRes.body.handoff.title, "Initial Lifecycle Title");
          assert.eq(
            detailRes.body.handoff.contentHash,
            createRes.body.contentHash,
          );

          // Verify audit log has durable record
          const auditFile = path.join(
            vaultPaths(f.root).audit,
            "handoff-mutations.jsonl",
          );
          assert.ok(fs.existsSync(auditFile), "mutation audit log must exist");
          const lines = fs
            .readFileSync(auditFile, "utf8")
            .trim()
            .split("\n")
            .map((line) => JSON.parse(line));
          assert.eq(lines.length, 1);
          assert.eq(lines[0].mutationId, "mut_life_create");
          assert.eq(lines[0].handoffId, expectedId);
          assert.eq(lines[0].operation, "create");
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "revises draft handoff to version 2 preserving createdAt and updating content",
      async () => {
        const f = await createFixture();
        try {
          const createRes = await httpRequest(f.daemon, "/v1/owner/handoffs", {
            method: "POST",
            token: f.ownerToken,
            body: {
              mutationId: "mut_rev_base",
              draft: sampleDraft({
                title: "Original Draft",
                sourceAssistantId: "assistant_client",
              }),
            },
          });
          assert.eq(createRes.status, 200);
          const handoffId = createRes.body.handoffId;
          const v1Hash = createRes.body.contentHash;

          const detail1 = await httpRequest(
            f.daemon,
            `/v1/owner/handoffs/${handoffId}`,
            {
              method: "GET",
              token: f.ownerToken,
            },
          );
          const createdAt = detail1.body.handoff.createdAt;
          assert.ok(typeof createdAt === "string");

          // Revise draft to version 2 without sourceAssistantId (must NOT be inherited)
          const reviseReq: OwnerHandoffMutateRequest = {
            mutationId: "mut_rev_step",
            operation: "revise",
            expectedVersion: 1,
            expectedContentHash: v1Hash,
            draft: sampleDraft({
              title: "Revised Draft V2",
              goal: "Updated goal for phase 2",
            }),
          };
          const reviseRes = await httpRequest(
            f.daemon,
            `/v1/owner/handoffs/${handoffId}/mutations`,
            {
              method: "POST",
              token: f.ownerToken,
              body: reviseReq,
            },
          );
          assert.eq(reviseRes.status, 200);
          validateOwnerHandoffMutationResult(reviseRes.body);
          assert.eq(reviseRes.body.operation, "revise");
          assert.eq(reviseRes.body.version, 2);
          assert.eq(reviseRes.body.replay, false);

          const detail2 = await httpRequest(
            f.daemon,
            `/v1/owner/handoffs/${handoffId}`,
            {
              method: "GET",
              token: f.ownerToken,
            },
          );
          assert.eq(detail2.body.handoff.version, 2);
          assert.eq(detail2.body.handoff.status, "draft");
          assert.eq(detail2.body.handoff.title, "Revised Draft V2");
          assert.eq(detail2.body.handoff.goal, "Updated goal for phase 2");
          assert.eq(
            detail2.body.handoff.createdAt,
            createdAt,
            "createdAt must be preserved across revision",
          );
          assert.eq(
            detail2.body.handoff.sourceAssistantId,
            undefined,
            "unspecified fields must not be inherited",
          );
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "approves draft handoff promoting to version 3 with status approved",
      async () => {
        const f = await createFixture();
        try {
          const createRes = await httpRequest(f.daemon, "/v1/owner/handoffs", {
            method: "POST",
            token: f.ownerToken,
            body: {
              mutationId: "mut_app_init",
              draft: sampleDraft({
                title: "Draft for Approval",
                targetAssistantId: "assistant_target",
              }),
            },
          });
          const handoffId = createRes.body.handoffId;

          // Revise to version 2
          const reviseRes = await httpRequest(
            f.daemon,
            `/v1/owner/handoffs/${handoffId}/mutations`,
            {
              method: "POST",
              token: f.ownerToken,
              body: {
                mutationId: "mut_app_prep",
                operation: "revise",
                expectedVersion: 1,
                expectedContentHash: createRes.body.contentHash,
                draft: sampleDraft({
                  title: "Ready for Approval V2",
                  targetAssistantId: "assistant_target",
                }),
              },
            },
          );
          assert.eq(reviseRes.status, 200);
          assert.eq(reviseRes.body.version, 2);

          // Approve to version 3
          const approveReq: OwnerHandoffMutateRequest = {
            mutationId: "mut_app_commit",
            operation: "approve",
            expectedVersion: 2,
            expectedContentHash: reviseRes.body.contentHash,
          };
          const approveRes = await httpRequest(
            f.daemon,
            `/v1/owner/handoffs/${handoffId}/mutations`,
            {
              method: "POST",
              token: f.ownerToken,
              body: approveReq,
            },
          );
          assert.eq(approveRes.status, 200);
          validateOwnerHandoffMutationResult(approveRes.body);
          assert.eq(approveRes.body.operation, "approve");
          assert.eq(approveRes.body.status, "committed");
          assert.eq(approveRes.body.version, 3);
          assert.eq(approveRes.body.replay, false);

          const detail = await httpRequest(
            f.daemon,
            `/v1/owner/handoffs/${handoffId}`,
            {
              method: "GET",
              token: f.ownerToken,
            },
          );
          assert.eq(detail.body.handoff.version, 3);
          assert.eq(detail.body.handoff.status, "approved");
          assert.eq(detail.body.handoff.targetAssistantId, "assistant_target");
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );
  });

  // Group 4: Idempotency Replay and Daemon Restart Resilience
  describe("Group 4: Idempotency Replay and Daemon Restart Resilience", () => {
    it(
      "replays identical create, revise, and approve requests idempotently in same session",
      async () => {
        const f = await createFixture();
        try {
          const createReq: OwnerHandoffCreateRequest = {
            mutationId: "mut_replay_create",
            draft: sampleDraft({ title: "Idempotent Handoff" }),
          };
          const create1 = await httpRequest(f.daemon, "/v1/owner/handoffs", {
            method: "POST",
            token: f.ownerToken,
            body: createReq,
          });
          assert.eq(create1.status, 200);
          assert.eq(create1.body.replay, false);

          const createReplay = await httpRequest(
            f.daemon,
            "/v1/owner/handoffs",
            {
              method: "POST",
              token: f.ownerToken,
              body: createReq,
            },
          );
          assert.eq(createReplay.status, 200);
          assert.eq(createReplay.body.replay, true);
          assert.eq(createReplay.body.mutationId, create1.body.mutationId);
          assert.eq(createReplay.body.version, create1.body.version);
          assert.eq(createReplay.body.contentHash, create1.body.contentHash);
          assert.eq(createReplay.body.appliedAt, create1.body.appliedAt);

          const handoffId = create1.body.handoffId;
          const reviseReq: OwnerHandoffMutateRequest = {
            mutationId: "mut_replay_rev",
            operation: "revise",
            expectedVersion: 1,
            expectedContentHash: create1.body.contentHash,
            draft: sampleDraft({ title: "Idempotent Revision" }),
          };
          const rev1 = await httpRequest(
            f.daemon,
            `/v1/owner/handoffs/${handoffId}/mutations`,
            {
              method: "POST",
              token: f.ownerToken,
              body: reviseReq,
            },
          );
          assert.eq(rev1.status, 200);
          assert.eq(rev1.body.replay, false);

          const revReplay = await httpRequest(
            f.daemon,
            `/v1/owner/handoffs/${handoffId}/mutations`,
            {
              method: "POST",
              token: f.ownerToken,
              body: reviseReq,
            },
          );
          assert.eq(revReplay.status, 200);
          assert.eq(revReplay.body.replay, true);
          assert.eq(revReplay.body.version, rev1.body.version);
          assert.eq(revReplay.body.contentHash, rev1.body.contentHash);

          const approveReq: OwnerHandoffMutateRequest = {
            mutationId: "mut_replay_app",
            operation: "approve",
            expectedVersion: 2,
            expectedContentHash: rev1.body.contentHash,
          };
          const app1 = await httpRequest(
            f.daemon,
            `/v1/owner/handoffs/${handoffId}/mutations`,
            {
              method: "POST",
              token: f.ownerToken,
              body: approveReq,
            },
          );
          assert.eq(app1.status, 200);
          assert.eq(app1.body.replay, false);

          const appReplay = await httpRequest(
            f.daemon,
            `/v1/owner/handoffs/${handoffId}/mutations`,
            {
              method: "POST",
              token: f.ownerToken,
              body: approveReq,
            },
          );
          assert.eq(appReplay.status, 200);
          assert.eq(appReplay.body.replay, true);
          assert.eq(appReplay.body.version, app1.body.version);
          assert.eq(appReplay.body.contentHash, app1.body.contentHash);
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "survives daemon restart and preserves idempotent historical outcomes",
      async () => {
        const f = await createFixture();
        try {
          const createReq: OwnerHandoffCreateRequest = {
            mutationId: "mut_restart_create",
            draft: sampleDraft({ title: "Pre-restart Handoff" }),
          };
          const createOutcome = await httpRequest(
            f.daemon,
            "/v1/owner/handoffs",
            {
              method: "POST",
              token: f.ownerToken,
              body: createReq,
            },
          );
          assert.eq(createOutcome.status, 200);
          const handoffId = createOutcome.body.handoffId;

          const reviseReq: OwnerHandoffMutateRequest = {
            mutationId: "mut_restart_rev",
            operation: "revise",
            expectedVersion: 1,
            expectedContentHash: createOutcome.body.contentHash,
            draft: sampleDraft({ title: "Pre-restart Revision" }),
          };
          const reviseOutcome = await httpRequest(
            f.daemon,
            `/v1/owner/handoffs/${handoffId}/mutations`,
            {
              method: "POST",
              token: f.ownerToken,
              body: reviseReq,
            },
          );
          assert.eq(reviseOutcome.status, 200);

          const approveReq: OwnerHandoffMutateRequest = {
            mutationId: "mut_restart_app",
            operation: "approve",
            expectedVersion: 2,
            expectedContentHash: reviseOutcome.body.contentHash,
          };
          const approveOutcome = await httpRequest(
            f.daemon,
            `/v1/owner/handoffs/${handoffId}/mutations`,
            {
              method: "POST",
              token: f.ownerToken,
              body: approveReq,
            },
          );
          assert.eq(approveOutcome.status, 200);

          // Restart daemon completely (stopping server, opening fresh authority on same vault)
          await f.restart();

          // Replays against post-restart server return historical results with replay: true
          const replayedCreate = await httpRequest(
            f.daemon,
            "/v1/owner/handoffs",
            {
              method: "POST",
              token: f.ownerToken,
              body: createReq,
            },
          );
          assert.eq(replayedCreate.status, 200);
          assert.eq(replayedCreate.body.replay, true);
          assert.eq(replayedCreate.body.version, 1);
          assert.eq(
            replayedCreate.body.contentHash,
            createOutcome.body.contentHash,
          );

          const replayedRevise = await httpRequest(
            f.daemon,
            `/v1/owner/handoffs/${handoffId}/mutations`,
            {
              method: "POST",
              token: f.ownerToken,
              body: reviseReq,
            },
          );
          assert.eq(replayedRevise.status, 200);
          assert.eq(replayedRevise.body.replay, true);
          assert.eq(replayedRevise.body.version, 2);
          assert.eq(
            replayedRevise.body.contentHash,
            reviseOutcome.body.contentHash,
          );

          const replayedApprove = await httpRequest(
            f.daemon,
            `/v1/owner/handoffs/${handoffId}/mutations`,
            {
              method: "POST",
              token: f.ownerToken,
              body: approveReq,
            },
          );
          assert.eq(replayedApprove.status, 200);
          assert.eq(replayedApprove.body.replay, true);
          assert.eq(replayedApprove.body.version, 3);
          assert.eq(
            replayedApprove.body.contentHash,
            approveOutcome.body.contentHash,
          );

          // Current handoff detail shows version 3 approved
          const detail = await httpRequest(
            f.daemon,
            `/v1/owner/handoffs/${handoffId}`,
            {
              method: "GET",
              token: f.ownerToken,
            },
          );
          assert.eq(detail.body.handoff.version, 3);
          assert.eq(detail.body.handoff.status, "approved");
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "rejects conflicting mutationId reuse with HTTP 409 conflict",
      async () => {
        const f = await createFixture();
        try {
          const req1: OwnerHandoffCreateRequest = {
            mutationId: "mut_conflict_test",
            draft: sampleDraft({ title: "Original Definition" }),
          };
          const first = await httpRequest(f.daemon, "/v1/owner/handoffs", {
            method: "POST",
            token: f.ownerToken,
            body: req1,
          });
          assert.eq(first.status, 200);

          const snapshotBefore = vaultSnapshot(f.root);

          // Reuse same mutationId with altered title -> conflict
          const req2: OwnerHandoffCreateRequest = {
            mutationId: "mut_conflict_test",
            draft: sampleDraft({ title: "Conflicting Altered Definition" }),
          };
          const second = await httpRequest(f.daemon, "/v1/owner/handoffs", {
            method: "POST",
            token: f.ownerToken,
            body: req2,
          });
          assert.eq(second.status, 409);
          assert.eq(second.body.error?.code, "conflict");

          const snapshotAfter = vaultSnapshot(f.root);
          assertVaultUnchanged(
            snapshotBefore,
            snapshotAfter,
            "conflict rejection must not alter vault",
          );
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );
  });

  // Group 5: Concurrency Guards and Version Conflicts
  describe("Group 5: Concurrency Guards and Version Conflicts", () => {
    it(
      "enforces dual guards on revise: version conflict and hash conflict",
      async () => {
        const f = await createFixture();
        try {
          const created = await httpRequest(f.daemon, "/v1/owner/handoffs", {
            method: "POST",
            token: f.ownerToken,
            body: {
              mutationId: "mut_guard_base",
              draft: sampleDraft({ title: "Guarded Draft" }),
            },
          });
          assert.eq(created.status, 200);
          const handoffId = created.body.handoffId;
          const contentHash = created.body.contentHash;

          const snapshotBefore = vaultSnapshot(f.root);

          // 1. Version mismatch -> 409 version_conflict
          const badVersion: OwnerHandoffMutateRequest = {
            mutationId: "mut_bad_version",
            operation: "revise",
            expectedVersion: 999,
            expectedContentHash: contentHash,
            draft: sampleDraft({ title: "Stale Version Revision" }),
          };
          const verRes = await httpRequest(
            f.daemon,
            `/v1/owner/handoffs/${handoffId}/mutations`,
            {
              method: "POST",
              token: f.ownerToken,
              body: badVersion,
            },
          );
          assert.eq(verRes.status, 409);
          assert.eq(verRes.body.error?.code, "version_conflict");

          // 2. Hash mismatch with matching version -> 409 conflict
          const badHash: OwnerHandoffMutateRequest = {
            mutationId: "mut_bad_hash",
            operation: "revise",
            expectedVersion: 1,
            expectedContentHash: "a".repeat(64),
            draft: sampleDraft({ title: "Wrong Hash Revision" }),
          };
          const hashRes = await httpRequest(
            f.daemon,
            `/v1/owner/handoffs/${handoffId}/mutations`,
            {
              method: "POST",
              token: f.ownerToken,
              body: badHash,
            },
          );
          assert.eq(hashRes.status, 409);
          assert.eq(hashRes.body.error?.code, "conflict");

          const snapshotAfter = vaultSnapshot(f.root);
          assertVaultUnchanged(
            snapshotBefore,
            snapshotAfter,
            "failed guard checks must not mutate storage",
          );
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "rejects invalid approval transitions with HTTP 409 conflict",
      async () => {
        const f = await createFixture();
        try {
          const created = await httpRequest(f.daemon, "/v1/owner/handoffs", {
            method: "POST",
            token: f.ownerToken,
            body: {
              mutationId: "mut_app_trans",
              draft: sampleDraft({ targetAssistantId: "assistant_target" }),
            },
          });
          assert.eq(created.status, 200);
          const handoffId = created.body.handoffId;

          // Approve to version 2
          const approved = await httpRequest(
            f.daemon,
            `/v1/owner/handoffs/${handoffId}/mutations`,
            {
              method: "POST",
              token: f.ownerToken,
              body: {
                mutationId: "mut_trans_app",
                operation: "approve",
                expectedVersion: 1,
                expectedContentHash: created.body.contentHash,
              },
            },
          );
          assert.eq(approved.status, 200);

          const snapshotBefore = vaultSnapshot(f.root);

          // 1. Approving an already approved handoff fails with 409 conflict
          const doubleApprove = await httpRequest(
            f.daemon,
            `/v1/owner/handoffs/${handoffId}/mutations`,
            {
              method: "POST",
              token: f.ownerToken,
              body: {
                mutationId: "mut_double_app",
                operation: "approve",
                expectedVersion: 2,
                expectedContentHash: approved.body.contentHash,
              },
            },
          );
          assert.eq(doubleApprove.status, 409);
          assert.eq(doubleApprove.body.error?.code, "conflict");

          // 2. Draft with missing targetAssistantId cannot be approved
          const noTarget = await httpRequest(f.daemon, "/v1/owner/handoffs", {
            method: "POST",
            token: f.ownerToken,
            body: {
              mutationId: "mut_no_target",
              draft: (() => {
                const draft = sampleDraft();
                delete draft.targetAssistantId;
                return draft;
              })(),
            },
          });
          const noTargetApprove = await httpRequest(
            f.daemon,
            `/v1/owner/handoffs/${noTarget.body.handoffId}/mutations`,
            {
              method: "POST",
              token: f.ownerToken,
              body: {
                mutationId: "mut_try_app_notarget",
                operation: "approve",
                expectedVersion: 1,
                expectedContentHash: noTarget.body.contentHash,
              },
            },
          );
          assert.eq(noTargetApprove.status, 409);
          assert.eq(noTargetApprove.body.error?.code, "conflict");

          // 3. Draft targeting assistant whose policy denies handoff cannot be approved
          // (assistant_client was created with allowedPurposes: ["review"] only)
          const wrongPurpose = await httpRequest(
            f.daemon,
            "/v1/owner/handoffs",
            {
              method: "POST",
              token: f.ownerToken,
              body: {
                mutationId: "mut_wrong_purpose",
                draft: sampleDraft({
                  targetAssistantId: "assistant_client",
                }),
              },
            },
          );
          const wrongPurposeApprove = await httpRequest(
            f.daemon,
            `/v1/owner/handoffs/${wrongPurpose.body.handoffId}/mutations`,
            {
              method: "POST",
              token: f.ownerToken,
              body: {
                mutationId: "mut_try_app_wrongpurpose",
                operation: "approve",
                expectedVersion: 1,
                expectedContentHash: wrongPurpose.body.contentHash,
              },
            },
          );
          assert.eq(wrongPurposeApprove.status, 409);
          assert.eq(wrongPurposeApprove.body.error?.code, "conflict");

          // 4. Draft with expired expiresAt cannot be approved
          const expiredDraft = await httpRequest(
            f.daemon,
            "/v1/owner/handoffs",
            {
              method: "POST",
              token: f.ownerToken,
              body: {
                mutationId: "mut_past_exp",
                draft: sampleDraft({
                  targetAssistantId: "assistant_target",
                  expiresAt: "2020-01-01T00:00:00.000Z",
                }),
              },
            },
          );
          const expiredApprove = await httpRequest(
            f.daemon,
            `/v1/owner/handoffs/${expiredDraft.body.handoffId}/mutations`,
            {
              method: "POST",
              token: f.ownerToken,
              body: {
                mutationId: "mut_try_app_expired",
                operation: "approve",
                expectedVersion: 1,
                expectedContentHash: expiredDraft.body.contentHash,
              },
            },
          );
          assert.eq(expiredApprove.status, 409);
          assert.eq(expiredApprove.body.error?.code, "conflict");

          // 5. Draft with tokenBudget exceeding policy limit (assistant_target has cap 2000)
          const overbudgetDraft = await httpRequest(
            f.daemon,
            "/v1/owner/handoffs",
            {
              method: "POST",
              token: f.ownerToken,
              body: {
                mutationId: "mut_overbudget",
                draft: sampleDraft({
                  targetAssistantId: "assistant_target",
                  tokenBudget: 15_000,
                }),
              },
            },
          );
          const overbudgetApprove = await httpRequest(
            f.daemon,
            `/v1/owner/handoffs/${overbudgetDraft.body.handoffId}/mutations`,
            {
              method: "POST",
              token: f.ownerToken,
              body: {
                mutationId: "mut_try_app_overbudget",
                operation: "approve",
                expectedVersion: 1,
                expectedContentHash: overbudgetDraft.body.contentHash,
              },
            },
          );
          assert.eq(overbudgetApprove.status, 409);
          assert.eq(overbudgetApprove.body.error?.code, "conflict");
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );
  });

  // Group 6: Mutation Status and Explicit 404 Non-Commit Semantics
  describe("Group 6: Mutation Status and Explicit 404 Non-Commit Semantics", () => {
    it(
      "returns committed status for create, revise, and approve mutations without disk side-effects",
      async () => {
        const f = await createFixture();
        try {
          // Perform create, revise, and approve mutations
          const createRes = await httpRequest(f.daemon, "/v1/owner/handoffs", {
            method: "POST",
            token: f.ownerToken,
            body: {
              mutationId: "mut_stat_c",
              draft: sampleDraft({ targetAssistantId: "assistant_target" }),
            },
          });
          const handoffId = createRes.body.handoffId;

          const reviseRes = await httpRequest(
            f.daemon,
            `/v1/owner/handoffs/${handoffId}/mutations`,
            {
              method: "POST",
              token: f.ownerToken,
              body: {
                mutationId: "mut_stat_r",
                operation: "revise",
                expectedVersion: 1,
                expectedContentHash: createRes.body.contentHash,
                draft: sampleDraft({
                  title: "Revised Stat",
                  targetAssistantId: "assistant_target",
                }),
              },
            },
          );

          const approveRes = await httpRequest(
            f.daemon,
            `/v1/owner/handoffs/${handoffId}/mutations`,
            {
              method: "POST",
              token: f.ownerToken,
              body: {
                mutationId: "mut_stat_a",
                operation: "approve",
                expectedVersion: 2,
                expectedContentHash: reviseRes.body.contentHash,
              },
            },
          );

          const snapshotBeforeStatusReads = vaultSnapshot(f.root);

          // Query create mutation status
          const statusC = await httpRequest(
            f.daemon,
            "/v1/owner/handoff-mutations/mut_stat_c",
            {
              method: "GET",
              token: f.ownerToken,
            },
          );
          assert.eq(statusC.status, 200);
          validateOwnerHandoffMutationStatusResult(statusC.body);
          assert.eq(statusC.body.mutationId, "mut_stat_c");
          assert.eq(statusC.body.operation, "create");
          assert.eq(statusC.body.status, "committed");
          assert.eq(statusC.body.version, 1);
          assert.eq(statusC.body.handoffId, handoffId);
          assert.eq(statusC.body.replay, undefined);

          // Query revise mutation status
          const statusR = await httpRequest(
            f.daemon,
            "/v1/owner/handoff-mutations/mut_stat_r",
            {
              method: "GET",
              token: f.ownerToken,
            },
          );
          assert.eq(statusR.status, 200);
          validateOwnerHandoffMutationStatusResult(statusR.body);
          assert.eq(statusR.body.mutationId, "mut_stat_r");
          assert.eq(statusR.body.operation, "revise");
          assert.eq(statusR.body.version, 2);

          // Query approve mutation status
          const statusA = await httpRequest(
            f.daemon,
            "/v1/owner/handoff-mutations/mut_stat_a",
            {
              method: "GET",
              token: f.ownerToken,
            },
          );
          assert.eq(statusA.status, 200);
          validateOwnerHandoffMutationStatusResult(statusA.body);
          assert.eq(statusA.body.mutationId, "mut_stat_a");
          assert.eq(statusA.body.operation, "approve");
          assert.eq(statusA.body.version, 3);

          const snapshotAfterStatusReads = vaultSnapshot(f.root);
          assertVaultUnchanged(
            snapshotBeforeStatusReads,
            snapshotAfterStatusReads,
            "status queries must have zero filesystem side effects",
          );
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "returns explicit HTTP 404 not_found for uncommitted mutation IDs without mutating vault",
      async () => {
        const f = await createFixture();
        try {
          const snapshotBefore = vaultSnapshot(f.root);

          const res = await httpRequest(
            f.daemon,
            "/v1/owner/handoff-mutations/mut_never_existed_12345",
            {
              method: "GET",
              token: f.ownerToken,
            },
          );
          assert.eq(res.status, 404);
          assert.eq(res.body.error?.code, "not_found");
          assert.ok(
            res.body.status !== "uncommitted",
            "must return explicit 404 not_found, never an uncommitted status object",
          );

          const snapshotAfter = vaultSnapshot(f.root);
          assertVaultUnchanged(
            snapshotBefore,
            snapshotAfter,
            "404 status reads must not touch storage",
          );
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );
  });

  // Group 7: Fault Injection, Safe 504 Outcome-Unknown, and Canonical Storage
  describe("Group 7: Fault Injection, Safe 504 Outcome-Unknown, and Canonical Storage", () => {
    it(
      "maps committed_bookkeeping_failed to HTTP 504 outcome_unknown on outcome append failure",
      async () => {
        const f = await createFixture({
          failureHooks: { failHandoffMutationOutcomeAppend: true },
        });
        try {
          const createReq: OwnerHandoffCreateRequest = {
            mutationId: "mut_append_fail_http",
            draft: sampleDraft({ title: "Append Failure Capsule" }),
          };
          const res = await httpRequest(f.daemon, "/v1/owner/handoffs", {
            method: "POST",
            token: f.ownerToken,
            body: createReq,
          });

          // Authority fails with committed_bookkeeping_failed; http.ts maps this to 504 outcome_unknown
          assert.eq(res.status, 504);
          assert.eq(res.body.error?.code, "outcome_unknown");

          // The handoff capsule itself was canonically committed to disk
          const expectedDeterministicId = ownerHandoffDeterministicId(
            f.authority.status().vault.id,
            "mut_append_fail_http",
          );
          const targetFile = path.join(
            vaultPaths(f.root).handoffs,
            `${expectedDeterministicId}.json`,
          );
          assert.ok(
            fs.existsSync(targetFile),
            "canonical handoff capsule must be written to disk before bookkeeping failure",
          );

          // Because the outcome append failed, the mutation status route fails closed (returns 404 not_found)
          const statusRes = await httpRequest(
            f.daemon,
            "/v1/owner/handoff-mutations/mut_append_fail_http",
            {
              method: "GET",
              token: f.ownerToken,
            },
          );
          assert.eq(statusRes.status, 404);
          assert.eq(statusRes.body.error?.code, "not_found");
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );
  });

  // Group 8: Input Validation, Malformed Payloads, Traversal, and Strict Response
  describe("Group 8: Input Validation, Malformed Payloads, Traversal, and Strict Response", () => {
    it(
      "rejects unexpected query parameters on mutation and status endpoints",
      async () => {
        const f = await createFixture();
        try {
          const snapshotBefore = vaultSnapshot(f.root);

          const createReq: OwnerHandoffCreateRequest = {
            mutationId: "mut_query_create",
            draft: sampleDraft(),
          };

          // 1. POST /v1/owner/handoffs with unexpected query parameter
          const qCreate = await httpRequest(
            f.daemon,
            "/v1/owner/handoffs?limit=1",
            {
              method: "POST",
              token: f.ownerToken,
              body: createReq,
            },
          );
          assert.eq(qCreate.status, 400);
          assert.eq(qCreate.body.error?.code, "invalid_request");

          // 2. POST /v1/owner/handoffs/:id/mutations with unexpected query parameter
          const qMutate = await httpRequest(
            f.daemon,
            "/v1/owner/handoffs/handoff_test/mutations?extra=true",
            {
              method: "POST",
              token: f.ownerToken,
              body: {
                mutationId: "mut_query_rev",
                operation: "revise",
                expectedVersion: 1,
                expectedContentHash: "0".repeat(64),
                draft: sampleDraft(),
              },
            },
          );
          assert.eq(qMutate.status, 400);
          assert.eq(qMutate.body.error?.code, "invalid_request");

          // 3. GET /v1/owner/handoff-mutations/:id with query parameter
          const qStatus = await httpRequest(
            f.daemon,
            "/v1/owner/handoff-mutations/mut_query_test?query=something",
            {
              method: "GET",
              token: f.ownerToken,
            },
          );
          assert.eq(qStatus.status, 400);
          assert.eq(qStatus.body.error?.code, "invalid_request");

          // 4. Duplicate query keys
          const qDup = await httpRequest(
            f.daemon,
            "/v1/owner/handoffs?foo=1&foo=2",
            {
              method: "POST",
              token: f.ownerToken,
              body: createReq,
            },
          );
          assert.eq(qDup.status, 400);
          assert.eq(qDup.body.error?.code, "invalid_request");

          const snapshotAfter = vaultSnapshot(f.root);
          assertVaultUnchanged(
            snapshotBefore,
            snapshotAfter,
            "query rejections must not mutate vault",
          );
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "rejects server-owned fields in draft and unknown top-level body fields",
      async () => {
        const f = await createFixture();
        try {
          const snapshotBefore = vaultSnapshot(f.root);

          // Server-owned field 'id'
          const bad1 = await httpRequest(f.daemon, "/v1/owner/handoffs", {
            method: "POST",
            token: f.ownerToken,
            body: {
              mutationId: "mut_server_id",
              draft: { ...sampleDraft(), id: "custom_injected_id" },
            },
          });
          assert.eq(bad1.status, 400);
          assert.eq(bad1.body.error?.code, "invalid_request");

          // Server-owned field 'version'
          const bad2 = await httpRequest(f.daemon, "/v1/owner/handoffs", {
            method: "POST",
            token: f.ownerToken,
            body: {
              mutationId: "mut_server_ver",
              draft: { ...sampleDraft(), version: 2 },
            },
          });
          assert.eq(bad2.status, 400);
          assert.eq(bad2.body.error?.code, "invalid_request");

          // Server-owned field 'status'
          const bad3 = await httpRequest(f.daemon, "/v1/owner/handoffs", {
            method: "POST",
            token: f.ownerToken,
            body: {
              mutationId: "mut_server_status",
              draft: { ...sampleDraft(), status: "approved" },
            },
          });
          assert.eq(bad3.status, 400);
          assert.eq(bad3.body.error?.code, "invalid_request");

          // Server-owned field 'contentHash'
          const bad4 = await httpRequest(f.daemon, "/v1/owner/handoffs", {
            method: "POST",
            token: f.ownerToken,
            body: {
              mutationId: "mut_server_hash",
              draft: { ...sampleDraft(), contentHash: "0".repeat(64) },
            },
          });
          assert.eq(bad4.status, 400);
          assert.eq(bad4.body.error?.code, "invalid_request");

          // Server-owned field 'createdAt'
          const bad5 = await httpRequest(f.daemon, "/v1/owner/handoffs", {
            method: "POST",
            token: f.ownerToken,
            body: {
              mutationId: "mut_server_created",
              draft: {
                ...sampleDraft(),
                createdAt: "2026-09-05T12:00:00.000Z",
              },
            },
          });
          assert.eq(bad5.status, 400);
          assert.eq(bad5.body.error?.code, "invalid_request");

          // Unknown top-level body field (strict request schema)
          const bad6 = await httpRequest(f.daemon, "/v1/owner/handoffs", {
            method: "POST",
            token: f.ownerToken,
            body: {
              mutationId: "mut_unknown_field",
              draft: sampleDraft(),
              maliciousOverride: "role_root",
            },
          });
          assert.eq(bad6.status, 400);
          assert.eq(bad6.body.error?.code, "invalid_request");

          // Missing mutationId
          const bad7 = await httpRequest(f.daemon, "/v1/owner/handoffs", {
            method: "POST",
            token: f.ownerToken,
            body: {
              draft: sampleDraft(),
            },
          });
          assert.eq(bad7.status, 400);
          assert.eq(bad7.body.error?.code, "invalid_request");

          // Missing draft
          const bad8 = await httpRequest(f.daemon, "/v1/owner/handoffs", {
            method: "POST",
            token: f.ownerToken,
            body: {
              mutationId: "mut_missing_draft",
            },
          });
          assert.eq(bad8.status, 400);
          assert.eq(bad8.body.error?.code, "invalid_request");

          const snapshotAfter = vaultSnapshot(f.root);
          assertVaultUnchanged(
            snapshotBefore,
            snapshotAfter,
            "schema validation failures must produce zero disk writes",
          );
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "rejects malformed json, empty bodies, and non-object bodies",
      async () => {
        const f = await createFixture();
        try {
          const snapshotBefore = vaultSnapshot(f.root);

          // Malformed JSON syntax -> 400 malformed_json
          const badJson = await httpRequest(f.daemon, "/v1/owner/handoffs", {
            method: "POST",
            token: f.ownerToken,
            rawBody: '{"mutationId": "mut_syntax", "draft": { invalid json ',
          });
          assert.eq(badJson.status, 400);
          assert.eq(badJson.body.error?.code, "malformed_json");

          // Empty string payload -> 400 invalid_request
          const empty = await httpRequest(f.daemon, "/v1/owner/handoffs", {
            method: "POST",
            token: f.ownerToken,
            rawBody: "",
          });
          assert.eq(empty.status, 400);
          assert.eq(empty.body.error?.code, "invalid_request");

          // Non-object primitive bodies -> 400 invalid_request
          for (const primitive of [
            '"just a string"',
            "12345",
            "null",
            "[1, 2, 3]",
          ]) {
            const primRes = await httpRequest(f.daemon, "/v1/owner/handoffs", {
              method: "POST",
              token: f.ownerToken,
              rawBody: primitive,
            });
            assert.eq(primRes.status, 400);
            assert.eq(primRes.body.error?.code, "invalid_request");
          }

          const snapshotAfter = vaultSnapshot(f.root);
          assertVaultUnchanged(
            snapshotBefore,
            snapshotAfter,
            "malformed body rejections must not mutate vault",
          );
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "rejects path traversal, unsafe identifiers, and noncanonical versions",
      async () => {
        const f = await createFixture();
        try {
          const snapshotBefore = vaultSnapshot(f.root);

          // Traversal in mutate route
          const travMutate = await httpRequest(
            f.daemon,
            "/v1/owner/handoffs/%2e%2e/mutations",
            {
              method: "POST",
              token: f.ownerToken,
              body: {
                mutationId: "mut_trav",
                operation: "revise",
                expectedVersion: 1,
                expectedContentHash: "0".repeat(64),
                draft: sampleDraft(),
              },
            },
          );
          assert.ok(
            travMutate.status === 400 || travMutate.status === 404,
            "traversal in mutate route must be 400 or 404",
          );

          // Reserved resource name as handoff ID in mutate route -> 404
          const resMutate = await httpRequest(
            f.daemon,
            "/v1/owner/handoffs/nul/mutations",
            {
              method: "POST",
              token: f.ownerToken,
              body: {
                mutationId: "mut_reserved",
                operation: "revise",
                expectedVersion: 1,
                expectedContentHash: "0".repeat(64),
                draft: sampleDraft(),
              },
            },
          );
          assert.eq(resMutate.status, 404);

          // Malformed mutationId in status route -> 404
          for (const badId of ["bad..id", "com1", "%2e%2e", "a".repeat(150)]) {
            const badStatus = await httpRequest(
              f.daemon,
              `/v1/owner/handoff-mutations/${encodeURIComponent(badId)}`,
              {
                method: "GET",
                token: f.ownerToken,
              },
            );
            assert.eq(badStatus.status, 404);
          }

          // Noncanonical version parameters on version route
          for (const badVer of ["01", "-1", "0", "abc", "1.5"]) {
            const badVersionRes = await httpRequest(
              f.daemon,
              `/v1/owner/handoffs/handoff_valid/versions/${badVer}`,
              {
                method: "GET",
                token: f.ownerToken,
              },
            );
            assert.eq(badVersionRes.status, 404);
          }

          const snapshotAfter = vaultSnapshot(f.root);
          assertVaultUnchanged(
            snapshotBefore,
            snapshotAfter,
            "identifier rejections must produce zero writes",
          );
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );

    it(
      "enforces strict response security headers and zero secret leakage",
      async () => {
        const f = await createFixture();
        try {
          const createRes = await httpRequest(f.daemon, "/v1/owner/handoffs", {
            method: "POST",
            token: f.ownerToken,
            body: {
              mutationId: "mut_headers_check",
              draft: sampleDraft(),
            },
          });
          assert.eq(createRes.status, 200);

          // Verify strict security headers
          assert.eq(
            createRes.headers["content-type"],
            "application/json; charset=utf-8",
          );
          assert.eq(createRes.headers["x-content-type-options"], "nosniff");
          assert.eq(createRes.headers["cache-control"], "no-store");

          // Verify zero secret leakage: no tokens or internal filesystem paths
          const serializedPayload = JSON.stringify(createRes.body);
          assert.ok(
            !serializedPayload.includes(f.ownerToken),
            "owner token must never leak in response body",
          );
          assert.ok(
            !serializedPayload.includes(f.assistantToken),
            "assistant token must never leak in response body",
          );
          assert.ok(
            !serializedPayload.includes(f.root),
            "internal filesystem root must never leak in response body",
          );

          // Verify denial response headers
          const deniedRes = await httpRequest(f.daemon, "/v1/owner/handoffs", {
            method: "POST",
            token: f.assistantToken,
            body: {
              mutationId: "mut_denied_headers",
              draft: sampleDraft(),
            },
          });
          assert.eq(deniedRes.status, 403);
          assert.eq(
            deniedRes.headers["content-type"],
            "application/json; charset=utf-8",
          );
          assert.eq(deniedRes.headers["x-content-type-options"], "nosniff");
          assert.eq(deniedRes.headers["cache-control"], "no-store");
        } finally {
          await f.close();
        }
      },
      ["integration", "security"],
    );
  });
});
