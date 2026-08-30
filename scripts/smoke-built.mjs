import { fork, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const daemonEntry = join(repositoryRoot, "apps", "daemon", "dist", "server.js");
const daemonWorker = join(
  repositoryRoot,
  "apps",
  "daemon",
  "dist",
  "handoff-loader-worker.js",
);
const mcpEntry = join(repositoryRoot, "apps", "mcp", "dist", "index.js");
const cliEntry = join(repositoryRoot, "apps", "cli", "dist", "index.js");
const expectedTools = [
  "memori_search",
  "memori_context_preview",
  "memori_propose_memory",
  "memori_read_handoff",
];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function within(promise, milliseconds, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${label} timed out`)),
      milliseconds,
    );
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function boundedCapture(stream, limit = 16_384) {
  let value = "";
  stream?.on("data", (chunk) => {
    if (value.length < limit)
      value += String(chunk).slice(0, limit - value.length);
  });
  return () => value;
}

function waitForDaemon(child) {
  return within(
    new Promise((resolveReady, rejectReady) => {
      const onMessage = (message) => {
        if (
          message === null ||
          typeof message !== "object" ||
          message.type !== "memori-daemon-ready" ||
          message.host !== "127.0.0.1" ||
          !Number.isSafeInteger(message.port) ||
          message.port < 1
        )
          return;
        cleanup();
        resolveReady(message);
      };
      const onExit = () => {
        cleanup();
        rejectReady(new Error("daemon exited before readiness"));
      };
      const cleanup = () => {
        child.off("message", onMessage);
        child.off("exit", onExit);
      };
      child.on("message", onMessage);
      child.once("exit", onExit);
    }),
    5_000,
    "daemon readiness",
  );
}

async function stopChild(child) {
  if (
    child === undefined ||
    child.exitCode !== null ||
    child.signalCode !== null
  )
    return;
  const exited = new Promise((resolveExit) => child.once("exit", resolveExit));
  child.kill("SIGTERM");
  try {
    await within(exited, 3_000, "child shutdown");
  } catch {
    child.kill("SIGKILL");
    await within(exited, 1_000, "forced child shutdown");
    throw new Error("child required forced shutdown");
  }
}

async function fetchJson(baseUrl, pathname, token, body) {
  const response = await fetch(`${baseUrl}${pathname}`, {
    method: body === undefined ? "GET" : "POST",
    redirect: "error",
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(3_000),
  });
  const payload = await response.json();
  if (!response.ok) throw new Error("built daemon request failed");
  return payload;
}

async function provePortReleased(port) {
  const server = createServer();
  await new Promise((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(port, "127.0.0.1", resolveListen);
  });
  await new Promise((resolveClose, rejectClose) =>
    server.close((error) =>
      error === undefined ? resolveClose() : rejectClose(error),
    ),
  );
}

function processGone(pid) {
  if (pid === undefined || pid === null) return true;
  try {
    process.kill(pid, 0);
    return false;
  } catch {
    return true;
  }
}

for (const artifact of [daemonEntry, daemonWorker, mcpEntry, cliEntry]) {
  assert(existsSync(artifact), "required build artifact is missing");
  if (process.platform !== "win32")
    assert(
      (statSync(artifact).mode & 0o111) !== 0,
      "build artifact is not executable",
    );
}

const fixtureRoot = mkdtempSync(
  join(tmpdir(), "memori built smoke with spaces "),
);
const vaultRoot = join(fixtureRoot, "vault with spaces");
let daemonChild;
let sdkClient;
let transport;
let daemonPort;
let mcpPid;
let ownerToken = "";
let assistantToken = "";

try {
  daemonChild = fork(daemonEntry, [], {
    cwd: repositoryRoot,
    stdio: ["ignore", "pipe", "pipe", "ipc"],
    env: {
      ...process.env,
      MEMORI_VAULT_DIR: vaultRoot,
      MEMORI_HOST: "127.0.0.1",
      MEMORI_PORT: "0",
      MEMORI_DAEMON_CREATE: "1",
      MEMORI_INIT: "1",
      NODE_NO_WARNINGS: "1",
    },
  });
  const daemonStdout = boundedCapture(daemonChild.stdout);
  const daemonStderr = boundedCapture(daemonChild.stderr);
  const ready = await waitForDaemon(daemonChild);
  daemonPort = ready.port;
  const daemonUrl = `http://127.0.0.1:${daemonPort}`;
  const ownerTokenFile = join(vaultRoot, "tokens", "owner");
  ownerToken = readFileSync(ownerTokenFile, "utf8");

  const assistantId = "asst_built_smoke";
  const projectId = "project_built_smoke";
  const created = await fetchJson(daemonUrl, "/v1/admin/policy", ownerToken, {
    assistantId,
    displayName: "Built Artifact Smoke",
    sensitivityCeiling: "normal",
    allowedScopes: [{ kind: "global" }, { kind: "project", id: projectId }],
    allowedPurposes: ["review", "handoff"],
    defaultProjectId: projectId,
    tokenBudget: 800,
    maxItems: 4,
  });
  assert(
    created.assistantId === assistantId,
    "assistant profile identity mismatch",
  );
  assert(typeof created.tokenPath === "string", "assistant token path missing");
  assistantToken = readFileSync(created.tokenPath, "utf8");

  const now = new Date();
  const isoNow = now.toISOString();
  const expiresAt = new Date(now.getTime() + 60_000).toISOString();
  await fetchJson(daemonUrl, "/v1/admin/handoff", ownerToken, {
    schemaVersion: 1,
    id: "handoff_built_smoke",
    version: 1,
    projectId,
    title: "Built handoff",
    sourceAssistantId: "asst_built_source",
    targetAssistantId: assistantId,
    goal: "Prove the emitted worker and MCP artifact",
    currentState: "Ready",
    completed: [],
    decisions: [],
    openTasks: [],
    blockers: [],
    constraints: [],
    failedApproaches: [],
    relevantFiles: [],
    nextRecommendedAction: "Call preview",
    memoryIds: [],
    tokenBudget: 400,
    status: "approved",
    expiresAt,
    createdAt: isoNow,
    updatedAt: isoNow,
  });

  const cliEnvironment = {
    ...process.env,
    MEMORI_DAEMON_URL: daemonUrl,
    MEMORI_TOKEN_FILE: ownerTokenFile,
    NODE_NO_WARNINGS: "1",
  };
  const status = spawnSync(cliEntry, ["status"], {
    cwd: repositoryRoot,
    encoding: "utf8",
    timeout: 5_000,
    env: cliEnvironment,
  });
  assert(
    status.status === 0 && status.stderr === "",
    "built CLI status failed",
  );
  assert(
    JSON.parse(status.stdout).counts.policies === 1,
    "built CLI status was untruthful",
  );

  const configured = spawnSync(
    cliEntry,
    [
      "assistant",
      "config",
      assistantId,
      "--token-file",
      created.tokenPath,
      "--daemon-url",
      daemonUrl,
    ],
    {
      cwd: repositoryRoot,
      encoding: "utf8",
      timeout: 5_000,
      env: { ...process.env, NODE_NO_WARNINGS: "1" },
    },
  );
  assert(
    configured.status === 0 && configured.stderr === "",
    "built CLI config failed",
  );
  assert(
    !configured.stdout.includes(assistantToken),
    "built CLI exposed token content",
  );
  const descriptor = JSON.parse(configured.stdout).generic;
  assert(
    descriptor.command === process.execPath,
    "built CLI emitted the wrong command",
  );
  assert(
    Array.isArray(descriptor.args) &&
      descriptor.args.length === 1 &&
      descriptor.args[0] === mcpEntry,
    "built CLI did not select the built MCP artifact",
  );

  let mcpStderr = "";
  let protocolErrors = 0;
  transport = new StdioClientTransport({
    ...descriptor,
    stderr: "pipe",
    env: { ...process.env, ...descriptor.env, NODE_NO_WARNINGS: "1" },
  });
  transport.stderr?.on("data", (chunk) => {
    if (mcpStderr.length < 16_384)
      mcpStderr += String(chunk).slice(0, 16_384 - mcpStderr.length);
  });
  sdkClient = new Client({ name: "memori-built-smoke", version: "1.0.0" });
  sdkClient.onerror = () => {
    protocolErrors += 1;
  };
  await within(sdkClient.connect(transport), 5_000, "built MCP initialize");
  mcpPid = transport.pid ?? undefined;
  const tools = await within(
    sdkClient.listTools(),
    3_000,
    "built MCP list tools",
  );
  assert(
    JSON.stringify(tools.tools.map((tool) => tool.name)) ===
      JSON.stringify(expectedTools),
    "built MCP exposed the wrong tool list",
  );
  const preview = await within(
    sdkClient.callTool({
      name: "memori_context_preview",
      arguments: { purpose: "review", projectId, includeActiveHandoff: true },
    }),
    5_000,
    "built MCP active preview",
  );
  const first = preview.content?.[0];
  assert(
    first?.type === "text" && typeof first.text === "string",
    "built MCP returned an invalid tool result",
  );
  const previewPayload = JSON.parse(first.text);
  assert(previewPayload.kind === "preview", "built MCP preview kind mismatch");
  assert(
    previewPayload.passport.items.some(
      (item) => item.ref === "handoff:handoff_built_smoke@v1",
    ),
    "built MCP did not execute the emitted handoff worker",
  );
  assert(protocolErrors === 0, "built MCP stdout was not protocol-clean");

  await within(sdkClient.close(), 3_000, "built MCP shutdown");
  sdkClient = undefined;
  assert(
    transport.pid === null,
    "built MCP child remained after transport close",
  );
  assert(
    mcpStderr.includes("[memori-mcp] ready"),
    "built MCP readiness was missing",
  );
  for (const secret of [ownerToken, assistantToken, fixtureRoot, daemonUrl])
    assert(
      !mcpStderr.includes(secret),
      "built MCP stderr leaked sensitive context",
    );

  await stopChild(daemonChild);
  assert(
    daemonChild.exitCode === 0 && daemonChild.signalCode === null,
    "built daemon did not shut down cleanly on SIGTERM",
  );
  assert(daemonStdout() === "", "built daemon wrote unexpected stdout");
  assert(
    daemonStderr().includes("daemon ready") &&
      daemonStderr().includes("daemon shutting down"),
    "built daemon lifecycle diagnostics were incomplete",
  );
  for (const secret of [ownerToken, assistantToken, fixtureRoot, daemonUrl])
    assert(
      !daemonStderr().includes(secret),
      "built daemon stderr leaked sensitive context",
    );
  await provePortReleased(daemonPort);
  assert(
    processGone(daemonChild.pid) && processGone(mcpPid),
    "built process remained alive after shutdown",
  );

  const processes = spawnSync("ps", ["-axo", "command="], {
    encoding: "utf8",
    timeout: 3_000,
  });
  assert(
    processes.status === 0 && !processes.stdout.includes(daemonWorker),
    "handoff worker residue remained after preview",
  );
  process.stdout.write(
    "built artifact e2e passed: daemon cli mcp handoff-worker\n",
  );
} finally {
  try {
    await sdkClient?.close();
  } catch {
    // Best-effort cleanup after a failed assertion.
  }
  try {
    await stopChild(daemonChild);
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
}
