import * as path from "node:path";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import { LoopbackDaemonClient, type DaemonClient } from "@memori/api-client";

export const SERVER_NAME = "memori-mcp";
export const SERVER_VERSION = "0.0.0";
export const TOOL_NAMES = [
  "memori_search",
  "memori_context_preview",
  "memori_propose_memory",
  "memori_read_handoff",
] as const;

const MAX_MCP_INPUT_BYTES = 256 * 1024;
const MAX_TOOL_OUTPUT_BYTES = 1024 * 1024;
const IDENTITY_PROOF_TIMEOUT_MS = 5_000;
const SAFE_RESOURCE_ID = /^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/;
const SAFE_ASSISTANT_ID = /^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/;
const RESERVED_RESOURCE_IDS = new Set([
  "con",
  "prn",
  "aux",
  "nul",
  "clock$",
  "com1",
  "com2",
  "com3",
  "com4",
  "com5",
  "com6",
  "com7",
  "com8",
  "com9",
  "lpt1",
  "lpt2",
  "lpt3",
  "lpt4",
  "lpt5",
  "lpt6",
  "lpt7",
  "lpt8",
  "lpt9",
]);
const RESERVED_ASSISTANT_IDS = new Set([
  ...RESERVED_RESOURCE_IDS,
  "owner",
  "root",
  "admin",
  "administrator",
  "system",
]);

function isSafeResourceId(value: string): boolean {
  if (value.length === 0 || value.length > 128 || !SAFE_RESOURCE_ID.test(value))
    return false;
  const lower = value.toLowerCase();
  if (RESERVED_RESOURCE_IDS.has(lower)) return false;
  return (
    !lower.startsWith("tmp") &&
    !lower.startsWith("temp") &&
    !lower.endsWith("tmp") &&
    !lower.endsWith("temp")
  );
}

function isSafeAssistantId(value: string): boolean {
  if (value.length === 0 || value.length > 64 || !SAFE_ASSISTANT_ID.test(value))
    return false;
  const lower = value.toLowerCase();
  if (RESERVED_ASSISTANT_IDS.has(lower)) return false;
  return (
    !lower.startsWith("tmp") &&
    !lower.startsWith("temp") &&
    !lower.endsWith("tmp") &&
    !lower.endsWith("temp")
  );
}

const memoryType = z.enum([
  "identity",
  "preference",
  "boundary",
  "project",
  "decision",
  "procedure",
  "commitment",
  "relationship",
  "correction",
  "temporary",
  "handoff",
  "reference",
]);
const scope = z
  .object({
    kind: z.enum([
      "global",
      "workspace",
      "project",
      "person",
      "organization",
      "topic",
    ]),
    id: z.string().max(256).optional(),
    label: z.string().max(256).optional(),
  })
  .strict();
const resourceId = z.string().refine(isSafeResourceId);

const searchInput = z
  .object({
    query: z.string().min(1).max(8000),
    purpose: z.string().min(1).max(256),
    projectId: z.string().max(256).optional(),
    maxItems: z.number().int().positive().max(1000).optional(),
    tokenBudget: z.number().int().positive().max(20_000).optional(),
  })
  .strict();

const contextPreviewInput = z
  .object({
    purpose: z.string().min(1).max(256),
    query: z.string().max(8000).optional(),
    projectId: z.string().max(256).optional(),
    tokenBudget: z.number().int().positive().max(20_000).optional(),
    includeActiveHandoff: z.boolean().optional(),
  })
  .strict();

const proposeMemoryInput = z
  .object({
    operation: z
      .enum(["create", "update", "supersede", "expire", "delete_request"])
      .optional(),
    targetMemoryId: resourceId.optional(),
    canonicalText: z.string().min(1).max(32_000),
    title: z.string().max(512).optional(),
    type: memoryType.optional(),
    scope: scope.optional(),
    rationale: z.string().min(1).max(4000),
    confidence: z.number().min(0).max(1).optional(),
    sourceExcerpt: z.string().max(8000).optional(),
    sessionId: z.string().max(256).optional(),
  })
  .strict();

const readHandoffInput = z
  .object({
    handoffId: resourceId,
  })
  .strict();

type Diagnostic = (message: string) => void;

function fixedError(code: string): {
  content: Array<{ type: "text"; text: string }>;
  isError: true;
} {
  return {
    content: [{ type: "text", text: JSON.stringify({ error: code }) }],
    isError: true,
  };
}

function boundedResult(payload: unknown): {
  content: Array<{ type: "text"; text: string }>;
  isError?: true;
} {
  let text: string;
  try {
    const serialized = JSON.stringify(payload);
    if (serialized === undefined) return fixedError("tool_output_invalid");
    text = serialized;
  } catch {
    return fixedError("tool_output_invalid");
  }
  if (Buffer.byteLength(text, "utf8") > MAX_TOOL_OUTPUT_BYTES)
    return fixedError("tool_output_too_large");
  return { content: [{ type: "text", text }] };
}

function authenticatedAssistant(payload: unknown): string | undefined {
  if (
    payload === null ||
    typeof payload !== "object" ||
    !("effectiveAssistantId" in payload)
  )
    return undefined;
  return typeof payload.effectiveAssistantId === "string"
    ? payload.effectiveAssistantId
    : undefined;
}

async function executeTool(
  client: DaemonClient,
  expectedAssistantId: string,
  signal: AbortSignal,
  diagnostic: Diagnostic,
  operation: () => Promise<unknown>,
): Promise<ReturnType<typeof boundedResult>> {
  if (signal.aborted) return fixedError("cancelled");
  let payload: unknown;
  try {
    await proveAssistantIdentity(client, expectedAssistantId, signal);
  } catch {
    diagnostic(
      signal.aborted ? "tool call cancelled" : "identity proof failed",
    );
    return fixedError(signal.aborted ? "cancelled" : "identity_proof_failed");
  }
  try {
    payload = await operation();
  } catch {
    diagnostic(signal.aborted ? "tool call cancelled" : "tool call failed");
    return fixedError(signal.aborted ? "cancelled" : "tool_call_failed");
  }
  if (authenticatedAssistant(payload) !== expectedAssistantId) {
    diagnostic("authenticated identity mismatch");
    return fixedError("authenticated_identity_mismatch");
  }
  return boundedResult(payload);
}

/**
 * Prove the daemon-owned identity with an authenticated read-only request.
 * A fresh nonexistent handoff avoids exposing content. The daemon records a
 * bounded access receipt for this proof; that audit side effect is intentional.
 */
async function proveAssistantIdentity(
  client: DaemonClient,
  expectedAssistantId: string,
  signal: AbortSignal,
): Promise<void> {
  const probeId = `mcp_probe_${randomBytes(24).toString("hex")}`;
  const proof: unknown = await client.readHandoff(
    { handoffId: probeId },
    { signal, timeoutMs: IDENTITY_PROOF_TIMEOUT_MS },
  );
  if (
    proof === null ||
    typeof proof !== "object" ||
    !("kind" in proof) ||
    proof.kind !== "read_handoff" ||
    authenticatedAssistant(proof) !== expectedAssistantId
  )
    throw new Error("identity proof failed");
}

/** Build the official SDK server. The expected ID is a consistency check only. */
export function createMemoriMcpServer(
  client: DaemonClient,
  expectedAssistantId: string,
  diagnostic: Diagnostic = () => {},
): McpServer {
  if (!isSafeAssistantId(expectedAssistantId))
    throw new Error("mcp configuration is invalid");
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });

  server.registerTool(
    TOOL_NAMES[0],
    {
      description:
        "Search policy-filtered memory for this authenticated assistant.",
      inputSchema: searchInput,
    },
    (args, extra) =>
      executeTool(client, expectedAssistantId, extra.signal, diagnostic, () =>
        client.search(args, { signal: extra.signal }),
      ),
  );

  server.registerTool(
    TOOL_NAMES[1],
    {
      description:
        "Preview policy-filtered context for this authenticated assistant.",
      inputSchema: contextPreviewInput,
    },
    (args, extra) =>
      executeTool(client, expectedAssistantId, extra.signal, diagnostic, () =>
        client.contextPreview(
          {
            purpose: args.purpose,
            ...(args.query !== undefined ? { query: args.query } : {}),
            ...(args.projectId !== undefined
              ? { projectId: args.projectId }
              : {}),
            ...(args.tokenBudget !== undefined
              ? { tokenBudget: args.tokenBudget }
              : {}),
            ...(args.includeActiveHandoff !== undefined
              ? { includeActiveHandoff: args.includeActiveHandoff }
              : {}),
          },
          { signal: extra.signal },
        ),
      ),
  );

  server.registerTool(
    TOOL_NAMES[2],
    {
      description:
        "Create a pending memory proposal; approved memory is never changed directly.",
      inputSchema: proposeMemoryInput,
    },
    (args, extra) =>
      executeTool(client, expectedAssistantId, extra.signal, diagnostic, () =>
        client.proposeMemory(args, { signal: extra.signal }),
      ),
  );

  server.registerTool(
    TOOL_NAMES[3],
    {
      description: "Read one approved, unexpired handoff by identifier.",
      inputSchema: readHandoffInput,
    },
    (args, extra) =>
      executeTool(client, expectedAssistantId, extra.signal, diagnostic, () =>
        client.readHandoff(
          { handoffId: args.handoffId },
          { signal: extra.signal },
        ),
      ),
  );

  server.server.onerror = () => diagnostic("protocol error");
  return server;
}

/** Build the credential-backed daemon client; raw-token environment input is ignored. */
export function clientFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): DaemonClient {
  return new LoopbackDaemonClient({
    baseUrl: env.MEMORI_DAEMON_URL ?? "http://127.0.0.1:8787",
    tokenFile: env.MEMORI_TOKEN_FILE ?? "",
  });
}

function assistantIdFromEnv(env: NodeJS.ProcessEnv): string {
  const value = env.MEMORI_ASSISTANT_ID;
  if (value === undefined || !isSafeAssistantId(value))
    throw new Error("mcp configuration is invalid");
  return value;
}

function assertRequiredEnvironment(env: NodeJS.ProcessEnv): void {
  if (
    env.MEMORI_DAEMON_URL === undefined ||
    env.MEMORI_DAEMON_URL === "" ||
    env.MEMORI_TOKEN_FILE === undefined ||
    env.MEMORI_TOKEN_FILE === ""
  )
    throw new Error("mcp configuration is invalid");
}

async function main(): Promise<void> {
  assertRequiredEnvironment(process.env);
  const expectedAssistantId = assistantIdFromEnv(process.env);
  const client = clientFromEnv(process.env);
  await proveAssistantIdentity(
    client,
    expectedAssistantId,
    new AbortController().signal,
  );
  const diagnostic: Diagnostic = (message) => {
    process.stderr.write(`[${SERVER_NAME}] ${message}\n`);
  };
  const server = createMemoriMcpServer(client, expectedAssistantId, diagnostic);
  const transport = new StdioServerTransport(process.stdin, process.stdout, {
    maxBufferSize: MAX_MCP_INPUT_BYTES,
  });
  let closePromise: Promise<void> | undefined;
  const removeListeners = (): void => {
    process.stdin.removeListener("end", shutdown);
    process.stdin.removeListener("close", shutdown);
    process.removeListener("SIGINT", shutdown);
    process.removeListener("SIGTERM", shutdown);
  };
  const shutdown = (): void => {
    if (closePromise !== undefined) return;
    closePromise = server
      .close()
      .catch(() => {
        process.exitCode = 1;
      })
      .finally(removeListeners);
  };
  process.stdin.once("end", shutdown);
  process.stdin.once("close", shutdown);
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  await server.connect(transport);
  diagnostic("ready");
}

function isMain(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return path.resolve(entry) === path.resolve(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  void main().catch(() => {
    process.stderr.write(`[${SERVER_NAME}] fatal: startup failed\n`);
    process.exitCode = 1;
  });
}
