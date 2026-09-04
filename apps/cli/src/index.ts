#!/usr/bin/env -S node --experimental-strip-types

import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
  LoopbackDaemonClient,
  MemoriClientError,
  assertLoopbackBaseUrl,
  type BackupFileRequest,
  type ContextPreviewRequest,
  type DaemonClient,
  type OwnerAssistantProfileCreateRequest,
  type HandoffRequest,
  type IsolatedRestoreCommitRequest,
  type IsolatedRestoreOutcomeRequest,
  type PortableCommitRequest,
  type PortableStatusRequest,
  type ProposeRequest,
  type SearchRequest,
} from "@memori/api-client";
import type { MemoryType } from "@memori/schema";

export interface CliResult {
  code: number;
  action: string;
  out: string;
  err?: string;
}

export interface RunCliDeps {
  client?: DaemonClient;
  out?: (s: string) => void;
  err?: (s: string) => void;
  env?: NodeJS.ProcessEnv;
  /** When true, the daemon command binds its loopback server. */
  execute?: boolean;
}

export interface StdioMcpDescriptor {
  command: string;
  args: string[];
  env: {
    MEMORI_ASSISTANT_ID: string;
    MEMORI_DAEMON_URL: string;
    MEMORI_TOKEN_FILE: string;
  };
}

/**
 * Canonical assistant launch configuration shared by `assistant setup`
 * (daemon-generated) and `assistant config` (locally generated).
 */
export interface AssistantConfigOutput {
  kind: "assistant_config";
  schema: "memori.assistant_config.v1";
  assistantId: string;
  tokenFile: string;
  generic: StdioMcpDescriptor;
  qwen: { mcpServers: { memori: StdioMcpDescriptor } };
}

const VERSION = "memori 0.0.0";
const MEMORY_TYPES: ReadonlySet<MemoryType> = new Set([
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
const SENSITIVITIES = new Set([
  "normal",
  "personal",
  "private",
  "highly_sensitive",
]);
const SAFE_ID = /^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/;
const RESERVED_IDS = new Set([
  "owner",
  "root",
  "admin",
  "administrator",
  "system",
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
const TIME_FLAGS = new Set([
  "now",
  "now-iso",
  "current-time",
  "policy-time",
  "expires-now",
  "time",
]);

export const USAGE = [
  "memori — local memory firewall CLI (loopback, propose-only writes)",
  "",
  "commands:",
  "  search <query> [--purpose P] [--project ID] [--budget N] [--max-items N]",
  "  preview <query> [--purpose P] [--project ID] [--budget N]",
  "  propose <text> [--title T] [--type T] [--sensitivity S] [--rationale R]",
  "  read_handoff [--project ID] [--handoff ID]",
  "  status             owner vault status",
  "  diagnostics        sanitized daemon/client readiness",
  "  verify             owner security-floor verification",
  "  rebuild            owner index rebuild",
  "  assistant setup <ID> --display-name NAME [policy options]",
  "  assistant config <ID> --token-file ABSOLUTE_PATH [--daemon-url LOOPBACK_URL]",
  "  portable export preview FILE.mem",
  "  portable export commit FILE.mem --plan-hash HASH --source-hash HASH --destination-hash HASH --approve-secret-review",
  "  portable import preview FILE.mem",
  "  portable import commit FILE.mem --plan-hash HASH --source-hash HASH --destination-hash HASH --approve-secret-review",
  "  portable recover",
  "  portable status import --plan-hash HASH",
  "  portable status export FILE.mem --plan-hash HASH --output-hash HASH",
  "  backup create FILE.mbak",
  "  backup status FILE.mbak",
  "  restore preview FILE.mbak DESTINATION",
  "  restore commit FILE.mbak DESTINATION --plan-hash HASH --backup-hash HASH --destination-hash HASH --approve-plaintext-restore",
  "  restore recover DESTINATION --plan-hash HASH --backup-hash HASH",
  "  restore status DESTINATION --plan-hash HASH --backup-hash HASH",
  "  daemon [--init]    describe daemon start; process entry executes when requested",
  "  help | version",
  "",
  "identity and authority time are credential/daemon controlled, never CLI flags.",
  "portable previews omit memory content and perform no secret scanning.",
  "portable commit approval attests an independent out-of-band plaintext/secret review.",
  "backup files and restores are plaintext; MEMORI performs no secret scan and makes no encryption claim.",
  "isolated restore creates only an absent destination and never merges or overwrites.",
].join("\n");

class CliUsageError extends Error {}

type FlagSpec = Record<string, "value" | "boolean">;

function isForbiddenFlag(name: string): boolean {
  const normalized = name.toLowerCase().replaceAll("_", "-");
  const compact = normalized.replaceAll("-", "");
  return (
    TIME_FLAGS.has(normalized) ||
    ["nowiso", "currenttime", "policytime", "expiresnow"].includes(compact) ||
    normalized === "role" ||
    normalized === "assistant-id" ||
    normalized === "identity" ||
    normalized === "bearer" ||
    normalized === "auth" ||
    normalized.startsWith("owner") ||
    normalized.includes("token") ||
    normalized.includes("credential") ||
    normalized.includes("authorization")
  );
}

function parseArgs(
  args: string[],
  allowed: FlagSpec,
  minimumPositionals: number,
  maximumPositionals: number,
): { positionals: string[]; flags: Record<string, string | true> } {
  const positionals: string[] = [];
  const flags: Record<string, string | true> = {};
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]!;
    if (!arg.startsWith("--")) {
      if (arg.startsWith("-") || arg.length === 0)
        throw new CliUsageError("invalid command arguments");
      positionals.push(arg);
      continue;
    }
    const equals = arg.indexOf("=");
    const name = arg.slice(2, equals < 0 ? undefined : equals);
    if (name.length === 0) throw new CliUsageError("invalid command arguments");
    const kind = allowed[name];
    if (kind === undefined) {
      if (isForbiddenFlag(name))
        throw new CliUsageError(
          "identity, credential, and time options are forbidden",
        );
      throw new CliUsageError("unknown option");
    }
    if (Object.hasOwn(flags, name)) throw new CliUsageError("duplicate option");
    if (kind === "boolean") {
      if (equals >= 0) throw new CliUsageError("boolean option takes no value");
      flags[name] = true;
      continue;
    }
    const value = equals >= 0 ? arg.slice(equals + 1) : args[++index];
    if (value === undefined || value === "" || value.startsWith("--"))
      throw new CliUsageError("option value is required");
    flags[name] = value;
  }
  if (
    positionals.length < minimumPositionals ||
    positionals.length > maximumPositionals
  )
    throw new CliUsageError("invalid positional arguments");
  return { positionals, flags };
}

function valueFlag(
  flags: Record<string, string | true>,
  name: string,
): string | undefined {
  const value = flags[name];
  return typeof value === "string" ? value : undefined;
}

function boundedText(value: string, maximum: number, field: string): string {
  if (
    value.length === 0 ||
    value.length > maximum ||
    value.trim() !== value ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)
  )
    throw new CliUsageError(`${field} is invalid`);
  return value;
}

function safeId(value: string, maximum: number, field: string): string {
  if (value.length === 0 || value.length > maximum || !SAFE_ID.test(value))
    throw new CliUsageError(`${field} is invalid`);
  const lower = value.toLowerCase();
  if (
    RESERVED_IDS.has(lower) ||
    lower.startsWith("tmp") ||
    lower.startsWith("temp") ||
    lower.endsWith("tmp") ||
    lower.endsWith("temp")
  )
    throw new CliUsageError(`${field} is invalid`);
  return value;
}

function positiveInteger(
  value: string,
  maximum: number,
  field: string,
): number {
  if (!/^[1-9][0-9]*$/.test(value))
    throw new CliUsageError(`${field} is invalid`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed > maximum)
    throw new CliUsageError(`${field} is invalid`);
  return parsed;
}

function confidence(value: string): number {
  if (!/^(?:0(?:\.[0-9]+)?|1(?:\.0+)?)$/.test(value))
    throw new CliUsageError("confidence is invalid");
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1)
    throw new CliUsageError("confidence is invalid");
  return parsed;
}

function digest(value: string, field: string): string {
  if (!/^[0-9a-f]{64}$/.test(value))
    throw new CliUsageError(`${field} is invalid`);
  return value;
}

function portableFilename(value: string): string {
  if (
    value.length === 0 ||
    Buffer.byteLength(value, "utf8") > 255 ||
    !value.endsWith(".mem") ||
    value === ".mem" ||
    value.includes("/") ||
    value.includes("\\") ||
    /[\x00-\x1f\x7f:<>"|?*]/.test(value) ||
    /[. ]\.mem$/.test(value) ||
    /[\ud800-\udfff]/u.test(value)
  )
    throw new CliUsageError("portable filename is invalid");
  const stem = value.slice(0, -4);
  const deviceStem = stem.split(".")[0]?.toLowerCase() ?? "";
  if (
    stem === "." ||
    stem === ".." ||
    ["con", "prn", "aux", "nul", "clock$"].includes(deviceStem) ||
    /^(?:com|lpt)[1-9]$/.test(deviceStem)
  )
    throw new CliUsageError("portable filename is invalid");
  return value;
}

function safeFilesystemLeaf(
  value: string,
  suffix: string | undefined,
  field: string,
): string {
  if (
    value.length === 0 ||
    Buffer.byteLength(value, "utf8") > 255 ||
    (suffix !== undefined && (!value.endsWith(suffix) || value === suffix)) ||
    value.includes("/") ||
    value.includes("\\") ||
    /[\x00-\x1f\x7f:<>"|?*]/.test(value) ||
    /[\ud800-\udfff]/u.test(value) ||
    /[. ]$/.test(value)
  )
    throw new CliUsageError(`${field} is invalid`);
  const stem = suffix === undefined ? value : value.slice(0, -suffix.length);
  const deviceStem = stem.split(".")[0]?.toLowerCase() ?? "";
  if (
    stem.length === 0 ||
    stem === "." ||
    stem === ".." ||
    ["con", "prn", "aux", "nul", "clock$"].includes(deviceStem) ||
    /^(?:com|lpt)[1-9]$/.test(deviceStem)
  )
    throw new CliUsageError(`${field} is invalid`);
  return value;
}

function backupFilename(value: string): string {
  return safeFilesystemLeaf(value, ".mbak", "backup filename");
}

function restoreDestinationName(value: string): string {
  return safeFilesystemLeaf(value, undefined, "restore destination");
}

function commaList(
  value: string,
  maximumItems: number,
  field: string,
): string[] {
  const items = value.split(",").map((item) => boundedText(item, 256, field));
  if (
    items.length === 0 ||
    items.length > maximumItems ||
    new Set(items).size !== items.length
  )
    throw new CliUsageError(`${field} is invalid`);
  return items;
}

function normalizeDaemonUrl(value: string): string {
  try {
    assertLoopbackBaseUrl(value);
    return new URL(value).origin;
  } catch {
    throw new CliUsageError("daemon URL is invalid");
  }
}

function validatedRegularAbsolutePath(value: string, field: string): string {
  if (
    value.length === 0 ||
    value.length > 4096 ||
    !path.isAbsolute(value) ||
    path.normalize(value) !== value ||
    /[\x00-\x1f\x7f]/.test(value)
  )
    throw new CliUsageError(`${field} is invalid`);
  let stats: fs.Stats;
  try {
    stats = fs.lstatSync(value);
  } catch {
    throw new CliUsageError(`${field} is unavailable`);
  }
  if (stats.isSymbolicLink() || !stats.isFile())
    throw new CliUsageError(`${field} is invalid`);
  return value;
}

function validatedTokenPath(value: string): string {
  const tokenPath = validatedRegularAbsolutePath(value, "token file");
  let stats: fs.Stats;
  try {
    stats = fs.lstatSync(tokenPath);
  } catch {
    throw new CliUsageError("token file is unavailable");
  }
  if (stats.size === 0 || stats.size > 8 * 1024)
    throw new CliUsageError("token file is invalid");
  if (process.platform !== "win32") {
    const mode = stats.mode & 0o777;
    if ((mode & 0o077) !== 0 || (mode & 0o400) === 0)
      throw new CliUsageError("token file is invalid");
  }
  return tokenPath;
}

function mcpProcessArgs(): string[] {
  const built = path.extname(fileURLToPath(import.meta.url)) === ".js";
  const entry = validatedRegularAbsolutePath(
    fileURLToPath(
      new URL(
        built ? "../../mcp/dist/index.js" : "../../mcp/src/index.ts",
        import.meta.url,
      ),
    ),
    "MCP entry",
  );
  return built ? [entry] : ["--experimental-strip-types", entry];
}

export function buildAssistantConfig(input: {
  assistantId: string;
  tokenPath: string;
  daemonUrl: string;
}): AssistantConfigOutput {
  const assistantId = safeId(input.assistantId, 64, "assistant ID");
  const tokenPath = validatedTokenPath(input.tokenPath);
  const daemonUrl = normalizeDaemonUrl(input.daemonUrl);
  const command = validatedRegularAbsolutePath(
    process.execPath,
    "Node executable",
  );
  const descriptor: StdioMcpDescriptor = {
    command,
    args: mcpProcessArgs(),
    env: {
      MEMORI_ASSISTANT_ID: assistantId,
      MEMORI_DAEMON_URL: daemonUrl,
      MEMORI_TOKEN_FILE: tokenPath,
    },
  };
  return {
    kind: "assistant_config",
    schema: "memori.assistant_config.v1",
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

function emitJson(out: (value: string) => void, value: unknown): string {
  const serialized = JSON.stringify(value, null, 2);
  out(serialized);
  return serialized;
}

function asSearch(
  positionals: string[],
  flags: Record<string, string | true>,
): SearchRequest {
  const request: SearchRequest = {
    query: boundedText(positionals[0]!, 8000, "query"),
  };
  const purpose = valueFlag(flags, "purpose");
  const project = valueFlag(flags, "project");
  const budget = valueFlag(flags, "budget");
  const maxItems = valueFlag(flags, "max-items");
  if (purpose !== undefined)
    request.purpose = boundedText(purpose, 256, "purpose");
  if (project !== undefined)
    request.projectId = safeId(project, 256, "project ID");
  if (budget !== undefined)
    request.tokenBudget = positiveInteger(budget, 20_000, "budget");
  if (maxItems !== undefined)
    request.maxItems = positiveInteger(maxItems, 1000, "max-items");
  return request;
}

function asPreview(
  positionals: string[],
  flags: Record<string, string | true>,
): ContextPreviewRequest {
  const search = asSearch(positionals, flags);
  const request: ContextPreviewRequest = { query: search.query };
  if (search.purpose !== undefined) request.purpose = search.purpose;
  if (search.projectId !== undefined) request.projectId = search.projectId;
  if (search.tokenBudget !== undefined)
    request.tokenBudget = search.tokenBudget;
  return request;
}

function asPropose(
  positionals: string[],
  flags: Record<string, string | true>,
): ProposeRequest {
  const request: ProposeRequest = {
    canonicalText: boundedText(positionals[0]!, 32_000, "proposal text"),
  };
  const title = valueFlag(flags, "title");
  const type = valueFlag(flags, "type");
  const sensitivity = valueFlag(flags, "sensitivity");
  const rationale = valueFlag(flags, "rationale");
  const confidenceValue = valueFlag(flags, "confidence");
  if (title !== undefined) request.title = boundedText(title, 512, "title");
  if (type !== undefined) {
    if (!MEMORY_TYPES.has(type as MemoryType))
      throw new CliUsageError("memory type is invalid");
    request.type = type as NonNullable<ProposeRequest["type"]>;
  }
  if (sensitivity !== undefined) {
    if (!SENSITIVITIES.has(sensitivity))
      throw new CliUsageError("sensitivity is invalid");
    request.sensitivity = sensitivity as NonNullable<
      ProposeRequest["sensitivity"]
    >;
  }
  if (rationale !== undefined)
    request.rationale = boundedText(rationale, 4000, "rationale");
  if (confidenceValue !== undefined)
    request.confidence = confidence(confidenceValue);
  return request;
}

async function assistantCommand(
  tail: string[],
  client: () => DaemonClient,
  env: NodeJS.ProcessEnv,
  out: (value: string) => void,
): Promise<CliResult> {
  const subcommand = tail[0];
  if (subcommand === "config") {
    const parsed = parseArgs(
      tail.slice(1),
      {
        "token-file": "value",
        "daemon-url": "value",
      },
      1,
      1,
    );
    const tokenFile = valueFlag(parsed.flags, "token-file");
    if (tokenFile === undefined)
      throw new CliUsageError("token-file is required");
    const daemonUrl =
      valueFlag(parsed.flags, "daemon-url") ??
      env.MEMORI_DAEMON_URL ??
      "http://127.0.0.1:8787";
    const config = buildAssistantConfig({
      assistantId: parsed.positionals[0]!,
      tokenPath: tokenFile,
      daemonUrl,
    });
    return { code: 0, action: "assistant config", out: emitJson(out, config) };
  }
  if (subcommand === "setup") {
    const parsed = parseArgs(
      tail.slice(1),
      {
        "display-name": "value",
        sensitivity: "value",
        purposes: "value",
        project: "value",
        "token-budget": "value",
        "max-items": "value",
        "require-preview": "boolean",
        disabled: "boolean",
      },
      1,
      1,
    );
    const displayName = valueFlag(parsed.flags, "display-name");
    if (displayName === undefined)
      throw new CliUsageError("display-name is required");
    const sensitivity = valueFlag(parsed.flags, "sensitivity") ?? "private";
    if (!SENSITIVITIES.has(sensitivity))
      throw new CliUsageError("sensitivity is invalid");
    const assistantId = safeId(parsed.positionals[0]!, 64, "assistant ID");
    const input: OwnerAssistantProfileCreateRequest = {
      mutationId: `mut_cli_${randomBytes(12).toString("hex")}`,
      assistantId,
      displayName: boundedText(displayName, 256, "display-name"),
      sensitivityCeiling:
        sensitivity as OwnerAssistantProfileCreateRequest["sensitivityCeiling"],
      // Explicit CLI provisioning defaults (broad by design, unchanged):
      enabled: parsed.flags.disabled !== true,
      allowedScopes: [{ kind: "global" }],
      allowedMemoryTypes: [...MEMORY_TYPES],
      allowedPurposes: ["review", "drafting", "coding"],
      tokenBudget: 2_000,
      maxItems: 20,
      requirePreview: false,
    };
    const purposes = valueFlag(parsed.flags, "purposes");
    const project = valueFlag(parsed.flags, "project");
    const tokenBudget = valueFlag(parsed.flags, "token-budget");
    const maxItems = valueFlag(parsed.flags, "max-items");
    if (purposes !== undefined)
      input.allowedPurposes = commaList(purposes, 256, "purpose");
    if (project !== undefined)
      input.defaultProjectId = safeId(project, 256, "project ID");
    if (tokenBudget !== undefined)
      input.tokenBudget = positiveInteger(tokenBudget, 20_000, "token-budget");
    if (maxItems !== undefined)
      input.maxItems = positiveInteger(maxItems, 1000, "max-items");
    if (parsed.flags["require-preview"] === true) input.requirePreview = true;
    const created = await client().ownerCreateAssistantProfile(input);
    if (created.assistantId !== input.assistantId)
      throw new Error("assistant identity mismatch");
    const config = await client().ownerAssistantConfig(created.assistantId);
    return { code: 0, action: "assistant setup", out: emitJson(out, config) };
  }
  if (
    subcommand?.startsWith("--") &&
    isForbiddenFlag(subcommand.slice(2).split("=", 1)[0]!)
  )
    throw new CliUsageError(
      "identity, credential, and time options are forbidden",
    );
  throw new CliUsageError("assistant subcommand is required");
}

function portableApproval(
  positionals: string[],
  flags: Record<string, string | true>,
): PortableCommitRequest {
  const planHash = valueFlag(flags, "plan-hash");
  const sourceHash = valueFlag(flags, "source-hash");
  const destinationHash = valueFlag(flags, "destination-hash");
  if (
    planHash === undefined ||
    sourceHash === undefined ||
    destinationHash === undefined ||
    flags["approve-secret-review"] !== true
  )
    throw new CliUsageError(
      "portable commit requires hashes and secret-review approval",
    );
  return {
    filename: portableFilename(positionals[0]!),
    planHash: digest(planHash, "plan hash"),
    sourceHash: digest(sourceHash, "source hash"),
    destinationHash: digest(destinationHash, "destination hash"),
    secretReviewApproved: true,
  };
}

async function portableCommand(
  tail: string[],
  client: () => DaemonClient,
  out: (value: string) => void,
): Promise<CliResult> {
  const area = tail[0];
  const operation = tail[1];
  if ((area === "export" || area === "import") && operation === "preview") {
    const parsed = parseArgs(tail.slice(2), {}, 1, 1);
    const input = { filename: portableFilename(parsed.positionals[0]!) };
    const result =
      area === "export"
        ? await client().ownerPreviewPortableExport(input)
        : await client().ownerPreviewPortableImport(input);
    return {
      code: 0,
      action: `portable ${area} preview`,
      out: emitJson(out, result),
    };
  }
  if ((area === "export" || area === "import") && operation === "commit") {
    const parsed = parseArgs(
      tail.slice(2),
      {
        "plan-hash": "value",
        "source-hash": "value",
        "destination-hash": "value",
        "approve-secret-review": "boolean",
      },
      1,
      1,
    );
    const input = portableApproval(parsed.positionals, parsed.flags);
    const result =
      area === "export"
        ? await client().ownerCommitPortableExport(input)
        : await client().ownerCommitPortableImport(input);
    return {
      code: 0,
      action: `portable ${area} commit`,
      out: emitJson(out, result),
    };
  }
  if (area === "recover" && operation === undefined) {
    parseArgs(tail.slice(1), {}, 0, 0);
    const result = await client().ownerRecoverPortableTransactions();
    return {
      code: 0,
      action: "portable recover",
      out: emitJson(out, result),
    };
  }
  if (area === "status" && operation === "import") {
    const parsed = parseArgs(tail.slice(2), { "plan-hash": "value" }, 0, 0);
    const planHash = valueFlag(parsed.flags, "plan-hash");
    if (planHash === undefined)
      throw new CliUsageError("plan-hash is required");
    const input: PortableStatusRequest = {
      operation: "import",
      planHash: digest(planHash, "plan hash"),
    };
    const result = await client().ownerPortableStatus(input);
    return {
      code: 0,
      action: "portable status import",
      out: emitJson(out, result),
    };
  }
  if (area === "status" && operation === "export") {
    const parsed = parseArgs(
      tail.slice(2),
      { "plan-hash": "value", "output-hash": "value" },
      1,
      1,
    );
    const planHash = valueFlag(parsed.flags, "plan-hash");
    const outputHash = valueFlag(parsed.flags, "output-hash");
    if (planHash === undefined || outputHash === undefined)
      throw new CliUsageError("portable status requires hashes");
    const input: PortableStatusRequest = {
      operation: "export",
      filename: portableFilename(parsed.positionals[0]!),
      planHash: digest(planHash, "plan hash"),
      outputHash: digest(outputHash, "output hash"),
    };
    const result = await client().ownerPortableStatus(input);
    return {
      code: 0,
      action: "portable status export",
      out: emitJson(out, result),
    };
  }
  if (
    tail.some(
      (value) =>
        value.startsWith("--") &&
        isForbiddenFlag(value.slice(2).split("=", 1)[0]!),
    )
  )
    throw new CliUsageError(
      "identity, credential, and time options are forbidden",
    );
  throw new CliUsageError("portable command is invalid");
}

async function backupCommand(
  tail: string[],
  client: () => DaemonClient,
  out: (value: string) => void,
): Promise<CliResult> {
  const operation = tail[0];
  if (operation === "create" || operation === "status") {
    const parsed = parseArgs(tail.slice(1), {}, 1, 1);
    const input: BackupFileRequest = {
      filename: backupFilename(parsed.positionals[0]!),
    };
    const result =
      operation === "create"
        ? await client().ownerCreateBackup(input)
        : await client().ownerBackupStatus(input);
    return {
      code: 0,
      action: `backup ${operation}`,
      out: emitJson(out, result),
    };
  }
  if (
    tail.some(
      (value) =>
        value.startsWith("--") &&
        isForbiddenFlag(value.slice(2).split("=", 1)[0]!),
    )
  )
    throw new CliUsageError(
      "identity, credential, and time options are forbidden",
    );
  throw new CliUsageError("backup command is invalid");
}

function restoreOutcomeRequest(
  destinationName: string,
  flags: Record<string, string | true>,
): IsolatedRestoreOutcomeRequest {
  const planHash = valueFlag(flags, "plan-hash");
  const backupHash = valueFlag(flags, "backup-hash");
  if (planHash === undefined || backupHash === undefined)
    throw new CliUsageError("restore outcome requires hashes");
  return {
    destinationName: restoreDestinationName(destinationName),
    planHash: digest(planHash, "plan hash"),
    backupHash: digest(backupHash, "backup hash"),
  };
}

async function restoreCommand(
  tail: string[],
  client: () => DaemonClient,
  out: (value: string) => void,
): Promise<CliResult> {
  const operation = tail[0];
  if (operation === "preview") {
    const parsed = parseArgs(tail.slice(1), {}, 2, 2);
    const result = await client().ownerPreviewIsolatedRestore({
      filename: backupFilename(parsed.positionals[0]!),
      destinationName: restoreDestinationName(parsed.positionals[1]!),
    });
    return {
      code: 0,
      action: "restore preview",
      out: emitJson(out, result),
    };
  }
  if (operation === "commit") {
    const parsed = parseArgs(
      tail.slice(1),
      {
        "plan-hash": "value",
        "backup-hash": "value",
        "destination-hash": "value",
        "approve-plaintext-restore": "boolean",
      },
      2,
      2,
    );
    const planHash = valueFlag(parsed.flags, "plan-hash");
    const backupHash = valueFlag(parsed.flags, "backup-hash");
    const destinationHash = valueFlag(parsed.flags, "destination-hash");
    if (
      planHash === undefined ||
      backupHash === undefined ||
      destinationHash === undefined ||
      parsed.flags["approve-plaintext-restore"] !== true
    )
      throw new CliUsageError(
        "restore commit requires hashes and plaintext-review approval",
      );
    const input: IsolatedRestoreCommitRequest = {
      filename: backupFilename(parsed.positionals[0]!),
      destinationName: restoreDestinationName(parsed.positionals[1]!),
      planHash: digest(planHash, "plan hash"),
      backupHash: digest(backupHash, "backup hash"),
      destinationHash: digest(destinationHash, "destination hash"),
      plaintextReviewApproved: true,
    };
    const result = await client().ownerCommitIsolatedRestore(input);
    return {
      code: 0,
      action: "restore commit",
      out: emitJson(out, result),
    };
  }
  if (operation === "recover" || operation === "status") {
    const parsed = parseArgs(
      tail.slice(1),
      { "plan-hash": "value", "backup-hash": "value" },
      1,
      1,
    );
    const input = restoreOutcomeRequest(parsed.positionals[0]!, parsed.flags);
    const result =
      operation === "recover"
        ? await client().ownerRecoverIsolatedRestore(input)
        : await client().ownerIsolatedRestoreStatus(input);
    return {
      code: 0,
      action: `restore ${operation}`,
      out: emitJson(out, result),
    };
  }
  if (
    tail.some(
      (value) =>
        value.startsWith("--") &&
        isForbiddenFlag(value.slice(2).split("=", 1)[0]!),
    )
  )
    throw new CliUsageError(
      "identity, credential, and time options are forbidden",
    );
  throw new CliUsageError("restore command is invalid");
}

/** Run one command. Validation completes before any client method dispatch. */
export async function runCli(
  argv: string[],
  deps: RunCliDeps = {},
): Promise<CliResult> {
  const out =
    deps.out ?? ((value: string) => process.stdout.write(`${value}\n`));
  const err =
    deps.err ?? ((value: string) => process.stderr.write(`${value}\n`));
  const env = deps.env ?? process.env;
  let cachedClient: DaemonClient | undefined = deps.client;
  const client = (): DaemonClient => {
    cachedClient ??= clientFromEnv(env);
    return cachedClient;
  };
  const cmd = argv[0];
  const tail = argv.slice(1);

  try {
    if (
      cmd === undefined ||
      cmd === "help" ||
      cmd === "--help" ||
      cmd === "-h"
    ) {
      parseArgs(tail, {}, 0, 0);
      out(USAGE);
      return { code: 0, action: "help", out: USAGE };
    }
    if (cmd === "version" || cmd === "--version") {
      parseArgs(tail, {}, 0, 0);
      out(VERSION);
      return { code: 0, action: "version", out: VERSION };
    }

    switch (cmd) {
      case "search": {
        const parsed = parseArgs(
          tail,
          {
            purpose: "value",
            project: "value",
            budget: "value",
            "max-items": "value",
          },
          1,
          1,
        );
        const result = await client().search(
          asSearch(parsed.positionals, parsed.flags),
        );
        return { code: 0, action: cmd, out: emitJson(out, result) };
      }
      case "preview": {
        const parsed = parseArgs(
          tail,
          {
            purpose: "value",
            project: "value",
            budget: "value",
          },
          1,
          1,
        );
        const result = await client().contextPreview(
          asPreview(parsed.positionals, parsed.flags),
        );
        return { code: 0, action: cmd, out: emitJson(out, result) };
      }
      case "propose": {
        const parsed = parseArgs(
          tail,
          {
            title: "value",
            type: "value",
            sensitivity: "value",
            rationale: "value",
            confidence: "value",
          },
          1,
          1,
        );
        const result = await client().proposeMemory(
          asPropose(parsed.positionals, parsed.flags),
        );
        return { code: 0, action: cmd, out: emitJson(out, result) };
      }
      case "read_handoff": {
        const parsed = parseArgs(
          tail,
          { project: "value", handoff: "value" },
          0,
          0,
        );
        const request: HandoffRequest = {};
        const project = valueFlag(parsed.flags, "project");
        const handoff = valueFlag(parsed.flags, "handoff");
        if (project !== undefined)
          request.projectId = safeId(project, 256, "project ID");
        if (handoff !== undefined)
          request.handoffId = safeId(handoff, 128, "handoff ID");
        if (project === undefined && handoff === undefined)
          throw new CliUsageError("handoff selector is required");
        const result = await client().readHandoff(request);
        return { code: 0, action: cmd, out: emitJson(out, result) };
      }
      case "status": {
        parseArgs(tail, {}, 0, 0);
        const result = await client().ownerStatus();
        return { code: 0, action: cmd, out: emitJson(out, result) };
      }
      case "diagnostics": {
        parseArgs(tail, {}, 0, 0);
        const health = await client().health();
        const result = {
          ok:
            health.ok === true &&
            health.loopback === true &&
            client().loopback === true,
          daemonReachable: true,
          loopback: health.loopback === true && client().loopback === true,
          vaultAvailable: health.vaultState === "available",
          providerHealthy: health.ok === true,
        };
        return { code: 0, action: cmd, out: emitJson(out, result) };
      }
      case "verify": {
        parseArgs(tail, {}, 0, 0);
        const result = await client().ownerVerify();
        return { code: 0, action: cmd, out: emitJson(out, result) };
      }
      case "rebuild": {
        parseArgs(tail, {}, 0, 0);
        const result = await client().ownerRebuild();
        return { code: 0, action: cmd, out: emitJson(out, result) };
      }
      case "assistant":
        return await assistantCommand(tail, client, env, out);
      case "portable":
        return await portableCommand(tail, client, out);
      case "backup":
        return await backupCommand(tail, client, out);
      case "restore":
        return await restoreCommand(tail, client, out);
      case "daemon":
      case "start": {
        const parsed = parseArgs(tail, { init: "boolean" }, 0, 0);
        if (deps.execute === true) {
          const { runDaemon } = await import("@memori/daemon");
          await runDaemon({ createOwnerToken: parsed.flags.init === true });
          out("daemon started");
          return { code: 0, action: "daemon", out: "daemon started" };
        }
        const described = {
          action: "daemon",
          init: parsed.flags.init === true,
          executed: false,
          bind: "loopback-only",
        };
        return {
          code: 0,
          action: "daemon",
          out: emitJson(out, described),
        };
      }
      default:
        if (
          cmd.startsWith("-") &&
          isForbiddenFlag(cmd.replace(/^-+/, "").split("=", 1)[0]!)
        )
          throw new CliUsageError(
            "identity, credential, and time options are forbidden",
          );
        err("unknown command");
        return { code: 2, action: "unknown", out: "", err: "unknown command" };
    }
  } catch (error) {
    if (error instanceof CliUsageError) {
      err(error.message);
      return { code: 2, action: "invalid", out: "", err: error.message };
    }
    if (error instanceof MemoriClientError) {
      err(error.message);
      return { code: 1, action: "error", out: "", err: error.message };
    }
    err("command failed");
    return { code: 1, action: "error", out: "", err: "command failed" };
  }
}

function clientFromEnv(env: NodeJS.ProcessEnv): DaemonClient {
  return new LoopbackDaemonClient({
    baseUrl: env.MEMORI_DAEMON_URL ?? "http://127.0.0.1:8787",
    tokenFile: env.MEMORI_TOKEN_FILE ?? "",
  });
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
  void runCli(process.argv.slice(2)).then((result) => {
    process.exitCode = result.code;
  });
}
