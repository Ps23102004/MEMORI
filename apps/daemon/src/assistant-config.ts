// Owner assistant configuration generation (P0-POLICY-UI-A).
//
// Mirrors the accepted CLI descriptor semantics (apps/cli buildAssistantConfig):
// one stdio MCP descriptor plus the Qwen `mcpServers` wrapper. The generated
// configuration references the managed credential file by path only and never
// embeds credential material. Configuration availability is not connection
// success; the connection test owns that classification.

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import type { AssistantStdioDescriptor } from "@memori/schema";

import { AuthorityError } from "./authority.ts";

const SAFE_ASSISTANT_ID = /^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/;
const RESERVED_ASSISTANT_IDS = new Set([
  "con",
  "prn",
  "aux",
  "nul",
  "clock$",
  "owner",
  "root",
  "admin",
  "administrator",
  "system",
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

function isLoopbackUrlHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "[::1]" ||
    host === "localhost" ||
    host.endsWith(".localhost")
  );
}

/** Accept only exact explicit-port loopback HTTP(S) URLs; return the origin. */
export function normalizeLoopbackDaemonUrl(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new AuthorityError("invalid_request", "configuration is unavailable");
  }
  if (
    (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
    !isLoopbackUrlHost(parsed.hostname) ||
    parsed.port === "" ||
    !/^[1-9][0-9]*$/.test(parsed.port) ||
    Number(parsed.port) > 65535 ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.search !== "" ||
    parsed.hash !== ""
  )
    throw new AuthorityError("invalid_request", "configuration is unavailable");
  return parsed.origin;
}

function assertDescriptorAssistantId(value: string): string {
  if (
    value.length === 0 ||
    value.length > 64 ||
    !SAFE_ASSISTANT_ID.test(value) ||
    RESERVED_ASSISTANT_IDS.has(value.toLowerCase())
  )
    throw new AuthorityError("invalid_request", "configuration is unavailable");
  return value;
}

function validatedRegularAbsolutePath(value: string): string {
  if (
    value.length === 0 ||
    value.length > 4096 ||
    !path.isAbsolute(value) ||
    path.normalize(value) !== value ||
    /[\x00-\x1f\x7f]/.test(value)
  )
    throw new AuthorityError("invalid_request", "configuration is unavailable");
  let stats: fs.Stats;
  try {
    stats = fs.lstatSync(value);
  } catch {
    throw new AuthorityError("invalid_request", "configuration is unavailable");
  }
  if (stats.isSymbolicLink() || !stats.isFile())
    throw new AuthorityError("invalid_request", "configuration is unavailable");
  return value;
}

function validatedTokenPath(value: string): string {
  const tokenPath = validatedRegularAbsolutePath(value);
  let stats: fs.Stats;
  try {
    stats = fs.lstatSync(tokenPath);
  } catch {
    throw new AuthorityError("invalid_request", "configuration is unavailable");
  }
  if (stats.size === 0 || stats.size > 8 * 1024)
    throw new AuthorityError("invalid_request", "configuration is unavailable");
  if (process.platform !== "win32") {
    const mode = stats.mode & 0o777;
    if ((mode & 0o077) !== 0 || (mode & 0o400) === 0)
      throw new AuthorityError(
        "invalid_request",
        "configuration is unavailable",
      );
  }
  return tokenPath;
}

/** Resolve the MCP entry relative to this daemon module (source or built). */
export function mcpEntryArgs(): string[] {
  const built = path.extname(fileURLToPath(import.meta.url)) === ".js";
  const here = fileURLToPath(import.meta.url);
  const entry = validatedRegularAbsolutePath(
    path.normalize(
      built
        ? path.join(path.dirname(here), "../../mcp/dist/index.js")
        : path.join(path.dirname(here), "../../mcp/src/index.ts"),
    ),
  );
  return built ? [entry] : ["--experimental-strip-types", entry];
}

export interface AssistantConfigInput {
  assistantId: string;
  tokenPath: string;
  daemonUrl: string;
}

export interface AssistantConfigOutput {
  kind: "owner_assistant_config";
  schema: "memori-owner-assistant-config/1";
  assistantId: string;
  tokenFile: string;
  generic: AssistantStdioDescriptor;
  qwen: { mcpServers: { memori: AssistantStdioDescriptor } };
}

/** Build the exact accepted generic + Qwen descriptors for one assistant. */
export function buildAssistantConfig(
  input: AssistantConfigInput,
): AssistantConfigOutput {
  const assistantId = assertDescriptorAssistantId(input.assistantId);
  const tokenPath = validatedTokenPath(input.tokenPath);
  const daemonUrl = normalizeLoopbackDaemonUrl(input.daemonUrl);
  const command = validatedRegularAbsolutePath(process.execPath);
  const descriptor: AssistantStdioDescriptor = {
    command,
    args: mcpEntryArgs(),
    env: {
      MEMORI_ASSISTANT_ID: assistantId,
      MEMORI_DAEMON_URL: daemonUrl,
      MEMORI_TOKEN_FILE: tokenPath,
    },
  };
  return {
    kind: "owner_assistant_config",
    schema: "memori-owner-assistant-config/1",
    assistantId,
    tokenFile: tokenPath,
    generic: descriptor,
    qwen: {
      mcpServers: {
        memori: {
          command: descriptor.command,
          args: [...descriptor.args],
          env: { ...descriptor.env },
        },
      },
    },
  };
}
