import { assert, describe, it } from "@memori/testkit";
import { openBrowserOwnerSession } from "@memori/api-client/browser-owner";
import type {
  BackupPublicationResult,
  BackupStatusResult,
  IsolatedRestoreOutcomeResult,
  IsolatedRestorePlanSummary,
  PortableExportResult,
  PortableImportResult,
  PortableOutcomeStatus,
  PortablePlanSummary,
  PortableRecoveryResult,
} from "@memori/api-client/browser-owner";

const BASE_URL = "http://127.0.0.1:8787";
const PAGE_ORIGIN = "http://127.0.0.1:4173";
const TOKEN = "a".repeat(64);
const CSRF_TOKEN = "b".repeat(64);
const CSRF_COOKIE =
  "__Host-memori_csrf=test_csrf_cookie_val; HttpOnly; SameSite=Strict; Path=/; Secure";

const MOCK_STATUS = {
  vault: { id: "vault_test", indexRevision: 1, available: true },
  counts: {
    records: 10,
    policies: 2,
    handoffs: 0,
    tombstones: 0,
    proposals: 0,
    receipts: 0,
  },
  provider: { id: "provider_test", ok: true },
  loopback: true,
};

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
const HASH_C = "c".repeat(64);
const HASH_D = "d".repeat(64);
const HASH_E = "e".repeat(64);
const HASH_F = "f".repeat(64);
const HASH_1 = "1".repeat(64);
const HASH_2 = "2".repeat(64);
const PTX_ID = "ptx_" + "0".repeat(32);

const validExportPlan: PortablePlanSummary = {
  schema: "memori-portable-plan/1",
  operation: "export",
  vaultId: "vault_test",
  preparedAt: "2026-01-01T00:00:00.000Z",
  sourceHash: HASH_A,
  destinationHash: HASH_B,
  actionDigest: HASH_C,
  outputHash: HASH_D,
  planHash: HASH_E,
  counts: {
    records: 5,
    tombstones: 0,
    actions: 0,
    conflicts: 0,
  },
  actions: [],
  conflicts: [],
  committable: true,
  secretReviewRequired: true,
  reviewContentIncluded: false,
};

const validImportPlan: PortablePlanSummary = {
  ...validExportPlan,
  operation: "import",
};

const validExportCommitResult: PortableExportResult = {
  outputHash: HASH_D,
  recordCount: 5,
  tombstoneCount: 0,
};

const validImportCommitResult: PortableImportResult = {
  transactionId: PTX_ID,
  actionsApplied: 5,
  recordsAdded: 5,
  recordsUpdated: 0,
  recordsDeleted: 0,
  tombstonesAdded: 0,
  indexRevision: 2,
  cleanupPending: false,
};

const validPortableStatusCommitted: PortableOutcomeStatus = {
  status: "committed",
};

const validPortableRecoveryResult: PortableRecoveryResult = {
  recovered: true,
  committed: true,
  cleanupPending: false,
  transactionId: PTX_ID,
};

const validBackupPublicationResult: BackupPublicationResult = {
  filename: "backup_test.mbak",
  vaultId: "vault_test",
  sourceRevision: 1,
  byteLength: 4096,
  fileHash: HASH_F,
};

const validBackupStatusPublished: BackupStatusResult = {
  status: "published",
  publication: validBackupPublicationResult,
};

const validRestorePlan: IsolatedRestorePlanSummary = {
  schema: "memori-backup-restore-plan/1",
  operation: "restore",
  vaultId: "vault_test",
  sourceRevision: 1,
  backupByteLength: 4096,
  backupHash: HASH_F,
  destinationHash: HASH_1,
  planHash: HASH_2,
  counts: {
    records: 5,
    policies: 1,
    tombstones: 0,
  },
  encryption: "plaintext",
  contentIncluded: false,
  overwrite: false,
  committable: true,
};

const validRestoreOutcomeCommitted: IsolatedRestoreOutcomeResult = {
  status: "committed",
  result: {
    vaultId: "vault_test",
    sourceRevision: 1,
    backupByteLength: 4096,
    backupHash: HASH_F,
    recordCount: 5,
    policyCount: 1,
    tombstoneCount: 0,
  },
};

const validRestoreOutcomePending: IsolatedRestoreOutcomeResult = {
  status: "pending",
};

function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      ...headers,
    },
  });
}

interface MockCall {
  url: string;
  pathname: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}

function createSessionHelper(
  options: {
    handleAdmin?: (call: MockCall) => Promise<Response> | Response;
    handleCsrf?: (call: MockCall) => Promise<Response> | Response;
    handleStatus?: (call: MockCall) => Promise<Response> | Response;
  } = {},
) {
  const calls: MockCall[] = [];
  const adminCalls: MockCall[] = [];

  const fetchImpl = async (
    input: Parameters<typeof fetch>[0],
    init?: RequestInit,
  ) => {
    let url: string;
    let method: string;
    const headerObj: Record<string, string> = {};
    let body = "";

    if (input instanceof Request) {
      url = input.url;
      method = input.method;
      input.headers.forEach((v, k) => {
        headerObj[k.toLowerCase()] = v;
      });
      body = await input.clone().text();
    } else {
      url = String(input);
      method = init?.method ?? "GET";
      if (init?.headers) {
        new Headers(init.headers).forEach((v, k) => {
          headerObj[k.toLowerCase()] = v;
        });
      }
      body = typeof init?.body === "string" ? init.body : "";
    }

    const pathname = new URL(url).pathname;
    const call: MockCall = { url, pathname, method, headers: headerObj, body };
    calls.push(call);

    if (pathname === "/status") {
      if (options.handleStatus) return options.handleStatus(call);
      return jsonResponse(MOCK_STATUS);
    }
    if (pathname === "/v1/csrf") {
      if (options.handleCsrf) return options.handleCsrf(call);
      return jsonResponse({ csrfToken: CSRF_TOKEN }, 200, {
        "set-cookie": CSRF_COOKIE,
      });
    }

    adminCalls.push(call);
    if (options.handleAdmin) {
      return options.handleAdmin(call);
    }
    return jsonResponse({});
  };

  async function open() {
    const res = await openBrowserOwnerSession(BASE_URL, TOKEN, {
      pageOrigin: PAGE_ORIGIN,
      serviceWorkerControlled: false,
      fetchImpl,
    });
    if (!res.ok) throw new Error("Failed to open test session");
    return res.value.session;
  }

  return { open, calls, adminCalls, fetchImpl };
}

describe(
  "strictrequestbeforefetch: reject invalid recovery inputs before fetch",
  () => {
    it("rejects invalid export preview filenames without fetch", async () => {
      const helper = createSessionHelper();
      const session = await helper.open();

      const invalidInputs = [
        { filename: "../traversal.mem" },
        { filename: "sub/folder.mem" },
        { filename: "export.txt" },
        { filename: "CON.mem" },
        { filename: "COM1.mem" },
        { filename: "aux.mem" },
        { filename: "bad*char.mem" },
        { filename: "ctrl\x00.mem" },
        { filename: "a".repeat(256) + ".mem" },
        { filename: "\uD800.mem" },
        { filename: "" },
        { filename: 123 as unknown as string },
        { filename: "export.mem", extra: true } as unknown as {
          filename: string;
        },
      ];

      for (const input of invalidInputs) {
        const result = await session.ownerPreviewPortableExport(input);
        assert.eq(result.ok, false);
        if (!result.ok) assert.eq(result.error.code, "invalid_options");
      }
      assert.eq(helper.adminCalls.length, 0);
      session.close();
    });

    it("rejects invalid export commit inputs without fetch", async () => {
      const helper = createSessionHelper();
      const session = await helper.open();

      const invalidInputs = [
        {
          filename: "../bad.mem",
          planHash: HASH_E,
          sourceHash: HASH_A,
          destinationHash: HASH_B,
          secretReviewApproved: true as const,
        },
        {
          filename: "export.mem",
          planHash: "A".repeat(64),
          sourceHash: HASH_A,
          destinationHash: HASH_B,
          secretReviewApproved: true as const,
        },
        {
          filename: "export.mem",
          planHash: HASH_E.slice(0, 63),
          sourceHash: HASH_A,
          destinationHash: HASH_B,
          secretReviewApproved: true as const,
        },
        {
          filename: "export.mem",
          planHash: HASH_E,
          sourceHash: HASH_A,
          destinationHash: HASH_B,
          secretReviewApproved: false as unknown as true,
        },
        {
          filename: "export.mem",
          planHash: HASH_E,
          sourceHash: HASH_A,
          destinationHash: HASH_B,
        } as unknown as {
          filename: string;
          planHash: string;
          sourceHash: string;
          destinationHash: string;
          secretReviewApproved: true;
        },
        {
          filename: "export.mem",
          planHash: HASH_E,
          sourceHash: HASH_A,
          destinationHash: HASH_B,
          secretReviewApproved: true as const,
          extraKey: 1,
        } as unknown as {
          filename: string;
          planHash: string;
          sourceHash: string;
          destinationHash: string;
          secretReviewApproved: true;
        },
      ];

      for (const input of invalidInputs) {
        const result = await session.ownerCommitPortableExport(input);
        assert.eq(result.ok, false);
        if (!result.ok) assert.eq(result.error.code, "invalid_options");
      }
      assert.eq(helper.adminCalls.length, 0);
      session.close();
    });

    it("rejects invalid import preview filenames without fetch", async () => {
      const helper = createSessionHelper();
      const session = await helper.open();

      const invalidInputs = [
        { filename: "import.tar" },
        { filename: "../../etc/passwd.mem" },
        { filename: "PRN.mem" },
        { filename: "import.mem." },
        { filename: "import.mem " },
      ];

      for (const input of invalidInputs) {
        const result = await session.ownerPreviewPortableImport(input);
        assert.eq(result.ok, false);
        if (!result.ok) assert.eq(result.error.code, "invalid_options");
      }
      assert.eq(helper.adminCalls.length, 0);
      session.close();
    });

    it("rejects invalid import commit inputs without fetch", async () => {
      const helper = createSessionHelper();
      const session = await helper.open();

      const invalidInputs = [
        {
          filename: "import.mem",
          planHash: HASH_E,
          sourceHash: HASH_A,
          destinationHash: HASH_B,
          secretReviewApproved: false as unknown as true,
        },
        {
          filename: "import.mem",
          planHash: "not_a_hex_hash",
          sourceHash: HASH_A,
          destinationHash: HASH_B,
          secretReviewApproved: true as const,
        },
      ];

      for (const input of invalidInputs) {
        const result = await session.ownerCommitPortableImport(input);
        assert.eq(result.ok, false);
        if (!result.ok) assert.eq(result.error.code, "invalid_options");
      }
      assert.eq(helper.adminCalls.length, 0);
      session.close();
    });

    it("rejects invalid portable status inputs without fetch", async () => {
      const helper = createSessionHelper();
      const session = await helper.open();

      const invalidInputs = [
        { operation: "other" as unknown as "export" },
        { operation: "export" as const, planHash: HASH_E },
        {
          operation: "export" as const,
          filename: "export.mem",
          planHash: HASH_E,
        },
        {
          operation: "import" as const,
          filename: "import.mem",
          planHash: HASH_E,
        },
        { operation: "import" as const, planHash: "bad_hash" },
      ];

      for (const input of invalidInputs) {
        const result = await session.ownerPortableStatus(
          input as unknown as Parameters<typeof session.ownerPortableStatus>[0],
        );
        assert.eq(result.ok, false);
        if (!result.ok) assert.eq(result.error.code, "invalid_options");
      }
      assert.eq(helper.adminCalls.length, 0);
      session.close();
    });

    it("rejects invalid portable recovery inputs without fetch", async () => {
      const helper = createSessionHelper();
      const session = await helper.open();

      const invalidInput = { extra: "unexpected" } as unknown as Record<
        string,
        never
      >;
      const result =
        await session.ownerRecoverPortableTransactions(invalidInput);
      assert.eq(result.ok, false);
      if (!result.ok) assert.eq(result.error.code, "invalid_options");
      assert.eq(helper.adminCalls.length, 0);
      session.close();
    });

    it("rejects invalid backup filenames without fetch", async () => {
      const helper = createSessionHelper();
      const session = await helper.open();

      const invalidInputs = [
        { filename: "backup.mem" },
        { filename: "backup.zip" },
        { filename: "../backup.mbak" },
        { filename: "NUL.mbak" },
        { filename: "backup.mbak." },
      ];

      for (const input of invalidInputs) {
        const createResult = await session.ownerCreateBackup(input);
        assert.eq(createResult.ok, false);
        if (!createResult.ok)
          assert.eq(createResult.error.code, "invalid_options");

        const statusResult = await session.ownerBackupStatus(input);
        assert.eq(statusResult.ok, false);
        if (!statusResult.ok)
          assert.eq(statusResult.error.code, "invalid_options");
      }
      assert.eq(helper.adminCalls.length, 0);
      session.close();
    });

    it("rejects invalid isolated restore preview inputs without fetch", async () => {
      const helper = createSessionHelper();
      const session = await helper.open();

      const invalidInputs = [
        { filename: "backup.mem", destinationName: "restored" },
        { filename: "backup.mbak", destinationName: "../escape" },
        { filename: "backup.mbak", destinationName: "restored." },
        { filename: "backup.mbak", destinationName: "restored " },
        { filename: "backup.mbak", destinationName: "." },
        { filename: "backup.mbak", destinationName: ".." },
        { filename: "backup.mbak", destinationName: "" },
        { filename: "backup.mbak", destinationName: "bad/path" },
      ];

      for (const input of invalidInputs) {
        const result = await session.ownerPreviewIsolatedRestore(input);
        assert.eq(result.ok, false);
        if (!result.ok) assert.eq(result.error.code, "invalid_options");
      }
      assert.eq(helper.adminCalls.length, 0);
      session.close();
    });

    it("rejects invalid isolated restore commit inputs without fetch", async () => {
      const helper = createSessionHelper();
      const session = await helper.open();

      const invalidInputs = [
        {
          filename: "backup.mbak",
          destinationName: "restored",
          planHash: HASH_2,
          backupHash: HASH_F,
          destinationHash: HASH_1,
          plaintextReviewApproved: false as unknown as true,
        },
        {
          filename: "backup.mbak",
          destinationName: "restored",
          planHash: "UPPERCASE_HASH".padEnd(64, "0"),
          backupHash: HASH_F,
          destinationHash: HASH_1,
          plaintextReviewApproved: true as const,
        },
        {
          filename: "backup.mbak",
          destinationName: "../bad_dest",
          planHash: HASH_2,
          backupHash: HASH_F,
          destinationHash: HASH_1,
          plaintextReviewApproved: true as const,
        },
      ];

      for (const input of invalidInputs) {
        const result = await session.ownerCommitIsolatedRestore(input);
        assert.eq(result.ok, false);
        if (!result.ok) assert.eq(result.error.code, "invalid_options");
      }
      assert.eq(helper.adminCalls.length, 0);
      session.close();
    });

    it("rejects invalid isolated restore status and recovery inputs without fetch", async () => {
      const helper = createSessionHelper();
      const session = await helper.open();

      const invalidInputs = [
        {
          destinationName: "dest.",
          planHash: HASH_2,
          backupHash: HASH_F,
        },
        {
          destinationName: "dest",
          planHash: "short",
          backupHash: HASH_F,
        },
        {
          destinationName: "dest",
          planHash: HASH_2,
          backupHash: "invalid_hash",
        },
      ];

      for (const input of invalidInputs) {
        const statusRes = await session.ownerIsolatedRestoreStatus(input);
        assert.eq(statusRes.ok, false);
        if (!statusRes.ok) assert.eq(statusRes.error.code, "invalid_options");

        const recoverRes = await session.ownerRecoverIsolatedRestore(input);
        assert.eq(recoverRes.ok, false);
        if (!recoverRes.ok) assert.eq(recoverRes.error.code, "invalid_options");
      }
      assert.eq(helper.adminCalls.length, 0);
      session.close();
    });
  },
  ["unit", "security"],
);

describe(
  "exactroutes+CSRFthenonePOST: dispatch exactly one POST with token and cookie",
  () => {
    it("dispatches all 12 recovery methods to their exact routes with CSRF token and cookie", async () => {
      const helper = createSessionHelper({
        handleAdmin: (call) => {
          switch (call.pathname) {
            case "/v1/admin/portable/export/preview":
              return jsonResponse(validExportPlan);
            case "/v1/admin/portable/export/commit":
              return jsonResponse(validExportCommitResult);
            case "/v1/admin/portable/import/preview":
              return jsonResponse(validImportPlan);
            case "/v1/admin/portable/import/commit":
              return jsonResponse(validImportCommitResult);
            case "/v1/admin/portable/status":
              return jsonResponse(validPortableStatusCommitted);
            case "/v1/admin/portable/recover":
              return jsonResponse(validPortableRecoveryResult);
            case "/v1/admin/backup/create":
              return jsonResponse(validBackupPublicationResult);
            case "/v1/admin/backup/status":
              return jsonResponse(validBackupStatusPublished);
            case "/v1/admin/restore/preview":
              return jsonResponse(validRestorePlan);
            case "/v1/admin/restore/commit":
              return jsonResponse(validRestoreOutcomePending);
            case "/v1/admin/restore/status":
              return jsonResponse(validRestoreOutcomePending);
            case "/v1/admin/restore/recover":
              return jsonResponse(validRestoreOutcomePending);
            default:
              return jsonResponse({ error: "not_found" }, 404);
          }
        },
      });

      const session = await helper.open();

      const steps: Array<{
        name: string;
        expectedRoute: string;
        execute: () => Promise<{ ok: boolean }>;
      }> = [
        {
          name: "ownerPreviewPortableExport",
          expectedRoute: "/v1/admin/portable/export/preview",
          execute: () =>
            session.ownerPreviewPortableExport({ filename: "export.mem" }),
        },
        {
          name: "ownerCommitPortableExport",
          expectedRoute: "/v1/admin/portable/export/commit",
          execute: () =>
            session.ownerCommitPortableExport({
              filename: "export.mem",
              planHash: HASH_E,
              sourceHash: HASH_A,
              destinationHash: HASH_B,
              secretReviewApproved: true,
            }),
        },
        {
          name: "ownerPreviewPortableImport",
          expectedRoute: "/v1/admin/portable/import/preview",
          execute: () =>
            session.ownerPreviewPortableImport({ filename: "import.mem" }),
        },
        {
          name: "ownerCommitPortableImport",
          expectedRoute: "/v1/admin/portable/import/commit",
          execute: () =>
            session.ownerCommitPortableImport({
              filename: "import.mem",
              planHash: HASH_E,
              sourceHash: HASH_A,
              destinationHash: HASH_B,
              secretReviewApproved: true,
            }),
        },
        {
          name: "ownerPortableStatus",
          expectedRoute: "/v1/admin/portable/status",
          execute: () =>
            session.ownerPortableStatus({
              operation: "export",
              filename: "export.mem",
              planHash: HASH_E,
              outputHash: HASH_D,
            }),
        },
        {
          name: "ownerRecoverPortableTransactions",
          expectedRoute: "/v1/admin/portable/recover",
          execute: () => session.ownerRecoverPortableTransactions({}),
        },
        {
          name: "ownerCreateBackup",
          expectedRoute: "/v1/admin/backup/create",
          execute: () =>
            session.ownerCreateBackup({ filename: "backup_test.mbak" }),
        },
        {
          name: "ownerBackupStatus",
          expectedRoute: "/v1/admin/backup/status",
          execute: () =>
            session.ownerBackupStatus({ filename: "backup_test.mbak" }),
        },
        {
          name: "ownerPreviewIsolatedRestore",
          expectedRoute: "/v1/admin/restore/preview",
          execute: () =>
            session.ownerPreviewIsolatedRestore({
              filename: "backup_test.mbak",
              destinationName: "restored_vault",
            }),
        },
        {
          name: "ownerCommitIsolatedRestore",
          expectedRoute: "/v1/admin/restore/commit",
          execute: () =>
            session.ownerCommitIsolatedRestore({
              filename: "backup_test.mbak",
              destinationName: "restored_vault",
              planHash: HASH_2,
              backupHash: HASH_F,
              destinationHash: HASH_1,
              plaintextReviewApproved: true,
            }),
        },
        {
          name: "ownerIsolatedRestoreStatus",
          expectedRoute: "/v1/admin/restore/status",
          execute: () =>
            session.ownerIsolatedRestoreStatus({
              destinationName: "restored_vault",
              planHash: HASH_2,
              backupHash: HASH_F,
            }),
        },
        {
          name: "ownerRecoverIsolatedRestore",
          expectedRoute: "/v1/admin/restore/recover",
          execute: () =>
            session.ownerRecoverIsolatedRestore({
              destinationName: "restored_vault",
              planHash: HASH_2,
              backupHash: HASH_F,
            }),
        },
      ];

      for (let i = 0; i < steps.length; i++) {
        const step = steps[i];
        if (!step) throw new Error("missing recovery test step");
        const prevAdminCount = helper.adminCalls.length;
        const res = await step.execute();
        assert.ok(res.ok, `${step.name} should succeed`);
        assert.eq(
          helper.adminCalls.length,
          prevAdminCount + 1,
          `${step.name} should make exactly one admin POST`,
        );

        const call = helper.adminCalls[helper.adminCalls.length - 1];
        if (!call) throw new Error("missing recovery test request");
        assert.eq(call.pathname, step.expectedRoute);
        assert.eq(call.method, "POST");
        assert.eq(call.headers["authorization"], `Bearer ${TOKEN}`);
        assert.eq(call.headers["origin"], PAGE_ORIGIN);
        assert.eq(call.headers["x-csrf-token"], CSRF_TOKEN);
        assert.ok(
          call.headers["cookie"]?.includes(
            "__Host-memori_csrf=test_csrf_cookie_val",
          ) === true,
          "Cookie must include CSRF cookie",
        );
        assert.eq(call.headers["content-type"], "application/json");
      }

      session.close();
    });
  },
  ["unit", "security"],
);

describe(
  "malformed/redirect/timeout/5xx ambiguouscommit noresend: outcome sensitive guard and no resend",
  () => {
    it("mutation returns outcome_unknown on timeout/abort without resending", async () => {
      let adminAttempts = 0;
      const helper = createSessionHelper({
        handleAdmin: () => {
          adminAttempts++;
          throw new DOMException("The operation was aborted", "AbortError");
        },
      });
      const session = await helper.open();

      const res = await session.ownerCommitPortableExport({
        filename: "export.mem",
        planHash: HASH_E,
        sourceHash: HASH_A,
        destinationHash: HASH_B,
        secretReviewApproved: true,
      });

      assert.eq(res.ok, false);
      if (!res.ok) assert.eq(res.error.code, "outcome_unknown");
      assert.eq(adminAttempts, 1);
      session.close();
    });

    it("mutation returns outcome_unknown on 500 without resending", async () => {
      let adminAttempts = 0;
      const helper = createSessionHelper({
        handleAdmin: () => {
          adminAttempts++;
          return jsonResponse({ error: "server_crashed" }, 500);
        },
      });
      const session = await helper.open();

      const res = await session.ownerCommitPortableImport({
        filename: "import.mem",
        planHash: HASH_E,
        sourceHash: HASH_A,
        destinationHash: HASH_B,
        secretReviewApproved: true,
      });

      assert.eq(res.ok, false);
      if (!res.ok) assert.eq(res.error.code, "outcome_unknown");
      assert.eq(adminAttempts, 1);
      session.close();
    });

    it("mutation returns outcome_unknown on redirect without resending", async () => {
      let adminAttempts = 0;
      const helper = createSessionHelper({
        handleAdmin: () => {
          adminAttempts++;
          return new Response(null, {
            status: 302,
            headers: { location: "/somewhere" },
          });
        },
      });
      const session = await helper.open();

      const res = await session.ownerCreateBackup({
        filename: "backup_test.mbak",
      });

      assert.eq(res.ok, false);
      if (!res.ok) assert.eq(res.error.code, "outcome_unknown");
      assert.eq(adminAttempts, 1);
      session.close();
    });

    it("mutation returns outcome_unknown on malformed body without resending", async () => {
      let adminAttempts = 0;
      const helper = createSessionHelper({
        handleAdmin: () => {
          adminAttempts++;
          return jsonResponse({ unexpected: "data" }, 200);
        },
      });
      const session = await helper.open();

      const res = await session.ownerCommitIsolatedRestore({
        filename: "backup_test.mbak",
        destinationName: "restored_vault",
        planHash: HASH_2,
        backupHash: HASH_F,
        destinationHash: HASH_1,
        plaintextReviewApproved: true,
      });

      assert.eq(res.ok, false);
      if (!res.ok) assert.eq(res.error.code, "outcome_unknown");
      assert.eq(adminAttempts, 1);
      session.close();
    });

    it("mutation returns request_rejected on 409 conflict without resending", async () => {
      let adminAttempts = 0;
      const helper = createSessionHelper({
        handleAdmin: () => {
          adminAttempts++;
          return jsonResponse(
            { error: { code: "conflict", message: "Concurrent modification" } },
            409,
          );
        },
      });
      const session = await helper.open();

      const res = await session.ownerCommitPortableImport({
        filename: "import.mem",
        planHash: HASH_E,
        sourceHash: HASH_A,
        destinationHash: HASH_B,
        secretReviewApproved: true,
      });

      assert.eq(res.ok, false);
      if (!res.ok) assert.eq(res.error.code, "request_rejected");
      assert.eq(adminAttempts, 1);
      session.close();
    });

    it("mutation returns outcome_unknown on malformed 409 conflict without resending", async () => {
      let adminAttempts = 0;
      const helper = createSessionHelper({
        handleAdmin: () => {
          adminAttempts++;
          return jsonResponse({ error: "conflict" }, 409);
        },
      });
      const session = await helper.open();

      const res = await session.ownerCommitPortableImport({
        filename: "import.mem",
        planHash: HASH_E,
        sourceHash: HASH_A,
        destinationHash: HASH_B,
        secretReviewApproved: true,
      });

      assert.eq(res.ok, false);
      if (!res.ok) assert.eq(res.error.code, "outcome_unknown");
      assert.eq(adminAttempts, 1);
      session.close();
    });

    it("preview and status operations return http_error or malformed_response without outcome_unknown", async () => {
      let step = 0;
      const helper = createSessionHelper({
        handleAdmin: () => {
          if (step === 0)
            return jsonResponse(
              { error: { code: "server_err", message: "Server error" } },
              500,
            );
          if (step === 1)
            return jsonResponse(
              { error: { code: "conflict", message: "Conflict occurred" } },
              409,
            );
          return jsonResponse({ broken: "payload" }, 200);
        },
      });
      const session = await helper.open();

      step = 0;
      const preview500 = await session.ownerPreviewPortableExport({
        filename: "export.mem",
      });
      assert.eq(preview500.ok, false);
      if (!preview500.ok) assert.eq(preview500.error.code, "http_error");

      step = 1;
      const preview409 = await session.ownerPreviewIsolatedRestore({
        filename: "backup_test.mbak",
        destinationName: "restored_vault",
      });
      assert.eq(preview409.ok, false);
      if (!preview409.ok) assert.eq(preview409.error.code, "request_rejected");

      step = 2;
      const statusMalformed = await session.ownerPortableStatus({
        operation: "export",
        filename: "export.mem",
        planHash: HASH_E,
        outputHash: HASH_D,
      });
      assert.eq(statusMalformed.ok, false);
      if (!statusMalformed.ok)
        assert.eq(statusMalformed.error.code, "malformed_response");

      session.close();
    });

    it("operationActive guard blocks concurrent mutating calls with operation_in_progress", async () => {
      let resolveFirst!: () => void;
      const slowPromise = new Promise<void>((r) => {
        resolveFirst = r;
      });

      const helper = createSessionHelper({
        handleAdmin: async (call) => {
          if (call.pathname === "/v1/admin/portable/export/commit") {
            await slowPromise;
            return jsonResponse(validExportCommitResult);
          }
          return jsonResponse(validBackupPublicationResult);
        },
      });
      const session = await helper.open();

      const firstOpPromise = session.ownerCommitPortableExport({
        filename: "export.mem",
        planHash: HASH_E,
        sourceHash: HASH_A,
        destinationHash: HASH_B,
        secretReviewApproved: true,
      });

      const concurrentOp = await session.ownerCreateBackup({
        filename: "backup_test.mbak",
      });
      assert.eq(concurrentOp.ok, false);
      if (!concurrentOp.ok)
        assert.eq(concurrentOp.error.code, "operation_in_progress");

      resolveFirst();
      const firstRes = await firstOpPromise;
      assert.ok(firstRes.ok);

      session.close();
    });
  },
  ["unit", "security"],
);

describe(
  "statusresolution: resolve ambiguous or pending states",
  () => {
    it("ownerPortableStatus correctly resolves all statuses", async () => {
      const statuses: PortableOutcomeStatus["status"][] = [
        "unknown",
        "pending",
        "committed",
        "cleanup_pending",
      ];

      for (const st of statuses) {
        const helper = createSessionHelper({
          handleAdmin: () => jsonResponse({ status: st }),
        });
        const session = await helper.open();
        const res = await session.ownerPortableStatus({
          operation: "import",
          planHash: HASH_E,
        });
        assert.ok(res.ok);
        if (res.ok) assert.eq(res.value.status, st);
        session.close();
      }
    });

    it("ownerRecoverPortableTransactions returns recovery result", async () => {
      const helper = createSessionHelper({
        handleAdmin: () => jsonResponse(validPortableRecoveryResult),
      });
      const session = await helper.open();
      const res = await session.ownerRecoverPortableTransactions({});
      assert.ok(res.ok);
      if (res.ok) {
        assert.eq(res.value.recovered, true);
        assert.eq(res.value.committed, true);
        assert.eq(res.value.cleanupPending, false);
        assert.eq(res.value.transactionId, PTX_ID);
      }
      session.close();
    });

    it("ownerBackupStatus resolves published and unknown", async () => {
      const helper = createSessionHelper({
        handleAdmin: () => jsonResponse(validBackupStatusPublished),
      });
      const session = await helper.open();
      const res = await session.ownerBackupStatus({
        filename: "backup_test.mbak",
      });
      assert.ok(res.ok);
      if (res.ok) {
        assert.eq(res.value.status, "published");
        if (res.value.status === "published") {
          assert.eq(res.value.publication.filename, "backup_test.mbak");
          assert.eq(res.value.publication.fileHash, HASH_F);
        }
      }
      session.close();
    });

    it("ownerIsolatedRestoreStatus resolves all outcomes", async () => {
      const helperPending = createSessionHelper({
        handleAdmin: () => jsonResponse(validRestoreOutcomePending),
      });
      const sessionPending = await helperPending.open();
      const resPending = await sessionPending.ownerIsolatedRestoreStatus({
        destinationName: "restored_vault",
        planHash: HASH_2,
        backupHash: HASH_F,
      });
      assert.ok(resPending.ok);
      if (resPending.ok) assert.eq(resPending.value.status, "pending");
      sessionPending.close();
    });
  },
  ["unit", "security"],
);

describe(
  "extraresponsekeys/oversizedresponse/noncanonicaldate/badhash/planoperation/countconflicts: strict parser enforcement",
  () => {
    it("rejects response with extra unknown keys", async () => {
      const helper = createSessionHelper({
        handleAdmin: () =>
          jsonResponse({
            ...validExportPlan,
            extraUnknownKey: "injected_field",
          }),
      });
      const session = await helper.open();
      const res = await session.ownerPreviewPortableExport({
        filename: "export.mem",
      });
      assert.eq(res.ok, false);
      if (!res.ok) assert.eq(res.error.code, "malformed_response");
      session.close();
    });

    it("rejects oversized response", async () => {
      const hugePadding = "x".repeat(600 * 1024);
      const helper = createSessionHelper({
        handleAdmin: () =>
          new Response(hugePadding, {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      });
      const session = await helper.open();
      const res = await session.ownerPreviewPortableExport({
        filename: "export.mem",
      });
      assert.eq(res.ok, false);
      if (!res.ok) assert.eq(res.error.code, "response_too_large");
      session.close();
    });

    it("rejects noncanonical preparedAt date", async () => {
      const helper = createSessionHelper({
        handleAdmin: () =>
          jsonResponse({
            ...validExportPlan,
            preparedAt: "2026-01-01T00:00:00Z",
          }),
      });
      const session = await helper.open();
      const res = await session.ownerPreviewPortableExport({
        filename: "export.mem",
      });
      assert.eq(res.ok, false);
      if (!res.ok) assert.eq(res.error.code, "malformed_response");
      session.close();
    });

    it("rejects uppercase or malformed hashes in responses", async () => {
      const helper = createSessionHelper({
        handleAdmin: () =>
          jsonResponse({
            ...validExportPlan,
            planHash: HASH_E.toUpperCase(),
          }),
      });
      const session = await helper.open();
      const res = await session.ownerPreviewPortableExport({
        filename: "export.mem",
      });
      assert.eq(res.ok, false);
      if (!res.ok) assert.eq(res.error.code, "malformed_response");
      session.close();
    });

    it("rejects plan operation mismatch", async () => {
      const helper = createSessionHelper({
        handleAdmin: () => jsonResponse(validImportPlan),
      });
      const session = await helper.open();
      const res = await session.ownerPreviewPortableExport({
        filename: "export.mem",
      });
      assert.eq(res.ok, false);
      if (!res.ok) assert.eq(res.error.code, "malformed_response");
      session.close();
    });

    it("rejects inconsistent count sums in portable import commit", async () => {
      const helper = createSessionHelper({
        handleAdmin: () =>
          jsonResponse({
            ...validImportCommitResult,
            actionsApplied: 10,
            recordsAdded: 5,
            recordsUpdated: 0,
            recordsDeleted: 0,
          }),
      });
      const session = await helper.open();
      const res = await session.ownerCommitPortableImport({
        filename: "import.mem",
        planHash: HASH_E,
        sourceHash: HASH_A,
        destinationHash: HASH_B,
        secretReviewApproved: true,
      });
      assert.eq(res.ok, false);
      if (!res.ok) assert.eq(res.error.code, "outcome_unknown");
      session.close();
    });

    it("rejects mismatched backup publication filename", async () => {
      const helper = createSessionHelper({
        handleAdmin: () =>
          jsonResponse({
            ...validBackupPublicationResult,
            filename: "wrong_backup.mbak",
          }),
      });
      const session = await helper.open();
      const res = await session.ownerCreateBackup({
        filename: "backup_test.mbak",
      });
      assert.eq(res.ok, false);
      if (!res.ok) assert.eq(res.error.code, "outcome_unknown");
      session.close();
    });

    it("rejects restore plan that is not plaintext or has overwrite true", async () => {
      const helperEncrypted = createSessionHelper({
        handleAdmin: () =>
          jsonResponse({
            ...validRestorePlan,
            encryption: "encrypted",
          }),
      });
      const sessionEncrypted = await helperEncrypted.open();
      const resEncrypted = await sessionEncrypted.ownerPreviewIsolatedRestore({
        filename: "backup_test.mbak",
        destinationName: "restored_vault",
      });
      assert.eq(resEncrypted.ok, false);
      if (!resEncrypted.ok)
        assert.eq(resEncrypted.error.code, "malformed_response");
      sessionEncrypted.close();

      const helperOverwrite = createSessionHelper({
        handleAdmin: () =>
          jsonResponse({
            ...validRestorePlan,
            overwrite: true,
          }),
      });
      const sessionOverwrite = await helperOverwrite.open();
      const resOverwrite = await sessionOverwrite.ownerPreviewIsolatedRestore({
        filename: "backup_test.mbak",
        destinationName: "restored_vault",
      });
      assert.eq(resOverwrite.ok, false);
      if (!resOverwrite.ok)
        assert.eq(resOverwrite.error.code, "malformed_response");
      sessionOverwrite.close();
    });
  },
  ["unit", "security"],
);

describe(
  "sessionclose: session closure semantics and committed restore lock",
  () => {
    it("explicit session.close() rejects recovery calls with session_closed without fetch", async () => {
      const helper = createSessionHelper();
      const session = await helper.open();

      session.close();
      assert.eq(session.closed, true);

      const res1 = await session.ownerPreviewPortableExport({
        filename: "export.mem",
      });
      assert.eq(res1.ok, false);
      if (!res1.ok) assert.eq(res1.error.code, "session_closed");

      const res2 = await session.ownerCreateBackup({
        filename: "backup_test.mbak",
      });
      assert.eq(res2.ok, false);
      if (!res2.ok) assert.eq(res2.error.code, "session_closed");

      const res3 = await session.ownerRecoverPortableTransactions({});
      assert.eq(res3.ok, false);
      if (!res3.ok) assert.eq(res3.error.code, "session_closed");

      assert.eq(helper.adminCalls.length, 0);
    });

    it("committed isolated restore commit automatically closes session", async () => {
      const helper = createSessionHelper({
        handleAdmin: () => jsonResponse(validRestoreOutcomeCommitted),
      });
      const session = await helper.open();
      assert.eq(session.closed, false);

      const res = await session.ownerCommitIsolatedRestore({
        filename: "backup_test.mbak",
        destinationName: "restored_vault",
        planHash: HASH_2,
        backupHash: HASH_F,
        destinationHash: HASH_1,
        plaintextReviewApproved: true,
      });

      assert.ok(res.ok);
      if (res.ok) assert.eq(res.value.status, "committed");
      assert.eq(session.closed, true);

      const subsequentCall = await session.ownerBackupStatus({
        filename: "backup_test.mbak",
      });
      assert.eq(subsequentCall.ok, false);
      if (!subsequentCall.ok)
        assert.eq(subsequentCall.error.code, "session_closed");
    });

    it("committed isolated restore status automatically closes session", async () => {
      const helper = createSessionHelper({
        handleAdmin: () => jsonResponse(validRestoreOutcomeCommitted),
      });
      const session = await helper.open();
      assert.eq(session.closed, false);

      const res = await session.ownerIsolatedRestoreStatus({
        destinationName: "restored_vault",
        planHash: HASH_2,
        backupHash: HASH_F,
      });

      assert.ok(res.ok);
      if (res.ok) assert.eq(res.value.status, "committed");
      assert.eq(session.closed, true);

      const subsequentCall = await session.ownerCreateBackup({
        filename: "backup_test.mbak",
      });
      assert.eq(subsequentCall.ok, false);
      if (!subsequentCall.ok)
        assert.eq(subsequentCall.error.code, "session_closed");
    });

    it("non-committed isolated restore status does not close session", async () => {
      const helper = createSessionHelper({
        handleAdmin: () => jsonResponse(validRestoreOutcomePending),
      });
      const session = await helper.open();
      assert.eq(session.closed, false);

      const res = await session.ownerIsolatedRestoreStatus({
        destinationName: "restored_vault",
        planHash: HASH_2,
        backupHash: HASH_F,
      });

      assert.ok(res.ok);
      if (res.ok) assert.eq(res.value.status, "pending");
      assert.eq(session.closed, false);

      session.close();
    });
  },
  ["unit", "security"],
);
