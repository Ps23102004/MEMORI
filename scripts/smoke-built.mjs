import { fork, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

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
const proposalWorker = join(
  repositoryRoot,
  "apps",
  "daemon",
  "dist",
  "proposal-loader-worker.js",
);
const relatedRecordWorker = join(
  repositoryRoot,
  "apps",
  "daemon",
  "dist",
  "related-record-loader-worker.js",
);
const mcpEntry = join(repositoryRoot, "apps", "mcp", "dist", "index.js");
const cliEntry = join(repositoryRoot, "apps", "cli", "dist", "index.js");
const webHtml = join(repositoryRoot, "apps", "web", "dist", "index.html");
const webScript = join(
  repositoryRoot,
  "apps",
  "web",
  "dist",
  "assets",
  "index.js",
);
const webStyles = join(
  repositoryRoot,
  "apps",
  "web",
  "dist",
  "assets",
  "index.css",
);
const apiClientSource = pathToFileURL(
  join(repositoryRoot, "packages", "api-client", "src", "index.ts"),
).href;
const expectedTools = [
  "memori_search",
  "memori_context_preview",
  "memori_propose_memory",
  "memori_read_handoff",
];
const projectId = "project_built_smoke";
const memoryText =
  "BUILT_BACKUP_RESTORE_MEMORY_61fe2bd0 survives source-to-restored daemon";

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

async function fetchJson(baseUrl, pathname, token, body, expectedOk = true) {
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
  if (expectedOk && !response.ok)
    throw new Error("built daemon request failed");
  return { response, payload };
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

function makeRecord() {
  const now = "2026-06-01T12:00:00.000Z";
  return {
    schemaVersion: 1,
    id: "mem_built_backup_restore",
    vaultId: "vault_local",
    title: "Built backup restore durable record",
    canonicalText: memoryText,
    type: "preference",
    status: "active",
    scope: { kind: "global" },
    tags: ["built-smoke"],
    sensitivity: "normal",
    sensitivityReasons: [],
    importance: 0.7,
    confidence: 0.9,
    verification: "user_confirmed",
    provenance: [{ sourceType: "manual", observedAt: now }],
    validity: {},
    sharing: {
      defaultDecision: "allow",
      allowedAssistantIds: [],
      deniedAssistantIds: [],
      allowedPurposes: [],
      deniedPurposes: [],
      allowedProjectIds: [projectId],
    },
    relations: {
      supersedes: [],
      supersededBy: [],
      contradicts: [],
      duplicates: [],
      derivedFrom: [],
      related: [],
    },
    contentHash: "0".repeat(64),
    version: 1,
    createdAt: now,
    updatedAt: now,
    createdBy: "user",
  };
}

function runCli(args, env, label) {
  const result = spawnSync(cliEntry, args, {
    cwd: repositoryRoot,
    encoding: "utf8",
    timeout: 8_000,
    env: { ...process.env, ...env, NODE_NO_WARNINGS: "1" },
  });
  assert(result.status === 0, `${label} failed`);
  assert(result.stderr === "", `${label} wrote stderr`);
  const stdout = result.stdout.trim();
  assert(stdout.length > 0, `${label} produced no stdout`);
  return { stdout, payload: JSON.parse(stdout) };
}

function assertNoLeaks(text, secrets, label) {
  for (const secret of secrets)
    assert(
      typeof secret !== "string" ||
        secret.length === 0 ||
        !text.includes(secret),
      `${label} leaked sensitive context`,
    );
}

function createPrivateDirectory(pathname) {
  mkdirSync(pathname, { mode: 0o700 });
  if (process.platform !== "win32") chmodSync(pathname, 0o700);
  return realpathSync(pathname);
}

function assertBuiltWeb() {
  for (const pathname of [webHtml, webScript, webStyles])
    assert(existsSync(pathname), "built web artifact is missing");
  const html = readFileSync(webHtml, "utf8");
  const script = readFileSync(webScript, "utf8");
  const styles = readFileSync(webStyles, "utf8");
  assert(
    html.includes("memori-memory-lens-v1"),
    "built web lost its direction contract",
  );
  assert(
    html.includes("./assets/index.css") && html.includes("./assets/index.js"),
    "built web does not reference deterministic assets",
  );
  assert(script.length > 1_000, "built web script is not substantive");
  assert(styles.length > 1_000, "built web styles are not substantive");
  assert(
    html.includes('id="owner-form"') &&
      html.includes('id="owner-credential"') &&
      html.includes('type="password"') &&
      html.includes('<button id="owner-unlock" type="button">') &&
      !html.includes('name="owner-credential"'),
    "built web lost its non-submitting owner ceremony",
  );
  assert(
    script.includes('"/v1/csrf"') &&
      script.includes('"/v1/verify"') &&
      script.includes('credentials: "include"') &&
      script.includes("serviceWorkerControlled"),
    "built web lost its bounded owner transport",
  );
  assert(
    !script.includes('from "node:') &&
      !/\bBuffer\.(?:from|alloc|allocUnsafe|isBuffer)\b/.test(script),
    "built web gained a Node-only capability",
  );
  assert(
    !html.includes(".impeccable/mocks") &&
      !script.includes(".impeccable/mocks") &&
      !styles.includes(".impeccable/mocks"),
    "built web shipped a design-reference raster",
  );
}

async function startDaemon({ vaultRoot, restoreParentDirectory }) {
  const child = fork(daemonEntry, [], {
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
      ...(restoreParentDirectory === undefined
        ? {}
        : { MEMORI_RESTORE_PARENT_DIR: restoreParentDirectory }),
    },
  });
  const stdout = boundedCapture(child.stdout);
  const stderr = boundedCapture(child.stderr);
  const ready = await waitForDaemon(child);
  const url = `http://127.0.0.1:${ready.port}`;
  const ownerTokenFile = join(vaultRoot, "tokens", "owner");
  return {
    child,
    stdout,
    stderr,
    port: ready.port,
    url,
    ownerTokenFile,
    ownerToken: readFileSync(ownerTokenFile, "utf8"),
  };
}

async function stopDaemon(instance, sensitiveValues) {
  if (instance === undefined) return;
  await stopChild(instance.child);
  assert(
    instance.child.exitCode === 0 && instance.child.signalCode === null,
    "built daemon did not shut down cleanly on SIGTERM",
  );
  assert(instance.stdout() === "", "built daemon wrote unexpected stdout");
  assert(
    instance.stderr().includes("daemon ready") &&
      instance.stderr().includes("daemon shutting down"),
    "built daemon lifecycle diagnostics were incomplete",
  );
  assertNoLeaks(
    instance.stderr(),
    [...sensitiveValues, instance.url],
    "built daemon stderr",
  );
  await provePortReleased(instance.port);
  assert(
    processGone(instance.child.pid),
    "built daemon process remained alive",
  );
}

async function closeMcp(client, transport) {
  try {
    await within(
      client?.close() ?? Promise.resolve(),
      3_000,
      "built MCP shutdown",
    );
  } finally {
    assert(transport?.pid === null, "built MCP child remained after close");
  }
}

async function runMcpProbe(descriptor, marker) {
  let mcpStderr = "";
  let protocolErrors = 0;
  const transport = new StdioClientTransport({
    ...descriptor,
    stderr: "pipe",
    env: { ...process.env, ...descriptor.env, NODE_NO_WARNINGS: "1" },
  });
  transport.stderr?.on("data", (chunk) => {
    if (mcpStderr.length < 16_384)
      mcpStderr += String(chunk).slice(0, 16_384 - mcpStderr.length);
  });
  const client = new Client({ name: "memori-built-smoke", version: "1.0.0" });
  client.onerror = () => {
    protocolErrors += 1;
  };
  await within(client.connect(transport), 5_000, "built MCP initialize");
  const pid = transport.pid ?? undefined;
  try {
    const tools = await within(
      client.listTools(),
      3_000,
      "built MCP list tools",
    );
    assert(
      JSON.stringify(tools.tools.map((tool) => tool.name)) ===
        JSON.stringify(expectedTools),
      "built MCP exposed the wrong tool list",
    );
    const search = await within(
      client.callTool({
        name: "memori_search",
        arguments: { query: marker, purpose: "review", projectId },
      }),
      5_000,
      "built MCP restored search",
    );
    const first = search.content?.[0];
    assert(
      first?.type === "text" && typeof first.text === "string",
      "built MCP returned an invalid tool result",
    );
    assert(
      first.text.includes(marker),
      "built MCP did not read restored memory",
    );
    assert(protocolErrors === 0, "built MCP stdout was not protocol-clean");
  } finally {
    await closeMcp(client, transport);
  }
  assert(
    mcpStderr.includes("[memori-mcp] ready"),
    "built MCP readiness was missing",
  );
  return { stderr: mcpStderr, pid };
}

function runApiClientProbe(env, marker) {
  const source = `
    const { LoopbackDaemonClient } = await import(process.env.MEMORI_API_CLIENT_SOURCE);
    const client = new LoopbackDaemonClient({
      baseUrl: process.env.MEMORI_DAEMON_URL,
      tokenFile: process.env.MEMORI_TOKEN_FILE,
    });
    const result = await client.search({
      query: process.env.MEMORI_EXPECTED_MARKER,
      purpose: "review",
      projectId: process.env.MEMORI_EXPECTED_PROJECT,
    });
    if (!JSON.stringify(result).includes(process.env.MEMORI_EXPECTED_MARKER))
      throw new Error("api marker missing");
    process.stdout.write(JSON.stringify({
      kind: result.kind,
      effectiveAssistantId: result.effectiveAssistantId,
      itemCount: result.passport.items.length,
    }) + "\\n");
  `;
  const result = spawnSync(
    process.execPath,
    [
      "--conditions=source",
      "--experimental-strip-types",
      "--input-type=module",
      "-e",
      source,
    ],
    {
      cwd: repositoryRoot,
      encoding: "utf8",
      timeout: 8_000,
      env: {
        ...process.env,
        ...env,
        MEMORI_API_CLIENT_SOURCE: apiClientSource,
        MEMORI_EXPECTED_MARKER: marker,
        MEMORI_EXPECTED_PROJECT: projectId,
        NODE_NO_WARNINGS: "1",
      },
    },
  );
  assert(result.status === 0, "API client restored search failed");
  assert(result.stderr === "", "API client probe wrote stderr");
  const payload = JSON.parse(result.stdout);
  assert(payload.kind === "search", "API client probe returned wrong kind");
  assert(payload.itemCount > 0, "API client probe returned no memories");
  return result.stdout;
}

for (const artifact of [
  daemonEntry,
  daemonWorker,
  proposalWorker,
  relatedRecordWorker,
  mcpEntry,
  cliEntry,
]) {
  assert(existsSync(artifact), "required build artifact is missing");
  if (process.platform !== "win32")
    assert(
      (statSync(artifact).mode & 0o111) !== 0,
      "build artifact is not executable",
    );
}

const fixtureRoot = realpathSync(
  mkdtempSync(join(tmpdir(), "memori built smoke with spaces ")),
);
const sourceVaultRoot = join(fixtureRoot, "source vault with spaces");
const restoreParent = createPrivateDirectory(
  join(fixtureRoot, "restore parent"),
);
const destinationName = "restored smoke vault";
const restoredVaultRoot = join(restoreParent, destinationName);
let sourceDaemon;
let restoredDaemon;
let sourceOwnerToken = "";
let sourceAssistantToken = "";
let mcpPid;

try {
  assertBuiltWeb();
  sourceDaemon = await startDaemon({
    vaultRoot: sourceVaultRoot,
    restoreParentDirectory: restoreParent,
  });
  sourceOwnerToken = sourceDaemon.ownerToken;
  const sourceOwnerEnv = {
    MEMORI_DAEMON_URL: sourceDaemon.url,
    MEMORI_TOKEN_FILE: sourceDaemon.ownerTokenFile,
  };
  const assistantId = "asst_built_smoke";
  const sourceAssistant = await fetchJson(
    sourceDaemon.url,
    "/v1/admin/policy",
    sourceDaemon.ownerToken,
    {
      assistantId,
      displayName: "Built Artifact Smoke",
      sensitivityCeiling: "normal",
      allowedScopes: [{ kind: "global" }, { kind: "project", id: projectId }],
      allowedPurposes: ["review", "handoff"],
      defaultProjectId: projectId,
      tokenBudget: 800,
      maxItems: 4,
    },
  );
  const sourceAssistantTokenFile = sourceAssistant.payload.tokenPath;
  sourceAssistantToken = readFileSync(sourceAssistantTokenFile, "utf8");

  const builtProposal = await fetchJson(
    sourceDaemon.url,
    "/v1/propose",
    sourceAssistantToken,
    { canonicalText: "built proposal worker resolution" },
  );
  const builtProposalId = builtProposal.payload.proposal?.id;
  assert(
    typeof builtProposalId === "string",
    "built daemon did not create the proposal-only fixture",
  );
  const builtProposalList = await fetchJson(
    sourceDaemon.url,
    "/v1/owner/proposals",
    sourceDaemon.ownerToken,
  );
  assert(
    builtProposalList.payload.kind === "owner_proposal_list" &&
      builtProposalList.payload.total === 1 &&
      builtProposalList.payload.contentIncluded === false,
    "built daemon did not resolve the proposal list worker",
  );
  const builtProposalDetail = await fetchJson(
    sourceDaemon.url,
    `/v1/owner/proposals/${builtProposalId}`,
    sourceDaemon.ownerToken,
  );
  assert(
    builtProposalDetail.payload.kind === "owner_proposal_detail" &&
      builtProposalDetail.payload.proposal?.candidate?.canonicalText ===
        "built proposal worker resolution",
    "built daemon did not resolve the proposal detail worker",
  );

  const seeded = await fetchJson(
    sourceDaemon.url,
    "/v1/admin/record",
    sourceDaemon.ownerToken,
    makeRecord(),
  );
  assert(seeded.response.status === 201, "source memory was not accepted");
  const builtRelatedProposal = await fetchJson(
    sourceDaemon.url,
    "/v1/propose",
    sourceAssistantToken,
    {
      operation: "update",
      targetMemoryId: "mem_built_backup_restore",
      canonicalText: "built related-record worker resolution",
    },
  );
  const builtRelatedProposalId = builtRelatedProposal.payload.proposal?.id;
  assert(
    typeof builtRelatedProposalId === "string",
    "built daemon did not create the related-record proposal fixture",
  );
  const builtRelatedDetail = await fetchJson(
    sourceDaemon.url,
    `/v1/owner/proposals/${builtRelatedProposalId}`,
    sourceDaemon.ownerToken,
  );
  assert(
    builtRelatedDetail.payload.kind === "owner_proposal_detail" &&
      builtRelatedDetail.payload.relatedMemorySummaries?.length === 1 &&
      builtRelatedDetail.payload.relatedMemorySummaries[0]?.id ===
        "mem_built_backup_restore" &&
      builtRelatedDetail.payload.relatedMemorySummaries[0]?.title ===
        "Built backup restore durable record",
    "built daemon did not resolve the related-record worker",
  );

  const now = new Date();
  const isoNow = now.toISOString();
  const expiresAt = new Date(now.getTime() + 60_000).toISOString();
  await fetchJson(
    sourceDaemon.url,
    "/v1/admin/handoff",
    sourceDaemon.ownerToken,
    {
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
    },
  );

  const sourceDescriptor = runCli(
    [
      "assistant",
      "config",
      assistantId,
      "--token-file",
      sourceAssistantTokenFile,
      "--daemon-url",
      sourceDaemon.url,
    ],
    {},
    "built CLI source assistant config",
  ).payload.generic;
  assert(
    sourceDescriptor.command === process.execPath,
    "built CLI emitted the wrong MCP command",
  );
  assert(
    Array.isArray(sourceDescriptor.args) &&
      sourceDescriptor.args.length === 1 &&
      sourceDescriptor.args[0] === mcpEntry,
    "built CLI did not select the built MCP artifact",
  );
  assert(
    !JSON.stringify(sourceDescriptor).includes(sourceAssistantToken),
    "built CLI source descriptor exposed token content",
  );

  const sourceTransport = new StdioClientTransport({
    ...sourceDescriptor,
    stderr: "pipe",
    env: { ...process.env, ...sourceDescriptor.env, NODE_NO_WARNINGS: "1" },
  });
  const sourceMcp = new Client({
    name: "memori-built-smoke-source",
    version: "1.0.0",
  });
  await within(sourceMcp.connect(sourceTransport), 5_000, "source MCP init");
  mcpPid = sourceTransport.pid ?? undefined;
  try {
    const preview = await within(
      sourceMcp.callTool({
        name: "memori_context_preview",
        arguments: { purpose: "review", projectId, includeActiveHandoff: true },
      }),
      5_000,
      "built MCP active preview",
    );
    const first = preview.content?.[0];
    assert(
      first?.type === "text" && typeof first.text === "string",
      "built MCP returned an invalid source preview",
    );
    const previewPayload = JSON.parse(first.text);
    assert(
      previewPayload.passport.items.some(
        (item) => item.ref === "handoff:handoff_built_smoke@v1",
      ),
      "built MCP did not execute the emitted handoff worker",
    );
  } finally {
    await closeMcp(sourceMcp, sourceTransport);
  }

  const backupFilename = "built smoke backup.mbak";
  const backup = runCli(
    ["backup", "create", backupFilename],
    sourceOwnerEnv,
    "built CLI backup create",
  );
  const publication = backup.payload;
  assert(publication.filename === backupFilename, "backup filename mismatch");
  assert(publication.byteLength > 0, "backup byte length was empty");
  const status = runCli(
    ["backup", "status", backupFilename],
    sourceOwnerEnv,
    "built CLI backup status",
  ).payload;
  assert(status.status === "published", "backup status did not find backup");
  assert(
    status.publication.fileHash === publication.fileHash,
    "backup status hash changed",
  );
  const preview = runCli(
    ["restore", "preview", backupFilename, destinationName],
    sourceOwnerEnv,
    "built CLI restore preview",
  ).payload;
  assert(preview.contentIncluded === false, "restore preview included content");
  assert(preview.counts.records === 1, "restore preview record count mismatch");
  const committed = runCli(
    [
      "restore",
      "commit",
      backupFilename,
      destinationName,
      "--plan-hash",
      preview.planHash,
      "--backup-hash",
      preview.backupHash,
      "--destination-hash",
      preview.destinationHash,
      "--approve-plaintext-restore",
    ],
    sourceOwnerEnv,
    "built CLI restore commit",
  ).payload;
  assert(committed.status === "committed", "restore commit did not complete");
  const restoredStatus = runCli(
    [
      "restore",
      "status",
      destinationName,
      "--plan-hash",
      preview.planHash,
      "--backup-hash",
      preview.backupHash,
    ],
    sourceOwnerEnv,
    "built CLI restore status",
  ).payload;
  assert(
    JSON.stringify(restoredStatus) === JSON.stringify(committed),
    "restore status did not report committed result",
  );
  assertNoLeaks(
    [
      backup.stdout,
      JSON.stringify(status),
      JSON.stringify(preview),
      JSON.stringify(committed),
      JSON.stringify(restoredStatus),
    ].join("\n"),
    [
      memoryText,
      sourceDaemon.ownerToken,
      sourceAssistantToken,
      fixtureRoot,
      sourceDaemon.url,
    ],
    "built backup/restore CLI output",
  );

  await stopDaemon(sourceDaemon, [
    sourceDaemon.ownerToken,
    sourceAssistantToken,
    fixtureRoot,
  ]);
  sourceDaemon = undefined;

  restoredDaemon = await startDaemon({ vaultRoot: restoredVaultRoot });
  assert(
    restoredDaemon.ownerToken !== sourceOwnerToken,
    "restored daemon reused source owner token",
  );
  const staleOwnerResult = await fetchJson(
    restoredDaemon.url,
    "/v1/status",
    sourceOwnerToken,
    undefined,
    false,
  );
  assert(
    staleOwnerResult.response.status === 401,
    "restored daemon accepted old owner token",
  );
  const staleAssistantResult = await fetchJson(
    restoredDaemon.url,
    "/v1/search",
    sourceAssistantToken,
    { query: memoryText, purpose: "review", projectId },
    false,
  );
  assert(
    staleAssistantResult.response.status === 401,
    "restored daemon accepted old assistant token",
  );
  assertNoLeaks(
    JSON.stringify([staleOwnerResult.payload, staleAssistantResult.payload]),
    [memoryText, sourceOwnerToken, sourceAssistantToken, fixtureRoot],
    "restored stale-token failures",
  );

  const restoredOwnerEnv = {
    MEMORI_DAEMON_URL: restoredDaemon.url,
    MEMORI_TOKEN_FILE: restoredDaemon.ownerTokenFile,
  };
  const restoredAssistantId = "asst_built_restored";
  const restoredConfig = runCli(
    [
      "assistant",
      "setup",
      restoredAssistantId,
      "--display-name",
      "Built Restored Assistant",
      "--sensitivity",
      "normal",
      "--purposes",
      "review",
      "--project",
      projectId,
    ],
    restoredOwnerEnv,
    "built CLI restored assistant setup",
  ).payload;
  const restoredTokenFile = restoredConfig.generic.env.MEMORI_TOKEN_FILE;
  const restoredToken = readFileSync(restoredTokenFile, "utf8");
  const restoredAssistantEnv = {
    MEMORI_DAEMON_URL: restoredDaemon.url,
    MEMORI_TOKEN_FILE: restoredTokenFile,
  };
  const cliSearch = runCli(
    ["search", memoryText, "--purpose", "review", "--project", projectId],
    restoredAssistantEnv,
    "built CLI restored search",
  );
  assert(
    cliSearch.stdout.includes(memoryText),
    "built CLI did not read restored memory",
  );

  const apiProbeOutput = runApiClientProbe(restoredAssistantEnv, memoryText);
  const restoredDescriptor = runCli(
    [
      "assistant",
      "config",
      restoredAssistantId,
      "--token-file",
      restoredTokenFile,
      "--daemon-url",
      restoredDaemon.url,
    ],
    {},
    "built CLI restored assistant config",
  ).payload.generic;
  assertNoLeaks(
    JSON.stringify(restoredDescriptor),
    [restoredToken, memoryText],
    "restored MCP descriptor",
  );
  const mcpProbe = await runMcpProbe(restoredDescriptor, memoryText);
  mcpPid = mcpProbe.pid;
  assertNoLeaks(
    mcpProbe.stderr,
    [restoredDaemon.url, restoredToken, fixtureRoot],
    "restored MCP stderr",
  );
  assertNoLeaks(
    apiProbeOutput,
    [restoredToken, fixtureRoot, restoredDaemon.url],
    "API client probe stdout",
  );

  await stopDaemon(restoredDaemon, [
    restoredDaemon.ownerToken,
    restoredToken,
    fixtureRoot,
  ]);
  restoredDaemon = undefined;
  assert(
    processGone(mcpPid),
    "built MCP process remained alive after restored probe",
  );

  const processes = spawnSync("ps", ["-axo", "command="], {
    encoding: "utf8",
    timeout: 3_000,
  });
  assert(
    processes.status === 0 &&
      !processes.stdout.includes(daemonWorker) &&
      !processes.stdout.includes(proposalWorker) &&
      !processes.stdout.includes(relatedRecordWorker),
    "daemon worker residue remained after preview",
  );
  process.stdout.write(
    "built artifact e2e passed: web daemon cli api mcp backup-restore workers\n",
  );
} finally {
  try {
    await stopDaemon(restoredDaemon, [fixtureRoot]);
  } finally {
    try {
      await stopDaemon(sourceDaemon, [fixtureRoot]);
    } finally {
      rmSync(fixtureRoot, { recursive: true, force: true });
    }
  }
}
