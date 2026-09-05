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
import type { HandoffCapsuleV1 } from "@memori/schema";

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
}

function sampleDraftCapsule(
  id: string,
  version = 1,
): Omit<HandoffCapsuleV1, "contentHash"> {
  const payload = {
    schemaVersion: 1 as const,
    id,
    version,
    projectId: "project_http_test",
    title: "HTTP Approval Preview Test Plan",
    goal: "Verify owner handoff approval preview route",
    currentState: "Testing",
    completed: ["Setup fixture"],
    decisions: [],
    openTasks: [
      { text: "Run approval preview tests", status: "todo" as const },
    ],
    blockers: [],
    constraints: ["Local daemon only"],
    failedApproaches: [],
    relevantFiles: [
      {
        path: "tests/owner-handoff-approval-preview-http.test.ts",
        contentIncluded: false as const,
      },
    ],
    nextRecommendedAction: "Verify HTTP preview route",
    memoryIds: [],
    tokenBudget: 1000,
    targetAssistantId: "assistant_target",
    status: "draft" as const,
    createdAt: "2026-09-05T12:00:00.000Z",
    updatedAt: "2026-09-05T12:00:00.000Z",
  };
  return payload;
}

async function createFixture(): Promise<Fixture> {
  const base = fs.mkdtempSync(
    path.join(os.tmpdir(), "memori-owner-handoff-preview-http-"),
  );
  const root = path.join(base, "vault");
  const authority = new Authority({
    root,
    createIfMissing: true,
  });
  authority.open();

  const ownerToken = generateToken();
  writeTokenFile(root, "owner", ownerToken);

  // Create an assistant policy for caller boundary testing (review only, non-owner)
  const clientPolicy = await authority.createPolicy({
    assistantId: "assistant_client",
    displayName: "Handoff Client Assistant",
    sensitivityCeiling: "private",
    allowedPurposes: ["review"],
    allowedScopes: [{ kind: "project", id: "project_http_test" }],
  });

  // Create target assistant policy configured for handoff
  await authority.createPolicy({
    assistantId: "assistant_target",
    displayName: "Target Approval Assistant",
    sensitivityCeiling: "private",
    allowedPurposes: ["handoff", "review"],
    allowedScopes: [{ kind: "project", id: "project_http_test" }],
    tokenBudget: 2000,
  });

  const allowedOrigin = ALLOWED_ORIGIN;
  const daemon = await createDaemonServer(authority, {
    host: "127.0.0.1",
    port: 0,
    allowedOrigins: [allowedOrigin],
  });

  return {
    base,
    root,
    authority,
    daemon,
    ownerToken,
    assistantToken: clientPolicy.token,
    allowedOrigin,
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
        method: options.method ?? "GET",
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

// ---- HTTP route tests --------------------------------------------------------

describe("owner handoff approval preview HTTP route", () => {
  it("GET /v1/owner/handoffs/:id/approval-preview returns 200 with valid preview envelope", async () => {
    const f = await createFixture();
    try {
      const cap = sampleDraftCapsule("handoff_test_1");
      await f.authority.createHandoff(cap);

      const res = await httpRequest(
        f.daemon,
        "/v1/owner/handoffs/handoff_test_1/approval-preview",
        { token: f.ownerToken },
      );

      assert.eq(res.status, 200);
      if (typeof res.body !== "object" || res.body === null) {
        throw new Error("expected response body to be an object");
      }
      const body = res.body as Record<string, unknown>;
      assert.eq(body.kind, "owner_handoff_approval_preview");
      assert.eq(body.schema, "memori-owner-handoff-approval-preview/1");
      assert.eq(body.handoffId, "handoff_test_1");
      assert.eq(typeof body.reason, "string");
      assert.eq(typeof body.requestedTokenBudget, "number");

      // Verify content-length header is present and bounded by 16KiB
      const contentLengthHeader = res.headers["content-length"];
      if (contentLengthHeader === undefined) {
        throw new Error("expected content-length header");
      }
      const bytes = Number(contentLengthHeader);
      const isBounded = Number.isSafeInteger(bytes) && bytes <= 16 * 1024;
      assert.eq(isBounded, true);
    } finally {
      await f.close();
    }
  });

  it("disambiguates /approval-preview route from detail route", async () => {
    const f = await createFixture();
    try {
      const cap = sampleDraftCapsule("handoff_test_disambig");
      await f.authority.createHandoff(cap);

      // Detail route returns kind: owner_handoff_detail
      const detailRes = await httpRequest(
        f.daemon,
        "/v1/owner/handoffs/handoff_test_disambig",
        {
          token: f.ownerToken,
        },
      );
      assert.eq(detailRes.status, 200);
      if (typeof detailRes.body !== "object" || detailRes.body === null) {
        throw new Error("expected object detail body");
      }
      assert.eq(detailRes.body.kind, "owner_handoff_detail");

      // Approval-preview route returns kind: owner_handoff_approval_preview
      const previewRes = await httpRequest(
        f.daemon,
        "/v1/owner/handoffs/handoff_test_disambig/approval-preview",
        { token: f.ownerToken },
      );
      assert.eq(previewRes.status, 200);
      if (typeof previewRes.body !== "object" || previewRes.body === null) {
        throw new Error("expected object preview body");
      }
      assert.eq(previewRes.body.kind, "owner_handoff_approval_preview");
    } finally {
      await f.close();
    }
  });

  it("returns 404 not_found for non-existent handoff", async () => {
    const f = await createFixture();
    try {
      const res = await httpRequest(
        f.daemon,
        "/v1/owner/handoffs/nonexistent_id/approval-preview",
        { token: f.ownerToken },
      );
      assert.eq(res.status, 404);
      if (typeof res.body !== "object" || res.body === null) {
        throw new Error("expected object error body");
      }
      assert.eq(res.body.error?.code, "not_found");
    } finally {
      await f.close();
    }
  });

  it("enforces bearer authentication and caller role restrictions", async () => {
    const f = await createFixture();
    try {
      // Missing token -> 401 unauthenticated
      const noTokenRes = await httpRequest(
        f.daemon,
        "/v1/owner/handoffs/handoff_test_1/approval-preview",
      );
      assert.eq(noTokenRes.status, 401);
      if (typeof noTokenRes.body !== "object" || noTokenRes.body === null) {
        throw new Error("expected object error body");
      }
      assert.eq(noTokenRes.body.error?.code, "unauthenticated");

      // Invalid token -> 401 unauthenticated
      const invalidTokenRes = await httpRequest(
        f.daemon,
        "/v1/owner/handoffs/handoff_test_1/approval-preview",
        { token: "bogus-token-123" },
      );
      assert.eq(invalidTokenRes.status, 401);
      if (
        typeof invalidTokenRes.body !== "object" ||
        invalidTokenRes.body === null
      ) {
        throw new Error("expected object error body");
      }
      assert.eq(invalidTokenRes.body.error?.code, "unauthenticated");

      // Assistant token (non-owner) -> 403 owner_required
      const assistantRes = await httpRequest(
        f.daemon,
        "/v1/owner/handoffs/handoff_test_1/approval-preview",
        { token: f.assistantToken },
      );
      assert.eq(assistantRes.status, 403);
      if (typeof assistantRes.body !== "object" || assistantRes.body === null) {
        throw new Error("expected object error body");
      }
      assert.eq(assistantRes.body.error?.code, "owner_required");
    } finally {
      await f.close();
    }
  });

  it("rejects canonical wrong paths, traversal, and reserved identifiers", async () => {
    const f = await createFixture();
    try {
      const wrongPaths = [
        "/v1/owner/handoffs/con/approval-preview",
        "/v1/owner/handoffs/aux/approval-preview",
        "/v1/owner/handoffs/prn/approval-preview",
        "/v1/owner/handoffs/temp123/approval-preview",
        "/v1/owner/handoffs/handoff_test_1/approval-preview/",
        "/v1/owner/handoffs/handoff_test_1/approval-preview/extra",
      ];

      for (const pathname of wrongPaths) {
        const res = await httpRequest(f.daemon, pathname, {
          token: f.ownerToken,
        });
        const isRejected = res.status === 404 || res.status === 400;
        assert.eq(isRejected, true);
      }
    } finally {
      await f.close();
    }
  });

  it("rejects query strings on approval-preview with 400 invalid_request", async () => {
    const f = await createFixture();
    try {
      const queries = [
        "/v1/owner/handoffs/handoff_test_1/approval-preview?query=foo",
        "/v1/owner/handoffs/handoff_test_1/approval-preview?limit=10",
        "/v1/owner/handoffs/handoff_test_1/approval-preview?empty=",
      ];

      for (const pathname of queries) {
        const res = await httpRequest(f.daemon, pathname, {
          token: f.ownerToken,
        });
        assert.eq(res.status, 400);
        if (typeof res.body !== "object" || res.body === null) {
          throw new Error("expected object error body");
        }
        assert.eq(res.body.error?.code, "invalid_request");
      }
    } finally {
      await f.close();
    }
  });

  it("rejects non-GET HTTP methods on approval-preview", async () => {
    const f = await createFixture();
    try {
      const mutatingMethods: ("POST" | "PUT" | "DELETE" | "PATCH")[] = [
        "POST",
        "PUT",
        "DELETE",
        "PATCH",
      ];

      for (const method of mutatingMethods) {
        const res = await httpRequest(
          f.daemon,
          "/v1/owner/handoffs/handoff_test_1/approval-preview",
          {
            method,
            token: f.ownerToken,
          },
        );
        const isNotAllowed = res.status === 404 || res.status === 400;
        assert.eq(isNotAllowed, true);
      }
    } finally {
      await f.close();
    }
  });

  it("does not require CSRF token for GET even with Origin header", async () => {
    const f = await createFixture();
    try {
      const cap = sampleDraftCapsule("handoff_test_csrf");
      await f.authority.createHandoff(cap);

      const res = await httpRequest(
        f.daemon,
        "/v1/owner/handoffs/handoff_test_csrf/approval-preview",
        {
          method: "GET",
          token: f.ownerToken,
          origin: f.allowedOrigin,
        },
      );

      assert.eq(res.status, 200);
      if (typeof res.body !== "object" || res.body === null) {
        throw new Error("expected object body");
      }
      assert.eq(res.body.kind, "owner_handoff_approval_preview");
    } finally {
      await f.close();
    }
  });

  it("rejects GET request with body as 400 invalid_request", async () => {
    const f = await createFixture();
    try {
      const res = await httpRequest(
        f.daemon,
        "/v1/owner/handoffs/handoff_test_1/approval-preview",
        {
          method: "GET",
          token: f.ownerToken,
          body: { unexpected: "payload" },
        },
      );
      assert.eq(res.status, 400);
      if (typeof res.body !== "object" || res.body === null) {
        throw new Error("expected object error body");
      }
      assert.eq(res.body.error?.code, "invalid_request");
    } finally {
      await f.close();
    }
  });

  it("never echoes internal errors or leaks sensitive exception data", async () => {
    const f = await createFixture();
    try {
      const secret = "SUPER_SECRET_INTERNAL_KEY_98765";
      Reflect.set(f.authority, "ownerHandoffApprovalPreview", async () => {
        throw new Error(`Internal crash with ${secret}`);
      });

      const res = await httpRequest(
        f.daemon,
        "/v1/owner/handoffs/handoff_test_1/approval-preview",
        { token: f.ownerToken },
      );

      assert.eq(res.status, 500);
      if (typeof res.body !== "object" || res.body === null) {
        throw new Error("expected object error body");
      }
      assert.eq(res.body.error?.code, "internal");
      const leaksSecret = res.rawBody.includes(secret);
      assert.eq(leaksSecret, false);
    } finally {
      await f.close();
    }
  });
});
