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
  probeAssistantConnection,
  tokensDir,
  writeTokenFile,
  type DaemonServer,
} from "@memori/daemon";
import type {
  OwnerAssistantProfileCreateRequest,
  OwnerAssistantProfileMutationRequest,
} from "@memori/schema";
import { LoopbackDaemonClient, MemoriClientError } from "@memori/api-client";
import { openBrowserOwnerSession } from "@memori/api-client/browser-owner";

const LOCAL_ORIGIN = "http://127.0.0.1:3212";

interface Fixture {
  base: string;
  root: string;
  vaultId: string;
  authority: Authority;
  daemon: DaemonServer;
  ownerToken: string;
  close(): Promise<void>;
}

let assistantCounter = 0;

async function fixture(): Promise<Fixture> {
  assistantCounter += 1;
  const base = fs.mkdtempSync(
    path.join(os.tmpdir(), `memori-asst-profile-${assistantCounter}-`),
  );
  const root = path.join(base, "vault");
  let daemon: DaemonServer | undefined;
  try {
    const authority = new Authority({ root, createIfMissing: true });
    authority.open();
    const ownerToken = generateToken();
    writeTokenFile(root, "owner", ownerToken);
    daemon = await createDaemonServer(authority, {
      host: "127.0.0.1",
      port: 0,
      allowedOrigins: [LOCAL_ORIGIN],
    });
    return {
      base,
      root,
      vaultId: authority.status().vault.id,
      authority,
      daemon,
      ownerToken,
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
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

function jsonOf(res: HttpResponse): Record<string, unknown> {
  try {
    return JSON.parse(res.body.toString("utf8")) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function errorCodeOf(body: Record<string, unknown>): string {
  const error = body.error;
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof (error as Record<string, unknown>).code === "string"
  )
    return (error as Record<string, unknown>).code as string;
  return typeof body.code === "string" ? body.code : "";
}

const OWNER: { role: "owner" } = { role: "owner" };

function createRequest(
  overrides: Partial<OwnerAssistantProfileCreateRequest> = {},
): OwnerAssistantProfileCreateRequest {
  return {
    mutationId:
      overrides.mutationId ??
      `mut_create_${Math.random().toString(36).slice(2, 10)}`,
    assistantId:
      overrides.assistantId ??
      `asst_profile_${Math.random().toString(36).slice(2, 10)}`,
    displayName: overrides.displayName ?? "Owner Console Assistant",
    ...overrides,
  };
}

async function createEnabledAssistant(
  f: Fixture,
  assistantId: string,
): Promise<void> {
  const created = await f.authority.ownerCreateAssistantProfile(
    OWNER,
    createRequest({ mutationId: `mut_${assistantId}`, assistantId }),
  );
  assert.eq(created.status, "committed");
  await f.authority.ownerMutateAssistantProfile(OWNER, assistantId, {
    operation: "enable",
    mutationId: `mut_enable_${assistantId}`,
    expectedPolicyVersion: 1,
  });
}

async function ownerCsrf(
  daemon: DaemonServer,
  ownerToken: string,
): Promise<{ token: string; cookie: string }> {
  const res = await request(daemon, "GET", "/v1/csrf", {
    authorization: `Bearer ${ownerToken}`,
    origin: LOCAL_ORIGIN,
  });
  assert.eq(res.status, 200);
  const rawCookie = res.headers["set-cookie"]?.[0] ?? "";
  const pair = rawCookie.split(";", 1)[0] ?? "";
  assert.ok(pair.length > 0, "the ceremony issues a session cookie");
  return { token: String(jsonOf(res).csrfToken), cookie: pair };
}

describe(
  "owner assistant profiles, mutations, config, connection, and simulation",
  () => {
    // ---- 1. Authority lifecycle -------------------------------------------------

    it("creates profiles with conservative deny-all defaults and a 0600 credential", async () => {
      const f = await fixture();
      try {
        const req = createRequest({ assistantId: "asst_defaults" });
        const result = await f.authority.ownerCreateAssistantProfile(
          OWNER,
          req,
        );
        assert.eq(result.kind, "owner_assistant_mutation");
        assert.eq(result.schema, "memori-owner-assistant-mutation/1");
        assert.eq(result.operation, "create");
        assert.eq(result.status, "committed");
        assert.eq(result.replay, false);
        assert.eq(result.policyVersion, 1);
        assert.eq(result.assistantId, "asst_defaults");

        const detail = await f.authority.ownerAssistantProfileDetail(
          OWNER,
          "asst_defaults",
        );
        assert.eq(detail.kind, "owner_assistant_profile_detail");
        assert.eq(detail.contentIncluded, true);
        assert.eq(
          detail.policy.enabled,
          false,
          "deny-all: disabled by default",
        );
        assert.eq(detail.policy.defaultDecision, "deny");
        assert.eq(detail.policy.writeMode, "propose-only");
        assert.eq(detail.policy.allowedScopes.length, 0, "no implicit scopes");
        assert.eq(
          detail.policy.allowedMemoryTypes.length,
          0,
          "no implicit types",
        );
        assert.eq(
          detail.policy.allowedPurposes.length,
          0,
          "no implicit purposes",
        );
        assert.eq(detail.policy.sensitivityCeiling, "normal");
        assert.eq(detail.policy.maxItems, 8, "tight item ceiling");
        assert.eq(detail.policy.tokenBudget, 800, "tight token budget");
        assert.eq(detail.policy.requirePreview, true);
        assert.ok(detail.credentialPresent);
        assert.ok(detail.configurationAvailable);

        const tokenPath = path.join(tokensDir(f.root), "asst_defaults");
        const stats = fs.statSync(tokenPath);
        assert.ok(stats.isFile());
        if (process.platform !== "win32")
          assert.eq(stats.mode & 0o777, 0o600, "credential published at 0600");
      } finally {
        await f.close();
      }
    });

    it("replays identical create requests idempotently and rejects changed reuse", async () => {
      const f = await fixture();
      try {
        const req = createRequest({
          assistantId: "asst_replay",
          mutationId: "mut_replay_1",
        });
        const first = await f.authority.ownerCreateAssistantProfile(OWNER, req);
        const replay = await f.authority.ownerCreateAssistantProfile(OWNER, {
          ...req,
        });
        assert.eq(replay.replay, true);
        assert.eq(replay.appliedAt, first.appliedAt);
        assert.eq(replay.mutationId, first.mutationId);
        assert.eq(replay.status, "committed");

        let conflict: unknown;
        try {
          await f.authority.ownerCreateAssistantProfile(OWNER, {
            ...req,
            displayName: "Different",
          });
        } catch (error) {
          conflict = error;
        }
        assert.ok(conflict instanceof AuthorityError);
        assert.eq((conflict as AuthorityError).code, "conflict");

        let duplicate: unknown;
        try {
          await f.authority.ownerCreateAssistantProfile(OWNER, {
            mutationId: "mut_replay_2",
            assistantId: "asst_replay",
            displayName: "Second",
          });
        } catch (error) {
          duplicate = error;
        }
        assert.ok(duplicate instanceof AuthorityError);
        assert.eq((duplicate as AuthorityError).code, "conflict");
      } finally {
        await f.close();
      }
    });

    it("rejects unsafe or reserved assistant identifiers", async () => {
      const f = await fixture();
      try {
        for (const assistantId of [
          "owner",
          "tmp_x",
          "temp",
          "x_tmp",
          "../escape",
          "a/b",
          ".hidden",
        ]) {
          let error: unknown;
          try {
            await f.authority.ownerCreateAssistantProfile(
              OWNER,
              createRequest({ assistantId }),
            );
          } catch (caught) {
            error = caught;
          }
          assert.ok(
            error instanceof AuthorityError,
            `rejected: ${assistantId}`,
          );
        }
      } finally {
        await f.close();
      }
    });

    it("lists sorted bounded summaries and returns matching detail", async () => {
      const f = await fixture();
      try {
        const empty = await f.authority.ownerAssistantProfiles(OWNER);
        assert.eq(empty.kind, "owner_assistant_profiles");
        assert.eq(empty.profiles.length, 0);
        assert.eq(empty.truncated, false);
        assert.eq(empty.contentIncluded, false);

        await f.authority.ownerCreateAssistantProfile(
          OWNER,
          createRequest({ assistantId: "asst_zeta", displayName: "Zeta" }),
        );
        await f.authority.ownerCreateAssistantProfile(
          OWNER,
          createRequest({ assistantId: "asst_alpha", displayName: "Alpha" }),
        );

        const list = await f.authority.ownerAssistantProfiles(OWNER);
        assert.eq(list.total, 2);
        assert.eq(list.profiles.length, 2);
        assert.eq(
          list.profiles[0]!.assistantId,
          "asst_alpha",
          "sorted by assistantId",
        );
        assert.eq(list.profiles[1]!.assistantId, "asst_zeta");
        for (const row of list.profiles) {
          assert.ok(!("canonicalText" in row));
          assert.ok(!("tokenFile" in row), "list rows carry no path material");
          assert.eq(row.contentIncluded, false);
        }

        const detail = await f.authority.ownerAssistantProfileDetail(
          OWNER,
          "asst_alpha",
        );
        assert.eq(detail.assistantId, "asst_alpha");
        assert.eq(detail.policy.assistantId, "asst_alpha");
        assert.eq(detail.policy.displayName, "Alpha");

        let missing: unknown;
        try {
          await f.authority.ownerAssistantProfileDetail(OWNER, "asst_missing");
        } catch (error) {
          missing = error;
        }
        assert.ok(missing instanceof AuthorityError);
        assert.eq((missing as AuthorityError).code, "not_found");
      } finally {
        await f.close();
      }
    });

    it("applies versioned update mutations with expectedPolicyVersion and clear semantics", async () => {
      const f = await fixture();
      try {
        await f.authority.ownerCreateAssistantProfile(
          OWNER,
          createRequest({
            assistantId: "asst_update",
            defaultProjectId: "project_seed",
            expiresAt: "2099-01-01T00:00:00.000Z",
          }),
        );

        let conflict: unknown;
        try {
          await f.authority.ownerMutateAssistantProfile(OWNER, "asst_update", {
            operation: "update",
            mutationId: "mut_update_wrong",
            expectedPolicyVersion: 9,
            patch: { displayName: "Wrong" },
          });
        } catch (error) {
          conflict = error;
        }
        assert.ok(conflict instanceof AuthorityError);
        assert.eq((conflict as AuthorityError).code, "conflict");

        const updated = await f.authority.ownerMutateAssistantProfile(
          OWNER,
          "asst_update",
          {
            operation: "update",
            mutationId: "mut_update_1",
            expectedPolicyVersion: 1,
            patch: {
              displayName: "Renamed Assistant",
              sensitivityCeiling: "private",
              allowedMemoryTypes: ["preference", "procedure"],
              allowedPurposes: ["review"],
              tokenBudget: 1200,
              maxItems: 16,
              requirePreview: false,
              allowedScopes: [{ kind: "project", id: "project_alpha" }],
            },
          },
        );
        assert.eq(updated.status, "committed");
        assert.eq(updated.operation, "update");
        assert.eq(updated.policyVersion, 2, "version increments once");

        const detail = await f.authority.ownerAssistantProfileDetail(
          OWNER,
          "asst_update",
        );
        assert.eq(detail.policy.displayName, "Renamed Assistant");
        assert.eq(detail.policy.sensitivityCeiling, "private");
        assert.eq(detail.policy.allowedMemoryTypes, [
          "preference",
          "procedure",
        ]);
        assert.eq(detail.policy.allowedPurposes, ["review"]);
        assert.eq(detail.policy.tokenBudget, 1200);
        assert.eq(detail.policy.maxItems, 16);
        assert.eq(detail.policy.requirePreview, false);
        assert.eq(detail.policy.allowedScopes, [
          { kind: "project", id: "project_alpha" },
        ]);
        assert.eq(
          detail.policy.defaultProjectId,
          "project_seed",
          "keys omitted from the patch are unchanged",
        );
        assert.eq(detail.policy.expiresAt, "2099-01-01T00:00:00.000Z");

        const cleared = await f.authority.ownerMutateAssistantProfile(
          OWNER,
          "asst_update",
          {
            operation: "update",
            mutationId: "mut_update_2",
            expectedPolicyVersion: 2,
            patch: { defaultProjectId: null, expiresAt: null },
          },
        );
        assert.eq(cleared.policyVersion, 3);
        const clearedDetail = await f.authority.ownerAssistantProfileDetail(
          OWNER,
          "asst_update",
        );
        assert.ok(
          clearedDetail.policy.defaultProjectId === undefined,
          "null clears defaultProjectId",
        );
        assert.ok(
          clearedDetail.policy.expiresAt === undefined,
          "null clears expiresAt",
        );

        const replay = await f.authority.ownerMutateAssistantProfile(
          OWNER,
          "asst_update",
          {
            operation: "update",
            mutationId: "mut_update_2",
            expectedPolicyVersion: 2,
            patch: { defaultProjectId: null, expiresAt: null },
          },
        );
        assert.eq(replay.replay, true, "exact replay is idempotent");

        let empty: unknown;
        try {
          await f.authority.ownerMutateAssistantProfile(OWNER, "asst_update", {
            operation: "update",
            mutationId: "mut_update_3",
            expectedPolicyVersion: 3,
            patch: {},
          });
        } catch (error) {
          empty = error;
        }
        assert.ok(empty instanceof AuthorityError, "empty patch is rejected");
      } finally {
        await f.close();
      }
    });

    it("enables, disables, and sets expiry with durable versioned effects", async () => {
      const f = await fixture();
      try {
        await f.authority.ownerCreateAssistantProfile(
          OWNER,
          createRequest({ assistantId: "asst_toggle" }),
        );
        const detail0 = await f.authority.ownerAssistantProfileDetail(
          OWNER,
          "asst_toggle",
        );
        assert.eq(detail0.policy.enabled, false);

        const enabled = await f.authority.ownerMutateAssistantProfile(
          OWNER,
          "asst_toggle",
          {
            operation: "enable",
            mutationId: "mut_enable_1",
            expectedPolicyVersion: 1,
          },
        );
        assert.eq(enabled.status, "committed");
        assert.eq(enabled.policyVersion, 2);

        const expired = await f.authority.ownerMutateAssistantProfile(
          OWNER,
          "asst_toggle",
          {
            operation: "set_expiry",
            mutationId: "mut_expiry_1",
            expectedPolicyVersion: 2,
            expiresAt: "2099-01-01T00:00:00.000Z",
          },
        );
        assert.eq(expired.expiresAt, "2099-01-01T00:00:00.000Z");
        assert.eq(expired.policyVersion, 3);

        const cleared = await f.authority.ownerMutateAssistantProfile(
          OWNER,
          "asst_toggle",
          {
            operation: "set_expiry",
            mutationId: "mut_expiry_2",
            expectedPolicyVersion: 3,
            expiresAt: null,
          },
        );
        assert.ok(cleared.expiresAt === undefined, "cleared expiry is omitted");
        assert.eq(cleared.policyVersion, 4);

        const disabled = await f.authority.ownerMutateAssistantProfile(
          OWNER,
          "asst_toggle",
          {
            operation: "disable",
            mutationId: "mut_disable_1",
            expectedPolicyVersion: 4,
          },
        );
        assert.eq(disabled.policyVersion, 5);
        const detail = await f.authority.ownerAssistantProfileDetail(
          OWNER,
          "asst_toggle",
        );
        assert.eq(detail.policy.enabled, false);
        assert.ok(detail.policy.expiresAt === undefined);
      } finally {
        await f.close();
      }
    });

    it("rotates credentials atomically: old token fails, new works, policy untouched, no secret out", async () => {
      const f = await fixture();
      try {
        await createEnabledAssistant(f, "asst_rotate");
        const tokenPath = path.join(tokensDir(f.root), "asst_rotate");
        const oldToken = fs.readFileSync(tokenPath, "utf8");

        const rotated = await f.authority.ownerMutateAssistantProfile(
          OWNER,
          "asst_rotate",
          {
            operation: "rotate_credential",
            mutationId: "mut_rotate_1",
            expectedPolicyVersion: 2,
          },
        );
        assert.eq(rotated.status, "committed");
        assert.eq(rotated.operation, "rotate_credential");
        assert.eq(rotated.credentialRotated, true);
        assert.eq(
          rotated.policyVersion,
          2,
          "rotation reports the unchanged policy version",
        );
        assert.ok(
          !JSON.stringify(rotated).includes(oldToken),
          "no secret in the result",
        );
        assert.ok(
          !JSON.stringify(rotated).includes("token"),
          "no token material fields",
        );

        const newToken = fs.readFileSync(tokenPath, "utf8");
        assert.ok(newToken !== oldToken, "credential file replaced");
        if (process.platform !== "win32")
          assert.eq(fs.statSync(tokenPath).mode & 0o777, 0o600);

        const list = await f.authority.ownerAssistantProfiles(OWNER);
        const rotateRow = list.profiles.find(
          (row) => row.assistantId === "asst_rotate",
        );
        assert.ok(rotateRow !== undefined);
        assert.eq(rotateRow!.policyVersion, 2, "policy untouched by rotation");
      } finally {
        await f.close();
      }
    });

    it("keeps durable assistant mutation status across authority restarts", async () => {
      const f = await fixture();
      try {
        const created = await f.authority.ownerCreateAssistantProfile(
          OWNER,
          createRequest({
            assistantId: "asst_durable",
            mutationId: "mut_durable_1",
          }),
        );
        assert.eq(created.status, "committed");

        const logPath = path.join(f.root, "audit", "assistant-mutations.jsonl");
        assert.ok(fs.existsSync(logPath), "assistant mutation log is durable");
        const lines = fs.readFileSync(logPath, "utf8").trim().split("\n");
        assert.ok(lines.length >= 1);
        const lastEntry = JSON.parse(lines[lines.length - 1]!) as Record<
          string,
          unknown
        >;
        assert.eq(lastEntry.mutationId, "mut_durable_1");

        await f.daemon.stop();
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
          const status = await authority2.ownerAssistantMutationStatus(
            OWNER,
            "mut_durable_1",
          );
          assert.eq(status.kind, "owner_assistant_mutation_status");
          assert.eq(status.status, "committed");
          assert.eq(status.assistantId, "asst_durable");
          assert.eq(status.operation, "create");

          let missing: unknown;
          try {
            await authority2.ownerAssistantMutationStatus(
              OWNER,
              "mut_unknown_1",
            );
          } catch (error) {
            missing = error;
          }
          assert.ok(missing instanceof AuthorityError);
          assert.eq((missing as AuthorityError).code, "not_found");
        } finally {
          await daemon2.stop();
        }
      } finally {
        await f.close();
      }
    });

    // ---- 2. HTTP surface --------------------------------------------------------

    it("authenticates owner routes before existence and rejects assistant callers", async () => {
      const f = await fixture();
      try {
        const unauth = await request(f.daemon, "GET", "/v1/owner/assistants");
        assert.eq(unauth.status, 401);

        await f.authority.ownerCreateAssistantProfile(
          OWNER,
          createRequest({ assistantId: "asst_shadow", displayName: "Shadow" }),
        );
        const asstToken = fs.readFileSync(
          path.join(tokensDir(f.root), "asst_shadow"),
          "utf8",
        );
        const asstAuth = { authorization: `Bearer ${asstToken}` };
        for (const [method, pathname] of [
          ["GET", "/v1/owner/assistants"],
          ["GET", "/v1/owner/assistants/asst_missing"],
          ["POST", "/v1/owner/assistants/create"],
          ["POST", "/v1/owner/assistants/asst_missing/mutation"],
          ["GET", "/v1/owner/assistants/asst_missing/config"],
          ["POST", "/v1/owner/assistants/asst_missing/connection-test"],
          ["POST", "/v1/owner/assistants/asst_missing/simulate"],
          ["GET", "/v1/owner/assistant-mutations/mut_missing"],
        ] as const) {
          const res = await request(
            f.daemon,
            method,
            pathname,
            asstAuth,
            method === "POST" ? JSON.stringify({}) : undefined,
          );
          assert.eq(res.status, 403, `${method} ${pathname}`);
          assert.eq(errorCodeOf(jsonOf(res)), "owner_required");
          assert.eq(
            res.headers["cache-control"],
            "no-store",
            "owner errors are never cached",
          );
        }
      } finally {
        await f.close();
      }
    });

    it("serves the full owner assistant surface over HTTP with strict validation", async () => {
      const f = await fixture();
      try {
        const ownerAuth = { authorization: `Bearer ${f.ownerToken}` };

        const createRes = await request(
          f.daemon,
          "POST",
          "/v1/owner/assistants/create",
          ownerAuth,
          JSON.stringify(
            createRequest({
              mutationId: "mut_http_create",
              assistantId: "asst_http",
              displayName: "HTTP Assistant",
              allowedProjectIds: ["project_alpha"],
              allowedPurposes: ["review"],
              allowedMemoryTypes: ["preference"],
            }),
          ),
        );
        assert.eq(createRes.status, 200);
        const created = jsonOf(createRes);
        assert.eq(created.kind, "owner_assistant_mutation");
        assert.eq(created.status, "committed");
        assert.eq(createRes.headers["cache-control"], "no-store");

        const listRes = await request(
          f.daemon,
          "GET",
          "/v1/owner/assistants",
          ownerAuth,
        );
        assert.eq(listRes.status, 200);
        const list = jsonOf(listRes);
        assert.eq(list.kind, "owner_assistant_profiles");
        assert.eq((list.profiles as unknown[]).length, 1);

        const detailRes = await request(
          f.daemon,
          "GET",
          "/v1/owner/assistants/asst_http",
          ownerAuth,
        );
        assert.eq(detailRes.status, 200);
        assert.eq(jsonOf(detailRes).kind, "owner_assistant_profile_detail");

        const detailMissing = await request(
          f.daemon,
          "GET",
          "/v1/owner/assistants/asst_absent",
          ownerAuth,
        );
        assert.eq(detailMissing.status, 404);
        assert.eq(errorCodeOf(jsonOf(detailMissing)), "not_found");

        const mutationRes = await request(
          f.daemon,
          "POST",
          "/v1/owner/assistants/asst_http/mutation",
          ownerAuth,
          JSON.stringify({
            operation: "update",
            mutationId: "mut_http_update",
            expectedPolicyVersion: 1,
            patch: { displayName: "HTTP Renamed" },
          }),
        );
        assert.eq(mutationRes.status, 200);
        assert.eq(jsonOf(mutationRes).status, "committed");

        const statusRes = await request(
          f.daemon,
          "GET",
          "/v1/owner/assistant-mutations/mut_http_update",
          ownerAuth,
        );
        assert.eq(statusRes.status, 200);
        assert.eq(jsonOf(statusRes).kind, "owner_assistant_mutation_status");

        const replayRes = await request(
          f.daemon,
          "POST",
          "/v1/owner/assistants/asst_http/mutation",
          ownerAuth,
          JSON.stringify({
            operation: "update",
            mutationId: "mut_http_update",
            expectedPolicyVersion: 1,
            patch: { displayName: "HTTP Renamed" },
          }),
        );
        assert.eq(replayRes.status, 200);
        assert.eq(
          jsonOf(replayRes).replay,
          true,
          "exact HTTP replay is idempotent",
        );

        const conflictRes = await request(
          f.daemon,
          "POST",
          "/v1/owner/assistants/asst_http/mutation",
          ownerAuth,
          JSON.stringify({
            operation: "disable",
            mutationId: "mut_http_conflict",
            expectedPolicyVersion: 1,
          }),
        );
        assert.eq(conflictRes.status, 409);
        assert.eq(errorCodeOf(jsonOf(conflictRes)), "conflict");

        for (const [pathname, body] of [
          [
            "/v1/owner/assistants/create",
            { assistantId: "asst_x", displayName: "d" },
          ],
          [
            "/v1/owner/assistants/create",
            createRequest({ assistantId: "../escape" }),
          ],
          [
            "/v1/owner/assistants/create",
            {
              ...createRequest({
                assistantId: "asst_ok1",
                mutationId: "mut_ok1",
              }),
              role: "owner",
            },
          ],
          [
            "/v1/owner/assistants/create",
            {
              ...createRequest({
                assistantId: "asst_ok2",
                mutationId: "mut_ok2",
              }),
              nowIso: "2099-01-01T00:00:00.000Z",
            },
          ],
          [
            "/v1/owner/assistants/create",
            {
              ...createRequest({
                assistantId: "asst_ok3",
                mutationId: "mut_ok3",
              }),
              allowedScopes: [{ kind: "global" }],
              allowedProjectIds: ["project_x"],
            },
          ],
          [
            "/v1/owner/assistants/asst_http/mutation",
            {
              operation: "update",
              mutationId: "mut_bad_1",
              expectedPolicyVersion: 2,
              patch: { tokenBudget: 0 },
            },
          ],
          [
            "/v1/owner/assistants/asst_http/mutation",
            {
              operation: "set_expiry",
              mutationId: "mut_bad_2",
              expectedPolicyVersion: 2,
              expiresAt: "not-a-date",
            },
          ],
        ] as const) {
          const res = await request(
            f.daemon,
            "POST",
            pathname,
            ownerAuth,
            JSON.stringify(body),
          );
          assert.eq(
            res.status,
            400,
            `${pathname} ${JSON.stringify(body).slice(0, 80)}`,
          );
          assert.eq(errorCodeOf(jsonOf(res)), "invalid_request");
        }

        const simulateRes = await request(
          f.daemon,
          "POST",
          "/v1/owner/assistants/asst_http/simulate",
          ownerAuth,
          JSON.stringify({ query: "anything", purpose: "review" }),
        );
        assert.eq(simulateRes.status, 200);
        assert.eq(
          jsonOf(simulateRes).kind,
          "owner_assistant_knowledge_simulation",
        );

        const simulateBad = await request(
          f.daemon,
          "POST",
          "/v1/owner/assistants/asst_http/simulate",
          ownerAuth,
          JSON.stringify({ query: "x", caller: "owner" }),
        );
        assert.eq(simulateBad.status, 400);

        const getCreate = await request(
          f.daemon,
          "GET",
          "/v1/owner/assistants/create",
          ownerAuth,
        );
        assert.eq(
          getCreate.status,
          404,
          "create is POST-only with no wildcard dispatch",
        );

        const postDetail = await request(
          f.daemon,
          "POST",
          "/v1/owner/assistants/asst_http",
          ownerAuth,
          JSON.stringify({}),
        );
        assert.eq(postDetail.status, 404, "detail has no POST handler");
      } finally {
        await f.close();
      }
    });

    it("requires the browser CSRF ceremony for owner assistant mutations", async () => {
      const f = await fixture();
      try {
        const ownerAuth = {
          authorization: `Bearer ${f.ownerToken}`,
          origin: LOCAL_ORIGIN,
        };
        const noCsrf = await request(
          f.daemon,
          "POST",
          "/v1/owner/assistants/create",
          ownerAuth,
          JSON.stringify(createRequest({ assistantId: "asst_csrf" })),
        );
        assert.eq(noCsrf.status, 403);
        assert.eq(errorCodeOf(jsonOf(noCsrf)), "csrf_rejected");

        const ceremony = await ownerCsrf(f.daemon, f.ownerToken);
        const withCsrf = await request(
          f.daemon,
          "POST",
          "/v1/owner/assistants/create",
          {
            ...ownerAuth,
            "x-csrf-token": ceremony.token,
            cookie: ceremony.cookie,
          },
          JSON.stringify(createRequest({ assistantId: "asst_csrf" })),
        );
        assert.eq(withCsrf.status, 200);
        assert.eq(jsonOf(withCsrf).status, "committed");
      } finally {
        await f.close();
      }
    });

    it("discloses the credential path only through the config route and never the credential", async () => {
      const f = await fixture();
      try {
        await createEnabledAssistant(f, "asst_config");
        const ownerAuth = { authorization: `Bearer ${f.ownerToken}` };
        const token = fs.readFileSync(
          path.join(tokensDir(f.root), "asst_config"),
          "utf8",
        );

        const surfaces: HttpResponse[] = [];
        surfaces.push(
          await request(f.daemon, "GET", "/v1/owner/assistants", ownerAuth),
        );
        surfaces.push(
          await request(
            f.daemon,
            "GET",
            "/v1/owner/assistants/asst_config",
            ownerAuth,
          ),
        );
        surfaces.push(
          await request(
            f.daemon,
            "POST",
            "/v1/owner/assistants/asst_config/simulate",
            ownerAuth,
            JSON.stringify({ purpose: "review" }),
          ),
        );
        for (const res of surfaces) {
          const text = res.body.toString("utf8");
          assert.ok(
            !text.includes(token),
            "no raw credential on any owner surface",
          );
          assert.ok(
            !text.includes(path.join(f.root, "tokens")),
            "no credential path outside the config route",
          );
          assert.ok(!text.includes("MEMORI_TOKEN_FILE"));
        }

        const configRes = await request(
          f.daemon,
          "GET",
          "/v1/owner/assistants/asst_config/config",
          ownerAuth,
        );
        assert.eq(configRes.status, 200);
        assert.eq(configRes.headers["cache-control"], "no-store");
        const config = jsonOf(configRes);
        assert.eq(config.kind, "owner_assistant_config");
        assert.eq(config.schema, "memori-owner-assistant-config/1");
        assert.eq(config.assistantId, "asst_config");
        const generic = config.generic as Record<string, unknown>;
        const env = generic.env as Record<string, string>;
        assert.eq(Object.keys(env).sort(), [
          "MEMORI_ASSISTANT_ID",
          "MEMORI_DAEMON_URL",
          "MEMORI_TOKEN_FILE",
        ]);
        assert.eq(env.MEMORI_ASSISTANT_ID, "asst_config");
        assert.eq(env.MEMORI_DAEMON_URL, f.daemon.url);
        assert.eq(
          env.MEMORI_TOKEN_FILE,
          path.join(tokensDir(f.root), "asst_config"),
        );
        assert.ok(
          !configRes.body.toString("utf8").includes(token),
          "path is disclosed, credential is not",
        );
        const qwen = config.qwen as {
          mcpServers: { memori: Record<string, unknown> };
        };
        assert.eq(
          qwen.mcpServers.memori,
          generic,
          "Qwen uses the official stdio shape",
        );

        const configMissing = await request(
          f.daemon,
          "GET",
          "/v1/owner/assistants/asst_absent/config",
          ownerAuth,
        );
        assert.eq(configMissing.status, 404);
      } finally {
        await f.close();
      }
    });

    // ---- 3. Fail-closed enforcement ---------------------------------------------

    it("fails closed for disabled and expired assistants across assistant capabilities", async () => {
      const f = await fixture();
      try {
        await f.authority.ownerCreateAssistantProfile(
          OWNER,
          createRequest({
            assistantId: "asst_gate",
            allowedScopes: [{ kind: "global" }],
            allowedMemoryTypes: ["preference"],
            allowedPurposes: ["review"],
            enabled: false,
          }),
        );
        const asstAuth = {
          authorization: `Bearer ${fs.readFileSync(path.join(tokensDir(f.root), "asst_gate"), "utf8")}`,
        };

        const disabledSearch = await request(
          f.daemon,
          "POST",
          "/v1/search",
          asstAuth,
          JSON.stringify({ query: "query", purpose: "review" }),
        );
        assert.eq(disabledSearch.status, 200);
        const disabledPreview = await request(
          f.daemon,
          "POST",
          "/v1/preview",
          asstAuth,
          JSON.stringify({ purpose: "review" }),
        );
        assert.eq(disabledPreview.status, 200);
        const disabledProposal = await request(
          f.daemon,
          "POST",
          "/v1/propose",
          asstAuth,
          JSON.stringify({ canonicalText: "Proposal while disabled" }),
        );
        assert.eq(
          disabledProposal.status,
          403,
          "disabled assistants cannot file proposals",
        );
        assert.eq(errorCodeOf(jsonOf(disabledProposal)), "not_authorized");

        const enabled = await f.authority.ownerMutateAssistantProfile(
          OWNER,
          "asst_gate",
          {
            operation: "enable",
            mutationId: "mut_gate_enable",
            expectedPolicyVersion: 1,
          },
        );
        assert.eq(enabled.status, "committed");

        const enabledProposal = await request(
          f.daemon,
          "POST",
          "/v1/propose",
          asstAuth,
          JSON.stringify({ canonicalText: "Proposal while enabled" }),
        );
        assert.eq(enabledProposal.status, 200);

        await f.authority.ownerMutateAssistantProfile(OWNER, "asst_gate", {
          operation: "set_expiry",
          mutationId: "mut_gate_expiry",
          expectedPolicyVersion: 2,
          expiresAt: "2020-01-01T00:00:00.000Z",
        });
        const expiredProposal = await request(
          f.daemon,
          "POST",
          "/v1/propose",
          asstAuth,
          JSON.stringify({ canonicalText: "Proposal while expired" }),
        );
        assert.eq(
          expiredProposal.status,
          403,
          "expired assistants fail closed",
        );
        const expiredPreview = await request(
          f.daemon,
          "POST",
          "/v1/preview",
          asstAuth,
          JSON.stringify({ purpose: "review" }),
        );
        assert.eq(expiredPreview.status, 200);
        assert.eq(
          (
            (jsonOf(expiredPreview).passport as Record<string, unknown>)
              .items as unknown[]
          ).length,
          0,
          "expired assistants receive an empty passport",
        );

        await f.authority.ownerMutateAssistantProfile(OWNER, "asst_gate", {
          operation: "set_expiry",
          mutationId: "mut_gate_clear",
          expectedPolicyVersion: 3,
          expiresAt: null,
        });
        const restored = await request(
          f.daemon,
          "POST",
          "/v1/preview",
          asstAuth,
          JSON.stringify({ purpose: "review" }),
        );
        assert.eq(
          restored.status,
          200,
          "clearing expiry restores the allowed assistant",
        );
      } finally {
        await f.close();
      }
    });

    // ---- 4. Connection testing ---------------------------------------------------

    it("classifies disabled, expired, and unreadable credentials without spawning", async () => {
      const f = await fixture();
      try {
        await f.authority.ownerCreateAssistantProfile(
          OWNER,
          createRequest({ assistantId: "asst_conn_off" }),
        );
        const disabled = await f.authority.ownerTestAssistantConnection(
          OWNER,
          "asst_conn_off",
          { daemonUrl: f.daemon.url },
        );
        assert.eq(disabled.classification, "disabled");
        assert.eq(disabled.checks.mcpStarted, false);
        assert.eq(disabled.checks.profileEnabled, false);
        assert.eq(disabled.checks.cleanShutdown, true);
        assert.ok(disabled.observedToolCount === undefined);

        await f.authority.ownerMutateAssistantProfile(OWNER, "asst_conn_off", {
          operation: "enable",
          mutationId: "mut_conn_enable",
          expectedPolicyVersion: 1,
        });
        await f.authority.ownerMutateAssistantProfile(OWNER, "asst_conn_off", {
          operation: "set_expiry",
          mutationId: "mut_conn_expiry",
          expectedPolicyVersion: 2,
          expiresAt: "2020-01-01T00:00:00.000Z",
        });
        const expired = await f.authority.ownerTestAssistantConnection(
          OWNER,
          "asst_conn_off",
          { daemonUrl: f.daemon.url },
        );
        assert.eq(expired.classification, "expired");
        assert.eq(expired.checks.profileUnexpired, false);
        assert.eq(expired.checks.mcpStarted, false);

        await f.authority.ownerCreateAssistantProfile(
          OWNER,
          createRequest({ assistantId: "asst_conn_bad" }),
        );
        await f.authority.ownerMutateAssistantProfile(OWNER, "asst_conn_bad", {
          operation: "enable",
          mutationId: "mut_conn_bad_enable",
          expectedPolicyVersion: 1,
        });
        const badPath = path.join(tokensDir(f.root), "asst_conn_bad");
        fs.writeFileSync(badPath, "short", { mode: 0o600 });
        const badCredential = await f.authority.ownerTestAssistantConnection(
          OWNER,
          "asst_conn_bad",
          { daemonUrl: f.daemon.url },
        );
        assert.eq(badCredential.classification, "credential_invalid");
        assert.eq(badCredential.checks.credentialAccepted, false);
        assert.eq(badCredential.checks.mcpStarted, false);
      } finally {
        await f.close();
      }
    });

    it("runs a real MCP child, verifies the exact four-tool surface, and shuts down cleanly", async () => {
      const f = await fixture();
      try {
        await createEnabledAssistant(f, "asst_conn_live");
        const result = await f.authority.ownerTestAssistantConnection(
          OWNER,
          "asst_conn_live",
          { daemonUrl: f.daemon.url, timeoutMs: 30_000 },
        );
        assert.eq(result.kind, "owner_assistant_connection_test");
        assert.eq(
          result.classification,
          "success",
          JSON.stringify(result.checks),
        );
        assert.eq(result.assistantId, "asst_conn_live");
        assert.eq(result.observedToolCount, 4);
        const checks = result.checks;
        for (const value of [
          checks.daemonReachable,
          checks.profilePresent,
          checks.profileEnabled,
          checks.profileUnexpired,
          checks.credentialReadable,
          checks.credentialAccepted,
          checks.identityMatched,
          checks.mcpStarted,
          checks.initializeOk,
          checks.toolSurfaceOk,
          checks.cleanShutdown,
        ])
          assert.ok(value, "every connection check is true on success");
        assert.ok(result.durationMs >= 0 && result.durationMs < 60_000);

        const serialized = JSON.stringify(result);
        const token = fs.readFileSync(
          path.join(tokensDir(f.root), "asst_conn_live"),
          "utf8",
        );
        assert.ok(
          !serialized.includes(token),
          "connection results never carry the credential",
        );
      } finally {
        await f.close();
      }
    });

    it("classifies identity mismatch, dead daemons, and timeouts without leaking", async () => {
      const f = await fixture();
      try {
        const tokenPath = path.join(tokensDir(f.root), "asst_probe");
        writeTokenFile(f.root, "asst_probe", generateToken());

        const identity = await probeAssistantConnection({
          assistantId: "asst_probe",
          tokenPath,
          daemonUrl: f.daemon.url,
          profilePresent: true,
          profileEnabled: true,
          profileUnexpired: true,
          credentialReadable: true,
          credentialAccepted: true,
          identityMatched: false,
          timeoutMs: 30_000,
        });
        assert.eq(identity.classification, "identity_mismatch");
        assert.eq(identity.checks.mcpStarted, false);

        const dead = await probeAssistantConnection({
          assistantId: "asst_probe",
          tokenPath,
          daemonUrl: "http://127.0.0.1:1",
          profilePresent: true,
          profileEnabled: true,
          profileUnexpired: true,
          credentialReadable: true,
          credentialAccepted: true,
          identityMatched: true,
          timeoutMs: 30_000,
        });
        assert.ok(
          dead.classification === "protocol_failed" ||
            dead.classification === "mcp_start_failed" ||
            dead.classification === "daemon_unreachable",
          `dead daemon is never success: ${dead.classification}`,
        );
        assert.ok(dead.checks.toolSurfaceOk === false);
        assert.eq(
          dead.checks.cleanShutdown,
          true,
          "failed probes still reap the child",
        );

        const timeout = await probeAssistantConnection({
          assistantId: "asst_probe",
          tokenPath,
          daemonUrl: f.daemon.url,
          profilePresent: true,
          profileEnabled: true,
          profileUnexpired: true,
          credentialReadable: true,
          credentialAccepted: true,
          identityMatched: true,
          timeoutMs: 1,
        });
        assert.eq(timeout.classification, "timeout");
        assert.eq(
          timeout.checks.cleanShutdown,
          true,
          "timed-out children are reaped",
        );
      } finally {
        await f.close();
      }
    });

    // ---- 5. Knowledge simulation --------------------------------------------------

    it("simulates assistant knowledge with parity to real retrieval and writes no receipt", async () => {
      const f = await fixture();
      try {
        const owner = OWNER;
        const seed = [
          {
            mutationId: "mut_seed_1",
            title: "Deploy runbook",
            canonicalText:
              "Deploy steps: build, verify, publish the release artifact.",
            type: "procedure" as const,
            sensitivity: "normal" as const,
          },
          {
            mutationId: "mut_seed_2",
            title: "Private key handling",
            canonicalText:
              "Private rotation protocol details for the payment keys.",
            type: "preference" as const,
            sensitivity: "private" as const,
          },
          {
            mutationId: "mut_seed_3",
            title: "Review checklist",
            canonicalText:
              "Review the checklist before approving the pull request.",
            type: "preference" as const,
            sensitivity: "personal" as const,
          },
        ];
        for (const memory of seed)
          await f.authority.ownerCreateMemory(owner, memory);

        await f.authority.ownerCreateAssistantProfile(
          OWNER,
          createRequest({
            assistantId: "asst_sim",
            allowedScopes: [{ kind: "global" }],
            allowedMemoryTypes: ["preference", "procedure"],
            allowedPurposes: ["review"],
            sensitivityCeiling: "personal",
            tokenBudget: 2000,
            maxItems: 10,
            requirePreview: false,
          }),
        );
        await f.authority.ownerMutateAssistantProfile(OWNER, "asst_sim", {
          operation: "enable",
          mutationId: "mut_sim_enable",
          expectedPolicyVersion: 1,
        });

        const receiptsBefore = f.authority.status().counts.receipts;
        const simulation = await f.authority.ownerSimulateAssistantKnowledge(
          OWNER,
          "asst_sim",
          { query: "review checklist", purpose: "review" },
        );
        assert.eq(simulation.kind, "owner_assistant_knowledge_simulation");
        assert.eq(
          simulation.schema,
          "memori-owner-assistant-knowledge-simulation/1",
        );
        assert.eq(simulation.assistantId, "asst_sim");
        assert.eq(simulation.contentIncluded, false);
        for (const item of simulation.selected) {
          assert.ok(
            !("canonicalText" in item),
            "simulation output is content-free",
          );
        }
        assert.ok(
          !JSON.stringify(simulation).includes("Deploy steps"),
          "no memory content in the simulation result",
        );

        // Parity: the exact same composition as the real assistant preview.
        const asstAuth = {
          authorization: `Bearer ${fs.readFileSync(path.join(tokensDir(f.root), "asst_sim"), "utf8")}`,
        };
        const previewRes = await request(
          f.daemon,
          "POST",
          "/v1/preview",
          asstAuth,
          JSON.stringify({ query: "review checklist", purpose: "review" }),
        );
        assert.eq(previewRes.status, 200);
        const preview = jsonOf(previewRes);
        const passport = preview.passport as Record<string, unknown>;
        const receipt = preview.receipt as Record<string, unknown>;
        assert.eq(
          simulation.payloadHash,
          receipt.payloadHash,
          "simulation hash equals the real retrieval hash",
        );
        assert.eq(simulation.payloadHash, passport.payloadHash);
        const returned = receipt.returnedMemoryIds as string[];
        assert.eq(
          simulation.selected.map((item) => item.memoryId),
          returned,
          "simulation selection equals the real returned memory ids",
        );
        assert.eq(simulation.effectivePurpose, "review");
        assert.ok(
          simulation.selected.every((item) => item.sensitivity !== "private"),
          "the sensitivity ceiling excludes the private record",
        );
        assert.ok(
          simulation.omittedReasonCounts !== undefined &&
            Object.keys(simulation.omittedReasonCounts).length >= 0,
        );

        const receiptsAfterPreview = f.authority.status().counts.receipts;
        assert.ok(
          receiptsAfterPreview > receiptsBefore,
          "the real preview writes its receipt",
        );
        const simulateAgain = await f.authority.ownerSimulateAssistantKnowledge(
          OWNER,
          "asst_sim",
          { query: "review checklist", purpose: "review" },
        );
        assert.eq(
          simulateAgain.payloadHash,
          simulation.payloadHash,
          "simulation is deterministic",
        );
        const receiptsAfterSimulate = f.authority.status().counts.receipts;
        assert.eq(
          receiptsAfterSimulate,
          receiptsAfterPreview,
          "simulation writes no receipt",
        );

        // Disabled assistants simulate an empty, honest result.
        await f.authority.ownerMutateAssistantProfile(OWNER, "asst_sim", {
          operation: "disable",
          mutationId: "mut_sim_disable",
          expectedPolicyVersion: 2,
        });
        const disabledSimulation =
          await f.authority.ownerSimulateAssistantKnowledge(OWNER, "asst_sim", {
            query: "review checklist",
            purpose: "review",
          });
        assert.eq(disabledSimulation.selectedCount, 0);
        assert.eq(disabledSimulation.selected, []);
        assert.ok(
          disabledSimulation.payloadHash !== simulation.payloadHash,
          "the disabled composition differs from the enabled one",
        );
      } finally {
        await f.close();
      }
    });

    // ---- 6. Node client ------------------------------------------------------------

    it("exposes the full strict owner assistant surface on LoopbackDaemonClient", async () => {
      const f = await fixture();
      try {
        const client = new LoopbackDaemonClient({
          baseUrl: f.daemon.url,
          tokenFile: path.join(tokensDir(f.root), "owner"),
        });

        const empty = await client.ownerAssistantProfiles();
        assert.eq(empty.profiles.length, 0);

        const request = createRequest({
          mutationId: "mut_client_create",
          assistantId: "asst_client",
          displayName: "Client Assistant",
          allowedPurposes: ["review"],
        });
        const created = await client.ownerCreateAssistantProfile(request);
        assert.eq(created.status, "committed");
        assert.eq(created.mutationId, request.mutationId);
        assert.eq(created.assistantId, request.assistantId);
        assert.eq(created.operation, "create");

        let mismatch: unknown;
        try {
          await client.ownerMutateAssistantProfile("asst_other", {
            operation: "enable",
            mutationId: "mut_client_mismatch",
            expectedPolicyVersion: 1,
          });
        } catch (error) {
          mismatch = error;
        }
        assert.ok(
          mismatch instanceof MemoriClientError &&
            (mismatch as MemoriClientError).code === "http_error",
          "mutations target the routed assistant only",
        );

        const enabled = await client.ownerMutateAssistantProfile(
          "asst_client",
          {
            operation: "enable",
            mutationId: "mut_client_enable",
            expectedPolicyVersion: 1,
          },
        );
        assert.eq(enabled.status, "committed");
        assert.eq(enabled.policyVersion, 2);

        const status =
          await client.ownerAssistantMutationStatus("mut_client_enable");
        assert.eq(status.status, "committed");
        assert.eq(status.mutationId, "mut_client_enable");

        const detail = await client.ownerAssistantProfile("asst_client");
        assert.eq(detail.assistantId, "asst_client");
        assert.eq(detail.policy.enabled, true);

        const config = await client.ownerAssistantConfig("asst_client");
        assert.eq(config.assistantId, "asst_client");
        assert.eq(config.generic.env.MEMORI_ASSISTANT_ID, "asst_client");
        assert.eq(config.generic.env.MEMORI_DAEMON_URL, f.daemon.url);

        const connection =
          await client.ownerTestAssistantConnection("asst_client");
        assert.eq(connection.classification, "success");

        const simulation = await client.ownerSimulateAssistantKnowledge(
          "asst_client",
          {
            purpose: "review",
          },
        );
        assert.eq(simulation.assistantId, "asst_client");
        assert.eq(simulation.selectedCount, 0);

        const list = await client.ownerAssistantProfiles();
        assert.eq(list.total, 1);
        assert.eq(list.profiles[0]!.assistantId, "asst_client");

        let unsafeId: unknown;
        try {
          await client.ownerAssistantProfile("../escape");
        } catch (error) {
          unsafeId = error;
        }
        assert.ok(
          unsafeId instanceof MemoriClientError &&
            (unsafeId as MemoriClientError).code === "invalid_client_options",
          "client-side identifiers are validated before any request",
        );
      } finally {
        await f.close();
      }
    });

    it("rejects malformed HTTP 200 owner assistant responses as invalid_response", async () => {
      const base = fs.mkdtempSync(
        path.join(os.tmpdir(), "memori-asst-client-bad-"),
      );
      const root = path.join(base, "vault");
      let server: http.Server | undefined;
      try {
        const authority = new Authority({ root, createIfMissing: true });
        authority.open();
        server = http.createServer((_req, res) => {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              kind: "owner_assistant_profiles",
              unexpected: true,
            }),
          );
        });
        await new Promise<void>((resolve) =>
          server!.listen(0, "127.0.0.1", resolve),
        );
        const address = server.address();
        assert.ok(address !== null && typeof address === "object");
        const client = new LoopbackDaemonClient({
          baseUrl: `http://127.0.0.1:${(address as { port: number }).port}`,
          testOnlyToken: "0".repeat(64),
        });
        let error: unknown;
        try {
          await client.ownerAssistantProfiles();
        } catch (caught) {
          error = caught;
        }
        assert.ok(
          error instanceof MemoriClientError &&
            (error as MemoriClientError).code === "invalid_response",
          "malformed success responses are refused, never trusted",
        );
      } finally {
        if (server !== undefined)
          await new Promise<void>((resolve) => server!.close(() => resolve()));
        fs.rmSync(base, { recursive: true, force: true });
      }
    });

    // ---- 7. Browser owner session ---------------------------------------------------

    it("drives the browser owner session through create, list, and simulate with CSRF", async () => {
      const f = await fixture();
      try {
        const opened = await openBrowserOwnerSession(
          f.daemon.url,
          f.ownerToken,
          {
            pageOrigin: LOCAL_ORIGIN,
            serviceWorkerControlled: false,
          },
        );
        assert.ok(opened.ok, "browser owner session opens against the daemon");
        if (!opened.ok) return;
        const session = opened.value.session;
        try {
          const empty = await session.ownerAssistantProfiles();
          assert.ok(empty.ok, "browser list succeeds");
          if (empty.ok) assert.eq(empty.value.profiles.length, 0);

          const created = await session.ownerCreateAssistantProfile({
            mutationId: "mut_browser_asst",
            assistantId: "asst_browser",
            displayName: "Browser Assistant",
          });
          assert.ok(created.ok, "browser create performs the CSRF ceremony");
          if (created.ok) {
            assert.eq(created.value.status, "committed");
            assert.eq(created.value.replay, false);
          }

          const list = await session.ownerAssistantProfiles();
          assert.ok(list.ok);
          if (list.ok) {
            assert.eq(list.value.total, 1);
            assert.eq(list.value.profiles[0]!.assistantId, "asst_browser");
            assert.eq(list.value.profiles[0]!.enabled, false);
          }

          const simulation = await session.ownerSimulateAssistantKnowledge(
            "asst_browser",
            {
              purpose: "review",
            },
          );
          assert.ok(simulation.ok);
          if (simulation.ok) {
            assert.eq(simulation.value.assistantId, "asst_browser");
            assert.eq(simulation.value.selectedCount, 0);
          }

          const bad = await session.ownerCreateAssistantProfile({
            mutationId: "mut_browser_bad",
            assistantId: "../escape",
            displayName: "Bad",
          });
          assert.ok(!bad.ok && bad.error.code === "invalid_options");
        } finally {
          session.close();
        }
      } finally {
        await f.close();
      }
    });
  },
  ["integration", "security"],
);
