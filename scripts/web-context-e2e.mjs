import { AxeBuilder } from "@axe-core/playwright";
import { fork } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { ensureNavigationVisible, clickNavigation } from "./web-navigation.mjs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
if (args.some((arg) => arg !== "--update-evidence"))
  throw new Error("unknown argument");
const updateEvidence = args.includes("--update-evidence");
const daemonEntry = join(root, "apps/daemon/dist/server.js");
const mcpEntry = join(root, "apps/mcp/dist/index.js");
const webDist = join(root, "apps/web/dist");
const canonicalShots = join(root, "docs/screenshots/web-context");
const shots = join(root, ".tmp", "web-context-e2e");
const host = "127.0.0.1";
const assistantId = "context_e2e_assistant";
const assistantName = "CONTEXT_E2E_ASSISTANT";
const visibleMarker = "CONTEXT_E2E_VISIBLE_SYNTHETIC";
const hiddenMarker = "CONTEXT_E2E_HIDDEN_SYNTHETIC";
const query = "context e2e synthetic retrieval";
const handoffProjectId = "context_e2e_project";
const authorizedHandoffMarker = "CONTEXT_E2E_AUTHORIZED_HANDOFF";
const wrongTargetHandoffMarker = "CONTEXT_E2E_WRONG_TARGET_HANDOFF";
const viewports = [
  { width: 1440, height: 900, label: "1440x900" },
  { width: 1280, height: 800, label: "1280x800" },
  { width: 1024, height: 768, label: "1024x768", journey: true },
  { width: 390, height: 844, label: "390x844", shot: "mobile" },
  { width: 360, height: 800, label: "360x800" },
];
const appearances = [
  { label: "light", colorScheme: "light", contrast: "no-preference" },
  { label: "dark", colorScheme: "dark", contrast: "no-preference" },
  { label: "high-contrast", colorScheme: "light", contrast: "more" },
  {
    label: "reduced-transparency",
    colorScheme: "light",
    contrast: "no-preference",
  },
  { label: "reduced-motion", colorScheme: "light", contrast: "no-preference" },
];

function assert(value, message) {
  if (!value) throw new Error(message);
}
function mutationId() {
  return `ctx_${randomBytes(12).toString("hex")}`;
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
  let text = "";
  stream?.on("data", (chunk) => {
    if (text.length < 8000) text += String(chunk).slice(0, 8000 - text.length);
  });
  return () => text;
}
function staticWebServer() {
  const assets = new Map([
    ["/", ["index.html", "text/html; charset=utf-8"]],
    ["/index.html", ["index.html", "text/html; charset=utf-8"]],
    ["/assets/index.js", ["assets/index.js", "text/javascript; charset=utf-8"]],
    ["/assets/index.css", ["assets/index.css", "text/css; charset=utf-8"]],
    ["/assets/astronaut.glb", ["assets/astronaut.glb", "model/gltf-binary"]],
    ["/assets/favicon.svg", ["assets/favicon.svg", "image/svg+xml"]],
  ]);
  let expectedHost = "";
  const server = createServer((req, res) => {
    const fail = (status) => res.writeHead(status).end();
    if (req.headers.host !== expectedHost) return fail(400);
    if (req.method !== "GET" && req.method !== "HEAD") return fail(405);
    let url;
    try {
      url = new URL(req.url ?? "", `http://${expectedHost}`);
    } catch {
      return fail(400);
    }
    if (url.search !== "") return fail(404);
    if (url.pathname === "/runtime-config.json") {
      res.writeHead(204, { "cache-control": "no-store" }).end();
      return;
    }
    const asset = assets.get(url.pathname);
    if (!asset) return fail(404);
    const body = readFileSync(join(webDist, asset[0]));
    res.writeHead(200, {
      "cache-control": "no-store",
      "content-security-policy":
        "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' http://127.0.0.1:*; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      "content-type": asset[1],
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    });
    if (req.method === "HEAD") res.end();
    else res.end(body);
  });
  return { server, setHost: (value) => (expectedHost = value) };
}
async function startWeb() {
  for (const path of ["index.html", "assets/index.js", "assets/index.css"])
    assert(existsSync(join(webDist, path)), "built web artifacts are required");
  const instance = staticWebServer();
  await new Promise((resolveReady, reject) => {
    instance.server.once("listening", resolveReady);
    instance.server.once("error", reject);
    instance.server.listen(0, host);
  });
  const address = instance.server.address();
  assert(address && typeof address === "object", "web bind unavailable");
  const authority = `${host}:${address.port}`;
  instance.setHost(authority);
  return { ...instance, origin: `http://${authority}` };
}
async function closeServer(server) {
  if (server?.listening)
    await within(
      new Promise((resolveClose) => server.close(resolveClose)),
      3000,
      "web shutdown",
    );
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
  const ready = await within(
    new Promise((resolveReady, reject) => {
      child.on("message", (message) => {
        if (message?.type === "memori-daemon-ready") resolveReady(message);
      });
      child.once("exit", () => reject(new Error("daemon exited before ready")));
      child.once("error", reject);
    }),
    5000,
    "daemon readiness",
  );
  return {
    child,
    stderr: capture(child.stderr),
    url: `http://${host}:${ready.port}`,
  };
}
async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, "exit");
  child.kill("SIGTERM");
  await within(exited, 3000, "daemon shutdown");
}
async function api(url, token, path, method = "GET", body) {
  const response = await fetch(`${url}${path}`, {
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
async function mcpPreview(daemonUrl, tokenFile) {
  assert(existsSync(mcpEntry), "built MCP artifact is required");
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [mcpEntry],
    cwd: root,
    env: {
      ...process.env,
      MEMORI_DAEMON_URL: daemonUrl,
      MEMORI_TOKEN_FILE: tokenFile,
      MEMORI_ASSISTANT_ID: assistantId,
      NODE_NO_WARNINGS: "1",
    },
  });
  const client = new Client({ name: "web-context-e2e", version: "1" });
  try {
    await within(client.connect(transport), 5000, "official MCP connection");
    const reply = await within(
      client.callTool({
        name: "memori_context_preview",
        arguments: { query, purpose: "research" },
      }),
      5000,
      "official MCP context preview",
    );
    const text = reply.content?.[0]?.text;
    assert(typeof text === "string", "official MCP preview returned no text");
    return JSON.parse(text);
  } finally {
    await client.close().catch(() => {});
  }
}
async function seed(daemonUrl, ownerToken) {
  const profile = await api(
    daemonUrl,
    ownerToken,
    "/v1/owner/assistants/create",
    "POST",
    {
      mutationId: mutationId(),
      assistantId,
      displayName: assistantName,
      enabled: true,
      sensitivityCeiling: "private",
      allowedScopes: [
        { kind: "global" },
        { kind: "project", id: handoffProjectId },
      ],
      allowedMemoryTypes: ["preference", "reference"],
      allowedPurposes: ["research", "handoff"],
      defaultProjectId: handoffProjectId,
      tokenBudget: 800,
      maxItems: 8,
      requirePreview: true,
    },
  );
  assert(profile.status === 200, `assistant seed failed (${profile.status})`);
  for (const [id, enabled, expiresAt] of [
    ["context_e2e_disabled", false, undefined],
    ["context_e2e_expired", true, "2020-01-01T00:00:00.000Z"],
  ]) {
    const state = await api(
      daemonUrl,
      ownerToken,
      "/v1/owner/assistants/create",
      "POST",
      {
        mutationId: mutationId(),
        assistantId: id,
        displayName: id,
        enabled,
        sensitivityCeiling: "private",
        allowedScopes: [{ kind: "global" }],
        allowedMemoryTypes: ["preference"],
        allowedPurposes: ["research"],
        tokenBudget: 8,
        maxItems: 8,
        requirePreview: true,
        ...(expiresAt === undefined ? {} : { expiresAt }),
      },
    );
    assert(state.status === 200, `profile state seed failed (${state.status})`);
  }
  for (const [title, canonicalText, sensitivity] of [
    ["Visible context fixture", `${visibleMarker} ${query}.`, "normal"],
    [
      "Hidden hostile fixture",
      `<img src=x onerror=alert(1)> ${hiddenMarker}`,
      "highly_sensitive",
    ],
  ]) {
    const memory = await api(
      daemonUrl,
      ownerToken,
      "/v1/owner/memories/create",
      "POST",
      {
        mutationId: mutationId(),
        title,
        canonicalText,
        type: "preference",
        scope: { kind: "global" },
        sensitivity,
        sharing: {
          defaultDecision: "allow",
          allowedAssistantIds: [assistantId],
          deniedAssistantIds: [],
          allowedPurposes: ["research"],
          deniedPurposes: [],
          allowedProjectIds: [],
        },
      },
    );
    assert(
      memory.status === 200,
      `synthetic memory seed failed (${memory.status})`,
    );
  }
  const now = new Date().toISOString();
  for (const [id, targetAssistantId, marker] of [
    ["context_e2e_authorized_handoff", assistantId, authorizedHandoffMarker],
    [
      "context_e2e_wrong_target_handoff",
      "context_e2e_other",
      wrongTargetHandoffMarker,
    ],
  ]) {
    const handoff = await api(
      daemonUrl,
      ownerToken,
      "/v1/admin/handoff",
      "POST",
      {
        schemaVersion: 1,
        id,
        version: 1,
        projectId: handoffProjectId,
        title: `${id} title`,
        targetAssistantId,
        goal: `${marker} approved active handoff`,
        currentState: "Synthetic handoff fixture is ready.",
        completed: [],
        decisions: [],
        openTasks: [],
        blockers: [],
        constraints: [],
        failedApproaches: [],
        relevantFiles: [],
        nextRecommendedAction: "Continue the synthetic Context Passport test.",
        memoryIds: [],
        tokenBudget: 200,
        status: "approved",
        createdAt: now,
        updatedAt: now,
      },
    );
    assert(
      handoff.status === 201,
      `synthetic handoff seed failed (${handoff.status})`,
    );
  }
}
async function axe(page, label) {
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  assert(
    result.violations.length === 0,
    `${label} axe violations: ${result.violations
      .map(
        (violation) =>
          `${violation.id}=${violation.nodes
            .map((node) => node.target.join(" "))
            .join("|")}`,
      )
      .join(", ")}`,
  );
  return result.violations.length;
}
async function unlock(page, daemonUrl, ownerToken) {
  await clickNavigation(page, "#connection-nav");
  await page.locator("#daemon-address").fill(daemonUrl);
  await page.getByRole("button", { name: "Retry health check" }).click();
  await page.locator("#owner-credential").fill(ownerToken);
  await page.getByRole("button", { name: "Unlock session" }).click();
  await clickNavigation(page, "#assistant-nav");
  await page
    .locator("#assistant-status-title")
    .getByText("Assistant Profiles active")
    .waitFor();
}
async function selectProfile(page) {
  assert(
    (await page.locator("#context-passport-nav").textContent()) ===
      "Context Passport" &&
      !(await page
        .locator("#context-passport-nav")
        .evaluate((node) => node.classList.contains("nav-locked"))),
    "unlocked Context Passport navigation is not discoverable",
  );
  await clickNavigation(page, "#context-passport-nav");
  await page
    .locator('#context-passport a[href="#assistant-profiles"]')
    .first()
    .click();
  const row = page.locator(".assistant-row").filter({ hasText: assistantName });
  await row.click();
  await page
    .locator('#assistant-detail-panel[data-detail-state="ready"]')
    .waitFor();
  await page.locator("#assistant-context-preview-btn").click();
  await page
    .locator("#assistant-context-preview-modal")
    .waitFor({ state: "visible" });
  assert(
    (await page.locator("#assistant-context-preview-profile").textContent()) ===
      `Selected profile: ${assistantName} (${assistantId})`,
    "composer did not identify the selected assistant profile",
  );
}
async function assertRefusingProfile(page, id) {
  await page.locator(`.assistant-row[data-assistant-id="${id}"]`).click();
  await page
    .locator('#assistant-detail-panel[data-detail-state="ready"]')
    .waitFor();
  await page.locator("#assistant-context-preview-btn").click();
  await page
    .locator("#assistant-context-preview-modal")
    .waitFor({ state: "visible" });
  await page
    .locator("#assistant-context-preview-status")
    .getByText(
      "This profile is disabled or expired. Context Passport composition is unavailable until its profile state is restored.",
    )
    .waitFor();
  await page.locator("#as-context-submit").click();
  await page
    .locator("#assistant-context-preview-status")
    .getByText(
      "This profile is disabled or expired, so no Context Passport can be composed.",
    )
    .waitFor();
  await page.locator("#assistant-context-preview-close").click();
  await page
    .locator("#assistant-context-preview-modal")
    .waitFor({ state: "hidden" });
}
async function submit(page) {
  await page.locator("#as-context-query").fill(query);
  await page.locator("#as-context-purpose").fill("research");
  assert(
    (await page.locator("#assistant-context-preview-profile").textContent()) ===
      `Selected profile: ${assistantName} (${assistantId})`,
    "input edits cleared the selected assistant profile identity",
  );
  await page.locator("#as-context-submit").click();
  await page
    .locator("#assistant-context-preview-status")
    .getByText("Exact Context Passport composed")
    .waitFor();
  assert(
    (await page.locator("#assistant-context-preview-profile").textContent()) ===
      `Selected profile: ${assistantName} (${assistantId})`,
    "compose cleared the selected assistant profile identity",
  );
}
function contextCounters(requests) {
  const out = {
    csrf: 0,
    ownerPreview: 0,
    profileDetail: 0,
    profileList: 0,
    unknown: 0,
  };
  for (const request of requests) {
    if (request.method === "GET" && request.pathname === "/v1/csrf") out.csrf++;
    else if (
      request.method === "POST" &&
      request.pathname === `/v1/owner/assistants/${assistantId}/context-preview`
    )
      out.ownerPreview++;
    else if (
      request.method === "GET" &&
      /^\/v1\/owner\/assistants\/[A-Za-z0-9_-]+$/.test(request.pathname)
    )
      out.profileDetail++;
    else if (
      request.method === "GET" &&
      request.pathname === "/v1/owner/assistants"
    )
      out.profileList++;
    else out.unknown++;
  }
  return out;
}
async function checkStorage(page, token, label) {
  const state = await page.evaluate(() => ({
    local: { ...localStorage },
    session: { ...sessionStorage },
    cookie: document.cookie,
  }));
  assert(
    Object.values(state.local).every(
      (value) =>
        !String(value).includes(token) &&
        !String(value).includes(visibleMarker),
    ),
    `${label} browser storage retained secret or memory`,
  );
  assert(
    Object.keys(state.session).length === 0,
    `${label} session storage was not empty`,
  );
  assert(
    !state.cookie.includes("csrf"),
    `${label} exposed CSRF cookie to web origin`,
  );
}
async function runViewport({
  daemonUrl,
  ownerToken,
  assistantToken,
  assistantTokenFile,
  webOrigin,
  viewport,
  appearance,
}) {
  const browser = await chromium.launch({ headless: true, channel: "chrome" });
  const context = await browser.newContext({
    viewport,
    colorScheme: appearance.colorScheme,
    reducedMotion:
      appearance.label === "reduced-motion" ? "reduce" : "no-preference",
    forcedColors: appearance.label === "high-contrast" ? "active" : "none",
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const page = await context.newPage();
  if (appearance.label === "reduced-transparency") {
    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-transparency", value: "reduce" }],
    });
  }
  const errors = [];
  const requests = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("request", (request) => {
    if (request.url().startsWith(daemonUrl))
      requests.push({
        method: request.method(),
        pathname: new URL(request.url()).pathname,
      });
  });
  try {
    await page.goto(`${webOrigin}/`, { waitUntil: "networkidle" });
    await clickNavigation(page, "#settings-nav");
    const appearanceMenu = page.locator(".appearance-menu");
    if (!(await appearanceMenu.evaluate((node) => node.open))) {
      await appearanceMenu.locator("summary").click();
    }
    if (appearance.label === "high-contrast")
      await page.locator("#high-contrast").check();
    if (appearance.label === "reduced-transparency")
      await page.locator("#reduced-transparency").check();
    if (appearance.label === "reduced-motion")
      await page.locator("#reduced-motion").check();
    await clickNavigation(page, "#assistant-nav");
    await unlock(page, daemonUrl, ownerToken);
    await clickNavigation(page, "#assistant-nav");
    const start = requests.length;
    if (viewport.journey && appearance.label === "light") {
      for (const id of ["context_e2e_disabled", "context_e2e_expired"]) {
        const previewsBefore = contextCounters(
          requests.slice(start),
        ).ownerPreview;
        await assertRefusingProfile(page, id);
        assert(
          contextCounters(requests.slice(start)).ownerPreview ===
            previewsBefore,
          `${id} browser refusal sent a Context Passport request`,
        );
      }
    }
    await selectProfile(page);
    await axe(page, `${viewport.label} ${appearance.label} preview form`);
    await submit(page);
    await axe(page, `${viewport.label} ${appearance.label} populated preview`);
    if (viewport.journey && appearance.label === "light") {
      let markdown = await page
        .locator("#assistant-context-preview-view .assistant-context-markdown")
        .first()
        .textContent();
      assert(
        markdown?.includes(visibleMarker),
        "owner preview omitted allowed synthetic memory",
      );
      assert(
        !markdown?.includes(hiddenMarker),
        "owner preview exposed hidden synthetic memory",
      );
      await page.locator("#assistant-context-preview-copy").click();
      assert(
        (await page.evaluate(() => navigator.clipboard.readText())) ===
          markdown,
        "copy control did not write the exact assembled Markdown",
      );
      await page.locator("#assistant-context-preview-close").click();
      await page
        .locator("#assistant-context-preview-modal")
        .waitFor({ state: "hidden" });
      assert(
        (await page
          .locator("#assistant-context-preview-view")
          .textContent()) === "",
        "close retained hidden Context Passport DOM",
      );
      await page.locator("#assistant-context-preview-btn").click();
      await submit(page);
      markdown = await page
        .locator("#assistant-context-preview-view .assistant-context-markdown")
        .first()
        .textContent();
      assert(
        (await page.locator(`#assistant-context-preview-view img`).count()) ===
          0,
        "hostile text became active DOM",
      );
      const noOwnerReceipt = await api(daemonUrl, ownerToken, "/v1/receipts");
      assert(
        noOwnerReceipt.status === 200 && noOwnerReceipt.json.length === 0,
        "owner Context Passport preview must not create a receipt",
      );
      const direct = await api(
        daemonUrl,
        assistantToken,
        "/v1/preview",
        "POST",
        { query, purpose: "research" },
      );
      assert(
        direct.status === 200,
        "official assistant context preview failed",
      );
      assert(
        direct.json?.passport?.markdown === markdown,
        "owner preview Markdown differed from assistant delivery",
      );
      const mcp = await mcpPreview(daemonUrl, assistantTokenFile);
      assert(
        mcp?.passport?.markdown === markdown,
        "official memori_context_preview Markdown differed from owner preview",
      );
      assert(
        JSON.stringify(mcp?.passport) === JSON.stringify(direct.json?.passport),
        "owner, MCP, and assistant preview passport structure/items/hash differed",
      );
      const clamped = await api(
        daemonUrl,
        assistantToken,
        "/v1/preview",
        "POST",
        { query, purpose: "research", tokenBudget: 20000 },
      );
      assert(
        clamped.status === 200 &&
          clamped.json?.passport?.estimatedTokens <= 800,
        "requested budget did not clamp to policy budget",
      );
      const tiny = await api(daemonUrl, assistantToken, "/v1/preview", "POST", {
        query,
        purpose: "research",
        tokenBudget: 1,
      });
      assert(
        tiny.status === 200 &&
          tiny.json?.passport?.items?.length === 0 &&
          tiny.json?.passport?.budgetExceeded === true,
        "tiny budget did not trim whole Context Passport items",
      );
      const structured = await page
        .locator("#assistant-context-preview-view .assistant-context-markdown")
        .last()
        .textContent();
      assert(
        JSON.stringify(JSON.parse(structured ?? "null")) ===
          JSON.stringify(direct.json?.passport?.structure),
        "visible structured passport differed from server structure",
      );
      const rationale = await page
        .locator("p.assistant-context-inclusion-rationale")
        .allTextContents();
      const placement = await page
        .locator("p.assistant-context-inclusion-placement")
        .allTextContents();
      const metadata = await page
        .locator("p.assistant-context-inclusion-meta")
        .allTextContents();
      assert(
        rationale.length === direct.json?.passport?.items?.length &&
          rationale.every((text) => text.startsWith("Rationale: ")) &&
          placement.length === rationale.length &&
          metadata.length === rationale.length,
        "included Context Passport rows omitted validated rationale or metadata",
      );
      assert(
        (
          await page.locator("#assistant-context-preview-view").textContent()
        )?.includes(direct.json?.passport?.payloadHash) === true,
        "owner preview payload hash differed from assistant delivery",
      );
      const search = await api(
        daemonUrl,
        assistantToken,
        "/v1/search",
        "POST",
        { query, purpose: "research" },
      );
      assert(
        search.status === 200 &&
          JSON.stringify(search.json?.passport) ===
            JSON.stringify(direct.json?.passport),
        "assistant search Context Passport differed from actual preview delivery",
      );
      await page.locator("#as-context-project").fill(handoffProjectId);
      await page.locator("#as-context-handoff").check();
      await submit(page);
      const handoffMarkdown = await page
        .locator("#assistant-context-preview-view .assistant-context-markdown")
        .first()
        .textContent();
      assert(
        handoffMarkdown?.includes(authorizedHandoffMarker) === true &&
          handoffMarkdown.includes(wrongTargetHandoffMarker) === false,
        "browser preview did not include only the authorized active handoff",
      );
      const handoffDirect = await api(
        daemonUrl,
        assistantToken,
        "/v1/preview",
        "POST",
        {
          query,
          purpose: "research",
          projectId: handoffProjectId,
          includeActiveHandoff: true,
        },
      );
      assert(
        handoffDirect.status === 200 &&
          handoffDirect.json?.passport?.markdown === handoffMarkdown &&
          handoffDirect.json?.passport?.markdown?.includes(
            wrongTargetHandoffMarker,
          ) === false,
        "authorized active handoff browser preview differed from assistant delivery",
      );
      await page.locator("#as-context-handoff").uncheck();
      await page.locator("#as-context-project").fill("");
      await submit(page);
      await page.screenshot({
        path: join(shots, "web-context-desktop-preview.png"),
      });
      await page
        .locator("#assistant-context-preview-modal .modal-card")
        .evaluate((node) => {
          node.scrollTop = node.scrollHeight;
        });
      await page.screenshot({
        path: join(shots, "web-context-desktop-output.png"),
      });
      await page.evaluate(() => {
        window.__contextCopyResolve = undefined;
        navigator.clipboard.writeText = () =>
          new Promise((resolve) => {
            window.__contextCopyResolve = resolve;
          });
      });
      await page.locator("#assistant-context-preview-copy").click();
      await page.locator("#as-context-query").fill(`${query} changed`);
      await page.evaluate(() => window.__contextCopyResolve?.());
      await page.waitForTimeout(25);
      assert(
        !(await page.locator("#assistant-context-preview-copy").isEnabled()),
        "input change did not invalidate copy",
      );
      assert(
        !(
          await page.locator("#assistant-context-preview-view").textContent()
        ).includes(visibleMarker),
        "late clipboard completion restored invalidated preview output",
      );
      assert(
        (await page
          .locator("#assistant-context-preview-status")
          .textContent()) ===
          "Preview inputs changed. Compose a new exact passport.",
        "late clipboard completion changed the invalidation status",
      );
      for (const invalidation of ["input"]) {
        let releaseDelayedResponse;
        let signalDelayedRequest;
        const delayedResponse = new Promise((resolveDelayed) => {
          releaseDelayedResponse = resolveDelayed;
        });
        const delayedRequestStarted = new Promise((resolveStarted) => {
          signalDelayedRequest = resolveStarted;
        });
        let delayedRequestSeen = false;
        const routePattern = `**/v1/owner/assistants/${assistantId}/context-preview`;
        await page.route(routePattern, async (route) => {
          delayedRequestSeen = true;
          signalDelayedRequest();
          await delayedResponse;
          await route.continue().catch(() => {});
        });
        await page.locator("#as-context-query").fill(query);
        await page.locator("#as-context-submit").click();
        await within(delayedRequestStarted, 3000, "delayed input interception");
        assert(
          delayedRequestSeen,
          `delayed ${invalidation} request was not intercepted`,
        );
        await page.locator("#as-context-query").fill(`${query} delayed`);
        releaseDelayedResponse();
        await page.waitForTimeout(50);
        await page.unroute(routePattern);
        assert(
          !(
            await page.locator("#assistant-context-preview-view").textContent()
          ).includes(visibleMarker),
          `delayed response after ${invalidation} repopulated Context Passport output`,
        );
        assert(
          (await page
            .locator("#assistant-context-preview-status")
            .textContent()) ===
            "Preview inputs changed. Compose a new exact passport.",
          "delayed response changed the input invalidation status",
        );
        await page.locator("#as-context-query").fill(query);
        await submit(page);
      }
      await page.locator("#assistant-context-preview-close").click();
      await page
        .locator("#assistant-context-preview-modal")
        .waitFor({ state: "hidden" });
      for (const closer of [
        () => page.keyboard.press("Escape"),
        () => page.locator("#as-context-cancel").click(),
        () => page.locator("#assistant-context-preview-close").click(),
        () =>
          page
            .locator("#assistant-context-preview-backdrop")
            .click({ position: { x: 2, y: 2 } }),
      ]) {
        await page.locator("#assistant-context-preview-btn").click();
        await page
          .locator("#assistant-context-preview-modal")
          .waitFor({ state: "visible" });
        await closer();
        await page
          .locator("#assistant-context-preview-modal")
          .waitFor({ state: "hidden" });
        assert(
          (await page
            .locator("#assistant-context-preview-view")
            .textContent()) === "",
          "closing Context Passport retained hidden Context Passport DOM",
        );
      }
      const mutation = await api(
        daemonUrl,
        ownerToken,
        `/v1/owner/assistants/${assistantId}/mutation`,
        "POST",
        {
          operation: "update",
          mutationId: mutationId(),
          expectedPolicyVersion: 1,
          patch: { tokenBudget: 700 },
        },
      );
      assert(mutation.status === 200, "synthetic policy mutation failed");
      await page.locator("#assistant-refresh-btn").click();
      await page
        .locator(".assistant-row")
        .filter({ hasText: assistantName })
        .waitFor();
      assert(
        (await page.locator("#assistant-context-preview-modal").isVisible()) ===
          false,
        "profile refresh retained a Context Passport modal after policy mutation",
      );
      await selectProfile(page);
      await submit(page);
      await page.evaluate(() => {
        window.__contextCopyReject = undefined;
        navigator.clipboard.writeText = () =>
          new Promise((_, reject) => {
            window.__contextCopyReject = reject;
          });
      });
      let releaseLockDelayedResponse;
      let signalLockDelayedRequest;
      const lockDelayedResponse = new Promise((resolveDelayed) => {
        releaseLockDelayedResponse = resolveDelayed;
      });
      const lockDelayedRequestStarted = new Promise((resolveStarted) => {
        signalLockDelayedRequest = resolveStarted;
      });
      let lockDelayedRequestSeen = false;
      const lockRoutePattern = `**/v1/owner/assistants/${assistantId}/context-preview`;
      await page.route(lockRoutePattern, async (route) => {
        lockDelayedRequestSeen = true;
        signalLockDelayedRequest();
        await lockDelayedResponse;
        await route.continue().catch(() => {});
      });
      await page.locator("#as-context-submit").click();
      await within(
        lockDelayedRequestStarted,
        3000,
        "delayed Lock interception",
      );
      assert(
        lockDelayedRequestSeen,
        "delayed Lock request was not intercepted",
      );
      await page.locator("#assistant-context-preview-close").click();
      await page
        .locator("#assistant-context-preview-modal")
        .waitFor({ state: "hidden" });
      await page.getByRole("button", { name: "Lock", exact: true }).click();
      releaseLockDelayedResponse();
      await page.waitForTimeout(50);
      await page.unroute(lockRoutePattern);
      assert(
        (await page.locator("#assistant-list > li").count()) === 0,
        "Lock during delayed response retained assistant data",
      );
      assert(
        (await page.locator("#assistant-context-preview-modal").isVisible()) ===
          false,
        "Lock during delayed response retained Context Passport modal",
      );
    }
    if (viewport.shot && appearance.label === "light") {
      await page.screenshot({
        path: join(shots, `web-context-${viewport.shot}.png`),
      });
      await page
        .locator("#assistant-context-preview-modal .modal-card")
        .evaluate((node) => {
          node.scrollTop = node.scrollHeight;
        });
      await page.screenshot({
        path: join(shots, `web-context-${viewport.shot}-output.png`),
      });
    }
    await checkStorage(
      page,
      ownerToken,
      `${viewport.label} ${appearance.label}`,
    );
    assert(
      errors.length === 0,
      `${viewport.label} ${appearance.label} page errors`,
    );
    const counters = contextCounters(requests.slice(start));
    const expectedCounters =
      viewport.journey && appearance.label === "light"
        ? {
            csrf: 8,
            ownerPreview: 8,
            profileDetail: 4,
            profileList: 1,
            unknown: 0,
          }
        : {
            csrf: 1,
            ownerPreview: 1,
            profileDetail: 1,
            profileList: 0,
            unknown: 0,
          };
    for (const [name, expected] of Object.entries(expectedCounters))
      assert(
        counters[name] === expected,
        `${viewport.label} ${appearance.label} ${name}=${counters[name]}, expected ${expected}`,
      );
    return { axe: 0, counters };
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}
async function main() {
  mkdirSync(shots, { recursive: true });
  const vault = mkdtempSync(join(tmpdir(), "memori-context-e2e-"));
  chmodSync(vault, 0o700);
  const web = await startWeb();
  let daemon;
  let evidence;
  try {
    daemon = await startDaemon(vault, web.origin);
    const ownerToken = readFileSync(join(vault, "tokens/owner"), "utf8").trim();
    await seed(daemon.url, ownerToken);
    const assistantToken = readFileSync(
      join(vault, "tokens", assistantId),
      "utf8",
    ).trim();
    for (const id of ["context_e2e_disabled", "context_e2e_expired"])
      assert(
        (
          await api(
            daemon.url,
            ownerToken,
            `/v1/owner/assistants/${id}/context-preview`,
            "POST",
            { purpose: "research" },
          )
        ).status === 403,
        `${id} did not fail closed`,
      );
    const receiptsBefore = await api(daemon.url, ownerToken, "/v1/receipts");
    assert(
      receiptsBefore.status === 200 && receiptsBefore.json.length === 0,
      "seed unexpectedly created an access receipt",
    );
    const results = [];
    for (const viewport of viewports)
      for (const appearance of appearances)
        results.push({
          viewport: viewport.label,
          mode: appearance.label,
          ...(await runViewport({
            daemonUrl: daemon.url,
            ownerToken,
            assistantToken,
            assistantTokenFile: join(vault, "tokens", assistantId),
            webOrigin: web.origin,
            viewport,
            appearance,
          })),
        });
    const receipts = await api(daemon.url, ownerToken, "/v1/receipts");
    assert(
      receipts.json.length === 8 &&
        JSON.stringify(receipts.json.map((receipt) => receipt.operation)) ===
          JSON.stringify([
            "preview",
            "read_handoff",
            "read_handoff",
            "preview",
            "preview",
            "preview",
            "search",
            "preview",
          ]),
      `assistant receipt count or operations changed unexpectedly (actual=${receipts.json.length}, operations=${receipts.json.map((receipt) => receipt.operation).join(",")})`,
    );
    evidence = {
      gate: "web-context-e2e",
      viewports: viewports.length,
      modes: appearances.length,
      journeys: 1,
      axeViolations: 0,
      assistantReceipts: receipts.json.length,
      cases: results,
    };
  } finally {
    const cleanup = await Promise.allSettled([
      closeServer(web.server),
      stop(daemon?.child),
    ]);
    rmSync(vault, { recursive: true, force: true });
    assert(
      cleanup.every((result) => result.status === "fulfilled"),
      "owned process cleanup failed",
    );
  }
  return evidence;
}
try {
  const evidence = await main();
  if (updateEvidence) cpSync(shots, canonicalShots, { recursive: true });
  console.log(JSON.stringify({ ...evidence, cleanup: "completed" }));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
