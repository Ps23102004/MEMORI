import { describe, it, assert } from "@memori/testkit";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  LoopbackDaemonClient,
  type AccessReceiptSummary,
  type BackupFileRequest,
  type ContextPreviewRequest,
  type ContextPreviewResult,
  type DaemonClient,
  type DaemonStatus,
  type HandoffRequest,
  type HandoffResult,
  type Health,
  type IsolatedRestoreCommitRequest,
  type IsolatedRestoreOutcomeRequest,
  type IsolatedRestorePlanSummary,
  type OwnerAssistantProfileCreateRequest,
  type OwnerAssistantConfigResult,
  type OwnerAssistantProfileMutationResult,
  type OwnerMemorySearchRequest,
  type OwnerMemoryMapResult,
  type OwnerMemoryCreateRequest,
  type OwnerMemoryMutationRequest,
  type OwnerMemoryHistoryRequest,
  type IsolatedRestorePreviewRequest,
  type PassportPreview,
  type PortableCommitRequest,
  type PortableFileRequest,
  type PortablePlanSummary,
  type PortableStatusRequest,
  type ProposalResult,
  type ProposeRequest,
  type SearchRequest,
  type SearchResult,
  type VerifyReport,
} from "@memori/api-client";
import type { AccessReceiptV1 } from "@memori/schema";
import {
  Authority,
  createDaemonServer,
  generateToken,
  writeTokenFile,
} from "@memori/daemon";
import {
  runCli,
  type AssistantConfigOutput,
  type CliResult,
} from "@memori/cli";

type ForbiddenPublicRequestKey =
  | `${"now"}${"Iso"}`
  | `${"current"}${"Time"}`
  | `${"policy"}${"Time"}`
  | `${"expires"}${"Now"}`
  | "assistantId"
  | "identity"
  | "role"
  | "owner"
  | "userId"
  | "token"
  | "credential"
  | "authorization"
  | "bearer"
  | "policy"
  | "policyId"
  | "policyVersion";
type Assert<T extends true> = T;
type ExcludesForbiddenKeys<T> =
  Extract<keyof T, ForbiddenPublicRequestKey> extends never ? true : false;
type _SearchRequestIsSafe = Assert<ExcludesForbiddenKeys<SearchRequest>>;
type _PreviewRequestIsSafe = Assert<
  ExcludesForbiddenKeys<ContextPreviewRequest>
>;
type _PreviewRequestIncludesActiveHandoff = Assert<
  "includeActiveHandoff" extends keyof ContextPreviewRequest ? true : false
>;
type _HandoffRequestIsSafe = Assert<ExcludesForbiddenKeys<HandoffRequest>>;
type _ProposeRequestIsSafe = Assert<ExcludesForbiddenKeys<ProposeRequest>>;
type _BackupFileRequestIsSafe = Assert<
  ExcludesForbiddenKeys<BackupFileRequest>
>;
type _RestorePreviewRequestIsSafe = Assert<
  ExcludesForbiddenKeys<IsolatedRestorePreviewRequest>
>;
type _RestoreCommitRequestIsSafe = Assert<
  ExcludesForbiddenKeys<IsolatedRestoreCommitRequest>
>;
type _RestoreOutcomeRequestIsSafe = Assert<
  ExcludesForbiddenKeys<IsolatedRestoreOutcomeRequest>
>;

const REPOSITORY_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const CLI_ENTRY = join(REPOSITORY_ROOT, "apps", "cli", "src", "index.ts");
const CLI_PACKAGE = join(REPOSITORY_ROOT, "apps", "cli", "package.json");
const TOKEN_TEXT = "cli-test-token-00000000-00000000";

interface FakeCall {
  tool: string;
  args?: unknown;
}

function summary(
  assistantId: string,
  operation: AccessReceiptSummary["operation"],
): AccessReceiptSummary {
  return {
    id: "rcpt_fake",
    assistantId,
    operation,
    policyId: `pol_${assistantId}`,
    policyVersion: 1,
    vaultRevision: "0",
    returnedMemoryIds: [],
    payloadHash: "0".repeat(64),
    estimatedTokens: 0,
    durationMs: 1,
  };
}

function passport(): PassportPreview {
  return {
    markdown: "",
    items: [],
    omittedMemoryIds: [],
    estimatedTokens: 0,
    budgetExceeded: false,
    payloadHash: "0".repeat(64),
    structure: {},
  };
}

function portablePlan(operation: "export" | "import"): PortablePlanSummary {
  return {
    schema: "memori-portable-plan/1",
    operation,
    vaultId: "vault_fake",
    preparedAt: "2026-01-01T00:00:00.000Z",
    sourceHash: "1".repeat(64),
    destinationHash: "2".repeat(64),
    actionDigest: "3".repeat(64),
    outputHash: "4".repeat(64),
    counts: { records: 0, tombstones: 0, actions: 0, conflicts: 0 },
    actions: [],
    conflicts: [],
    committable: true,
    secretReviewRequired: true,
    planHash: "5".repeat(64),
    reviewContentIncluded: false,
  };
}

function backupPublication(filename = "owner backup.mbak") {
  return {
    filename,
    vaultId: "vault_fake",
    sourceRevision: 1,
    byteLength: 2048,
    fileHash: "6".repeat(64),
  };
}

function isolatedRestorePlan(): IsolatedRestorePlanSummary {
  return {
    schema: "memori-backup-restore-plan/1",
    operation: "restore",
    vaultId: "vault_fake",
    sourceRevision: 1,
    backupByteLength: 2048,
    backupHash: "1".repeat(64),
    destinationHash: "2".repeat(64),
    planHash: "5".repeat(64),
    counts: { records: 0, policies: 0, tombstones: 0 },
    encryption: "plaintext",
    contentIncluded: false,
    overwrite: false,
    committable: true,
  };
}

function makeFakeClient(tokenPath = "/unavailable/token"): {
  client: DaemonClient;
  calls: FakeCall[];
} {
  const calls: FakeCall[] = [];
  const assistant = "fake-assistant";
  const client: DaemonClient = {
    base: "http://127.0.0.1:8787",
    loopback: true,
    async health(): Promise<Health> {
      calls.push({ tool: "health" });
      return {
        ok: true,
        provider: "none",
        vaultState: "available",
        version: "0.0.0",
        loopback: true,
      };
    },
    async search(request: SearchRequest): Promise<SearchResult> {
      calls.push({ tool: "search", args: request });
      return {
        kind: "search",
        effectiveAssistantId: assistant,
        passport: passport(),
        receipt: summary(assistant, "search"),
      };
    },
    async contextPreview(
      request: ContextPreviewRequest,
    ): Promise<ContextPreviewResult> {
      calls.push({ tool: "contextPreview", args: request });
      return {
        kind: "preview",
        effectiveAssistantId: assistant,
        passport: passport(),
        receipt: summary(assistant, "preview"),
      };
    },
    async proposeMemory(request: ProposeRequest): Promise<ProposalResult> {
      calls.push({ tool: "proposeMemory", args: request });
      return {
        kind: "propose",
        effectiveAssistantId: assistant,
        proposal: {
          id: "prop_fake",
          status: "pending",
          operation: "create",
          note: "saved",
        },
      };
    },
    async readHandoff(request: HandoffRequest): Promise<HandoffResult> {
      calls.push({ tool: "readHandoff", args: request });
      return {
        kind: "read_handoff",
        effectiveAssistantId: assistant,
        passport: passport(),
        receipt: summary(assistant, "read_handoff"),
      };
    },
    async ownerStatus(): Promise<DaemonStatus> {
      calls.push({ tool: "ownerStatus" });
      return {
        vault: { id: "vault_fake", indexRevision: 0, available: true },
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
      };
    },
    async ownerVerify(): Promise<VerifyReport> {
      calls.push({ tool: "ownerVerify" });
      return {
        ok: true,
        floors: {
          sensitive_leak: 0,
          tombstoned_retrieval: 0,
          token_budget_violations: 0,
          path_traversal_accepted: 0,
        },
        notes: [],
      };
    },
    async ownerRebuild(): Promise<{ indexRevision: number; entries: number }> {
      calls.push({ tool: "ownerRebuild" });
      return { indexRevision: 1, entries: 0 };
    },
    async ownerReceipts(): Promise<AccessReceiptV1[]> {
      calls.push({ tool: "ownerReceipts" });
      return [];
    },
    async ownerAssistantProfiles() {
      throw new Error("not used in CLI tests");
    },
    async ownerAssistantProfile() {
      throw new Error("not used in CLI tests");
    },
    async ownerMutateAssistantProfile() {
      throw new Error("not used in CLI tests");
    },
    async ownerAssistantMutationStatus() {
      throw new Error("not used in CLI tests");
    },
    async ownerTestAssistantConnection() {
      throw new Error("not used in CLI tests");
    },
    async ownerSimulateAssistantKnowledge() {
      throw new Error("not used in CLI tests");
    },
    async ownerCreateAssistantProfile(
      request: OwnerAssistantProfileCreateRequest,
    ): Promise<OwnerAssistantProfileMutationResult> {
      calls.push({ tool: "ownerCreateAssistantProfile", args: request });
      return {
        kind: "owner_assistant_mutation",
        schema: "memori-owner-assistant-mutation/1",
        vaultId: "vault_fake",
        vaultRevision: "1",
        mutationId: request.mutationId,
        assistantId: request.assistantId,
        operation: "create",
        policyVersion: 1,
        status: "committed",
        replay: false,
        appliedAt: "2026-01-01T00:00:00.000Z",
      };
    },
    async ownerAssistantConfig(
      assistantId: string,
    ): Promise<OwnerAssistantConfigResult> {
      calls.push({ tool: "ownerAssistantConfig", args: { assistantId } });
      return {
        kind: "owner_assistant_config",
        schema: "memori-owner-assistant-config/1",
        assistantId,
        tokenFile: tokenPath,
        generic: {
          command: process.execPath,
          args: ["--experimental-strip-types", "/apps/mcp/src/index.ts"],
          env: {
            MEMORI_ASSISTANT_ID: assistantId,
            MEMORI_DAEMON_URL: "http://127.0.0.1:1",
            MEMORI_TOKEN_FILE: tokenPath,
          },
        },
        qwen: {
          mcpServers: {
            memori: {
              command: process.execPath,
              args: ["--experimental-strip-types", "/apps/mcp/src/index.ts"],
              env: {
                MEMORI_ASSISTANT_ID: assistantId,
                MEMORI_DAEMON_URL: "http://127.0.0.1:1",
                MEMORI_TOKEN_FILE: tokenPath,
              },
            },
          },
        },
      };
    },
    async ownerCreateBackup(input: BackupFileRequest) {
      calls.push({ tool: "ownerCreateBackup", args: input });
      return backupPublication(input.filename);
    },
    async ownerBackupStatus(input: BackupFileRequest) {
      calls.push({ tool: "ownerBackupStatus", args: input });
      return {
        status: "published" as const,
        publication: backupPublication(input.filename),
      };
    },
    async ownerPreviewIsolatedRestore(input: IsolatedRestorePreviewRequest) {
      calls.push({ tool: "ownerPreviewIsolatedRestore", args: input });
      return isolatedRestorePlan();
    },
    async ownerCommitIsolatedRestore(input: IsolatedRestoreCommitRequest) {
      calls.push({ tool: "ownerCommitIsolatedRestore", args: input });
      return {
        status: "committed" as const,
        result: {
          vaultId: "vault_fake",
          sourceRevision: 1,
          backupByteLength: 2048,
          backupHash: input.backupHash,
          recordCount: 0,
          policyCount: 0,
          tombstoneCount: 0,
        },
      };
    },
    async ownerRecoverIsolatedRestore(input: IsolatedRestoreOutcomeRequest) {
      calls.push({ tool: "ownerRecoverIsolatedRestore", args: input });
      return { status: "pending" as const };
    },
    async ownerIsolatedRestoreStatus(input: IsolatedRestoreOutcomeRequest) {
      calls.push({ tool: "ownerIsolatedRestoreStatus", args: input });
      return { status: "unknown" as const };
    },
    async ownerPreviewPortableExport(
      input: PortableFileRequest,
    ): Promise<PortablePlanSummary> {
      calls.push({ tool: "ownerPreviewPortableExport", args: input });
      return portablePlan("export");
    },
    async ownerCommitPortableExport(input: PortableCommitRequest) {
      calls.push({ tool: "ownerCommitPortableExport", args: input });
      return {
        outputHash: "4".repeat(64),
        recordCount: 0,
        tombstoneCount: 0,
      };
    },
    async ownerPreviewPortableImport(
      input: PortableFileRequest,
    ): Promise<PortablePlanSummary> {
      calls.push({ tool: "ownerPreviewPortableImport", args: input });
      return portablePlan("import");
    },
    async ownerCommitPortableImport(input: PortableCommitRequest) {
      calls.push({ tool: "ownerCommitPortableImport", args: input });
      return {
        transactionId: `ptx_${"6".repeat(32)}`,
        actionsApplied: 0,
        recordsAdded: 0,
        recordsUpdated: 0,
        recordsDeleted: 0,
        tombstonesAdded: 0,
        indexRevision: 1,
        cleanupPending: false,
      };
    },
    async ownerRecoverPortableTransactions() {
      calls.push({ tool: "ownerRecoverPortableTransactions" });
      return { recovered: false, committed: false, cleanupPending: false };
    },
    async ownerPortableStatus(input: PortableStatusRequest) {
      calls.push({ tool: "ownerPortableStatus", args: input });
      return { status: "committed" as const };
    },
    async ownerMemoryLibraryList(request?: OwnerMemorySearchRequest) {
      calls.push({ tool: "ownerMemoryLibraryList", args: request });
      return {
        kind: "owner_memory_list" as const,
        schema: "memori-owner-memories/1",
        vaultId: "vault_fake",
        vaultRevision: "0",
        total: 0,
        truncated: false,
        contentIncluded: false as const,
        memories: [],
      };
    },
    async ownerMemoryLibraryDetail(memoryId: string) {
      calls.push({ tool: "ownerMemoryLibraryDetail", args: memoryId });
      throw new Error("unreachable in CLI tests");
    },
    async ownerMemoryMap(): Promise<OwnerMemoryMapResult> {
      calls.push({ tool: "ownerMemoryMap" });
      return {
        kind: "owner_memory_map",
        schema: "memori-owner-memory-map/1",
        schemaVersion: 1,
        vaultId: "vault_fake",
        vaultRevision: "0",
        total: 0,
        counts: { byType: {}, byScope: {}, bySensitivity: {}, byStatus: {} },
        clusters: {},
      };
    },
    async ownerCreateMemory(request: OwnerMemoryCreateRequest) {
      calls.push({ tool: "ownerCreateMemory", args: request });
      throw new Error("unreachable in CLI tests");
    },
    async ownerMutateMemory(
      memoryId: string,
      mutation: OwnerMemoryMutationRequest,
    ) {
      calls.push({ tool: "ownerMutateMemory", args: { memoryId, mutation } });
      throw new Error("unreachable in CLI tests");
    },
    async ownerMemoryHistory(
      memoryId: string,
      request?: OwnerMemoryHistoryRequest,
    ) {
      calls.push({ tool: "ownerMemoryHistory", args: { memoryId, request } });
      throw new Error("unreachable in CLI tests");
    },
    async ownerMemoryMutationStatus(mutationId: string) {
      calls.push({ tool: "ownerMemoryMutationStatus", args: mutationId });
      throw new Error("unreachable in CLI tests");
    },
  };
  return { client, calls };
}

async function invoke(
  argv: string[],
  client: DaemonClient,
  env: NodeJS.ProcessEnv = {},
): Promise<{ result: CliResult; stdout: string; stderr: string }> {
  let stdout = "";
  let stderr = "";
  const result = await runCli(argv, {
    client,
    env,
    out: (value) => {
      stdout += value;
    },
    err: (value) => {
      stderr += value;
    },
  });
  return { result, stdout, stderr };
}

async function within<T>(
  promise: Promise<T>,
  milliseconds: number,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error("bounded operation timed out")),
      milliseconds,
    );
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

describe(
  "CLI strict routing and sanitized output",
  () => {
    it("answers help/version offline and routes every supported daemon command", async () => {
      const { client, calls } = makeFakeClient();
      const help = await invoke(["help"], client);
      const version = await invoke(["version"], client);
      assert.eq(help.result.code, 0);
      assert.eq(help.stdout, help.result.out);
      assert.ok(help.stdout.includes("assistant setup"));
      assert.eq(version.stdout, "memori 0.0.0");
      assert.eq(
        calls.length,
        0,
        "help and version do not construct network work",
      );

      const search = await invoke(
        [
          "search",
          "hello there",
          "--purpose",
          "review",
          "--project",
          "project_safe",
          "--budget",
          "100",
          "--max-items",
          "2",
        ],
        client,
      );
      assert.eq(search.result.action, "search");
      assert.eq(calls.at(-1)?.tool, "search");
      assert.eq(calls.at(-1)?.args, {
        query: "hello there",
        purpose: "review",
        projectId: "project_safe",
        tokenBudget: 100,
        maxItems: 2,
      });

      assert.eq(
        (
          await invoke(
            ["preview", "hello", "--purpose", "review", "--budget", "80"],
            client,
          )
        ).result.action,
        "preview",
      );
      assert.eq(calls.at(-1)?.tool, "contextPreview");
      assert.eq(
        (
          await invoke(
            [
              "propose",
              "remember this",
              "--title",
              "Reminder",
              "--type",
              "preference",
              "--sensitivity",
              "private",
              "--rationale",
              "User requested it",
              "--confidence",
              "0.9",
            ],
            client,
          )
        ).result.action,
        "propose",
      );
      assert.eq(calls.at(-1)?.tool, "proposeMemory");
      assert.eq(
        (await invoke(["read_handoff", "--handoff", "handoff_safe"], client))
          .result.action,
        "read_handoff",
      );
      assert.eq(calls.at(-1)?.tool, "readHandoff");
      assert.eq((await invoke(["status"], client)).result.action, "status");
      assert.eq(
        (await invoke(["diagnostics"], client)).result.action,
        "diagnostics",
      );
      assert.eq((await invoke(["verify"], client)).result.action, "verify");
      assert.eq((await invoke(["rebuild"], client)).result.action, "rebuild");
      assert.ok(calls.some((call) => call.tool === "ownerRebuild"));

      const hashes = {
        plan: "5".repeat(64),
        source: "1".repeat(64),
        destination: "2".repeat(64),
        output: "4".repeat(64),
      };
      const exportPreview = await invoke(
        ["portable", "export", "preview", "review copy.mem"],
        client,
      );
      assert.eq(exportPreview.result.action, "portable export preview");
      assert.eq(calls.at(-1), {
        tool: "ownerPreviewPortableExport",
        args: { filename: "review copy.mem" },
      });
      assert.ok(!exportPreview.stdout.includes("bundle"));
      assert.ok(!exportPreview.stdout.includes("locationHash"));

      const exportCommit = await invoke(
        [
          "portable",
          "export",
          "commit",
          "review copy.mem",
          "--plan-hash",
          hashes.plan,
          "--source-hash",
          hashes.source,
          "--destination-hash",
          hashes.destination,
          "--approve-secret-review",
        ],
        client,
      );
      assert.eq(exportCommit.result.action, "portable export commit");
      assert.eq(calls.at(-1), {
        tool: "ownerCommitPortableExport",
        args: {
          filename: "review copy.mem",
          planHash: hashes.plan,
          sourceHash: hashes.source,
          destinationHash: hashes.destination,
          secretReviewApproved: true,
        },
      });

      assert.eq(
        (
          await invoke(
            ["portable", "import", "preview", "incoming.mem"],
            client,
          )
        ).result.action,
        "portable import preview",
      );
      assert.eq(
        (
          await invoke(
            [
              "portable",
              "import",
              "commit",
              "incoming.mem",
              "--plan-hash",
              hashes.plan,
              "--source-hash",
              hashes.source,
              "--destination-hash",
              hashes.destination,
              "--approve-secret-review",
            ],
            client,
          )
        ).result.action,
        "portable import commit",
      );
      assert.eq(
        (await invoke(["portable", "recover"], client)).result.action,
        "portable recover",
      );
      assert.eq(
        (
          await invoke(
            ["portable", "status", "import", "--plan-hash", hashes.plan],
            client,
          )
        ).result.action,
        "portable status import",
      );
      assert.eq(
        (
          await invoke(
            [
              "portable",
              "status",
              "export",
              "review copy.mem",
              "--plan-hash",
              hashes.plan,
              "--output-hash",
              hashes.output,
            ],
            client,
          )
        ).result.action,
        "portable status export",
      );

      assert.eq(
        (await invoke(["backup", "create", "owner copy.mbak"], client)).result
          .action,
        "backup create",
      );
      assert.eq(calls.at(-1), {
        tool: "ownerCreateBackup",
        args: { filename: "owner copy.mbak" },
      });
      assert.eq(
        (await invoke(["backup", "status", "owner copy.mbak"], client)).result
          .action,
        "backup status",
      );
      assert.eq(calls.at(-1)?.tool, "ownerBackupStatus");
      assert.eq(
        (
          await invoke(
            ["restore", "preview", "owner copy.mbak", "restored vault"],
            client,
          )
        ).result.action,
        "restore preview",
      );
      assert.eq(calls.at(-1), {
        tool: "ownerPreviewIsolatedRestore",
        args: {
          filename: "owner copy.mbak",
          destinationName: "restored vault",
        },
      });
      assert.eq(
        (
          await invoke(
            [
              "restore",
              "commit",
              "owner copy.mbak",
              "restored vault",
              "--plan-hash",
              hashes.plan,
              "--backup-hash",
              hashes.source,
              "--destination-hash",
              hashes.destination,
              "--approve-plaintext-restore",
            ],
            client,
          )
        ).result.action,
        "restore commit",
      );
      assert.eq(calls.at(-1), {
        tool: "ownerCommitIsolatedRestore",
        args: {
          filename: "owner copy.mbak",
          destinationName: "restored vault",
          planHash: hashes.plan,
          backupHash: hashes.source,
          destinationHash: hashes.destination,
          plaintextReviewApproved: true,
        },
      });
      for (const operation of ["recover", "status"] as const) {
        assert.eq(
          (
            await invoke(
              [
                "restore",
                operation,
                "restored vault",
                "--plan-hash",
                hashes.plan,
                "--backup-hash",
                hashes.source,
              ],
              client,
            )
          ).result.action,
          `restore ${operation}`,
        );
      }
      assert.eq(calls.at(-2)?.tool, "ownerRecoverIsolatedRestore");
      assert.eq(calls.at(-1)?.tool, "ownerIsolatedRestoreStatus");
      assert.ok(
        help.stdout.includes("backup files and restores are plaintext"),
      );
      assert.ok(help.stdout.includes("never merges or overwrites"));
    });

    it("rejects forbidden, unknown, duplicate, missing, empty, and invalid input pre-dispatch", async () => {
      const { client, calls } = makeFakeClient();
      const invalid: string[][] = [
        ["search"],
        ["search", ""],
        ["search", "query", "extra"],
        ["search", "query", "--unknown", "x"],
        ["search", "query", "--purpose"],
        ["search", "query", "--purpose="],
        ["search", "query", "--purpose", "review", "--purpose=review"],
        ["search", "query", "--budget", "NaN"],
        ["search", "query", "--budget", "0"],
        ["search", "query", "--budget", "1.5"],
        ["search", "query", "--max-items", "1001"],
        ["search", "query", "--project", "../outside"],
        ["read_handoff"],
        ["read_handoff", "--handoff", ".."],
        ["read_handoff", "--handoff", "temp_escape"],
        ["propose", "text", "--type", "unknown"],
        ["propose", "text", "--confidence", "Infinity"],
        ["assistant", "setup", "owner", "--display-name", "Owner"],
        ["assistant", "setup", "asst_safe"],
        [
          "assistant",
          "setup",
          "asst_safe",
          "--display-name",
          "Safe",
          "--purposes",
          "review,review",
        ],
        ["assistant", "--role", "owner"],
        ["assistant", "config", "asst_safe", "--token-file", "relative/token"],
        ["portable"],
        ["portable", "export", "preview", "../outside.mem"],
        ["portable", "export", "preview", "C:outside.mem"],
        ["portable", "export", "preview", "CON.mem"],
        ["portable", "export", "preview", "valid.mem", "--directory", "/tmp"],
        ["portable", "export", "commit", "valid.mem"],
        [
          "portable",
          "export",
          "commit",
          "valid.mem",
          "--plan-hash",
          "x".repeat(64),
          "--source-hash",
          "1".repeat(64),
          "--destination-hash",
          "2".repeat(64),
          "--approve-secret-review",
        ],
        ["portable", "recover", "extra"],
        ["portable", "status", "import"],
        [
          "portable",
          "status",
          "export",
          "valid.mem",
          "--plan-hash",
          "1".repeat(64),
        ],
        ["backup"],
        ["backup", "create", "../outside.mbak"],
        ["backup", "create", "C:outside.mbak"],
        ["backup", "create", "CON.mbak"],
        ["backup", "create", "valid.mem"],
        ["backup", "status", "valid.mbak", "extra"],
        ["restore"],
        ["restore", "preview", "../outside.mbak", "restored"],
        ["restore", "preview", "valid.mbak", "../outside"],
        ["restore", "preview", "valid.mbak", "CON"],
        ["restore", "commit", "valid.mbak", "restored"],
        [
          "restore",
          "commit",
          "valid.mbak",
          "restored",
          "--plan-hash",
          "5".repeat(64),
          "--backup-hash",
          "1".repeat(64),
          "--destination-hash",
          "2".repeat(64),
        ],
        ["restore", "recover", "restored"],
        ["restore", "status", "restored", "--plan-hash", "5".repeat(64)],
        [
          "restore",
          "status",
          "restored",
          "--plan-hash",
          "5".repeat(64),
          "--backup-hash",
          "1".repeat(64),
          "--directory",
          "/tmp",
        ],
      ];
      const forbidden = [
        "--role",
        "--assistant-id",
        "--token",
        "--owner-token",
        "--authorization",
        "--credential",
        "--bearer",
        "--now",
        "--nowIso",
        "--current-time",
        "--policy-time",
        "--expires-now",
      ];
      for (const flag of forbidden)
        invalid.push(["search", "query", flag, "attacker-value"]);

      for (const argv of invalid) {
        const before = calls.length;
        const response = await invoke(argv, client);
        assert.eq(response.result.code, 2, "invalid input is a usage failure");
        assert.eq(response.result.out, "");
        assert.eq(
          calls.length,
          before,
          "validation completes before client dispatch",
        );
        assert.ok(!response.stderr.includes("attacker-value"));
        assert.ok(!response.stderr.includes("../outside"));
      }
    });

    it("keeps diagnostics and runtime failures truthful and sanitized", async () => {
      const { client } = makeFakeClient();
      const diagnostics = await invoke(["diagnostics"], client);
      const payload = JSON.parse(diagnostics.stdout);
      assert.eq(payload, {
        ok: true,
        daemonReachable: true,
        loopback: true,
        vaultAvailable: true,
        providerHealthy: true,
      });
      assert.ok(
        !diagnostics.stdout.includes(client.base),
        "diagnostics omit even the loopback endpoint",
      );

      client.health = async () => {
        throw new Error("SECRET_TOKEN /absolute/private/path remote payload");
      };
      const failed = await invoke(["diagnostics"], client);
      assert.eq(failed.result, {
        code: 1,
        action: "error",
        out: "",
        err: "command failed",
      });
      assert.eq(failed.stderr, "command failed");
    });

    it("describes daemon startup safely and rejects unknown commands without reflection", async () => {
      const { client, calls } = makeFakeClient();
      const described = await invoke(["daemon", "--init"], client);
      assert.eq(JSON.parse(described.stdout), {
        action: "daemon",
        init: true,
        executed: false,
        bind: "loopback-only",
      });
      assert.eq(calls.length, 0);

      const unknown = await invoke(["SECRET_UNKNOWN_COMMAND"], client);
      assert.eq(unknown.result.code, 2);
      assert.eq(unknown.result.err, "unknown command");
      assert.ok(!unknown.stderr.includes("SECRET_UNKNOWN_COMMAND"));
    });
  },
  ["integration", "security"],
);

describe(
  "CLI assistant setup and configuration",
  () => {
    it("strictly maps setup fields and emits matching generic and Qwen descriptors", async () => {
      const root = mkdtempSync(join(tmpdir(), "memori-cli-config-"));
      try {
        const tokenPath = join(root, "assistant-token");
        writeFileSync(tokenPath, TOKEN_TEXT, { mode: 0o600 });
        chmodSync(tokenPath, 0o600);
        const { client, calls } = makeFakeClient(tokenPath);
        const response = await invoke(
          [
            "assistant",
            "setup",
            "asst_qwen",
            "--display-name",
            "Qwen Code",
            "--sensitivity",
            "private",
            "--purposes",
            "review,coding",
            "--project",
            "project_safe",
            "--token-budget",
            "1200",
            "--max-items",
            "8",
            "--require-preview",
          ],
          client,
        );
        assert.eq(response.result.code, 0);
        assert.eq(response.result.action, "assistant setup");
        assert.eq(
          response.stdout,
          response.result.out,
          "CliResult.out exactly matches emitted JSON",
        );
        assert.eq(calls.length, 2, "setup creates then reads config");
        const createCall = calls[0]! as {
          tool: string;
          args: OwnerAssistantProfileCreateRequest;
        };
        assert.eq(createCall.tool, "ownerCreateAssistantProfile");
        assert.ok(
          createCall.args.mutationId.startsWith("mut_cli_"),
          "setup supplies an idempotency mutation id",
        );
        assert.eq(createCall.args.assistantId, "asst_qwen");
        assert.eq(createCall.args.displayName, "Qwen Code");
        assert.eq(createCall.args.sensitivityCeiling, "private");
        assert.eq(createCall.args.allowedPurposes, ["review", "coding"]);
        assert.eq(createCall.args.defaultProjectId, "project_safe");
        assert.eq(createCall.args.tokenBudget, 1200);
        assert.eq(createCall.args.maxItems, 8);
        assert.eq(createCall.args.requirePreview, true);
        assert.eq(createCall.args.enabled, true);
        assert.eq(createCall.args.allowedScopes, [{ kind: "global" }]);
        assert.eq(createCall.args.allowedMemoryTypes?.length, 12);
        const configCall = calls[1]! as { tool: string; args: unknown };
        assert.eq(configCall, {
          tool: "ownerAssistantConfig",
          args: { assistantId: "asst_qwen" },
        });
        const config = JSON.parse(response.stdout) as AssistantConfigOutput;
        assert.eq(config.assistantId, "asst_qwen");
        assert.eq(config.tokenFile, tokenPath);
        assert.eq(config.generic.command, process.execPath);
        assert.eq(config.generic.args[0], "--experimental-strip-types");
        assert.ok(config.generic.args[1]!.endsWith("/apps/mcp/src/index.ts"));
        assert.eq(Object.keys(config.generic.env), [
          "MEMORI_ASSISTANT_ID",
          "MEMORI_DAEMON_URL",
          "MEMORI_TOKEN_FILE",
        ]);
        assert.eq(
          config.qwen,
          { mcpServers: { memori: config.generic } },
          "Qwen Code uses its official top-level mcpServers stdio shape",
        );
        assert.ok(
          !response.stdout.includes(TOKEN_TEXT),
          "configuration contains the credential path, never its contents",
        );
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });

    it("sets up against a real daemon and launches the generated production MCP descriptor", async () => {
      const root = mkdtempSync(join(tmpdir(), "memori-cli-smoke-"));
      let daemon: Awaited<ReturnType<typeof createDaemonServer>> | undefined;
      let sdkClient: Client | undefined;
      try {
        const authority = new Authority({ root, createIfMissing: true });
        authority.open();
        writeTokenFile(root, "owner", generateToken());
        daemon = await createDaemonServer(authority, {
          host: "127.0.0.1",
          port: 0,
        });
        const owner = new LoopbackDaemonClient({
          baseUrl: daemon.url,
          tokenFile: join(root, "tokens", "owner"),
        });
        const setup = await invoke(
          [
            "assistant",
            "setup",
            "asst_process_smoke",
            "--display-name",
            "Process Smoke",
            "--sensitivity",
            "normal",
            "--purposes",
            "review",
          ],
          owner,
        );
        assert.eq(setup.result.code, 0);
        const setupConfig = JSON.parse(setup.stdout) as AssistantConfigOutput;
        const rawToken = readFileSync(setupConfig.tokenFile, "utf8");
        assert.ok(!setup.stdout.includes(rawToken));

        const statusBeforeConfig = await owner.ownerStatus();
        const configOnly = await invoke(
          [
            "assistant",
            "config",
            "asst_process_smoke",
            "--token-file",
            setupConfig.tokenFile,
            "--daemon-url",
            daemon.url,
          ],
          owner,
        );
        const statusAfterConfig = await owner.ownerStatus();
        assert.eq(
          statusAfterConfig.counts.policies,
          statusBeforeConfig.counts.policies,
          "assistant config is emission-only and performs no daemon mutation",
        );
        assert.eq(configOnly.result.code, 0);
        assert.eq(configOnly.stdout, configOnly.result.out);
        assert.ok(!configOnly.stdout.includes(rawToken));
        const generated = JSON.parse(
          configOnly.stdout,
        ) as AssistantConfigOutput;
        assert.eq(generated.qwen.mcpServers.memori, generated.generic);

        const transport = new StdioClientTransport({
          ...generated.generic,
          stderr: "pipe",
        });
        let childStderr = "";
        transport.stderr?.on("data", (chunk: Buffer | string) => {
          if (childStderr.length < 8_192) childStderr += String(chunk);
        });
        sdkClient = new Client({ name: "memori-cli-smoke", version: "1.0.0" });
        await within(sdkClient.connect(transport), 4_000);
        const tools = await sdkClient.listTools();
        assert.eq(
          tools.tools.map((tool) => tool.name),
          [
            "memori_search",
            "memori_context_preview",
            "memori_propose_memory",
            "memori_read_handoff",
          ],
        );
        assert.ok(!childStderr.includes(rawToken));
        assert.ok(!childStderr.includes(root));
        await within(sdkClient.close(), 2_500);
        sdkClient = undefined;
        assert.eq(
          transport.pid,
          null,
          "generated descriptor subprocess exits cleanly",
        );
      } finally {
        try {
          await sdkClient?.close();
        } finally {
          try {
            await daemon?.stop();
          } finally {
            rmSync(root, { recursive: true, force: true });
          }
        }
      }
    });
  },
  ["integration", "security"],
);

describe(
  "CLI packaged process entry",
  () => {
    it("declares the built bin and returns correct source help/version/error exit semantics", () => {
      const packageJson = JSON.parse(readFileSync(CLI_PACKAGE, "utf8"));
      assert.eq(packageJson.bin, { memori: "dist/index.js" });
      assert.ok(
        readFileSync(CLI_ENTRY, "utf8").startsWith(
          "#!/usr/bin/env -S node --experimental-strip-types",
        ),
      );
      const run = (args: string[]) =>
        spawnSync(
          process.execPath,
          ["--experimental-strip-types", CLI_ENTRY, ...args],
          {
            cwd: REPOSITORY_ROOT,
            encoding: "utf8",
            timeout: 5_000,
            env: { NODE_NO_WARNINGS: "1" },
          },
        );
      const packagedHelp = spawnSync(CLI_ENTRY, ["help"], {
        cwd: REPOSITORY_ROOT,
        encoding: "utf8",
        timeout: 5_000,
        env: {
          NODE_NO_WARNINGS: "1",
          PATH: process.env.PATH ?? "",
        },
      });
      const help = run(["help"]);
      const version = run(["version"]);
      const invalid = run(["search", "query", "--role", "owner"]);
      const unknown = run(["SECRET_PROCESS_COMMAND"]);
      assert.eq(help.status, 0);
      assert.eq(packagedHelp.status, 0);
      assert.ok(packagedHelp.stdout.includes("assistant setup"));
      assert.ok(help.stdout.includes("assistant config"));
      assert.eq(help.stderr, "");
      assert.eq(version.status, 0);
      assert.eq(version.stdout.trim(), "memori 0.0.0");
      assert.eq(invalid.status, 2);
      assert.ok(invalid.stderr.includes("options are forbidden"));
      assert.ok(!invalid.stderr.includes("owner"));
      assert.eq(unknown.status, 2);
      assert.ok(!unknown.stderr.includes("SECRET_PROCESS_COMMAND"));
    });
  },
  ["integration", "security"],
);

describe(
  "CLI unsafe token-file paths",
  () => {
    it("rejects symlink and insecure-mode descriptors without reading token content", async () => {
      const root = mkdtempSync(join(tmpdir(), "memori-cli-path-"));
      try {
        const target = join(root, "target");
        const link = join(root, "link");
        writeFileSync(target, TOKEN_TEXT, { mode: 0o600 });
        symlinkSync(target, link);
        const { client, calls } = makeFakeClient();
        const symlink = await invoke(
          ["assistant", "config", "asst_safe", "--token-file", link],
          client,
        );
        assert.eq(symlink.result.code, 2);
        if (process.platform !== "win32") {
          chmodSync(target, 0o644);
          const insecure = await invoke(
            ["assistant", "config", "asst_safe", "--token-file", target],
            client,
          );
          assert.eq(insecure.result.code, 2);
        }
        assert.eq(calls.length, 0);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  },
  ["security"],
);
