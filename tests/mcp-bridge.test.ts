import { describe, it, assert } from "@memori/testkit";
import { existsSync, mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createServer as createNetServer } from "node:net";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  Authority,
  createDaemonServer,
  generateToken,
  writeTokenFile,
  type DaemonServer,
} from "@memori/daemon";
import { LoopbackDaemonClient } from "@memori/api-client";
import { makeMemory, isoNow } from "./helpers.ts";

const REPOSITORY_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const MCP_ENTRY = join(REPOSITORY_ROOT, "apps", "mcp", "src", "index.ts");
const DAEMON_ENTRY = join(
  REPOSITORY_ROOT,
  "apps",
  "daemon",
  "src",
  "server.ts",
);
const ASSISTANT_ID = "asst_mcp_sdk";
const SECRET_MEMORY = "MCP_SECRET_MEMORY_4ddfc2b3";
const PROJECT_RESTRICTED_MEMORY =
  "MCP_PROJECT_RESTRICTED_MEMORY_9db2a701 official sdk loopback";
const LEGACY_RAW_TOKEN = "MCP_LEGACY_RAW_TOKEN_8c6f2d9a";
const HOSTILE_ARGUMENT = "MCP_HOSTILE_ARGUMENT_79f1c38e";
const WRONG_TARGET_HANDOFF = "MCP_WRONG_TARGET_HANDOFF_77a28db1";
const DRAFT_HANDOFF = "MCP_DRAFT_HANDOFF_a83a9d0e";
const EXPIRED_HANDOFF = "MCP_EXPIRED_HANDOFF_258cf063";
const DELETED_MEMORY = "MCP_DELETED_MEMORY_04f6d893 official sdk loopback";
const DELETED_HANDOFF = "MCP_DELETED_HANDOFF_93bd68e1";
const EXPECTED_TOOLS = [
  "memori_search",
  "memori_context_preview",
  "memori_propose_memory",
  "memori_read_handoff",
];

interface Fixture {
  root: string;
  authority: Authority;
  daemon: DaemonServer;
  client: Client;
  transport: StdioClientTransport;
  assistantToken: string;
  requestCount: () => number;
  stderr: () => string;
  protocolErrors: () => number;
  close: () => Promise<void>;
}

interface SeededVault {
  authority: Authority;
  assistantToken: string;
  assistantTokenFile: string;
  secretMemoryId: string;
}

interface ProcessFixture {
  root: string;
  client: Client;
  transport: StdioClientTransport;
  assistantToken: string;
  secretMemoryId: string;
  ownerClient: LoopbackDaemonClient;
  daemonUrl: string;
  daemonStderr: () => string;
  daemonStdout: () => string;
  mcpStderr: () => string;
  protocolErrors: () => number;
  daemonExit: () => { code: number | null; signal: NodeJS.Signals | null };
  close: () => Promise<void>;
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

async function rejectionMessage(promise: Promise<unknown>): Promise<string> {
  let result: unknown;
  try {
    result = await promise;
  } catch (error) {
    return error instanceof Error ? error.message : "non-error rejection";
  }
  if (
    result !== null &&
    typeof result === "object" &&
    "content" in result &&
    isToolError(result)
  )
    return firstText(result);
  throw new Error("expected request rejection");
}

function resultRecord(result: unknown): Record<string, unknown> {
  if (result === null || typeof result !== "object" || !("content" in result))
    throw new Error("tool result did not contain content");
  return result as Record<string, unknown>;
}

function firstText(result: unknown): string {
  const content = resultRecord(result).content;
  if (!Array.isArray(content))
    throw new Error("tool result content was not an array");
  const first = content[0] as Record<string, unknown> | undefined;
  if (first === undefined || first.type !== "text")
    throw new Error("tool result did not contain text");
  if (typeof first.text !== "string")
    throw new Error("tool text was not a string");
  return first.text;
}

function parsedText(result: unknown): Record<string, unknown> {
  return JSON.parse(firstText(result)) as Record<string, unknown>;
}

function withoutVolatileToolReceipt(payload: Record<string, unknown>): unknown {
  const stable = JSON.parse(JSON.stringify(payload)) as Record<string, unknown>;
  const rawReceipt = stable.receipt;
  if (
    rawReceipt === null ||
    typeof rawReceipt !== "object" ||
    Array.isArray(rawReceipt)
  )
    throw new Error("tool result did not contain a receipt object");
  const {
    id: _id,
    durationMs: _durationMs,
    ...stableReceipt
  } = rawReceipt as Record<string, unknown>;
  void _id;
  void _durationMs;
  const passport = stable.passport;
  if (
    passport !== null &&
    typeof passport === "object" &&
    !Array.isArray(passport)
  ) {
    const passportRecord = passport as Record<string, unknown>;
    if (typeof passportRecord.markdown === "string")
      passportRecord.markdown = passportRecord.markdown.replace(
        /^Generated: .*$/m,
        "Generated: <request-time>",
      );
    const structure = passportRecord.structure;
    if (
      structure !== null &&
      typeof structure === "object" &&
      !Array.isArray(structure)
    )
      (structure as Record<string, unknown>).generatedAt = "<request-time>";
  }
  return { ...stable, receipt: stableReceipt };
}

function isToolError(result: unknown): boolean {
  return resultRecord(result).isError === true;
}

async function seedVault(root: string): Promise<SeededVault> {
  const authority = new Authority({ root, createIfMissing: true });
  authority.open();
  writeTokenFile(root, "owner", generateToken());
  const policy = await authority.createPolicy({
    assistantId: ASSISTANT_ID,
    displayName: "Official SDK test assistant",
    sensitivityCeiling: "private",
    allowedScopes: [
      { kind: "global" },
      { kind: "project", id: "project_mcp_default" },
      { kind: "project", id: "project_mcp_sdk" },
    ],
    allowedPurposes: ["review", "drafting", "handoff"],
    defaultProjectId: "project_mcp_default",
    maxItems: 4,
    tokenBudget: 800,
  });
  const visible = makeMemory({
    vaultId: "vault_local",
    title: "Visible MCP record",
    canonicalText: "official sdk loopback evidence",
    sharing: {
      defaultDecision: "allow",
      allowedAssistantIds: [],
      deniedAssistantIds: [],
      allowedPurposes: [],
      deniedPurposes: [],
      allowedProjectIds: [],
    },
  });
  const secret = makeMemory({
    vaultId: "vault_local",
    title: "Denied MCP record",
    canonicalText: SECRET_MEMORY,
    sensitivity: "highly_sensitive",
    sharing: {
      defaultDecision: "allow",
      allowedAssistantIds: [],
      deniedAssistantIds: [],
      allowedPurposes: [],
      deniedPurposes: [],
      allowedProjectIds: [],
    },
  });
  const projectRestricted = makeMemory({
    vaultId: "vault_local",
    title: "Project-restricted MCP record",
    canonicalText: PROJECT_RESTRICTED_MEMORY,
    sharing: {
      defaultDecision: "allow",
      allowedAssistantIds: [],
      deniedAssistantIds: [],
      allowedPurposes: [],
      deniedPurposes: [],
      allowedProjectIds: ["project_other"],
    },
  });
  const deleted = makeMemory({
    vaultId: "vault_local",
    title: "Deleted MCP record",
    canonicalText: DELETED_MEMORY,
    sharing: {
      defaultDecision: "allow",
      allowedAssistantIds: [],
      deniedAssistantIds: [],
      allowedPurposes: [],
      deniedPurposes: [],
      allowedProjectIds: [],
    },
  });
  await authority.createDurableRecord(visible);
  await authority.createDurableRecord(secret);
  await authority.createDurableRecord(projectRestricted);
  await authority.createDurableRecord(deleted);
  await authority.createHandoff({
    schemaVersion: 1,
    id: "handoff_mcp_sdk",
    version: 1,
    projectId: "project_mcp_sdk",
    title: "Approved SDK handoff",
    sourceAssistantId: "asst_source",
    targetAssistantId: ASSISTANT_ID,
    goal: "Continue the official SDK verification",
    currentState: "Ready for delivery",
    completed: ["Started the daemon fixture"],
    decisions: [],
    openTasks: [],
    blockers: [],
    constraints: [],
    failedApproaches: [],
    relevantFiles: [],
    nextRecommendedAction: "Call the handoff tool",
    memoryIds: [visible.id],
    tokenBudget: 400,
    status: "approved",
    expiresAt: "2099-01-01T00:00:00.000Z",
    createdAt: isoNow(),
    updatedAt: isoNow(),
  });
  await authority.createHandoff({
    schemaVersion: 1,
    id: "handoff_mcp_wrong_target",
    version: 20,
    projectId: "project_mcp_sdk",
    title: `${WRONG_TARGET_HANDOFF} title`,
    targetAssistantId: "asst_mcp_other",
    goal: `${WRONG_TARGET_HANDOFF} goal`,
    currentState: WRONG_TARGET_HANDOFF,
    completed: [],
    decisions: [],
    openTasks: [],
    blockers: [],
    constraints: [],
    failedApproaches: [],
    relevantFiles: [],
    nextRecommendedAction: WRONG_TARGET_HANDOFF,
    memoryIds: [secret.id],
    tokenBudget: 400,
    status: "approved",
    expiresAt: "2099-01-01T00:00:00.000Z",
    createdAt: isoNow(),
    updatedAt: isoNow(),
  });
  await authority.createHandoff({
    schemaVersion: 1,
    id: "handoff_mcp_draft",
    version: 1,
    projectId: "project_mcp_sdk",
    title: `${DRAFT_HANDOFF} title`,
    targetAssistantId: ASSISTANT_ID,
    goal: `${DRAFT_HANDOFF} goal`,
    currentState: DRAFT_HANDOFF,
    completed: [],
    decisions: [],
    openTasks: [],
    blockers: [],
    constraints: [],
    failedApproaches: [],
    relevantFiles: [],
    nextRecommendedAction: DRAFT_HANDOFF,
    memoryIds: [secret.id],
    tokenBudget: 400,
    status: "draft",
    createdAt: isoNow(),
    updatedAt: isoNow(),
  });
  await authority.createHandoff({
    schemaVersion: 1,
    id: "handoff_mcp_expired",
    version: 1,
    projectId: "project_mcp_sdk",
    title: `${EXPIRED_HANDOFF} title`,
    targetAssistantId: ASSISTANT_ID,
    goal: `${EXPIRED_HANDOFF} goal`,
    currentState: EXPIRED_HANDOFF,
    completed: [],
    decisions: [],
    openTasks: [],
    blockers: [],
    constraints: [],
    failedApproaches: [],
    relevantFiles: [],
    nextRecommendedAction: EXPIRED_HANDOFF,
    memoryIds: [secret.id],
    tokenBudget: 400,
    status: "approved",
    expiresAt: "2020-01-01T00:00:00.000Z",
    createdAt: isoNow(),
    updatedAt: isoNow(),
  });
  await authority.createHandoff({
    schemaVersion: 1,
    id: "handoff_mcp_deleted_reference",
    version: 1,
    projectId: "project_mcp_sdk",
    title: `${DELETED_HANDOFF} title`,
    targetAssistantId: ASSISTANT_ID,
    goal: `${DELETED_HANDOFF} goal`,
    currentState: DELETED_HANDOFF,
    completed: [],
    decisions: [],
    openTasks: [],
    blockers: [],
    constraints: [],
    failedApproaches: [],
    relevantFiles: [],
    nextRecommendedAction: DELETED_HANDOFF,
    memoryIds: [deleted.id],
    tokenBudget: 400,
    status: "approved",
    expiresAt: "2099-01-01T00:00:00.000Z",
    createdAt: isoNow(),
    updatedAt: "2026-01-01T00:00:01.000Z",
  });
  const deletion = await authority.deleteMemory(
    deleted.id,
    "MCP deletion propagation fixture",
  );
  assert.ok(deletion.tombstoned);
  assert.ok(!deletion.cleanupPending);
  return {
    authority,
    assistantToken: policy.token,
    assistantTokenFile: policy.tokenPath,
    secretMemoryId: secret.id,
  };
}

async function startFixture(): Promise<Fixture> {
  const root = mkdtempSync(join(tmpdir(), "memori-mcp-sdk-"));
  let daemon: DaemonServer | undefined;
  let client: Client | undefined;
  let transport: StdioClientTransport | undefined;
  try {
    const seeded = await seedVault(root);
    const { authority } = seeded;

    daemon = await createDaemonServer(authority, {
      host: "127.0.0.1",
      port: 0,
    });
    let requests = 0;
    daemon.server.prependListener("request", () => {
      requests += 1;
    });

    let diagnosticText = "";
    let protocolErrorCount = 0;
    transport = new StdioClientTransport({
      command: process.execPath,
      args: ["--experimental-strip-types", MCP_ENTRY],
      cwd: REPOSITORY_ROOT,
      stderr: "pipe",
      maxBufferSize: 2 * 1024 * 1024,
      env: {
        MEMORI_ASSISTANT_ID: ASSISTANT_ID,
        MEMORI_DAEMON_URL: daemon.url,
        MEMORI_TOKEN_FILE: seeded.assistantTokenFile,
        // Legacy authority inputs are deliberately present and must be ignored.
        MEMORI_TOKEN: LEGACY_RAW_TOKEN,
        MEMORI_OWNER_TOKEN: LEGACY_RAW_TOKEN,
        MEMORI_OWNER_TOKEN_FILE: join(root, "does-not-exist"),
        NODE_NO_WARNINGS: "1",
      },
    });
    transport.stderr?.on("data", (chunk: Buffer | string) => {
      if (diagnosticText.length < 16_384)
        diagnosticText += String(chunk).slice(
          0,
          16_384 - diagnosticText.length,
        );
    });
    client = new Client({ name: "memori-official-sdk-test", version: "1.0.0" });
    client.onerror = () => {
      protocolErrorCount += 1;
    };
    await within(client.connect(transport), 3_000);

    let closed = false;
    return {
      root,
      authority,
      daemon,
      client,
      transport,
      assistantToken: seeded.assistantToken,
      requestCount: () => requests,
      stderr: () => diagnosticText,
      protocolErrors: () => protocolErrorCount,
      close: async () => {
        if (closed) return;
        closed = true;
        try {
          await within(client!.close(), 2_500);
        } finally {
          try {
            await within(daemon!.stop(), 2_500);
          } finally {
            rmSync(root, { recursive: true, force: true });
          }
        }
      },
    };
  } catch (error) {
    try {
      await client?.close();
    } finally {
      try {
        await daemon?.stop();
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
    throw error;
  }
}

async function delay(milliseconds: number): Promise<void> {
  await new Promise<void>((resolveDelay) =>
    setTimeout(resolveDelay, milliseconds),
  );
}

async function reserveLoopbackPort(): Promise<number> {
  const server = createNetServer();
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", resolveListen);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    server.close();
    throw new Error("loopback port allocation failed");
  }
  await new Promise<void>((resolveClose, rejectClose) =>
    server.close((error) =>
      error === undefined ? resolveClose() : rejectClose(error),
    ),
  );
  return address.port;
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, "exit").then(() => undefined);
  child.kill("SIGTERM");
  try {
    await within(exited, 2_500);
  } catch {
    child.kill("SIGKILL");
    await within(exited, 1_000);
  }
}

async function waitForDaemon(url: string, child: ChildProcess): Promise<void> {
  const deadline = Date.now() + 4_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null)
      throw new Error("daemon process exited before readiness");
    try {
      const response = await fetch(`${url}/health`, {
        redirect: "error",
        signal: AbortSignal.timeout(250),
      });
      if (response.status === 200) return;
    } catch {
      // The child may still be binding its loopback listener.
    }
    await delay(20);
  }
  throw new Error("daemon readiness timed out");
}

async function startProcessFixture(): Promise<ProcessFixture> {
  const root = mkdtempSync(join(tmpdir(), "memori-mcp-process-"));
  let daemonChild: ChildProcess | undefined;
  let client: Client | undefined;
  try {
    const seeded = await seedVault(root);
    const port = await reserveLoopbackPort();
    const daemonUrl = `http://127.0.0.1:${port}`;
    let daemonStdout = "";
    let daemonStderr = "";
    daemonChild = spawn(
      process.execPath,
      ["--experimental-strip-types", DAEMON_ENTRY],
      {
        cwd: REPOSITORY_ROOT,
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          MEMORI_VAULT_DIR: root,
          MEMORI_HOST: "127.0.0.1",
          MEMORI_PORT: String(port),
          MEMORI_DAEMON_CREATE: "0",
          MEMORI_INIT: "0",
          NODE_NO_WARNINGS: "1",
        },
      },
    );
    daemonChild.stdout?.on("data", (chunk: Buffer | string) => {
      if (daemonStdout.length < 16_384)
        daemonStdout += String(chunk).slice(0, 16_384 - daemonStdout.length);
    });
    daemonChild.stderr?.on("data", (chunk: Buffer | string) => {
      if (daemonStderr.length < 16_384)
        daemonStderr += String(chunk).slice(0, 16_384 - daemonStderr.length);
    });
    await waitForDaemon(daemonUrl, daemonChild);

    const ownerClient = new LoopbackDaemonClient({
      baseUrl: daemonUrl,
      tokenFile: join(root, "tokens", "owner"),
    });
    let mcpStderr = "";
    let protocolErrorCount = 0;
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ["--experimental-strip-types", MCP_ENTRY],
      cwd: REPOSITORY_ROOT,
      stderr: "pipe",
      maxBufferSize: 2 * 1024 * 1024,
      env: {
        MEMORI_ASSISTANT_ID: ASSISTANT_ID,
        MEMORI_DAEMON_URL: daemonUrl,
        MEMORI_TOKEN_FILE: seeded.assistantTokenFile,
        MEMORI_TOKEN: LEGACY_RAW_TOKEN,
        MEMORI_OWNER_TOKEN: LEGACY_RAW_TOKEN,
        NODE_NO_WARNINGS: "1",
      },
    });
    transport.stderr?.on("data", (chunk: Buffer | string) => {
      if (mcpStderr.length < 16_384)
        mcpStderr += String(chunk).slice(0, 16_384 - mcpStderr.length);
    });
    client = new Client({ name: "memori-process-e2e-test", version: "1.0.0" });
    client.onerror = () => {
      protocolErrorCount += 1;
    };
    await within(client.connect(transport), 4_000);

    let closed = false;
    return {
      root,
      client,
      transport,
      assistantToken: seeded.assistantToken,
      secretMemoryId: seeded.secretMemoryId,
      ownerClient,
      daemonUrl,
      daemonStderr: () => daemonStderr,
      daemonStdout: () => daemonStdout,
      mcpStderr: () => mcpStderr,
      protocolErrors: () => protocolErrorCount,
      daemonExit: () => ({
        code: daemonChild!.exitCode,
        signal: daemonChild!.signalCode,
      }),
      close: async () => {
        if (closed) return;
        closed = true;
        try {
          await within(client!.close(), 2_500);
        } finally {
          try {
            await stopChild(daemonChild!);
          } finally {
            rmSync(root, { recursive: true, force: true });
          }
        }
      },
    };
  } catch (error) {
    try {
      await client?.close();
    } finally {
      try {
        if (daemonChild !== undefined) await stopChild(daemonChild);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
    throw error;
  }
}

async function rejectedStartup(
  fixture: Fixture,
  assistantId: string,
  tokenFile: string,
): Promise<{ message: string; stderr: string }> {
  let stderr = "";
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["--experimental-strip-types", MCP_ENTRY],
    cwd: REPOSITORY_ROOT,
    stderr: "pipe",
    env: {
      MEMORI_ASSISTANT_ID: assistantId,
      MEMORI_DAEMON_URL: fixture.daemon.url,
      MEMORI_TOKEN_FILE: tokenFile,
      NODE_NO_WARNINGS: "1",
    },
  });
  transport.stderr?.on("data", (chunk: Buffer | string) => {
    if (stderr.length < 4_096)
      stderr += String(chunk).slice(0, 4_096 - stderr.length);
  });
  const client = new Client({
    name: "memori-rejected-startup-test",
    version: "1.0.0",
  });
  try {
    const message = await within(
      rejectionMessage(client.connect(transport)),
      3_000,
    );
    return { message, stderr };
  } finally {
    try {
      await client.close();
    } catch {
      // The subprocess has already failed closed; close is best effort.
    }
  }
}

describe(
  "MCP official SDK production transport",
  () => {
    it("initializes, lists the exact strict tools, and completes every supported call", async () => {
      const fixture = await startProcessFixture();
      try {
        assert.eq(
          fixture.client.getServerVersion(),
          {
            name: "memori-mcp",
            version: "0.0.0",
          },
          "official initialize negotiation exposes the server identity",
        );

        const listed = await fixture.client.listTools();
        assert.eq(
          listed.tools.map((tool) => tool.name),
          EXPECTED_TOOLS,
          "the production process exposes exactly four tools",
        );
        const schemas = new Map(
          listed.tools.map((tool) => [tool.name, tool.inputSchema]),
        );
        const schema = (name: string): Record<string, unknown> =>
          schemas.get(name) as Record<string, unknown>;
        const properties = (name: string): string[] =>
          Object.keys(schema(name).properties as Record<string, unknown>);
        assert.eq(properties("memori_search"), [
          "query",
          "purpose",
          "projectId",
          "maxItems",
          "tokenBudget",
        ]);
        assert.eq(schema("memori_search").required, ["query", "purpose"]);
        assert.eq(properties("memori_context_preview"), [
          "purpose",
          "query",
          "projectId",
          "tokenBudget",
          "includeActiveHandoff",
        ]);
        assert.eq(schema("memori_context_preview").required, ["purpose"]);
        assert.eq(properties("memori_propose_memory"), [
          "operation",
          "targetMemoryId",
          "canonicalText",
          "title",
          "type",
          "scope",
          "rationale",
          "confidence",
          "sourceExcerpt",
          "sessionId",
        ]);
        assert.eq(schema("memori_propose_memory").required, [
          "canonicalText",
          "rationale",
        ]);
        assert.eq(properties("memori_read_handoff"), ["handoffId"]);
        assert.eq(schema("memori_read_handoff").required, ["handoffId"]);
        for (const name of EXPECTED_TOOLS)
          assert.eq(
            schema(name).additionalProperties,
            false,
            `${name} rejects unknown fields`,
          );

        const search = await fixture.client.callTool({
          name: "memori_search",
          arguments: { query: "official sdk loopback", purpose: "review" },
        });
        const searchPayload = parsedText(search);
        assert.eq(searchPayload.kind, "search");
        assert.eq(
          searchPayload.effectiveAssistantId,
          ASSISTANT_ID,
          "the credential-backed daemon determines the identity",
        );
        assert.ok(
          !firstText(search).includes(SECRET_MEMORY),
          "denied memory is absent from MCP output",
        );
        assert.ok(
          !firstText(search).includes(PROJECT_RESTRICTED_MEMORY),
          "a record restricted to another project is absent from MCP output",
        );
        assert.ok(
          !firstText(search).includes(DELETED_MEMORY),
          "a tombstoned record is absent from the official MCP search path",
        );

        const preview = await fixture.client.callTool({
          name: "memori_context_preview",
          arguments: {
            purpose: "review",
            query: "official sdk",
            projectId: "project_mcp_sdk",
            includeActiveHandoff: true,
          },
        });
        const previewPayload = parsedText(preview);
        assert.eq(previewPayload.kind, "preview");
        const previewPassport = previewPayload.passport as Record<
          string,
          unknown
        >;
        const previewItems = previewPassport.items as Array<
          Record<string, unknown>
        >;
        assert.ok(
          previewItems.some(
            (item) => item.ref === "handoff:handoff_mcp_sdk@v1",
          ),
          "the official SDK forwards active-handoff preview selection",
        );
        assert.ok(
          !firstText(preview).includes(SECRET_MEMORY),
          "active preview never exposes referenced denied record content",
        );
        assert.ok(!firstText(preview).includes(PROJECT_RESTRICTED_MEMORY));
        assert.ok(!firstText(preview).includes(DELETED_MEMORY));
        assert.ok(!firstText(preview).includes(DELETED_HANDOFF));

        const budgetedPreview = await fixture.client.callTool({
          name: "memori_context_preview",
          arguments: {
            purpose: "review",
            projectId: "project_mcp_sdk",
            tokenBudget: 1,
            includeActiveHandoff: true,
          },
        });
        const budgetedPayload = parsedText(budgetedPreview);
        const budgetedPassport = budgetedPayload.passport as Record<
          string,
          unknown
        >;
        assert.ok(
          !(budgetedPassport.items as Array<Record<string, unknown>>).some(
            (item) => String(item.ref).startsWith("handoff:"),
          ),
        );
        assert.ok(
          (budgetedPassport.omittedMemoryIds as string[]).includes(
            "handoff:handoff_mcp_sdk",
          ),
        );

        const statusBefore = await fixture.ownerClient.ownerStatus();
        const proposal = await fixture.client.callTool({
          name: "memori_propose_memory",
          arguments: {
            canonicalText: "A pending proposal sent through the official SDK",
            rationale: "Verify propose-only behavior",
          },
        });
        assert.eq(parsedText(proposal).kind, "propose");
        const statusAfter = await fixture.ownerClient.ownerStatus();
        assert.eq(
          statusAfter.counts.records,
          statusBefore.counts.records,
          "the MCP proposal does not write approved memory",
        );
        assert.eq(
          statusAfter.counts.proposals,
          statusBefore.counts.proposals + 1,
          "the canonical owner API observes exactly one pending proposal",
        );

        const handoff = await fixture.client.callTool({
          name: "memori_read_handoff",
          arguments: { handoffId: "handoff_mcp_sdk" },
        });
        const handoffPayload = parsedText(handoff);
        assert.eq(handoffPayload.kind, "read_handoff");
        assert.eq(
          (handoffPayload.handoff as Record<string, unknown>).id,
          "handoff_mcp_sdk",
        );
        assert.eq(
          (handoffPayload.handoff as Record<string, unknown>).projectId,
          "project_mcp_sdk",
          "official MCP ID lookup reaches an allowed nondefault project",
        );
        assert.ok(!firstText(handoff).includes(SECRET_MEMORY));

        const unavailableHandoffs = await Promise.all([
          fixture.client.callTool({
            name: "memori_read_handoff",
            arguments: { handoffId: "handoff_mcp_wrong_target" },
          }),
          fixture.client.callTool({
            name: "memori_read_handoff",
            arguments: { handoffId: "handoff_mcp_draft" },
          }),
          fixture.client.callTool({
            name: "memori_read_handoff",
            arguments: { handoffId: "handoff_mcp_expired" },
          }),
          fixture.client.callTool({
            name: "memori_read_handoff",
            arguments: { handoffId: "handoff_mcp_deleted_reference" },
          }),
        ]);
        const unavailablePayloads = unavailableHandoffs.map(parsedText);
        const unavailableBaseline = withoutVolatileToolReceipt(
          unavailablePayloads[0]!,
        );
        for (const payload of unavailablePayloads) {
          assert.eq(
            withoutVolatileToolReceipt(payload),
            unavailableBaseline,
            "wrong-target, draft, and expired MCP reads are noninterfering",
          );
          assert.ok(
            !("handoff" in payload),
            "no unavailable capsule metadata is returned",
          );
        }
        const unavailableWire = JSON.stringify(unavailablePayloads);
        for (const forbidden of [
          "handoff_mcp_wrong_target",
          "handoff_mcp_draft",
          "handoff_mcp_expired",
          "handoff_mcp_deleted_reference",
          WRONG_TARGET_HANDOFF,
          DRAFT_HANDOFF,
          EXPIRED_HANDOFF,
          DELETED_HANDOFF,
          DELETED_MEMORY,
          SECRET_MEMORY,
          fixture.secretMemoryId,
        ])
          assert.ok(!unavailableWire.includes(forbidden));

        assert.eq(
          fixture.protocolErrors(),
          0,
          "the official client observes protocol-clean stdout",
        );
        assert.ok(
          fixture.mcpStderr().includes("[memori-mcp] ready"),
          "readiness is a fixed stderr diagnostic",
        );
        assert.ok(fixture.daemonStderr().includes("daemon ready"));
        assert.eq(
          fixture.daemonStdout(),
          "",
          "the daemon child emits no protocol or diagnostic stdout",
        );
        for (const secret of [
          SECRET_MEMORY,
          LEGACY_RAW_TOKEN,
          fixture.assistantToken,
          fixture.root,
          fixture.daemonUrl,
          WRONG_TARGET_HANDOFF,
          DRAFT_HANDOFF,
          EXPIRED_HANDOFF,
        ]) {
          assert.ok(
            !fixture.mcpStderr().includes(secret),
            "stderr does not expose content, credentials, paths, or URLs",
          );
          assert.ok(!fixture.daemonStderr().includes(secret));
        }
      } finally {
        await fixture.close();
      }
      assert.eq(
        fixture.transport.pid,
        null,
        "the production MCP subprocess exited after SDK shutdown",
      );
      assert.eq(
        fixture.daemonExit(),
        { code: 0, signal: null },
        "the production daemon subprocess handled SIGTERM and exited cleanly",
      );
      assert.ok(
        !existsSync(fixture.root),
        "the exact process fixture root was removed",
      );
    });

    it("rejects spoofed, unknown, unsupported, and oversized arguments before dispatch", async () => {
      const fixture = await startFixture();
      try {
        const attempts: Array<Record<string, unknown>> = [
          {
            query: "official sdk",
            purpose: "review",
            assistantId: "owner",
            token: HOSTILE_ARGUMENT,
          },
          {
            query: "official sdk",
            purpose: "review",
            unexpected: HOSTILE_ARGUMENT,
          },
          {
            query: HOSTILE_ARGUMENT.repeat(700),
            purpose: "review",
          },
        ];
        for (const args of attempts) {
          const before = fixture.requestCount();
          const message = await rejectionMessage(
            fixture.client.callTool({
              name: "memori_search",
              arguments: args,
            }),
          );
          assert.eq(
            fixture.requestCount(),
            before,
            "invalid arguments never reach the daemon",
          );
          assert.ok(message.length < 8_192, "validation errors remain bounded");
          assert.ok(
            !message.includes(HOSTILE_ARGUMENT),
            "validation errors do not reproduce hostile values",
          );
        }

        const proposalBefore = fixture.requestCount();
        const proposalMessage = await rejectionMessage(
          fixture.client.callTool({
            name: "memori_propose_memory",
            arguments: {
              canonicalText: "candidate",
              rationale: "test exact schema",
              sensitivity: "highly_sensitive",
            },
          }),
        );
        assert.eq(
          fixture.requestCount(),
          proposalBefore,
          "the non-contract proposal field is rejected before dispatch",
        );
        assert.ok(!proposalMessage.includes(SECRET_MEMORY));

        const handoffBefore = fixture.requestCount();
        const handoffMessage = await rejectionMessage(
          fixture.client.callTool({
            name: "memori_read_handoff",
            arguments: {
              handoffId: "../outside",
              projectId: "project_mcp_sdk",
            },
          }),
        );
        assert.eq(
          fixture.requestCount(),
          handoffBefore,
          "handoff traversal and extra selectors are rejected before dispatch",
        );
        assert.ok(!handoffMessage.includes(fixture.root));

        const previewSpoofBefore = fixture.requestCount();
        const previewSpoofMessage = await rejectionMessage(
          fixture.client.callTool({
            name: "memori_context_preview",
            arguments: {
              purpose: "review",
              includeActiveHandoff: true,
              nowIso: "2099-01-01T00:00:00.000Z",
            },
          }),
        );
        assert.eq(
          fixture.requestCount(),
          previewSpoofBefore,
          "preview time overrides are rejected before daemon dispatch",
        );
        assert.ok(!previewSpoofMessage.includes(SECRET_MEMORY));

        const previewBefore = fixture.requestCount();
        const activeHandoff = await fixture.client.callTool({
          name: "memori_context_preview",
          arguments: {
            purpose: "review",
            projectId: "project_mcp_sdk",
            includeActiveHandoff: true,
          },
        });
        assert.eq(parsedText(activeHandoff).kind, "preview");
        assert.ok(
          firstText(activeHandoff).includes("handoff:handoff_mcp_sdk@v1"),
        );
        assert.ok(!isToolError(activeHandoff));
        assert.eq(
          fixture.requestCount(),
          previewBefore + 2,
          "preview performs one identity proof and one forwarded daemon call",
        );

        for (const secret of [
          HOSTILE_ARGUMENT,
          SECRET_MEMORY,
          LEGACY_RAW_TOKEN,
          fixture.assistantToken,
          fixture.root,
        ])
          assert.ok(
            !fixture.stderr().includes(secret),
            "validation diagnostics remain fixed and sanitized",
          );
      } finally {
        await fixture.close();
      }
    });

    it("fails closed on mismatched identities, owner proof failure, and token rotation", async () => {
      const fixture = await startFixture();
      try {
        const proposalsBefore = fixture.authority.status().counts.proposals;
        const other = await fixture.authority.createPolicy({
          assistantId: "asst_mcp_other",
          displayName: "Mismatched SDK identity",
          sensitivityCeiling: "normal",
          allowedPurposes: ["review"],
        });
        const requestsBeforeMismatch = fixture.requestCount();
        const mismatchAttempt = await rejectedStartup(
          fixture,
          ASSISTANT_ID,
          other.tokenPath,
        );
        assert.eq(
          mismatchAttempt.stderr,
          "[memori-mcp] fatal: startup failed\n",
        );
        assert.eq(
          fixture.requestCount(),
          requestsBeforeMismatch + 1,
          "A-env/B-token startup performs only its read-only identity proof",
        );
        assert.eq(
          fixture.authority.status().counts.proposals,
          proposalsBefore,
          "an A-env/B-token mismatch dispatches no proposal operation",
        );

        const ownerTokenFile = join(fixture.root, "tokens", "owner");
        const ownerToken = readFileSync(ownerTokenFile, "utf8");
        const originalReadHandoff = fixture.authority.readHandoff.bind(
          fixture.authority,
        );
        fixture.authority.readHandoff = async (
          ..._args: Parameters<Authority["readHandoff"]>
        ) => {
          throw new Error("forced identity proof failure");
        };
        const requestsBeforeOwner = fixture.requestCount();
        let ownerAttempt: { message: string; stderr: string };
        try {
          ownerAttempt = await rejectedStartup(
            fixture,
            "asst_owner_credential_probe",
            ownerTokenFile,
          );
        } finally {
          fixture.authority.readHandoff = originalReadHandoff;
        }
        assert.ok(ownerAttempt.message.length < 4_096);
        assert.eq(
          ownerAttempt.stderr,
          "[memori-mcp] fatal: startup failed\n",
          "a failed owner identity proof emits one fixed diagnostic",
        );
        assert.eq(
          fixture.requestCount(),
          requestsBeforeOwner + 1,
          "forced owner proof failure dispatches no second operation",
        );
        assert.eq(
          fixture.authority.status().counts.proposals,
          proposalsBefore,
          "an owner credential cannot reach a proposal side effect after proof failure",
        );
        for (const secret of [
          ownerToken,
          fixture.assistantToken,
          fixture.root,
          fixture.daemon.url,
        ]) {
          assert.ok(!ownerAttempt.message.includes(secret));
          assert.ok(!ownerAttempt.stderr.includes(secret));
        }

        const requestsBeforeReserved = fixture.requestCount();
        const reservedAttempt = await rejectedStartup(
          fixture,
          "owner",
          join(fixture.root, "tokens", ASSISTANT_ID),
        );
        assert.eq(
          reservedAttempt.stderr,
          "[memori-mcp] fatal: startup failed\n",
        );
        assert.eq(
          fixture.requestCount(),
          requestsBeforeReserved,
          "reserved identities are rejected before credential or daemon use",
        );

        const proposalsBeforeRotation =
          fixture.authority.status().counts.proposals;
        await fixture.authority.createPolicy({
          assistantId: ASSISTANT_ID,
          displayName: "Rotated SDK identity",
          sensitivityCeiling: "private",
          allowedScopes: [
            { kind: "global" },
            { kind: "project", id: "project_mcp_sdk" },
          ],
          allowedPurposes: ["review", "drafting", "handoff"],
        });
        const requestsBeforeRotation = fixture.requestCount();
        const rotated = await fixture.client.callTool({
          name: "memori_propose_memory",
          arguments: {
            canonicalText: "must not dispatch with a rotated credential",
            rationale: "prove per-call identity revalidation",
          },
        });
        assert.ok(isToolError(rotated));
        assert.eq(
          firstText(rotated),
          JSON.stringify({ error: "identity_proof_failed" }),
        );
        assert.eq(
          fixture.requestCount(),
          requestsBeforeRotation + 1,
          "a rotated credential reaches only the identity-proof request",
        );
        assert.eq(
          fixture.authority.status().counts.proposals,
          proposalsBeforeRotation,
          "credential rotation fails closed before proposal dispatch",
        );
      } finally {
        await fixture.close();
      }
    });

    it("replaces oversized valid daemon output with only the fixed bounded error", async () => {
      const fixture = await startFixture();
      const oversizedMarker = "MCP_OVERSIZED_DAEMON_OUTPUT_5a17e4c2";
      const originalReadHandoff = fixture.authority.readHandoff.bind(
        fixture.authority,
      );
      try {
        fixture.authority.readHandoff = async (caller, request) => {
          if (request?.handoffId !== "handoff_mcp_oversized")
            return originalReadHandoff(caller, request ?? {});
          const valid = await originalReadHandoff(caller, {
            handoffId: "handoff_mcp_sdk",
          });
          return {
            ...valid,
            passport: {
              ...valid.passport,
              // `structure` is intentionally opaque in the canonical wire
              // contract, making this a valid oversized daemon response
              // without persisting an invalid oversized capsule.
              structure: {
                evidence: `${oversizedMarker}${"x".repeat(1_100_000)}`,
              },
            },
          };
        };
        const requestsBefore = fixture.requestCount();
        const result = await fixture.client.callTool({
          name: "memori_read_handoff",
          arguments: { handoffId: "handoff_mcp_oversized" },
        });
        assert.ok(isToolError(result));
        assert.eq(
          firstText(result),
          JSON.stringify({ error: "tool_output_too_large" }),
        );
        assert.eq(
          resultRecord(result).content,
          [
            {
              type: "text",
              text: JSON.stringify({ error: "tool_output_too_large" }),
            },
          ],
          "no partial daemon output accompanies the fixed error",
        );
        assert.eq(
          fixture.requestCount(),
          requestsBefore + 2,
          "the only daemon calls are identity proof and the requested read",
        );
        assert.ok(!firstText(result).includes(oversizedMarker));
        assert.ok(!fixture.stderr().includes(oversizedMarker));
      } finally {
        fixture.authority.readHandoff = originalReadHandoff;
        await fixture.close();
      }
    });

    it("propagates cancellation, sanitizes daemon failure, and shuts down cleanly", async () => {
      const fixture = await startFixture();
      const originalSearch = fixture.authority.search.bind(fixture.authority);
      const originalReadHandoff = fixture.authority.readHandoff.bind(
        fixture.authority,
      );
      let proofRelease: () => void = () => {};
      let started!: () => void;
      let release!: () => void;
      const didStart = new Promise<void>((resolveStarted) => {
        started = resolveStarted;
      });
      const mayComplete = new Promise<void>((resolveRelease) => {
        release = resolveRelease;
      });
      fixture.authority.search = async (
        ...args: Parameters<Authority["search"]>
      ) => {
        started();
        await mayComplete;
        return originalSearch(...args);
      };
      try {
        let proofStarted!: () => void;
        let proofFinished!: () => void;
        const didProofStart = new Promise<void>((resolveStarted) => {
          proofStarted = resolveStarted;
        });
        const mayFinishProof = new Promise<void>((resolveRelease) => {
          proofRelease = resolveRelease;
        });
        const didFinishProof = new Promise<void>((resolveFinished) => {
          proofFinished = resolveFinished;
        });
        fixture.authority.readHandoff = async (
          ...args: Parameters<Authority["readHandoff"]>
        ) => {
          proofStarted();
          await mayFinishProof;
          try {
            return await originalReadHandoff(...args);
          } finally {
            proofFinished();
          }
        };
        const proposalsBeforeAbort =
          fixture.authority.status().counts.proposals;
        const proofController = new AbortController();
        const blockedProposal = fixture.client.callTool(
          {
            name: "memori_propose_memory",
            arguments: {
              canonicalText: "must not dispatch after proof cancellation",
              rationale: "prove fail-closed identity cancellation",
            },
          },
          undefined,
          { signal: proofController.signal },
        );
        await within(didProofStart, 1_500);
        proofController.abort();
        const proofCancellation = await within(
          rejectionMessage(blockedProposal),
          1_000,
        );
        assert.ok(proofCancellation.length < 4_096);
        assert.eq(
          fixture.authority.status().counts.proposals,
          proposalsBeforeAbort,
          "an aborted identity proof dispatches no proposal operation",
        );
        proofRelease();
        await within(didFinishProof, 1_500);
        fixture.authority.readHandoff = originalReadHandoff;

        const controller = new AbortController();
        const call = fixture.client.callTool(
          {
            name: "memori_search",
            arguments: { query: "cancel this call", purpose: "review" },
          },
          undefined,
          { signal: controller.signal },
        );
        await within(didStart, 1_500);
        controller.abort();
        const cancellation = await within(rejectionMessage(call), 1_000);
        assert.ok(cancellation.length < 4_096, "cancellation is bounded");
        assert.ok(
          !cancellation.includes(fixture.assistantToken),
          "cancellation never includes the credential",
        );
        release();
        fixture.authority.search = originalSearch;

        await fixture.daemon.stop();
        const failed = await fixture.client.callTool({
          name: "memori_propose_memory",
          arguments: {
            canonicalText: HOSTILE_ARGUMENT,
            rationale: "the daemon is intentionally unavailable",
          },
        });
        assert.ok(isToolError(failed));
        assert.eq(
          firstText(failed),
          JSON.stringify({ error: "identity_proof_failed" }),
          "daemon/network failure during identity proof fails closed",
        );
        for (const secret of [
          HOSTILE_ARGUMENT,
          SECRET_MEMORY,
          LEGACY_RAW_TOKEN,
          fixture.assistantToken,
          fixture.root,
          fixture.daemon.url,
        ]) {
          assert.ok(!firstText(failed).includes(secret));
          assert.ok(!fixture.stderr().includes(secret));
        }

        const source = readFileSync(MCP_ENTRY, "utf8");
        assert.ok(!source.includes("console.log"));
        assert.ok(
          !source.includes("process.stdout.write"),
          "production never writes diagnostics to protocol stdout",
        );
        assert.eq(fixture.protocolErrors(), 0);
      } finally {
        proofRelease();
        release();
        fixture.authority.search = originalSearch;
        fixture.authority.readHandoff = originalReadHandoff;
        await fixture.close();
      }
      assert.eq(
        fixture.transport.pid,
        null,
        "closing the official client terminates the subprocess transport",
      );
    });
  },
  ["integration", "security"],
);
