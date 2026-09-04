// Real official-MCP connection test (P0-POLICY-UI-A).
//
// Spawns the production MCP server as a real child process, connects with the
// official MCP SDK client, performs initialize + tools/list, and verifies the
// exact four-tool assistant surface. Results are content-free classifications;
// raw stderr, commands, environment, and credential material are never
// returned. Timeout/abort always terminates the child.

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

import type { OwnerAssistantConnectionTestResult } from "@memori/schema";

import { mcpEntryArgs } from "./assistant-config.ts";

/**
 * The exact assistant MCP surface this daemon accepts. Must stay identical to
 * TOOL_NAMES in apps/mcp/src/index.ts; tests pin the two together so tool
 * expansion fails the build.
 */
export const EXPECTED_ASSISTANT_TOOL_NAMES = [
  "memori_search",
  "memori_context_preview",
  "memori_propose_memory",
  "memori_read_handoff",
] as const;

export const CONNECTION_TEST_MIN_TIMEOUT_MS = 1_000;
export const CONNECTION_TEST_MAX_TIMEOUT_MS = 30_000;
export const CONNECTION_TEST_DEFAULT_TIMEOUT_MS = 10_000;

const CHILD_EXIT_POLL_MS = 25;

export interface AssistantConnectionProbeInput {
  assistantId: string;
  tokenPath: string;
  daemonUrl: string;
  profilePresent: boolean;
  profileEnabled: boolean;
  profileUnexpired: boolean;
  credentialReadable: boolean;
  credentialAccepted: boolean;
  identityMatched: boolean;
  timeoutMs: number;
}

/** Bounded wait for one child process to exit; true once reaped. */
async function waitForExit(pid: number, deadlineAt: number): Promise<boolean> {
  for (;;) {
    let alive = true;
    try {
      process.kill(pid, 0);
    } catch {
      alive = false;
    }
    if (!alive) return true;
    if (Date.now() >= deadlineAt) return false;
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, CHILD_EXIT_POLL_MS);
      timer.unref?.();
    });
  }
}

/**
 * Run one real MCP connection probe. Precheck booleans are supplied by the
 * authority so classification never depends on child behavior alone.
 */
export async function probeAssistantConnection(
  input: AssistantConnectionProbeInput,
): Promise<OwnerAssistantConnectionTestResult> {
  const startedAt = Date.now();
  const checks: OwnerAssistantConnectionTestResult["checks"] = {
    daemonReachable: true,
    profilePresent: input.profilePresent,
    profileEnabled: input.profileEnabled,
    profileUnexpired: input.profileUnexpired,
    credentialReadable: input.credentialReadable,
    credentialAccepted: input.credentialAccepted,
    identityMatched: input.identityMatched,
    mcpStarted: false,
    initializeOk: false,
    toolSurfaceOk: false,
    cleanShutdown: false,
  };
  let observedToolCount: number | undefined;
  let classification:
    OwnerAssistantConnectionTestResult["classification"] | undefined =
    undefined;

  const finish = (
    value: OwnerAssistantConnectionTestResult["classification"],
  ): void => {
    if (classification === undefined) classification = value;
  };

  // Fail fast on prechecks without spawning a child.
  if (!input.profilePresent) finish("mcp_start_failed");
  else if (!input.profileEnabled) finish("disabled");
  else if (!input.profileUnexpired) finish("expired");
  else if (!input.credentialReadable || !input.credentialAccepted)
    finish("credential_invalid");
  else if (!input.identityMatched) finish("identity_mismatch");

  if (classification === undefined) {
    let transport: StdioClientTransport | undefined;
    let client: Client | undefined;
    let timedOut = false;
    const timer = setTimeout(
      () => {
        timedOut = true;
        finish("timeout");
        void transport?.close().catch(() => {});
      },
      Math.max(1, input.timeoutMs),
    );
    timer.unref?.();
    try {
      transport = new StdioClientTransport({
        command: process.execPath,
        args: mcpEntryArgs(),
        env: {
          MEMORI_ASSISTANT_ID: input.assistantId,
          MEMORI_DAEMON_URL: input.daemonUrl,
          MEMORI_TOKEN_FILE: input.tokenPath,
        },
        stderr: "pipe",
      });
      (transport.stderr as { resume?: () => void } | null)?.resume?.();
      client = new Client({
        name: "memori-owner-connection-test",
        version: "0.0.0",
      });
      // connect() spawns the child and performs the initialize handshake; a
      // manual transport.start() beforehand would double-start it.
      try {
        await client.connect(transport);
        checks.mcpStarted = true;
        checks.initializeOk = true;
      } catch {
        if (transport.pid !== null && transport.pid !== undefined) {
          // The child spawned but never completed the MCP handshake.
          checks.mcpStarted = true;
          finish(timedOut ? "timeout" : "protocol_failed");
        } else {
          finish(timedOut ? "timeout" : "mcp_start_failed");
        }
      }
      if (classification === undefined && client !== undefined) {
        try {
          const listed = await client.listTools();
          const names = (listed.tools ?? []).map((tool) => tool.name).sort();
          observedToolCount = names.length;
          checks.toolSurfaceOk =
            names.length === EXPECTED_ASSISTANT_TOOL_NAMES.length &&
            EXPECTED_ASSISTANT_TOOL_NAMES.every((expected) =>
              names.includes(expected),
            );
          if (!checks.toolSurfaceOk) finish("protocol_failed");
        } catch {
          finish("protocol_failed");
        }
      }
    } catch {
      finish("protocol_failed");
    } finally {
      clearTimeout(timer);
      if (client !== undefined) {
        try {
          await client.close();
        } catch {
          /* classified by other evidence */
        }
      } else if (transport !== undefined) {
        try {
          await transport.close();
        } catch {
          /* classified by other evidence */
        }
      }
      const pid = transport?.pid;
      if (pid === null || pid === undefined) {
        // The child never started, so no process can remain.
        checks.cleanShutdown = true;
      } else {
        checks.cleanShutdown = await waitForExit(pid, Date.now() + 2_000);
      }
    }
    if (classification === undefined) finish("success");
  }

  return {
    kind: "owner_assistant_connection_test",
    schema: "memori-owner-assistant-connection-test/1",
    assistantId: input.assistantId,
    classification: classification ?? "protocol_failed",
    checks,
    ...(observedToolCount === undefined ? {} : { observedToolCount }),
    durationMs: Math.max(0, Math.min(Date.now() - startedAt, 3_600_000)),
  };
}
