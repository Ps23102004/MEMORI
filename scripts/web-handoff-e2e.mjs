import { AxeBuilder } from "@axe-core/playwright";
import { fork } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { once } from "node:events";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { ensureNavigationVisible, clickNavigation } from "./web-navigation.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const daemonEntry = join(root, "apps/daemon/dist/server.js");
const mcpEntry = join(root, "apps/mcp/dist/index.js");
const webDist = join(root, "apps/web/dist");
const tmpEvidence = join(root, ".tmp/web-handoff-e2e");
const publishedEvidence = join(root, "docs/screenshots/web-handoff");
const host = "127.0.0.1";
const updateEvidence =
  process.argv.slice(2).length === 1 && process.argv[2] === "--update-evidence";
const syntheticOnly = process.env.MEMORI_HANDOFF_SYNTHETIC_ONLY === "1";
if (process.argv.length !== (updateEvidence ? 3 : 2)) {
  console.error("usage: web-handoff-e2e.mjs [--update-evidence]");
  process.exit(2);
}

const viewports = [
  { width: 1440, height: 900, label: "1440x900" },
  { width: 1280, height: 800, label: "1280x800" },
  { width: 1024, height: 768, label: "1024x768" },
  { width: 390, height: 844, label: "390x844" },
  { width: 360, height: 800, label: "360x800" },
];
const modes = [
  { label: "light", colorScheme: "light" },
  { label: "dark", colorScheme: "dark" },
  { label: "high-contrast", colorScheme: "light", contrast: "more" },
  { label: "reduced-transparency", colorScheme: "light" },
  { label: "reduced-motion", colorScheme: "light", reducedMotion: "reduce" },
];
const marker = "HANDOFF_E2E_VISIBLE_MARKER";
const authorizedContextMarker = "HANDOFF_E2E_AUTHORIZED_CONTEXT";
const privateContextMarker = "HANDOFF_E2E_PRIVATE_CONTEXT";
const forbidden = ["HANDOFF_E2E_SECRET", "Bearer ", "/Users/", "tokens/"];
const required = [
  "#handoff-nav",
  "#handoff-new",
  "#handoff-list",
  "#handoff-refresh",
  "#handoff-more",
  "#handoff-status-filter",
  "#handoff-project-filter",
  "#handoff-title-filter",
  "#handoff-detail",
  "#handoff-preview",
  "#handoff-approve",
  "#handoff-revise",
  "#handoff-check-status",
  "#handoff-history",
  "#handoff-wizard",
  "#handoff-wizard-form",
  "#hw-step-details",
  "#hw-step-work",
  "#hw-step-references",
  "#hw-step-review",
  "#hw-panel-details",
  "#hw-panel-work",
  "#hw-panel-references",
  "#hw-panel-review",
  "#hw-project",
  "#hw-title",
  "#hw-target",
  "#hw-goal",
  "#hw-state",
  "#hw-budget",
  "#hw-next",
  "#hw-save",
  "#handoff-approval-confirm",
  "#hw-review-button",
  "#hw-add-decision",
  "#hw-add-task",
  "#hw-add-file",
  "#handoff-history-panel",
  "#handoff-history-list",
  "#handoff-history-more",
  "#handoff-history-close",
  "#handoff-diff",
  "#handoff-diff-meta",
  "#handoff-diff-content",
  "#handoff-back",
];
const syntheticCaseIds = [
  "malformed-list",
  "oversized-list",
  "http-failed-list",
  "timeout-list",
  "malformed-detail",
  "oversized-detail",
  "http-failed-detail",
  "timeout-detail",
  "malformed-preview",
  "oversized-preview",
  "http-failed-preview",
  "timeout-preview",
  "wrong-preview-id",
  "wrong-preview-version",
  "wrong-preview-hash",
  "wrong-preview-policy-refs",
  "malformed-history",
  "oversized-history",
  "http-failed-history",
  "timeout-history",
  "stale-cursor-vault",
  "stale-cursor-revision",
  "stale-cursor-filter",
  "stale-selection",
  "late-after-lock",
  "late-after-address-change",
  "late-after-pagehide",
  "bfcache-pageshow-purge",
  "controller-change-purge",
  "unknown-mutation-status-404",
  "unknown-mutation-status-unavailable",
  "status-committed-wrong-operation",
  "status-committed-wrong-id",
  "status-committed-wrong-version",
  "outcome-resolution-pagehide",
  "outcome-resolution-owner-clear",
];
function assert(value, message) {
  if (!value) throw new Error(message);
}
async function within(promise, ms, label) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
function capture(stream) {
  let output = "";
  stream?.on("data", (chunk) => {
    output += String(chunk).slice(0, Math.max(0, 16000 - output.length));
  });
  return () => output;
}
function webServer() {
  const assets = new Map([
    ["/", ["index.html", "text/html; charset=utf-8"]],
    ["/index.html", ["index.html", "text/html; charset=utf-8"]],
    ["/assets/index.js", ["assets/index.js", "text/javascript; charset=utf-8"]],
    ["/assets/index.css", ["assets/index.css", "text/css; charset=utf-8"]],
    ["/assets/astronaut.glb", ["assets/astronaut.glb", "model/gltf-binary"]],
    ["/assets/favicon.svg", ["assets/favicon.svg", "image/svg+xml"]],
  ]);
  let authority = "";
  const server = createServer((req, res) => {
    const fail = (status) => res.writeHead(status).end();
    if (
      req.headers.host !== authority ||
      !["GET", "HEAD"].includes(req.method ?? "")
    )
      return fail(400);
    const url = new URL(req.url ?? "/", `http://${authority}`);
    if (url.search || url.hash) return fail(404);
    if (url.pathname === "/runtime-config.json") {
      res.writeHead(204, { "cache-control": "no-store" }).end();
      return;
    }
    if (!assets.has(url.pathname)) return fail(404);
    const [file, type] = assets.get(url.pathname);
    const body = readFileSync(join(webDist, file));
    res.writeHead(200, {
      "cache-control": "no-store",
      "content-type": type,
      "content-security-policy":
        "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self' http://127.0.0.1:*; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    });
    req.method === "HEAD" ? res.end() : res.end(body);
  });
  return { server, setAuthority: (value) => (authority = value) };
}
async function startWeb() {
  for (const file of ["index.html", "assets/index.js", "assets/index.css"])
    assert(existsSync(join(webDist, file)), "built web artifacts are required");
  const web = webServer();
  await new Promise((ok, fail) => {
    web.server.once("error", fail);
    web.server.listen(0, host, ok);
  });
  const address = web.server.address();
  assert(address && typeof address === "object", "web bind failed");
  web.setAuthority(`${host}:${address.port}`);
  return { ...web, origin: `http://${host}:${address.port}` };
}
async function startDaemon(vault, origin) {
  assert(existsSync(daemonEntry), "built daemon artifact is required");
  const child = fork(daemonEntry, [], {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe", "ipc"],
    env: {
      ...process.env,
      MEMORI_VAULT_DIR: vault,
      MEMORI_HOST: host,
      MEMORI_PORT: "0",
      MEMORI_DAEMON_CREATE: "1",
      MEMORI_INIT: "1",
      MEMORI_ALLOWED_ORIGINS: origin,
      NODE_NO_WARNINGS: "1",
    },
  });
  const stderr = capture(child.stderr);
  try {
    const ready = await within(
      new Promise((ok, fail) => {
        child.on("message", (m) => m?.type === "memori-daemon-ready" && ok(m));
        child.once("exit", () => fail(new Error("daemon exited before ready")));
        child.once("error", fail);
      }),
      15000,
      "daemon readiness",
    );
    return { child, stderr, url: `http://${host}:${ready.port}` };
  } catch (error) {
    await stop(child).catch(() => {});
    throw error;
  }
}
async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, "exit");
  child.kill("SIGTERM");
  try {
    await within(exited, 3000, "daemon shutdown");
  } catch {
    child.kill("SIGKILL");
    await within(exited, 3000, "daemon forced shutdown");
  }
}
async function close(server) {
  if (server?.listening)
    await within(new Promise((ok) => server.close(ok)), 3000, "web shutdown");
}
async function api(base, token, path, method = "GET", body) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return {
    status: response.status,
    json: await response.json().catch(() => undefined),
  };
}
async function mcpReadHandoff(daemonUrl, tokenFile, handoffId) {
  assert(existsSync(mcpEntry), "built MCP artifact is required");
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [mcpEntry],
    cwd: root,
    env: {
      ...process.env,
      MEMORI_DAEMON_URL: daemonUrl,
      MEMORI_TOKEN_FILE: tokenFile,
      MEMORI_ASSISTANT_ID: "handoff_e2e_target",
      NODE_NO_WARNINGS: "1",
    },
  });
  const client = new Client({ name: "web-handoff-e2e", version: "1" });
  try {
    await within(client.connect(transport), 5000, "official MCP connection");
    const reply = await within(
      client.callTool({
        name: "memori_read_handoff",
        arguments: { handoffId },
      }),
      5000,
      "official MCP handoff read",
    );
    const text = reply.content?.[0]?.text;
    assert(
      typeof text === "string",
      "official MCP handoff read returned no text",
    );
    return JSON.parse(text);
  } finally {
    await client.close().catch(() => {});
  }
}
async function assertContextIsolation(
  daemonUrl,
  assistantToken,
  assistantTokenFile,
) {
  const authorized = await api(
    daemonUrl,
    assistantToken,
    "/v1/handoff/read",
    "POST",
    { handoffId: "handoff_e2e_authorized_context" },
  );
  assert(
    authorized.status === 200 &&
      JSON.stringify(authorized.json).includes(authorizedContextMarker),
    "intended target could not read its approved Context fixture",
  );
  assert(
    !JSON.stringify(authorized.json).includes(privateContextMarker),
    "authorized Context read leaked private fixture",
  );
  const privateRead = await api(
    daemonUrl,
    assistantToken,
    "/v1/handoff/read",
    "POST",
    { handoffId: "handoff_e2e_private_context" },
  );
  assert(
    privateRead.status === 200,
    "wrong-target handoff read did not return the normal privacy-preserving envelope",
  );
  assert(
    !JSON.stringify(privateRead.json).includes(privateContextMarker) &&
      privateRead.json?.handoff === undefined &&
      privateRead.json?.passport?.items?.length === 0,
    "wrong target received private handoff content instead of an empty envelope",
  );
  const mcp = await mcpReadHandoff(
    daemonUrl,
    assistantTokenFile,
    "handoff_e2e_authorized_context",
  );
  assert(
    JSON.stringify(mcp).includes(authorizedContextMarker) &&
      !JSON.stringify(mcp).includes(privateContextMarker),
    "official MCP Context read did not preserve target isolation",
  );
}
function mutation() {
  return `hwe2e_${crypto.randomUUID().replaceAll("-", "")}`;
}
function snapshotTree(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const path = join(directory, entry.name);
      return entry.isDirectory()
        ? snapshotTree(path).map((child) => `${entry.name}/${child}`)
        : [`${entry.name}:${readFileSync(path, "utf8")}`];
    })
    .sort();
}
async function seed(base, token) {
  const policy = await api(base, token, "/v1/owner/assistants/create", "POST", {
    mutationId: mutation(),
    assistantId: "handoff_e2e_target",
    displayName: "Handoff E2E Target",
    enabled: true,
    sensitivityCeiling: "private",
    allowedPurposes: ["handoff"],
    allowedScopes: [{ kind: "project", id: "handoff_e2e_project" }],
    allowedMemoryTypes: ["decision", "handoff"],
    defaultProjectId: "handoff_e2e_project",
    tokenBudget: 2000,
    maxItems: 8,
    requirePreview: true,
  });
  assert(policy.status === 200, `target policy seed failed (${policy.status})`);
  for (const [id, project, expiresAt] of [
    ["handoff_e2e_wrong_target", "other_project", undefined],
    ["handoff_e2e_expired", "handoff_e2e_project", "2020-01-01T00:00:00.000Z"],
  ]) {
    const result = await api(
      base,
      token,
      "/v1/owner/assistants/create",
      "POST",
      {
        mutationId: mutation(),
        assistantId: id,
        displayName: id,
        enabled: true,
        sensitivityCeiling: "private",
        allowedPurposes: ["handoff"],
        allowedScopes: [{ kind: "project", id: project }],
        allowedMemoryTypes: ["handoff"],
        defaultProjectId: project,
        tokenBudget: 2000,
        maxItems: 8,
        requirePreview: true,
        ...(expiresAt ? { expiresAt } : {}),
      },
    );
    assert(
      result.status === 200,
      `refusal policy seed failed (${result.status})`,
    );
  }
  const now = new Date().toISOString();
  for (const [id, targetAssistantId, projectId, goal] of [
    [
      "handoff_e2e_authorized_context",
      "handoff_e2e_target",
      "handoff_e2e_project",
      `${authorizedContextMarker} approved intended-target fixture`,
    ],
    [
      "handoff_e2e_private_context",
      "handoff_e2e_wrong_target",
      "handoff_e2e_project",
      `${privateContextMarker} private unauthorized fixture`,
    ],
  ]) {
    const result = await api(base, token, "/v1/admin/handoff", "POST", {
      schemaVersion: 1,
      id,
      version: 1,
      projectId,
      title: id,
      targetAssistantId,
      goal,
      currentState: "Synthetic fixture",
      completed: [],
      decisions: [],
      openTasks: [],
      blockers: [],
      constraints: [],
      failedApproaches: [],
      relevantFiles: [],
      nextRecommendedAction: "Continue browser test",
      memoryIds: [],
      tokenBudget: 200,
      status: "approved",
      createdAt: now,
      updatedAt: now,
    });
    assert(
      result.status === 201,
      `context handoff seed failed (${result.status})`,
    );
  }
}
async function unlock(page, daemonUrl, token) {
  if (await page.locator("#daemon-address").isHidden()) {
    await clickNavigation(page, "#connection-nav");
  }
  await page.locator("#daemon-address").fill(daemonUrl);
  await page.getByRole("button", { name: "Retry health check" }).click();
  const healthTitle = page.locator("#status-title");
  try {
    await healthTitle.getByText("Local route available").waitFor();
  } catch {
    const [state, title, detail, address] = await Promise.all([
      page.locator("#connection-page").getAttribute("data-health-state"),
      healthTitle.textContent(),
      page.locator("#status-detail").textContent(),
      page.locator("#daemon-address").inputValue(),
    ]);
    throw new Error(
      `health check did not settle (state=${state}; title=${JSON.stringify(title)}; detail=${JSON.stringify(detail)}; address=${JSON.stringify(address)})`,
    );
  }
  if (await page.locator("#owner-credential").isHidden()) {
    await clickNavigation(page, "#connection-nav");
  }
  await page.locator("#owner-credential").fill(token);
  await page.getByRole("button", { name: "Unlock session" }).click();
  const summary = page.locator("#owner-session-summary");
  try {
    await summary.getByText("Owner session unlocked").waitFor();
  } catch {
    const [state, title, detail] = await Promise.all([
      page.locator("#owner-form").getAttribute("data-session-state"),
      summary.textContent(),
      page.locator("#owner-session-status").textContent(),
    ]);
    throw new Error(
      `owner session did not unlock (state=${state}; title=${JSON.stringify(title)}; detail=${JSON.stringify(detail)})`,
    );
  }
}
async function assertAxe(page, label) {
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  assert(
    result.violations.length === 0,
    `${label} axe violations: ${result.violations.map((v) => v.id).join(",")}`,
  );
}
async function setField(page, selector, value) {
  await page.locator(selector).evaluate((element, next) => {
    element.value = next;
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
}
async function assertHandoffLocked(page) {
  assert(
    (await page.locator("#handoff-status").textContent()) ===
      "Owner session locked. Handoff data was cleared.",
    "handoff lock status was not retained after purge",
  );
}
async function selectDraftRow(page, title, viewport) {
  let filteredResponse = { observed: false };
  let selectionStage = "wizard-close";
  try {
    await page.locator("#handoff-wizard").waitFor({ state: "hidden" });
    selectionStage = "created-detail";
    await page
      .locator("#handoff-detail-title")
      .getByText(title, { exact: true })
      .waitFor();
    selectionStage = "visible-list";
    // An empty list has zero height even in a visible desktop pane. Only the
    // explicit mobile Back control indicates that navigation is needed.
    const back = page.locator("#handoff-back");
    if (await back.isVisible()) await back.click();
    selectionStage = "filtered-response";
    await setField(page, "#handoff-title-filter", title);
    const responsePromise = page.waitForResponse(
      (response) => {
        const url = new URL(response.url());
        return url.pathname === "/v1/owner/handoffs";
      },
      { timeout: 15000 },
    );
    await page.locator("#handoff-refresh").click();
    const response = await responsePromise;
    const body = await response.json();
    filteredResponse = {
      observed: true,
      status: response.status(),
      query: new URL(response.url()).searchParams.get("query"),
      syntheticTitles: Array.isArray(body.handoffs)
        ? body.handoffs
            .map((row) => row.title)
            .filter(
              (value) => typeof value === "string" && value.includes(marker),
            )
            .slice(0, 8)
        : [],
      more: typeof body.nextCursor === "string",
    };
    selectionStage = "select-row";
    for (let pageNumber = 0; pageNumber < 4; pageNumber++) {
      const row = page
        .locator("#handoff-list button")
        .filter({ hasText: title })
        .first();
      const found = await row
        .waitFor({ state: "visible", timeout: 3000 })
        .then(() => true)
        .catch(() => false);
      if (found) {
        await row.scrollIntoViewIfNeeded();
        await row.click();
        return;
      }
      const more = page.locator("#handoff-more");
      if (await more.isDisabled()) break;
      await more.click();
    }
    throw new Error("saved draft was not found after filtered list navigation");
  } catch {
    const detailTitle = await page
      .locator("#handoff-detail-title")
      .textContent();
    const status = await page
      .locator("#handoff-status")
      .textContent()
      .catch(() => "unavailable");
    const wizard = await page
      .locator("#handoff-wizard-status")
      .textContent()
      .catch(() => "unavailable");
    const list = await page
      .locator("#handoff-list")
      .evaluate((element) => {
        const style = getComputedStyle(element);
        return {
          hidden: element.hidden,
          display: style.display,
          visibility: style.visibility,
          rendered: element.getClientRects().length > 0,
        };
      })
      .catch(() => "unavailable");
    const renderedRows = await page
      .locator("#handoff-list button")
      .allTextContents()
      .then((rows) => rows.filter((row) => row.includes(marker)).slice(0, 8))
      .catch(() => ["unavailable"]);
    throw new Error(
      `saved draft was not selectable: desired-title=${JSON.stringify(title)} viewport=${JSON.stringify(viewport)} handoff-status=${JSON.stringify(status)} wizard-status=${JSON.stringify(wizard)} list=${JSON.stringify(list)} rendered-synthetic-rows=${JSON.stringify(renderedRows)} filtered-response=${JSON.stringify(filteredResponse)} selection-stage=${selectionStage} detail-title=${JSON.stringify(detailTitle?.includes(marker) ? detailTitle : "no synthetic title")}`,
    );
  }
}
async function fillDraft(
  page,
  title,
  target = "handoff_e2e_target",
  expiry = "",
  projectId = "handoff_e2e_project",
) {
  const values = {
    project: projectId,
    title,
    target,
    goal: `${marker} goal`,
    state: "Ready for review",
    budget: "500",
    next: "Approve after review",
    expiry,
    completed: "Created through browser",
    blockers: "No blockers",
    constraints: "Synthetic vault only",
    failed: "No failed approaches",
    memory: "",
  };
  await page
    .locator(`#hw-target option[value="${target}"]`)
    .waitFor({ state: "attached" });
  for (const [field, value] of Object.entries(values))
    await setField(page, `#hw-${field}`, value);
  await page.locator("#hw-step-work").click();
  await page.locator("#hw-add-decision").click();
  await page
    .locator("#hw-decisions-rows .hw-row")
    .last()
    .getByLabel("Decision")
    .fill("Use the browser workflow");
  await page
    .locator("#hw-decisions-rows .hw-row")
    .last()
    .getByLabel("Rationale (optional)")
    .fill("Acceptance coverage");
  await page.locator("#hw-add-task").click();
  await page
    .locator("#hw-tasks-rows .hw-row")
    .last()
    .getByLabel("Task")
    .fill("Verify workflow");
  await page
    .locator("#hw-tasks-rows .hw-row")
    .last()
    .getByLabel("Status")
    .selectOption("todo");
  await page.locator("#hw-step-references").click();
  await page.locator("#hw-add-file").click();
  await page
    .locator("#hw-files-rows .hw-row")
    .last()
    .getByLabel("Path")
    .fill("apps/web/src/handoff-ui.ts");
  await page
    .locator("#hw-files-rows .hw-row")
    .last()
    .getByLabel("Note (optional)")
    .fill("UI");
  await page.locator("#hw-step-details").click();
}
async function openSyntheticDraft(page, daemonUrl, token, label) {
  // Each synthetic caller starts from a fresh document. Avoid a second reload
  // here so the verified health transition is not raced by another bootstrap.
  await unlock(page, daemonUrl, token);
  await clickNavigation(page, "#handoff-nav");
  await page.locator("#handoff-new").click();
  await fillDraft(page, `${marker} synthetic ${label}`);
  await page.locator("#hw-review-button").click();
  await page.locator("#hw-save").click();
  await selectDraftRow(page, `${marker} synthetic ${label}`, {
    width: 1440,
    height: 900,
    label: `synthetic ${label}`,
  });
  await page
    .locator("#handoff-detail-title")
    .getByText(`${marker} synthetic ${label}`, { exact: true })
    .waitFor();
}
async function synthetic(
  page,
  daemonUrl,
  token,
  id,
  intercept,
  action,
  assertion,
  expectedHits = 1,
) {
  await openSyntheticDraft(page, daemonUrl, token, id);
  let hits = 0;
  await page.route(intercept, async (route) => {
    hits++;
    await action(route);
  });
  try {
    await assertion();
    assert(
      hits === expectedHits,
      `${id} expected ${expectedHits} intercepted requests, got ${hits}`,
    );
  } catch (error) {
    const status = await page.locator("#handoff-status").textContent();
    throw new Error(
      `synthetic ${id} failed; hits=${hits}; status=${JSON.stringify(status?.slice(0, 300))}`,
      { cause: error },
    );
  } finally {
    await page.unroute(intercept);
  }
}
function delayedPurgeRoute() {
  let resolve;
  let unexpectedError;
  const finished = new Promise((done) => {
    resolve = done;
  });
  return {
    action: async (route) => {
      try {
        await new Promise((done) => setTimeout(done, 50));
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: "{}",
        });
      } catch (error) {
        if (!String(error).includes("Route is already handled"))
          unexpectedError = error;
      } finally {
        resolve();
      }
    },
    wait: async () => {
      await finished;
      if (unexpectedError) throw unexpectedError;
    },
  };
}
async function runSyntheticMatrix({
  webOrigin,
  daemonUrl,
  token,
  evidenceDir,
}) {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1024, height: 768 },
  });
  const page = await context.newPage();
  const results = [];
  const add = async (id, intercept, action, assertion, expectedHits) => {
    await page.goto(webOrigin);
    await synthetic(
      page,
      daemonUrl,
      token,
      id,
      intercept,
      action,
      assertion,
      expectedHits,
    );
    results.push({ id, type: "synthetic-intercept", asserted: true });
  };
  try {
    await add(
      "malformed-list",
      "**/v1/owner/handoffs?*",
      (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: "{}",
        }),
      async () => {
        await page.locator("#handoff-refresh").click();
        await page
          .locator("#handoff-status")
          .getByText("Could not load handoffs")
          .waitFor();
      },
    );
    await add(
      "oversized-list",
      "**/v1/owner/handoffs?*",
      (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ padding: "x".repeat(600000) }),
        }),
      async () => {
        await page.locator("#handoff-refresh").click();
        await page
          .locator("#handoff-status")
          .getByText("Could not load handoffs")
          .waitFor();
      },
    );
    await add(
      "http-failed-list",
      "**/v1/owner/handoffs?*",
      (route) =>
        route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({
            error: { code: "internal", message: "HANDOFF_E2E_SECRET" },
          }),
        }),
      async () => {
        await page.locator("#handoff-refresh").click();
        await page
          .locator("#handoff-status")
          .getByText("Could not load handoffs")
          .waitFor();
        assert(
          !(await page.locator("body").innerText()).includes(
            "HANDOFF_E2E_SECRET",
          ),
          "raw server error leaked",
        );
      },
    );
    await add(
      "timeout-list",
      "**/v1/owner/handoffs?*",
      (route) => route.abort("timedout"),
      async () => {
        await page.locator("#handoff-refresh").click();
        await page
          .locator("#handoff-status")
          .getByText("Could not load handoffs")
          .waitFor();
      },
    );
    for (const [id, body, status] of [
      ["malformed-detail", "{}", 200],
      [
        "oversized-detail",
        JSON.stringify({ padding: "x".repeat(600000) }),
        200,
      ],
      [
        "http-failed-detail",
        JSON.stringify({ error: { message: "HANDOFF_E2E_SECRET" } }),
        500,
      ],
      ["timeout-detail", undefined, 0],
    ])
      await add(
        id,
        "**/v1/owner/handoffs/*",
        (route) =>
          status
            ? route.fulfill({ status, contentType: "application/json", body })
            : route.abort("timedout"),
        async () => {
          await page.locator("#handoff-refresh").click();
          await page.locator("#handoff-list button").first().click();
          await page
            .locator("#handoff-detail-meta")
            .getByText("could not be loaded")
            .waitFor();
          assert(
            !(await page.locator("body").innerText()).includes(
              "HANDOFF_E2E_SECRET",
            ),
            `${id} echoed raw error`,
          );
        },
      );
    for (const id of [
      "malformed-preview",
      "oversized-preview",
      "http-failed-preview",
      "wrong-preview-id",
      "wrong-preview-version",
      "wrong-preview-hash",
      "wrong-preview-policy-refs",
    ])
      await add(
        id,
        "**/approval-preview",
        async (route) => {
          if (id === "malformed-preview")
            return route.fulfill({
              status: 200,
              contentType: "application/json",
              body: "{}",
            });
          if (id === "oversized-preview")
            return route.fulfill({
              status: 200,
              contentType: "application/json",
              body: JSON.stringify({ padding: "x".repeat(600000) }),
            });
          if (id === "http-failed-preview")
            return route.fulfill({
              status: 500,
              contentType: "application/json",
              body: JSON.stringify({
                error: { message: "HANDOFF_E2E_SECRET" },
              }),
            });
          const response = await route.fetch();
          const value = await response.json();
          if (id === "wrong-preview-id") value.handoffId = "wrong_handoff";
          if (id === "wrong-preview-version") value.version += 1;
          if (id === "wrong-preview-hash")
            value.contentHash = value.contentHash.replace(
              /^./,
              value.contentHash[0] === "0" ? "1" : "0",
            );
          if (id === "wrong-preview-policy-refs")
            value.referenceCounts = {
              ...value.referenceCounts,
              eligible: value.referenceCounts.eligible + 1,
            };
          return route.fulfill({ response, body: JSON.stringify(value) });
        },
        async () => {
          await page.locator("#handoff-preview").click();
          await page
            .locator("#handoff-status")
            .getByText("Approval check was unavailable")
            .waitFor();
          assert(
            await page.locator("#handoff-approve").isDisabled(),
            `${id} enabled approval`,
          );
          assert(
            !(await page.locator("body").innerText()).includes(
              "HANDOFF_E2E_SECRET",
            ),
            `${id} echoed raw error`,
          );
        },
      );
    await add(
      "timeout-preview",
      "**/approval-preview",
      (route) => route.abort("timedout"),
      async () => {
        await page.locator("#handoff-preview").click();
        await page
          .locator("#handoff-status")
          .getByText("Approval check was unavailable")
          .waitFor();
        assert(
          await page.locator("#handoff-approve").isDisabled(),
          "timeout enabled approval",
        );
      },
    );
    for (const [id, body, status] of [
      ["malformed-history", "{}", 200],
      [
        "oversized-history",
        JSON.stringify({ padding: "x".repeat(600000) }),
        200,
      ],
      [
        "http-failed-history",
        JSON.stringify({ error: { message: "HANDOFF_E2E_SECRET" } }),
        500,
      ],
      ["timeout-history", undefined, 0],
    ])
      await add(
        id,
        "**/history?*",
        (route) =>
          status
            ? route.fulfill({ status, contentType: "application/json", body })
            : route.abort("timedout"),
        async () => {
          await page.locator("#handoff-history").click();
          await page
            .locator("#handoff-status")
            .getByText("History is unavailable")
            .waitFor();
          assert(
            !(await page.locator("body").innerText()).includes(
              "HANDOFF_E2E_SECRET",
            ),
            `${id} echoed raw error`,
          );
        },
      );
    const lateAfterLock = delayedPurgeRoute();
    await add(
      "late-after-lock",
      "**/approval-preview",
      lateAfterLock.action,
      async () => {
        await page.locator("#handoff-preview").click();
        await page.evaluate(() =>
          window.dispatchEvent(new Event("memori-owner-session-cleared")),
        );
        await lateAfterLock.wait();
        await assertHandoffLocked(page);
        assert(
          (await page.locator("#handoff-detail-content").innerText()) === "",
          "late response repopulated detail after lock",
        );
      },
    );
    const lateAfterPagehide = delayedPurgeRoute();
    await add(
      "late-after-pagehide",
      "**/approval-preview",
      lateAfterPagehide.action,
      async () => {
        await page.locator("#handoff-preview").click();
        await page.evaluate(() =>
          window.dispatchEvent(
            new PageTransitionEvent("pagehide", { persisted: false }),
          ),
        );
        await lateAfterPagehide.wait();
        await assertHandoffLocked(page);
      },
    );
    const bfcachePageshowPurge = delayedPurgeRoute();
    await add(
      "bfcache-pageshow-purge",
      "**/approval-preview",
      bfcachePageshowPurge.action,
      async () => {
        await page.locator("#handoff-preview").click();
        await page.evaluate(() =>
          window.dispatchEvent(
            new PageTransitionEvent("pageshow", { persisted: true }),
          ),
        );
        await bfcachePageshowPurge.wait();
        await assertHandoffLocked(page);
      },
    );
    const lateAfterAddressChange = delayedPurgeRoute();
    await add(
      "late-after-address-change",
      "**/approval-preview",
      lateAfterAddressChange.action,
      async () => {
        await page.locator("#handoff-preview").click();
        if (await page.locator("#daemon-address").isHidden()) {
          await clickNavigation(page, "#connection-nav");
        }
        await page.locator("#daemon-address").fill("http://127.0.0.1:1");
        await lateAfterAddressChange.wait();
        await assertHandoffLocked(page);
      },
    );
    const controllerChangePurge = delayedPurgeRoute();
    await add(
      "controller-change-purge",
      "**/approval-preview",
      controllerChangePurge.action,
      async () => {
        await page.locator("#handoff-preview").click();
        await page.locator("#handoff-refresh").click();
        await controllerChangePurge.wait();
        await page
          .locator("#handoff-status")
          .getByText(/Loaded|No handoffs/)
          .waitFor();
        assert(
          await page.locator("#handoff-approve").isDisabled(),
          "superseded controller enabled approval",
        );
      },
    );
    const unknownOutcome = async (id, statusBody, expectedText) => {
      await page.goto(webOrigin);
      await openSyntheticDraft(page, daemonUrl, token, id);
      let writes = 0,
        checks = 0;
      await page.route("**/v1/owner/handoffs/*/mutations", (route) => {
        writes++;
        return route.abort("connectionfailed");
      });
      await page.locator("#handoff-revise").click();
      await fillDraft(page, `${marker} ${id} revision`);
      await page.locator("#hw-review-button").click();
      await page.locator("#hw-save").click();
      await page
        .locator("#handoff-status")
        .getByText("Outcome unconfirmed")
        .waitFor();
      assert(
        await page.locator("#handoff-new").isDisabled(),
        `${id} allowed duplicate write`,
      );
      await page.locator("#handoff-wizard-close").click();
      await clickNavigation(page, "#handoff-nav");
      assert(
        await page.locator("#handoff-new").isDisabled(),
        `${id} navigation re-enabled a duplicate write`,
      );
      await page.route("**/v1/owner/handoff-mutations/*", (route) => {
        checks++;
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: statusBody(route),
        });
      });
      await page.locator("#handoff-check-status").click();
      await page.locator("#handoff-status").getByText(expectedText).waitFor();
      assert(
        writes === 1 && checks === 1,
        `${id} retried or skipped status check`,
      );
      assert(
        await page.locator("#handoff-new").isDisabled(),
        `${id} resolved an unbound outcome`,
      );
      await page.unroute("**/v1/owner/handoff-mutations/*");
      await page.unroute("**/v1/owner/handoffs/*/mutations");
      results.push({ id, type: "synthetic-intercept", asserted: true });
    };
    await unknownOutcome(
      "unknown-mutation-status-404",
      () => JSON.stringify({ error: { code: "not_found" } }),
      "still unconfirmed",
    );
    await unknownOutcome(
      "unknown-mutation-status-unavailable",
      () => JSON.stringify({ error: { code: "unavailable" } }),
      "still unconfirmed",
    );
    for (const lifecycle of ["pagehide", "owner-clear"]) {
      const id = `outcome-resolution-${lifecycle}`;
      await page.goto(webOrigin);
      await openSyntheticDraft(page, daemonUrl, token, id);

      let writes = 0;
      let statuses = 0;
      let heldLists = 0;
      let detailsAfterPagehide = 0;
      let pagehideFired = false;
      let mutationError;
      let listError;

      const onRequest = (request) => {
        if (request.method() === "GET") {
          const url = new URL(request.url());
          if (url.pathname.startsWith("/v1/owner/handoff-mutations/")) {
            statuses++;
          } else if (
            pagehideFired &&
            url.pathname.startsWith("/v1/owner/handoffs/") &&
            !url.pathname.includes("/mutations")
          ) {
            detailsAfterPagehide++;
          }
        }
      };
      page.on("request", onRequest);

      let signalListIntercepted;
      const listIntercepted = new Promise((resolve) => {
        signalListIntercepted = resolve;
      });
      let signalListRelease;
      const listRelease = new Promise((resolve) => {
        signalListRelease = resolve;
      });
      let signalListFinished;
      const listFinished = new Promise((resolve) => {
        signalListFinished = resolve;
      });

      try {
        await page.route("**/v1/owner/handoffs/*/mutations", async (route) => {
          writes++;
          try {
            const response = await route.fetch();
            assert(
              response.status() === 200,
              `mutation expected 200 status, got ${response.status()}`,
            );
            await route.abort("connectionfailed");
          } catch (error) {
            if (!String(error).includes("Route is already handled")) {
              mutationError = error;
            }
          }
        });

        await page.locator("#handoff-revise").click();
        await fillDraft(page, `${marker} ${id} revision`);
        await page.locator("#hw-review-button").click();
        await page.locator("#hw-save").click();
        await page
          .locator("#handoff-status")
          .getByText("Outcome unconfirmed")
          .waitFor();
        assert(
          await page.locator("#handoff-new").isDisabled(),
          `${id} allowed duplicate write`,
        );
        await page.locator("#handoff-wizard-close").click();
        await clickNavigation(page, "#handoff-nav");
        assert(
          await page.locator("#handoff-new").isDisabled(),
          `${id} navigation re-enabled a duplicate write`,
        );
        if (mutationError) throw mutationError;

        await page.route("**/v1/owner/handoffs*", async (route) => {
          const req = route.request();
          const url = new URL(req.url());
          if (req.method() !== "GET" || url.pathname !== "/v1/owner/handoffs") {
            return route.continue();
          }
          heldLists++;
          try {
            const response = await route.fetch();
            signalListIntercepted();
            await listRelease;
            await route.fulfill({ response });
          } catch (error) {
            if (!String(error).includes("Route is already handled")) {
              listError = error;
            }
          } finally {
            signalListFinished();
          }
        });

        const statusResponsePromise = page.waitForResponse((res) => {
          const url = new URL(res.url());
          return (
            res.request().method() === "GET" &&
            url.pathname.startsWith("/v1/owner/handoff-mutations/")
          );
        });

        await page.locator("#handoff-check-status").click();
        const statusResponse = await statusResponsePromise;
        assert(
          statusResponse.status() === 200,
          `status check expected 200, got ${statusResponse.status()}`,
        );

        await within(listIntercepted, 5000, "outcome list intercept");
        pagehideFired = true;
        await page.evaluate((eventKind) => {
          window.dispatchEvent(
            eventKind === "pagehide"
              ? new PageTransitionEvent("pagehide", { persisted: false })
              : new Event("memori-owner-session-cleared"),
          );
        }, lifecycle);

        signalListRelease();
        await within(listFinished, 5000, "outcome list completion");
        if (listError) throw listError;

        await page.waitForFunction(
          () =>
            new Promise((resolve) => {
              setTimeout(() => {
                resolve(
                  document.querySelector("#handoff-status")?.textContent ===
                    "Owner session locked. Handoff data was cleared." &&
                    document.querySelector("#handoff-detail-content")
                      ?.textContent === "",
                );
              }, 0);
            }),
          undefined,
          { timeout: 5000 },
        );

        assert(
          detailsAfterPagehide === 0,
          `expected 0 details after pagehide, got ${detailsAfterPagehide}`,
        );
        await assertHandoffLocked(page);
        assert(
          (await page.locator("#handoff-detail-content").textContent()) === "",
          "detail textContent was not empty",
        );
        assert(
          await page.locator("#handoff-preview").isDisabled(),
          "preview was not disabled",
        );
        assert(
          await page.locator("#handoff-revise").isDisabled(),
          "revise was not disabled",
        );
        assert(
          await page.locator("#handoff-history").isDisabled(),
          "history was not disabled",
        );
        assert(writes === 1, `expected exactly 1 write, got ${writes}`);
        assert(statuses === 1, `expected exactly 1 status, got ${statuses}`);
        assert(
          heldLists === 1,
          `expected exactly 1 held list, got ${heldLists}`,
        );

        results.push({ id, type: "synthetic-intercept", asserted: true });
      } finally {
        signalListRelease();
        page.off("request", onRequest);
        await page.unroute("**/v1/owner/handoffs*");
        await page.unroute("**/v1/owner/handoffs/*/mutations");
      }
    }

    for (const [id, operation, handoffId, version] of [
      ["status-committed-wrong-operation", "approve", "wrong_handoff", 99],
      ["status-committed-wrong-id", "revise", "wrong_handoff", 99],
      ["status-committed-wrong-version", "revise", "wrong_handoff", 999],
    ])
      await unknownOutcome(
        id,
        (route) =>
          JSON.stringify({
            kind: "owner_handoff_mutation_status",
            schema: "memori-owner-handoff-mutation-status/1",
            vaultId: "vault_e2e",
            vaultRevision: "1",
            mutationId: route.request().url().split("/").at(-1),
            operation,
            status: "committed",
            handoffId,
            version,
            contentHash: "0".repeat(64),
            appliedAt: "2020-01-01T00:00:00.000Z",
          }),
        "still unconfirmed",
      );
    for (const id of [
      "stale-cursor-vault",
      "stale-cursor-revision",
      "stale-cursor-filter",
    ]) {
      await page.goto(webOrigin);
      await openSyntheticDraft(page, daemonUrl, token, id);
      await page.route("**/v1/owner/handoffs?*", async (route) => {
        const response = await route.fetch(),
          value = await response.json();
        if (id === "stale-cursor-vault") value.vaultId = "";
        if (id === "stale-cursor-revision") value.vaultRevision = "\u0000";
        if (id === "stale-cursor-filter") {
          value.truncated = true;
          value.nextCursor = "not a canonical cursor";
        }
        await route.fulfill({ response, body: JSON.stringify(value) });
      });
      await page.locator("#handoff-refresh").click();
      await page
        .locator("#handoff-status")
        .getByText("Could not load handoffs")
        .waitFor();
      await page.unroute("**/v1/owner/handoffs?*");
      results.push({ id, type: "synthetic-intercept", asserted: true });
    }
    await page.goto(webOrigin);
    await openSyntheticDraft(page, daemonUrl, token, "stale-selection");
    await page.route("**/v1/owner/handoffs/*", async (route) => {
      const response = await route.fetch(),
        value = await response.json();
      value.handoff.id = "wrong_handoff";
      await route.fulfill({ response, body: JSON.stringify(value) });
    });
    await page.locator("#handoff-refresh").click();
    await page.locator("#handoff-list button").first().click();
    await page
      .locator("#handoff-detail-meta")
      .getByText("could not be loaded")
      .waitFor();
    await page.unroute("**/v1/owner/handoffs/*");
    results.push({
      id: "stale-selection",
      type: "synthetic-intercept",
      asserted: true,
    });
    assert(
      results.length === syntheticCaseIds.length,
      `synthetic matrix incomplete: ${results.length}/${syntheticCaseIds.length}`,
    );
    writeFileSync(
      join(evidenceDir, "synthetic-matrix.json"),
      `${JSON.stringify({ type: "synthetic-only", cases: results }, null, 2)}\n`,
    );
    return results;
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}
async function routeGuard(page, daemonUrl, counts) {
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin === new URL(daemonUrl).origin)
      counts.set(
        `${request.method()} ${url.pathname}${url.search}`,
        (counts.get(`${request.method()} ${url.pathname}${url.search}`) ?? 0) +
          1,
      );
  });
}
function assertKnownRoutes(routes) {
  const allowed = [
    /^GET \/(?:status|health)$/,
    /^GET \/local-brain$/,
    /^GET \/v1\/owner\/handoffs(?:\?.*)?$/,
    /^GET \/v1\/owner\/handoffs\/[A-Za-z0-9_-]+$/,
    /^GET \/v1\/owner\/handoffs\/[A-Za-z0-9_-]+\/approval-preview$/,
    /^GET \/v1\/owner\/handoffs\/[A-Za-z0-9_-]+\/history(?:\?.*)?$/,
    /^GET \/v1\/owner\/handoffs\/[A-Za-z0-9_-]+\/versions\/[1-9][0-9]*$/,
    /^POST \/v1\/owner\/handoffs$/,
    /^POST \/v1\/owner\/handoffs\/[A-Za-z0-9_-]+\/mutations$/,
    /^GET \/v1\/owner\/handoff-mutations\/[A-Za-z0-9_-]+$/,
    /^GET \/v1\/csrf$/,
    /^GET \/v1\/owner\/memory-map$/,
    /^GET \/v1\/owner\/assistants(?:\?.*)?$/,
    /^GET \/v1\/owner\/assistants\/[A-Za-z0-9_-]+$/,
    /^GET \/v1\/owner\/proposals(?:\?.*)?$/,
    /^POST \/v1\/owner\/memories$/,
  ];
  for (const route of routes.keys())
    assert(
      allowed.some((pattern) => pattern.test(route)),
      `unknown daemon route: ${route}`,
    );
}
async function runCell({
  webOrigin,
  daemonUrl,
  token,
  assistantTokenFile,
  vault,
  viewport,
  mode,
  evidenceDir,
}) {
  const browser = await chromium.launch({ headless: true, channel: "chrome" });
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    colorScheme: mode.colorScheme,
    reducedMotion: mode.reducedMotion ?? "no-preference",
    forcedColors: mode.label === "high-contrast" ? "active" : "none",
  });
  const page = await context.newPage();
  const routes = new Map();
  routeGuard(page, daemonUrl, routes);
  try {
    await page.goto(webOrigin, { waitUntil: "networkidle" });
    if (mode.label === "reduced-transparency") {
      const cdp = await context.newCDPSession(page);
      await cdp.send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-transparency", value: "reduce" }],
      });
    }
    await clickNavigation(page, "#settings-nav");
    const details = page.locator(".appearance-menu");
    if ((await details.count()) > 0) {
      const isOpen = await details.evaluate((el) => el.hasAttribute("open"));
      if (!isOpen) {
        await details.locator("> summary, summary").first().click();
      }
    } else {
      const summary = page.getByText("Appearance", { exact: true });
      const isOpen = await summary.evaluate(
        (el) => el.closest("details")?.hasAttribute("open") ?? true,
      );
      if (!isOpen) {
        await summary.click();
      }
    }
    if (mode.label === "high-contrast")
      await page.locator("#high-contrast").check();
    if (mode.label === "reduced-transparency")
      await page.locator("#reduced-transparency").check();
    if (mode.label === "reduced-motion")
      await page.locator("#reduced-motion").check();
    await clickNavigation(page, "#handoff-nav");
    for (const selector of required)
      await page
        .locator(selector)
        .count()
        .then((n) => assert(n === 1, `missing required selector ${selector}`));
    await unlock(page, daemonUrl, token);
    await clickNavigation(page, "#handoff-nav");
    await page.locator("#handoff-new").waitFor({ state: "visible" });
    await page.locator("#handoff-new").click();
    await page.locator("#handoff-wizard").waitFor({ state: "visible" });
    await page.locator("#handoff-wizard").press("Escape");
    await page.locator("#handoff-wizard").waitFor({ state: "hidden" });
    await page.locator("#handoff-new").focus();
    assert(
      await page
        .locator("#handoff-new")
        .evaluate((node) => document.activeElement === node),
      "Escape did not restore a usable focus target",
    );
    await page.locator("#handoff-new").click();
    await fillDraft(page, `${marker} draft ${viewport.label} ${mode.label}`);
    await page.locator("#hw-review-button").click();
    await page
      .locator("#hw-review")
      .getByText(`${marker} draft ${viewport.label} ${mode.label}`, {
        exact: true,
      })
      .waitFor();
    await page.locator("#hw-save").click();
    await selectDraftRow(
      page,
      `${marker} draft ${viewport.label} ${mode.label}`,
      `${viewport.label} ${mode.label}`,
    );
    await page
      .locator("#handoff-detail-title")
      .getByText(`${marker} draft ${viewport.label} ${mode.label}`, {
        exact: true,
      })
      .waitFor();
    await page.locator("#handoff-revise").click();
    await fillDraft(page, `${marker} revised ${viewport.label} ${mode.label}`);
    await page.locator("#hw-review-button").click();
    await page.locator("#hw-save").click();
    await page
      .locator("#handoff-detail-title")
      .getByText(`${marker} revised ${viewport.label} ${mode.label}`, {
        exact: true,
      })
      .waitFor();
    const before = await api(daemonUrl, token, "/v1/receipts"),
      auditBefore = snapshotTree(join(vault, "audit"));
    await page.locator("#handoff-preview").click();
    await page
      .locator("#handoff-status")
      .getByText("Approval check: eligible")
      .waitFor();
    const after = await api(daemonUrl, token, "/v1/receipts"),
      auditAfter = snapshotTree(join(vault, "audit"));
    assert(
      JSON.stringify(before.json) === JSON.stringify(after.json),
      "preview created an access receipt",
    );
    assert(
      JSON.stringify(auditBefore) === JSON.stringify(auditAfter),
      "preview created audit activity",
    );
    await page.locator("#handoff-approve").click();
    await page
      .locator("#handoff-approval-confirm")
      .waitFor({ state: "visible" });
    await page.locator("#handoff-approval-submit").click();
    await page.locator("#handoff-detail-meta").getByText("approved").waitFor();
    if (viewport.width === 1024 && mode.label === "light") {
      const listed = await api(daemonUrl, token, "/v1/owner/handoffs?limit=50"),
        approved = listed.json?.handoffs?.find(
          (row) =>
            row.title === `${marker} revised ${viewport.label} ${mode.label}`,
        );
      assert(
        typeof approved?.id === "string",
        "approved handoff was not discoverable for official MCP read",
      );
      const mcp = await mcpReadHandoff(
        daemonUrl,
        assistantTokenFile,
        approved.id,
      );
      assert(
        JSON.stringify(mcp).includes(marker),
        "official MCP read omitted the approved intended-target handoff",
      );
    }
    await page.locator("#handoff-history").click();
    await page.locator("#handoff-history-panel").waitFor({ state: "visible" });
    await page.locator("#handoff-history-list button").first().click();
    await page.locator("#handoff-diff").waitFor({ state: "visible" });
    await page.locator("#handoff-diff-content section").first().waitFor();
    assert(
      (await page.locator("#handoff-diff-content").innerText()).length > 0,
      "version diff is empty",
    );
    if (viewport.width <= 390) {
      await page.locator("#handoff-back").click();
      await page.locator("#handoff-history-panel").waitFor({ state: "hidden" });
    } else await page.locator("#handoff-history-close").click();
    for (const [caseId, target, expiry, projectId, expected] of [
      [
        "wrong-target-same-project",
        "handoff_e2e_wrong_target",
        "",
        "handoff_e2e_project",
        "target not authorized",
      ],
      [
        "wrong-project",
        "handoff_e2e_target",
        "",
        "handoff_e2e_other_project",
        "target not authorized",
      ],
      [
        "expired",
        "handoff_e2e_expired",
        "2020-01-01T00:00:00.000Z",
        "handoff_e2e_project",
        "handoff expired",
      ],
    ]) {
      const caseTitle = `${marker} ${caseId} ${viewport.label} ${mode.label}`;
      await page.locator("#handoff-new").click();
      await fillDraft(page, caseTitle, target, expiry, projectId);
      await page.locator("#hw-review-button").click();
      await page.locator("#hw-save").click();
      await selectDraftRow(page, caseTitle, `${viewport.label} ${mode.label}`);
      await page.locator("#handoff-preview").click();
      await page.locator("#handoff-status").getByText(expected).waitFor();
      assert(
        await page.locator("#handoff-approve").isDisabled(),
        `${caseId} enabled approval`,
      );
    }
    await page.locator("#handoff-new").click();
    await page.locator("#hw-project").fill("bad/project");
    await page.locator("#hw-title").fill(`${marker} malformed`);
    await page.locator("#hw-goal").fill("goal");
    await page.locator("#hw-state").fill("state");
    await page.locator("#hw-budget").fill("1");
    await page.locator("#hw-step-work").click();
    await page.locator("#hw-next").fill("next");
    await page.locator("#hw-review-button").click();
    await page.locator("#hw-save").click();
    await page
      .locator("#handoff-wizard-status")
      .getByText("Save failed")
      .waitFor();
    const pageText = await page.locator("body").innerText();
    for (const value of forbidden)
      assert(!pageText.includes(value), `forbidden content leaked: ${value}`);
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
      "horizontal overflow",
    );
    assert(
      await page.evaluate(
        () =>
          ![
            ...Object.entries(localStorage),
            ...Object.entries(sessionStorage),
          ].some(([key, value]) =>
            /token|credential|bearer/i.test(`${key}:${value}`),
          ),
      ),
      "credential persisted in web storage",
    );
    assertKnownRoutes(routes);
    await assertAxe(page, `${viewport.label} ${mode.label}`);
    assert(
      await page.locator("#handoff-wizard").evaluate((node) => {
        const color = getComputedStyle(node).backgroundColor;
        return color !== "rgba(0, 0, 0, 0)" && color !== "transparent";
      }),
      "handoff modal must have an opaque surface",
    );
    if (viewport.width === 1440 || viewport.width === 390) {
      await page.screenshot({
        path: join(evidenceDir, `handoff-${viewport.label}-${mode.label}.png`),
        fullPage: true,
      });
      await page.locator("#handoff-wizard").screenshot({
        path: join(
          evidenceDir,
          `handoff-modal-${viewport.label}-${mode.label}.png`,
        ),
      });
    }
    return {
      viewport: viewport.label,
      mode: mode.label,
      axeViolations: 0,
      routes: Object.fromEntries(routes),
    };
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}
async function main() {
  rmSync(tmpEvidence, { recursive: true, force: true });
  mkdirSync(tmpEvidence, { recursive: true });
  const vault = mkdtempSync(join(tmpdir(), "memori-handoff-e2e-"));
  chmodSync(vault, 0o700);
  let web;
  let daemon;
  const cells = [];
  let evidence;
  let screenshots = [];
  try {
    web = await startWeb();
    daemon = await startDaemon(vault, web.origin);
    const token = readFileSync(join(vault, "tokens/owner"), "utf8").trim();
    await seed(daemon.url, token);
    const assistantTokenFile = join(vault, "tokens", "handoff_e2e_target");
    assert(
      existsSync(assistantTokenFile),
      "target assistant token was not created",
    );
    await assertContextIsolation(
      daemon.url,
      readFileSync(assistantTokenFile, "utf8").trim(),
      assistantTokenFile,
    );
    if (!syntheticOnly)
      for (const viewport of viewports)
        for (const mode of modes) {
          console.log(`handoff cell ${viewport.label} ${mode.label}`);
          cells.push(
            await runCell({
              webOrigin: web.origin,
              daemonUrl: daemon.url,
              token,
              assistantTokenFile,
              vault,
              viewport,
              mode,
              evidenceDir: tmpEvidence,
            }),
          );
        }
    const syntheticCases = await runSyntheticMatrix({
      webOrigin: web.origin,
      daemonUrl: daemon.url,
      token,
      evidenceDir: tmpEvidence,
    });
    screenshots = cells.flatMap((cell) =>
      cell.viewport === "1440x900" || cell.viewport === "390x844"
        ? [
            `handoff-${cell.viewport}-${cell.mode}.png`,
            `handoff-modal-${cell.viewport}-${cell.mode}.png`,
          ]
        : [],
    );
    assert(
      cells.length === (syntheticOnly ? 0 : viewports.length * modes.length),
      `viewport/mode matrix incomplete: ${cells.length}`,
    );
    assert(
      syntheticCases.length === syntheticCaseIds.length,
      `synthetic matrix incomplete: ${syntheticCases.length}`,
    );
    evidence = {
      gate: "web-handoff-e2e",
      coverage: !syntheticOnly,
      viewports: viewports.length,
      modes: modes.length,
      cells,
      syntheticCases,
      cleanup: "pending",
    };
    writeFileSync(
      join(tmpEvidence, "web-handoff-e2e.json"),
      `${JSON.stringify(evidence, null, 2)}\n`,
    );
    writeFileSync(
      join(tmpEvidence, ".manifest"),
      ["web-handoff-e2e.json", "synthetic-matrix.json", ...screenshots].join(
        "\n",
      ),
    );
  } finally {
    await Promise.allSettled([close(web?.server), stop(daemon?.child)]);
    rmSync(vault, { recursive: true, force: true });
  }
  assert(evidence, "gate did not produce evidence");
  const completed = { ...evidence, cleanup: "completed" };
  writeFileSync(
    join(tmpEvidence, "web-handoff-e2e.json"),
    `${JSON.stringify(completed, null, 2)}\n`,
  );
  if (updateEvidence) {
    mkdirSync(publishedEvidence, { recursive: true });
    for (const name of [
      "web-handoff-e2e.json",
      "synthetic-matrix.json",
      ...screenshots,
    ])
      copyFileSync(join(tmpEvidence, name), join(publishedEvidence, name));
    const gate = join(root, "release-evidence/handoff-ui/browser-gate.json");
    mkdirSync(dirname(gate), { recursive: true });
    writeFileSync(gate, `${JSON.stringify(completed, null, 2)}\n`);
  }
  return completed;
}
try {
  const evidence = await main();
  console.log(JSON.stringify({ ...evidence, cleanup: "completed" }));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
