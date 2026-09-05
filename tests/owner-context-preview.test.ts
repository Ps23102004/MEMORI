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
import { type OwnerAssistantProfileCreateRequest } from "@memori/schema";
import { LoopbackDaemonClient, MemoriClientError } from "@memori/api-client";
import { openBrowserOwnerSession } from "@memori/api-client/browser-owner";

const OWNER: { role: "owner" } = { role: "owner" };
const ORIGIN = "http://127.0.0.1:3912";

function request(
  daemon: DaemonServer,
  method: string,
  pathname: string,
  headers: http.OutgoingHttpHeaders = {},
  body?: string,
): Promise<{
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}> {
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
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    req.on("error", reject);
    if (body !== undefined) req.end(body);
    else req.end();
  });
}

describe("owner assistant exact Context Passport preview", () => {
  it(
    "uses the selected assistant composition without a receipt and matches assistant delivery",
    async () => {
      const base = fs.mkdtempSync(
        path.join(os.tmpdir(), "memori-owner-context-"),
      );
      let daemon: DaemonServer | undefined;
      try {
        const root = path.join(base, "vault");
        const authority = new Authority({ root, createIfMissing: true });
        authority.open();
        const ownerToken = generateToken();
        writeTokenFile(root, "owner", ownerToken);
        const create: OwnerAssistantProfileCreateRequest = {
          mutationId: "mut_context_assistant",
          assistantId: "context_assistant",
          displayName: "Context assistant",
          allowedScopes: [{ kind: "global" }],
          allowedMemoryTypes: ["preference"],
          allowedPurposes: ["review"],
          sensitivityCeiling: "normal",
          tokenBudget: 1000,
          maxItems: 8,
          requirePreview: true,
        };
        await authority.ownerCreateAssistantProfile(OWNER, create);
        await authority.ownerMutateAssistantProfile(
          OWNER,
          "context_assistant",
          {
            operation: "enable",
            mutationId: "mut_context_enable",
            expectedPolicyVersion: 1,
          },
        );
        await authority.ownerCreateMemory(OWNER, {
          mutationId: "mut_context_memory",
          title: "Context marker",
          canonicalText: "CONTEXT_EXACT_MARKER",
          type: "preference",
          scope: { kind: "global" },
          sensitivity: "normal",
          sharing: {
            defaultDecision: "allow",
            allowedAssistantIds: ["context_assistant"],
            deniedAssistantIds: [],
            allowedPurposes: ["review"],
            deniedPurposes: [],
            allowedProjectIds: [],
          },
        });
        daemon = await createDaemonServer(authority, {
          host: "127.0.0.1",
          port: 0,
          allowedOrigins: [ORIGIN],
        });

        const before = authority.status().counts.receipts;
        const exact = await authority.ownerAssistantContextPreview(
          OWNER,
          "context_assistant",
          { query: "CONTEXT_EXACT_MARKER", purpose: "review" },
        );
        assert.eq(
          authority.status().counts.receipts,
          before,
          "owner preview writes no receipt",
        );
        assert.ok(exact.passport.markdown.includes("CONTEXT_EXACT_MARKER"));
        assert.ok(!exact.passport.markdown.includes("Generated:"));
        assert.eq(
          exact.utf8Bytes,
          new TextEncoder().encode(exact.passport.markdown).byteLength,
        );
        const nodeClient = new LoopbackDaemonClient({
          baseUrl: daemon.url,
          testOnlyToken: ownerToken,
        });
        assert.eq(
          (
            await nodeClient.ownerAssistantContextPreview("context_assistant", {
              query: "CONTEXT_EXACT_MARKER",
              purpose: "review",
            })
          ).passport,
          exact.passport,
          "the Node client accepts the complete canonical projection",
        );

        const browserStatus = {
          vault: {
            id: authority.status().vault.id,
            indexRevision: 1,
            available: true,
          },
          counts: {
            records: 1,
            policies: 1,
            handoffs: 0,
            tombstones: 0,
            proposals: 0,
            receipts: 0,
          },
          provider: { id: "none", ok: true },
          loopback: true,
        } as const;
        const csrfValue = "c".repeat(64);
        const browserFetch = async (
          _input: Parameters<typeof fetch>[0],
          init?: RequestInit,
        ) => {
          const method = init?.method ?? "GET";
          if (method === "GET" && String(_input).endsWith("/status"))
            return new Response(JSON.stringify(browserStatus));
          if (method === "GET")
            return new Response(JSON.stringify({ csrfToken: csrfValue }));
          return new Response(JSON.stringify(exact));
        };
        const browserOpened = await openBrowserOwnerSession(
          "http://127.0.0.1:8787",
          "b".repeat(64),
          {
            pageOrigin: "http://127.0.0.1:4173",
            serviceWorkerControlled: false,
            fetchImpl: browserFetch,
          },
        );
        assert.eq(browserOpened.ok, true);
        if (browserOpened.ok) {
          const browserPreview =
            await browserOpened.value.session.contextPreviewAssistant(
              "context_assistant",
              { query: "CONTEXT_EXACT_MARKER", purpose: "review" },
            );
          assert.eq(
            browserPreview.ok,
            true,
            "browser accepts complete canonical projection",
          );
          browserOpened.value.session.close();
        }
        const hostile = JSON.parse(JSON.stringify(exact)) as Record<
          string,
          any
        >;
        hostile.passport.structure.items[0].explanation.extra = "rejected";
        const hostileOpened = await openBrowserOwnerSession(
          "http://127.0.0.1:8787",
          "b".repeat(64),
          {
            pageOrigin: "http://127.0.0.1:4173",
            serviceWorkerControlled: false,
            fetchImpl: async (_input, init) => {
              if (
                (init?.method ?? "GET") === "GET" &&
                String(_input).endsWith("/status")
              )
                return new Response(JSON.stringify(browserStatus));
              if ((init?.method ?? "GET") === "GET")
                return new Response(JSON.stringify({ csrfToken: csrfValue }));
              return new Response(JSON.stringify(hostile));
            },
          },
        );
        assert.eq(hostileOpened.ok, true);
        if (hostileOpened.ok) {
          const rejected =
            await hostileOpened.value.session.contextPreviewAssistant(
              "context_assistant",
              { query: "CONTEXT_EXACT_MARKER", purpose: "review" },
            );
          assert.eq(
            rejected.ok,
            false,
            "browser rejects hostile nested Passport fields",
          );
          hostileOpened.value.session.close();
        }

        const malformed = [
          (value: Record<string, unknown>) => {
            value.utf8Bytes = (value.utf8Bytes as number) + 1;
          },
          (value: Record<string, unknown>) => {
            value.effectiveTokenBudget = 1;
          },
          (value: Record<string, any>) => {
            value.passport.items[0].extra = "unknown";
          },
          (value: Record<string, any>) => {
            const section = value.passport.structure.items[0].section;
            value.passport.structure.sections[section].push("extra text");
          },
        ];
        let malformedIndex = 0;
        let malformedRequests = 0;
        const malformedServer = http.createServer((req, res) => {
          malformedRequests++;
          assert.eq(
            req.url,
            "/v1/owner/assistants/context_assistant/context-preview",
          );
          const body = JSON.parse(JSON.stringify(exact)) as Record<
            string,
            unknown
          >;
          malformed[malformedIndex]!(body);
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(body));
        });
        await new Promise<void>((resolve, reject) => {
          malformedServer.once("error", reject);
          malformedServer.listen(0, "127.0.0.1", () => resolve());
        });
        try {
          const address = malformedServer.address();
          if (address === null || typeof address === "string")
            throw new Error("malformed fixture did not bind a TCP address");
          for (let index = 0; index < malformed.length; index++) {
            malformedIndex = index;
            const hostileNode = new LoopbackDaemonClient({
              baseUrl: `http://127.0.0.1:${address.port}`,
              testOnlyToken: "b".repeat(64),
            });
            let code = "";
            let message = "";
            try {
              await hostileNode.ownerAssistantContextPreview(
                "context_assistant",
                { query: "CONTEXT_EXACT_MARKER", purpose: "review" },
              );
            } catch (error) {
              if (error instanceof MemoriClientError) {
                code = error.code;
                message = error.message;
              }
            }
            assert.eq(code, "invalid_response");
            assert.ok(
              !message.includes("CONTEXT_EXACT_MARKER"),
              "client errors do not echo malformed payload content",
            );
            assert.eq(
              malformedRequests,
              index + 1,
              "malformed owner preview is never retried",
            );
          }
        } finally {
          await new Promise<void>((resolve) =>
            malformedServer.close(() => resolve()),
          );
        }

        const assistantToken = fs.readFileSync(
          path.join(root, "tokens", "context_assistant"),
          "utf8",
        );
        const delivered = await request(
          daemon,
          "POST",
          "/v1/preview",
          {
            authorization: `Bearer ${assistantToken}`,
            "content-type": "application/json",
          },
          JSON.stringify({ query: "CONTEXT_EXACT_MARKER", purpose: "review" }),
        );
        assert.eq(delivered.status, 200);
        const assistantPassport = (
          JSON.parse(delivered.body) as { passport: unknown }
        ).passport;
        assert.eq(
          assistantPassport,
          exact.passport,
          "owner composition equals assistant delivery",
        );
        assert.eq(
          authority.status().counts.receipts,
          before + 1,
          "assistant delivery writes one receipt",
        );

        const csrf = await request(daemon, "GET", "/v1/csrf", {
          authorization: `Bearer ${ownerToken}`,
          origin: ORIGIN,
        });
        assert.eq(csrf.status, 200);
        const cookie = (csrf.headers["set-cookie"]?.[0] ?? "").split(";", 1)[0];
        const csrfToken = (JSON.parse(csrf.body) as { csrfToken: string })
          .csrfToken;
        const route = "/v1/owner/assistants/context_assistant/context-preview";
        const ownerResponse = await request(
          daemon,
          "POST",
          route,
          {
            authorization: `Bearer ${ownerToken}`,
            origin: ORIGIN,
            cookie,
            "x-csrf-token": csrfToken,
            "content-type": "application/json",
          },
          JSON.stringify({ query: "CONTEXT_EXACT_MARKER", purpose: "review" }),
        );
        assert.eq(ownerResponse.status, 200);
        assert.eq(
          (JSON.parse(ownerResponse.body) as { passport: unknown }).passport,
          exact.passport,
        );
        assert.eq(
          authority.status().counts.receipts,
          before + 1,
          "HTTP owner preview writes no receipt",
        );

        const csrfAgain = await request(daemon, "GET", "/v1/csrf", {
          authorization: `Bearer ${ownerToken}`,
          origin: ORIGIN,
        });
        assert.eq(csrfAgain.status, 200);
        const spoofCookie = (csrfAgain.headers["set-cookie"]?.[0] ?? "").split(
          ";",
          1,
        )[0];
        const spoofToken = (JSON.parse(csrfAgain.body) as { csrfToken: string })
          .csrfToken;

        const spoof = await request(
          daemon,
          "POST",
          route,
          {
            authorization: `Bearer ${ownerToken}`,
            origin: ORIGIN,
            cookie: spoofCookie,
            "x-csrf-token": spoofToken,
            "content-type": "application/json",
          },
          JSON.stringify({
            purpose: "review",
            assistantId: "owner",
            nowIso: "2099-01-01",
          }),
        );
        assert.eq(
          spoof.status,
          400,
          "identity and server-time spoofing are rejected",
        );
        const assistantAttempt = await request(
          daemon,
          "POST",
          route,
          {
            authorization: `Bearer ${assistantToken}`,
            "content-type": "application/json",
          },
          JSON.stringify({ purpose: "review" }),
        );
        assert.eq(
          assistantAttempt.status,
          403,
          "assistant tokens cannot access owner preview",
        );
        const auditDirectory = path.join(root, "audit");
        const auditFiles = fs.readdirSync(auditDirectory, {
          withFileTypes: true,
        });
        assert.ok(
          auditFiles.length > 0 && auditFiles.every((entry) => entry.isFile()),
        );
        for (const entry of auditFiles) {
          const bytes = fs.readFileSync(path.join(auditDirectory, entry.name));
          for (const canary of [
            "CONTEXT_EXACT_MARKER",
            ownerToken,
            assistantToken,
          ])
            assert.ok(
              !bytes.includes(Buffer.from(canary)),
              "audit log contains a raw memory or credential canary",
            );
        }
      } finally {
        if (daemon !== undefined) await daemon.stop();
        fs.rmSync(base, { recursive: true, force: true });
      }
    },
    ["integration", "security"],
  );
});
