import { AxeBuilder } from "@axe-core/playwright";
import { fork } from "node:child_process";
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

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
if (args.some((arg) => arg !== "--update-evidence"))
  throw new Error("unknown argument");
const updateEvidence = args.includes("--update-evidence");
const daemonEntry = join(root, "apps/daemon/dist/server.js");
const webDist = join(root, "apps/web/dist");
const canonicalShots = join(root, "docs/screenshots/web-activity");
const shots = join(root, ".tmp", "web-activity-e2e");
const host = "127.0.0.1";
const pageLimit = 25;
const vaultId = "vault_activity_e2e";
const vaultRevision = "1";
const cursor = "activity_e2e_opaque_cursor";
const cursorTwo = "activity_e2e_second_opaque_cursor";
const forbidden = [
  "ACTIVITY_DENIED_RECORD_TEXT",
  "ACTIVITY_RAW_REQUEST_BODY",
  "ACTIVITY_OWNER_TOKEN",
  "/Users/private/activity",
  cursor,
  cursorTwo,
];
const viewports = [
  { width: 1440, height: 900, label: "1440x900" },
  { width: 1280, height: 800, label: "1280x800" },
  { width: 1024, height: 768, label: "1024x768", deep: true },
  { width: 390, height: 844, label: "390x844", mobile: true },
  { width: 360, height: 800, label: "360x800" },
];
const modes = [
  { label: "light", theme: "light" },
  { label: "dark", theme: "dark" },
  { label: "high-contrast", theme: "light", highContrast: true },
  {
    label: "reduced-transparency",
    theme: "light",
    reducedTransparency: true,
  },
  { label: "reduced-motion", theme: "light", reducedMotion: true },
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
    if (output.length < 16_384)
      output += String(chunk).slice(0, 16_384 - output.length);
  });
  return () => output;
}
function staticServer() {
  const assets = new Map([
    ["/", ["index.html", "text/html; charset=utf-8"]],
    ["/index.html", ["index.html", "text/html; charset=utf-8"]],
    ["/assets/index.js", ["assets/index.js", "text/javascript; charset=utf-8"]],
    ["/assets/index.css", ["assets/index.css", "text/css; charset=utf-8"]],
    ["/assets/astronaut.glb", ["assets/astronaut.glb", "model/gltf-binary"]],
    ["/assets/favicon.svg", ["assets/favicon.svg", "image/svg+xml"]],
  ]);
  let authority = "";
  const server = createServer((request, response) => {
    const fail = (status) => response.writeHead(status).end();
    if (request.headers.host !== authority) return fail(400);
    if (request.method !== "GET" && request.method !== "HEAD") return fail(405);
    let url;
    try {
      url = new URL(request.url ?? "", `http://${authority}`);
    } catch {
      return fail(400);
    }
    if (url.search || url.hash) return fail(404);
    if (url.pathname === "/runtime-config.json") {
      response.writeHead(204, { "cache-control": "no-store" }).end();
      return;
    }
    const asset = assets.get(url.pathname);
    if (!asset) return fail(404);
    const body = readFileSync(join(webDist, asset[0]));
    response.writeHead(200, {
      "cache-control": "no-store",
      "content-security-policy":
        "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' http://127.0.0.1:*; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      "content-type": asset[1],
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    });
    if (request.method === "HEAD") response.end();
    else response.end(body);
  });
  return { server, setAuthority: (value) => (authority = value) };
}
async function startWeb() {
  for (const file of ["index.html", "assets/index.js", "assets/index.css"])
    assert(existsSync(join(webDist, file)), "built web artifacts are required");
  const web = staticServer();
  await within(
    new Promise((resolveReady, reject) => {
      web.server.once("listening", resolveReady);
      web.server.once("error", reject);
      web.server.listen(0, host);
    }),
    3000,
    "web readiness",
  );
  const address = web.server.address();
  assert(address && typeof address === "object", "web address unavailable");
  const authority = `${host}:${address.port}`;
  web.setAuthority(authority);
  return { ...web, origin: `http://${authority}` };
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
  return { child, stderr, url: `http://${host}:${ready.port}` };
}
async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, "exit");
  child.kill("SIGTERM");
  await within(exited, 3000, "daemon shutdown");
}
async function closeServer(server) {
  if (server?.listening)
    await within(
      new Promise((resolveClose) => server.close(resolveClose)),
      3000,
      "web shutdown",
    );
}
async function api(base, token, path) {
  const response = await fetch(`${base}${path}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  return { status: response.status, value: await response.json() };
}

const h = (character) => character.repeat(64);
const timestamp = (day) =>
  `2026-09-${String(day).padStart(2, "0")}T12:00:00.000Z`;
const sharedId = h("d");
const hostilePurpose =
  '<img src=x onerror="document.body.dataset.pwned=1"><a href="javascript:alert(1)">HOSTILE_PURPOSE</a>';
const receipt = (operation, id, purpose = "synthetic browser acceptance") => ({
  kind: "receipt",
  id,
  timestamp: timestamp(operation === "preview" ? 1 : 2),
  assistantId: "activity_e2e_assistant",
  operation,
  declaredPurpose: purpose,
  policyId: "activity_e2e_policy",
  policyVersion: 3,
  vaultRevision,
  returnedCount: 2,
  redactedCount: 1,
  omittedCount: 1,
  payloadHash: h("a"),
  estimatedTokens: 42,
  durationMs: 7,
});
const rows = [
  receipt("preview", sharedId, hostilePurpose),
  receipt("deliver", "receipt_delivery"),
  {
    kind: "audit_event",
    id: sharedId,
    timestamp: timestamp(3),
    eventType: "index_rebuild",
    actor: "owner",
    counts: { entries: 0 },
  },
  {
    kind: "portable_export",
    id: h("1"),
    state: "recorded_attempt",
    planHash: h("2"),
    outputHash: h("3"),
    preparedAt: timestamp(4),
  },
  {
    kind: "portable_import",
    id: h("4"),
    transactionId: `ptx_${"5".repeat(32)}`,
    planHash: h("6"),
    state: "cleanup_pending",
    preparedAt: timestamp(5),
    admittedAt: timestamp(6),
    committedAt: timestamp(7),
  },
  {
    kind: "backup_artifact",
    id: h("7"),
    filenameHash: h("8"),
    fileHash: h("9"),
    vaultId,
    sourceRevision: 1,
    byteLength: 128,
  },
  {
    kind: "isolated_restore",
    id: h("b"),
    planHash: h("b"),
    restorePlanHash: h("c"),
    fileHash: h("d"),
    sourceRevision: 1,
    recordCount: 4,
    policyCount: 2,
    tombstoneCount: 1,
    status: "complete",
  },
  {
    kind: "owner_memory_mutation",
    id: h("e"),
    mutationId: h("e"),
    operation: "create",
    status: "committed",
    appliedAt: timestamp(8),
    memoryId: "activity_memory",
    version: 1,
    contentHash: h("f"),
  },
  {
    kind: "owner_assistant_mutation",
    id: h("0"),
    mutationId: h("0"),
    assistantId: "activity_e2e_assistant",
    operation: "disable",
    status: "committed",
    policyVersion: 4,
    appliedAt: timestamp(9),
  },
  {
    kind: "operational_event",
    id: h("1"),
    observedAt: timestamp(10),
    operationKind: "portable_export",
    operationId: h("2"),
    state: "published",
    planHash: h("2"),
    outputHash: h("3"),
  },
];
const coverage = {
  historicalComplete: false,
  receipts: {
    scope: "full_bounded_log",
    capturedCount: 2,
    entryLimit: 10000,
    byteLimit: 8388608,
  },
  auditEvents: {
    scope: "full_bounded_log",
    capturedCount: 2,
    entryLimit: 10000,
    byteLimit: 8388608,
  },
  portableExport: { scope: "recent_recorded_attempts", limit: 32 },
  portableImport: {
    scope: "current_journal_plus_recent_checkpoint",
    recentLimit: 32,
    pendingLimit: 1,
  },
  backupArtifact: {
    scope: "current_artifacts",
    directory: "present",
    artifactLimit: 32,
    aggregateByteLimit: 67108864,
  },
  isolatedRestore: {
    scope: "current_prepared_registry",
    registry: "present",
    planLimit: 32,
    statuses: "current_configured_destination_proof",
  },
  ownerMemoryMutation: { scope: "recent_durable_outcomes", limit: 32 },
  ownerAssistantMutation: { scope: "recent_durable_outcomes", limit: 32 },
};
function normalized(url) {
  const result = {};
  for (const [key, value] of url.searchParams) {
    if (key === "includeOperational") result[key] = value === "true";
    else if (key === "limit" || key === "policyVersion")
      result[key] = Number(value);
    else result[key] = value;
  }
  return result;
}
function listBody(url, activityRows = rows, overrides = {}) {
  return {
    kind: "owner_activity_list",
    schema: "memori-owner-activity-list/2",
    vaultId,
    vaultRevision,
    normalizedFilters: normalized(url),
    coverage,
    activities: activityRows,
    ...overrides,
  };
}
function detailBody(row) {
  const activity =
    row.kind === "receipt"
      ? {
          ...row,
          returnedRefs: [
            { memoryId: "activity_memory_a", version: 1 },
            { memoryId: "activity_memory_b", version: 2 },
          ],
          redactedMemoryIds: ["activity_memory_redacted"],
          omittedReasonCounts: { policy_denied: 1 },
          queryHash: h("b"),
        }
      : row;
  return {
    kind: "owner_activity_detail",
    schema:
      row.kind === "receipt" || row.kind === "audit_event"
        ? "memori-owner-activity-detail/1"
        : "memori-owner-activity-detail/2",
    vaultId,
    vaultRevision,
    activity,
  };
}
function activityPath(url) {
  const match = /^\/v1\/owner\/activity\/([^/]+)\/([^/]+)$/.exec(url.pathname);
  return match
    ? { kind: decodeURIComponent(match[1]), id: decodeURIComponent(match[2]) }
    : undefined;
}
function counters() {
  return {
    list: 0,
    detail: 0,
    posts: 0,
    unknownActivity: 0,
    bootstrap: 0,
    unknownRoutes: 0,
  };
}
async function unlock(page, daemonUrl, ownerToken) {
  if (await page.locator("#daemon-address").isHidden()) {
    await clickNavigation(page, "#connection-nav");
  }
  await page.locator("#daemon-address").fill(daemonUrl);
  await page.getByRole("button", { name: "Retry health check" }).click();
  if (await page.locator("#owner-credential").isHidden()) {
    await clickNavigation(page, "#connection-nav");
  }
  await page.locator("#owner-credential").fill(ownerToken);
  await page.getByRole("button", { name: "Unlock session" }).click();
  await page.locator('#owner-form[data-session-state="unlocked"]').waitFor();
}
async function appearance(page, mode) {
  await clickNavigation(page, "#settings-nav");
  const menu = page.locator(".appearance-menu");
  if ((await menu.count()) > 0) {
    const isOpen = await menu.evaluate((el) => el.hasAttribute("open"));
    if (!isOpen) {
      await menu.locator("> summary, summary").first().click();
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
  await page.locator("#theme").selectOption(mode.theme);
  if (mode.highContrast) await page.locator("#high-contrast").check();
  if (mode.reducedTransparency)
    await page.locator("#reduced-transparency").check();
  if (mode.reducedMotion) await page.locator("#reduced-motion").check();
  await clickNavigation(page, "#activity-nav");
  assert(
    (await page.locator("html").getAttribute("data-theme")) === mode.theme,
    `${mode.label} theme was not applied`,
  );
  if (mode.highContrast)
    assert(
      (await page.locator("html").getAttribute("data-high-contrast")) ===
        "true",
      "high contrast was not applied",
    );
  if (mode.reducedTransparency)
    assert(
      (await page.locator("html").getAttribute("data-reduced-transparency")) ===
        "true",
      "reduced transparency was not applied",
    );
  if (mode.reducedMotion)
    assert(
      (await page.locator("html").getAttribute("data-reduced-motion")) ===
        "true",
      "reduced motion was not applied",
    );
}
async function axe(page, label) {
  const result = await new AxeBuilder({ page }).analyze();
  assert(
    result.violations.length === 0,
    `${label} axe: ${result.violations
      .map(
        (item) =>
          `${item.id} [${(item.nodes ?? [])
            .map(
              (node) =>
                `target: ${Array.isArray(node.target) ? node.target.join(", ") : node.target} | summary: ${node.failureSummary}`,
            )
            .join("; ")}]`,
      )
      .join(" | ")}`,
  );
}
async function assertNoOverflow(page, label) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  assert(!overflow, `${label} has horizontal overflow`);
}
async function assertPrivatePurged(page, marker) {
  const text = (await page.locator("body").textContent()) ?? "";
  assert(!text.includes(marker), `${marker} survived private purge`);
  assert(
    (await page.locator("#activity-list > li").count()) === 0,
    "rows survived private purge",
  );
  assert(
    (await page.locator("#activity-assistant").inputValue()) === "",
    "filters survived private purge",
  );
  assert(
    (await page
      .locator("#activity-detail")
      .getAttribute("data-detail-state")) === "idle",
    "detail survived private purge",
  );
}

async function runCell({ webOrigin, daemonUrl, ownerToken, viewport, mode }) {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport,
    colorScheme: mode.theme,
    reducedMotion: mode.reducedMotion ? "reduce" : "no-preference",
    forcedColors: mode.highContrast ? "active" : "none",
  });
  const page = await context.newPage();
  const count = counters();
  const requests = [];
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("request", (request) => {
    if (!request.url().startsWith(daemonUrl)) return;
    const url = new URL(request.url());
    requests.push({
      method: request.method(),
      path: url.pathname,
      search: url.search,
    });
    if (url.pathname === "/v1/owner/activity") {
      if (request.method() === "GET") count.list++;
      else count.posts++;
    } else if (url.pathname.startsWith("/v1/owner/activity/")) {
      if (request.method() === "GET") count.detail++;
      else count.posts++;
    } else if (
      url.pathname === "/health" ||
      url.pathname === "/status" ||
      url.pathname === "/local-brain" ||
      url.pathname === "/v1/csrf" ||
      url.pathname === "/v1/owner/memory-map" ||
      url.pathname.startsWith("/v1/owner/proposals") ||
      url.pathname.startsWith("/v1/owner/memories") ||
      url.pathname.startsWith("/v1/owner/assistants")
    )
      count.bootstrap++;
    else count.unknownRoutes++;
  });
  const routePattern = `${daemonUrl}/v1/owner/activity**`;
  await page.route(routePattern, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() !== "GET") {
      count.posts++;
      return route.fulfill({ status: 405, body: "" });
    }
    if (url.pathname === "/v1/owner/activity")
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(listBody(url)),
      });
    const pair = activityPath(url);
    const row =
      pair &&
      rows.find((item) => item.kind === pair.kind && item.id === pair.id);
    if (!row) {
      count.unknownActivity++;
      return route.fulfill({
        status: 404,
        contentType: "application/json",
        body: "{}",
      });
    }
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(detailBody(row)),
    });
  });
  try {
    await page.goto(`${webOrigin}/`, { waitUntil: "networkidle" });
    await appearance(page, mode);
    assert(
      count.list === 0 && count.detail === 0,
      "locked page requested Activity",
    );
    await unlock(page, daemonUrl, ownerToken);
    assert(
      count.list === 0 && count.detail === 0,
      "unlock eagerly requested Activity",
    );
    await clickNavigation(page, "#activity-nav");
    await page.waitForTimeout(100);
    process.stderr.write(
      `activity initial ${viewport.label} ${mode.label}: ${await page.locator("#activity-section").getAttribute("data-activity-state")} ${(await page.locator("#activity-status").textContent()) ?? ""}\n`,
    );
    await page
      .locator('#activity-section[data-activity-state="ready"]')
      .waitFor();
    assert(
      count.list === 1,
      `enter Activity list count=${count.list}, expected 1`,
    );
    const first = requests.find((item) => item.path === "/v1/owner/activity");
    assert(
      first?.search.includes("includeOperational=true") &&
        first.search.includes(`limit=${pageLimit}`),
      "default list was not explicit v2",
    );
    assert(
      (await page.locator("#activity-list > li").count()) === rows.length,
      "all valid row branches did not render",
    );
    const body = (await page.locator("body").textContent()) ?? "";
    for (const label of [
      "Assistant preview",
      "Assistant delivery",
      "Recorded attempt",
      "Time unavailable",
      "Observed",
      "Applied",
    ])
      assert(body.includes(label), `missing Activity terminology: ${label}`);
    assert(
      (await page.locator("body img").count()) === 0 &&
        !(await page.locator("body").getAttribute("data-pwned")),
      "hostile Activity text became active DOM",
    );
    assert(
      !forbidden.some((marker) => body.includes(marker)),
      "private or cursor marker rendered",
    );
    assert(
      ((await page.locator("#activity-coverage").textContent()) ?? "").includes(
        "67108864",
      ),
      "backup aggregate byte coverage was not displayed",
    );
    await axe(page, `${viewport.label} ${mode.label}`);
    await assertNoOverflow(page, `${viewport.label} ${mode.label}`);
    const controls = await page
      .locator(
        "#activity-section button, #activity-section input, #activity-section select",
      )
      .evaluateAll((nodes) =>
        nodes
          .filter((node) => !node.disabled && !node.hidden)
          .map((node) => ({
            width: node.getBoundingClientRect().width,
            height: node.getBoundingClientRect().height,
          })),
      );
    assert(
      controls.every((box) => box.width >= 44 && box.height >= 44),
      `${viewport.label} ${mode.label} has sub-44px Activity controls`,
    );
    assert(errors.length === 0, `${viewport.label} ${mode.label} page errors`);
    assert(
      count.unknownRoutes === 0 && count.unknownActivity === 0,
      `${viewport.label} ${mode.label} used an unknown route`,
    );
    const permittedBootstrap = new Set([
      "GET /health",
      "GET /status",
      "GET /local-brain",
      "GET /v1/csrf",
      "GET /v1/owner/memory-map",
      "GET /v1/owner/proposals",
      "POST /v1/owner/proposals",
      "GET /v1/owner/memories",
      "POST /v1/owner/memories",
      "GET /v1/owner/assistants",
      "POST /v1/owner/assistants",
    ]);
    for (const request of requests) {
      if (
        request.path === "/v1/owner/activity" ||
        request.path.startsWith("/v1/owner/activity/")
      )
        continue;
      assert(
        permittedBootstrap.has(`${request.method} ${request.path}`),
        `unexpected bootstrap pair ${request.method} ${request.path}`,
      );
    }
    const suffix = `${viewport.label}-${mode.label}`;
    if ((viewport.deep || viewport.mobile) && mode.label === "light")
      await page.screenshot({
        path: join(shots, `activity-list-${suffix}.png`),
        fullPage: true,
      });
    if (viewport.label === "1440x900")
      await page.screenshot({
        path: join(shots, `activity-mode-${mode.label}.png`),
        fullPage: true,
      });
    if (viewport.label === "1440x900" && mode.label === "light")
      await page.locator("#activity-section").screenshot({
        path: join(shots, "activity-section-1440x900.png"),
      });
    return {
      viewport: viewport.label,
      mode: mode.label,
      axeViolations: 0,
      ...count,
    };
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

async function deepJourney({ webOrigin, daemonUrl, ownerToken }) {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1024, height: 768 },
  });
  const page = await context.newPage();
  const count = counters();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  const seenLists = [];
  const seenDetails = [];
  const deferred = [];
  const caseIds = [];
  const mark = (id) => {
    caseIds.push(id);
    process.stderr.write(`activity deep case ${id}\n`);
  };
  let scenario = "normal";
  let pageNumber = 1;
  let threePageChain = false;
  const defer = (route, body) =>
    deferred.push(() =>
      route
        .fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(body),
        })
        .catch(() => {}),
    );
  await page.route(`${daemonUrl}/v1/owner/activity**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() !== "GET") {
      count.posts++;
      return route.fulfill({ status: 405, body: "" });
    }
    const pair = activityPath(url);
    if (pair) {
      count.detail++;
      seenDetails.push(pair);
      const row = rows.find(
        (item) => item.kind === pair.kind && item.id === pair.id,
      );
      if (!row) return route.fulfill({ status: 404, body: "{}" });
      const body = detailBody(row);
      if (scenario.startsWith("delay-detail")) return defer(route, body);
      if (scenario === "stale-detail")
        body.activity = {
          ...row,
          ...(row.kind === "backup_artifact"
            ? { byteLength: 129 }
            : { id: `${row.id}_changed` }),
        };
      if (scenario === "malformed-detail") body.extra = true;
      if (scenario === "reordered-detail")
        body.activity = Object.fromEntries(
          Object.entries(body.activity).reverse(),
        );
      if (scenario === "auth")
        return route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({
            error: { code: "unauthorized", message: "unauthorized" },
          }),
        });
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(body),
      });
    }
    count.list++;
    seenLists.push(normalized(url));
    let body = listBody(
      url,
      pageNumber === 1 ? rows : [rows[pageNumber - 1]],
      pageNumber === 1
        ? { nextCursor: cursor }
        : pageNumber === 2 && threePageChain
          ? { nextCursor: cursorTwo }
          : {},
    );
    if (scenario === "delay-list-invalid-failure")
      return deferred.push(() =>
        route
          .fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({
              error: { code: "internal_error", message: "delayed failure" },
            }),
          })
          .catch(() => {}),
      );
    if (scenario.startsWith("delay-list")) return defer(route, body);
    if (scenario === "stale-revision") body.vaultRevision = "2";
    if (scenario === "stale-vault") body.vaultId = "vault_changed";
    if (scenario === "stale-coverage")
      body.coverage = { ...coverage, historicalComplete: true };
    if (scenario === "stale-filters")
      body.normalizedFilters = {
        includeOperational: true,
        limit: pageLimit,
        assistantId: "changed",
      };
    if (scenario === "malformed") body.extra = true;
    if (scenario === "oversized")
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ pad: "x".repeat(524289) }),
      });
    if (scenario === "http" || scenario === "reject-third")
      return route.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({
          error: { code: "invalid_cursor", message: "invalid cursor" },
        }),
      });
    if (scenario === "auth")
      return route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({
          error: { code: "unauthorized", message: "unauthorized" },
        }),
      });
    if (scenario === "timeout") return;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  });
  const waitReady = () =>
    page.locator('#activity-section[data-activity-state="ready"]').waitFor();
  const refresh = async () => {
    await page.locator("#activity-refresh").click();
    await page.waitForTimeout(30);
  };
  try {
    mark("bootstrap-and-selection");
    await page.goto(`${webOrigin}/`, { waitUntil: "networkidle" });
    await unlock(page, daemonUrl, ownerToken);
    await clickNavigation(page, "#activity-nav");
    await waitReady();
    const initialLists = count.list;
    const previewLink = page
      .getByRole("link", { name: /Context Passport/i })
      .last();
    await ensureNavigationVisible(page, previewLink);
    await previewLink.focus();
    assert(
      count.list === initialLists && count.detail === 0,
      "owner preview affordance prefetched Activity",
    );
    const sharedReceipt = page.locator(
      `[data-activity-kind="receipt"][data-activity-id="${sharedId}"]`,
    );
    const sharedEvent = page.locator(
      `[data-activity-kind="audit_event"][data-activity-id="${sharedId}"]`,
    );
    await sharedReceipt.hover();
    await sharedReceipt.focus();
    assert(count.detail === 0, "hover/focus prefetched detail");
    await sharedReceipt.click();
    await page.locator('#activity-detail[data-detail-state="ready"]').waitFor();
    assert(
      seenDetails.at(-1).kind === "receipt",
      "same-id receipt selected wrong kind",
    );
    let detailText =
      (await page.locator("#activity-detail").textContent()) ?? "";
    for (const marker of [
      h("a"),
      "Returned references",
      "Omission summary",
      "policy_denied",
    ])
      assert(detailText.includes(marker), `receipt detail omitted ${marker}`);
    assert(
      !forbidden.some((marker) => detailText.includes(marker)),
      "receipt detail leaked forbidden content",
    );
    await page.locator("#activity-detail-back").click();
    assert(
      await sharedReceipt.evaluate((node) => node === document.activeElement),
      "detail Back did not restore row focus",
    );
    await sharedEvent.click();
    await page.locator('#activity-detail[data-detail-state="ready"]').waitFor();
    assert(
      seenDetails.at(-1).kind === "audit_event",
      "same-id event selected wrong kind",
    );
    await page.locator("#activity-detail-title").focus();
    assert(
      await page
        .locator("#activity-detail-title")
        .evaluate((node) => node === document.activeElement),
      "detail evidence did not move focus away from the skip link",
    );
    await page.waitForTimeout(50);
    await page.screenshot({
      path: join(shots, "activity-desktop-detail.png"),
      fullPage: true,
    });
    await page.evaluate(() => {
      const section = document.querySelector("#activity-section");
      if (!(section instanceof HTMLElement)) throw new Error("missing section");
      window.scrollTo(0, section.getBoundingClientRect().top + window.scrollY);
    });
    assert(
      await page
        .locator("#activity-detail-title")
        .evaluate((node) => node === document.activeElement),
      "scrolling detail evidence changed focused heading",
    );
    const detailSection = await page.locator("#activity-section").boundingBox();
    assert(detailSection, "ready detail section has no capture bounds");
    await page.screenshot({
      path: join(shots, "activity-section-detail-1024x768.png"),
      clip: detailSection,
    });
    await page.locator("#activity-detail").press("Escape");
    assert(
      await sharedEvent.evaluate((node) => node === document.activeElement),
      "Escape did not restore row focus",
    );
    mark("busy-and-cached-pagination");
    scenario = "delay-list-initial-busy";
    await page.locator("#activity-refresh").click();
    const listRegion = page.locator("#activity-list").locator("..");
    assert(
      (await listRegion.getAttribute("aria-busy")) === "true",
      "page-one request did not expose list busy state",
    );
    scenario = "normal";
    deferred.shift()?.();
    await waitReady();
    assert(
      (await listRegion.getAttribute("aria-busy")) === "false",
      "settled page-one request left list busy",
    );
    pageNumber = 2;
    const beforeNext = count.list;
    scenario = "delay-list-next-busy";
    await page.locator("#activity-page-next").click();
    assert(
      (await listRegion.getAttribute("aria-busy")) === "true",
      "Next did not expose list busy state",
    );
    scenario = "normal";
    deferred.shift()?.();
    await page
      .locator("#activity-list")
      .getByText("Assistant delivery")
      .waitFor();
    await page.waitForFunction(
      () =>
        document
          .querySelector("#activity-list-region")
          ?.getAttribute("aria-busy") === "false",
      undefined,
      { timeout: 2_000 },
    );
    assert(
      count.list === beforeNext + 1 && seenLists.at(-1).cursor === cursor,
      "Next did not use exact cursor once",
    );
    const beforeBack = count.list;
    await page.locator("#activity-page-back").click();
    assert(
      count.list === beforeBack &&
        (await page.locator("#activity-list > li").count()) === rows.length,
      "Back was not cached locally",
    );
    await page.locator("#activity-page-next").click();
    assert(
      count.list === beforeBack &&
        (await page
          .locator("#activity-list")
          .getByText("Assistant delivery")
          .count()) === 1,
      "cached Next issued a GET or failed to restore page 2",
    );
    await page.locator("#activity-page-back").click();
    pageNumber = 1;
    mark("terminal-third-page-cursor-stays-disabled");
    threePageChain = true;
    await page.locator("#activity-refresh").click();
    await waitReady();
    pageNumber = 2;
    await page.locator("#activity-page-next").click();
    await page
      .locator("#activity-list")
      .getByText("Assistant delivery")
      .waitFor();
    pageNumber = 3;
    scenario = "reject-third";
    await page.locator("#activity-page-next").click();
    await page
      .locator('#activity-section[data-activity-state="refresh-required"]')
      .waitFor();
    const rejectedThirdCount = count.list;
    scenario = "normal";
    await page.locator("#activity-page-back").click();
    assert(
      await page.locator("#activity-page-next").isDisabled(),
      "Back re-enabled navigation after a rejected page-3 cursor",
    );
    await page.locator("#activity-page-next").dispatchEvent("click");
    await page.waitForTimeout(25);
    assert(
      count.list === rejectedThirdCount,
      "disabled navigation retried a rejected page-3 cursor",
    );
    pageNumber = 1;
    await page.locator("#activity-refresh").click();
    await waitReady();
    assert(
      count.list === rejectedThirdCount + 1,
      "explicit Refresh did not start a new chain after cursor rejection",
    );
    threePageChain = false;
    mark("filters-and-stale-responses");
    for (const [selector, value, key] of [
      ["#activity-kind", "receipt", "kind"],
      ["#activity-assistant", "activity_filter_assistant", "assistantId"],
      ["#activity-operation", "search", "operation"],
      ["#activity-project", "activity_project", "projectId"],
      ["#activity-policy-version", "7", "policyVersion"],
      ["#activity-event-type", "activity_event", "eventType"],
    ]) {
      const control = page.locator(selector);
      if (await control.evaluate((node) => node instanceof HTMLSelectElement))
        await control.selectOption(value);
      else {
        await control.fill(value);
        await control.dispatchEvent("change");
      }
      await page.waitForTimeout(25);
      assert(
        seenLists.at(-1)[key] === (key === "policyVersion" ? 7 : value),
        `filter ${key} was not requested`,
      );
    }
    await page.locator("#activity-kind").selectOption("owner_memory_mutation");
    await page.locator("#activity-mutation-operation").selectOption("delete");
    await page.waitForTimeout(25);
    assert(
      seenLists.at(-1).mutationOperation === "delete",
      "mutationOperation filter was not separate",
    );
    await page.locator("#activity-kind").selectOption("operational_event");
    await page.waitForTimeout(25);
    assert(
      seenLists.at(-1).kind === "operational_event",
      "operational event filter missing",
    );
    await page.locator("#activity-from").fill("2026-09-01T08:00");
    await page.locator("#activity-to").fill("2026-09-02T08:00");
    await page.locator("#activity-to").dispatchEvent("change");
    await page.waitForTimeout(25);
    assert(
      typeof seenLists.at(-1).from === "string" &&
        seenLists.at(-1).from.endsWith("Z") &&
        typeof seenLists.at(-1).to === "string",
      "date filters were not canonical UTC",
    );
    await page.screenshot({
      path: join(shots, "activity-desktop-filters.png"),
      fullPage: true,
    });
    await page.locator("#activity-clear").click();
    await page.waitForTimeout(25);
    const all = seenLists.at(-1);
    assert(
      JSON.stringify(all) ===
        JSON.stringify({ includeOperational: true, limit: pageLimit }),
      "Clear did not restore exact default filters",
    );

    scenario = "delay-list-filter";
    await page.locator("#activity-assistant").fill("filter_a");
    await refresh();
    await page.locator("#activity-assistant").fill("filter_b");
    await page.locator("#activity-assistant").dispatchEvent("change");
    scenario = "normal";
    deferred.shift()?.();
    await page.waitForTimeout(50);
    assert(
      (await page.locator("#activity-assistant").inputValue()) === "filter_b",
      "delayed filter A replaced filter B",
    );
    for (const delayedScenario of [
      "delay-list-invalid-success",
      "delay-list-invalid-failure",
    ]) {
      scenario = delayedScenario;
      await page.locator("#activity-policy-version").fill("7");
      await refresh();
      await page.locator("#activity-policy-version").fill("0");
      await page.locator("#activity-policy-version").dispatchEvent("change");
      scenario = "normal";
      deferred.shift()?.();
      await page.waitForTimeout(50);
      assert(
        (
          (await page.locator("#activity-filter-note").textContent()) ?? ""
        ).includes("positive whole number") &&
          (await page.locator("#activity-list > li").count()) === 0,
        `${delayedScenario} repopulated invalid-filter state`,
      );
      await page.locator("#activity-policy-version").fill("");
      await page.locator("#activity-clear").click();
      await waitReady();
    }
    scenario = "delay-detail-selection";
    await page.locator(`[data-activity-kind="receipt"]`).first().click();
    await page.locator(`[data-activity-kind="receipt"]`).nth(1).click();
    scenario = "normal";
    while (deferred.length) deferred.shift()?.();
    await page.waitForTimeout(50);
    assert(
      (
        (await page.locator("#activity-detail-title").textContent()) ?? ""
      ).includes("delivery"),
      "delayed detail A replaced selection B",
    );

    mark("cursor-invalidation");
    for (const stale of [
      "stale-revision",
      "stale-vault",
      "stale-coverage",
      "stale-filters",
    ]) {
      mark(`cursor-${stale}`);
      pageNumber = 1;
      scenario = "normal";
      await page.locator("#activity-clear").click();
      await waitReady();
      pageNumber = 2;
      scenario = stale;
      await page.locator("#activity-page-next").click();
      await page
        .locator('#activity-section[data-activity-state="refresh-required"]')
        .waitFor();
      assert(count.list > 0, `${stale} did not require explicit refresh`);
    }
    scenario = "normal";
    pageNumber = 1;
    await page.locator("#activity-clear").click();
    await waitReady();
    scenario = "stale-detail";
    await page.locator(`[data-activity-kind="backup_artifact"]`).click();
    await page.locator('#activity-detail[data-detail-state="stale"]').waitFor();
    assert(
      (
        (await page.locator("#activity-detail-title").textContent()) ?? ""
      ).includes("refresh the list"),
      "changed current row was silently accepted",
    );

    scenario = "normal";
    pageNumber = 1;
    await page.locator("#activity-clear").click();
    await waitReady();
    mark("detail-timeout-and-response-failures");
    scenario = "delay-detail-next-timeout";
    await page.locator(`[data-activity-kind="receipt"]`).first().click();
    pageNumber = 2;
    scenario = "timeout";
    await page.locator("#activity-page-next").click();
    await page
      .locator('#activity-section[data-activity-state="refresh-required"]')
      .waitFor({ timeout: 15_000 });
    assert(
      (await page
        .locator("#activity-detail")
        .getAttribute("data-detail-state")) === "idle" &&
        (await page.locator("#activity-detail").getAttribute("aria-busy")) ===
          "false",
      "timed-out Next retained stale detail selection or busy state",
    );
    scenario = "normal";
    while (deferred.length) deferred.shift()?.();

    scenario = "malformed-detail";
    await page.locator(`[data-activity-kind="receipt"]`).first().click();
    await page.locator('#activity-detail[data-detail-state="error"]').waitFor();
    assert(
      ((await page.locator("#activity-detail").textContent()) ?? "").includes(
        "could not be verified",
      ),
      "malformed detail did not fail closed",
    );
    scenario = "reordered-detail";
    await page.locator(`[data-activity-kind="receipt"]`).first().click();
    await page.locator('#activity-detail[data-detail-state="ready"]').waitFor();
    await page.locator("#activity-detail-back").click();
    await page.locator(`[data-activity-kind="operational_event"]`).click();
    await page.locator('#activity-detail[data-detail-state="ready"]').waitFor();

    for (const [failure, expected] of [
      ["malformed", "could not be verified"],
      ["oversized", "safe size limit"],
      ["http", "rejected"],
    ]) {
      mark(`list-${failure}`);
      scenario = failure;
      const response = page.waitForResponse((candidate) => {
        const target = new URL(candidate.url());
        return (
          target.origin === daemonUrl &&
          target.pathname === "/v1/owner/activity"
        );
      });
      await page.locator("#activity-refresh").click();
      await response;
      await page
        .locator('#activity-section[data-activity-state="error"]')
        .waitFor({ timeout: 2_000 });
      const status =
        (await page.locator("#activity-status").textContent()) ?? "";
      assert(
        status.includes(expected),
        `${failure} did not fail closed: ${status}`,
      );
    }
    mark("list-timeout");
    scenario = "timeout";
    await page.locator("#activity-refresh").click();
    await page
      .locator('#activity-section[data-activity-state="error"]')
      .waitFor({ timeout: 15_000 });
    assert(
      ((await page.locator("#activity-status").textContent()) ?? "").includes(
        "timed out",
      ),
      "real request timeout was not reported",
    );

    mark("authentication-purge");
    mark("list-authentication-purge");
    scenario = "auth";
    await page.locator("#activity-refresh").click();
    await page
      .locator(
        '#activity-section[data-activity-state="authentication-rejected"]',
      )
      .waitFor({ state: "attached" });
    await page.locator("#connection-page").waitFor({ state: "visible" });
    await page.locator("#owner-credential").waitFor({ state: "visible" });
    assert(
      await page
        .locator("#owner-credential")
        .evaluate((el) => el === document.activeElement),
      "owner-credential was not focused after auth rejection",
    );
    await assertPrivatePurged(page, "HOSTILE_PURPOSE");
    scenario = "normal";
    await unlock(page, daemonUrl, ownerToken);
    await clickNavigation(page, "#activity-nav");
    await waitReady();
    mark("detail-authentication-purge");
    scenario = "auth";
    await page.locator(`[data-activity-kind="receipt"]`).first().click();
    await page
      .locator(
        '#activity-section[data-activity-state="authentication-rejected"]',
      )
      .waitFor({ state: "attached" });
    await page.locator("#connection-page").waitFor({ state: "visible" });
    await page.locator("#owner-credential").waitFor({ state: "visible" });
    assert(
      await page
        .locator("#owner-credential")
        .evaluate((el) => el === document.activeElement),
      "owner-credential was not focused after auth rejection",
    );
    await assertPrivatePurged(page, "HOSTILE_PURPOSE");
    scenario = "normal";
    await unlock(page, daemonUrl, ownerToken);
    await clickNavigation(page, "#activity-nav");
    await waitReady();
    mark("lifecycle-purge");
    mark("late-list-after-lock");
    scenario = "delay-list-lock";
    await refresh();
    await page.getByRole("button", { name: "Lock", exact: true }).click();
    while (deferred.length) deferred.shift()?.();
    scenario = "normal";
    await page.waitForTimeout(40);
    await assertPrivatePurged(page, "HOSTILE_PURPOSE");

    await unlock(page, daemonUrl, ownerToken);
    await clickNavigation(page, "#activity-nav");
    await waitReady();
    mark("late-list-after-address-change");
    scenario = "delay-list-address";
    await refresh();
    if (await page.locator("#daemon-address").isHidden()) {
      await clickNavigation(page, "#connection-nav");
    }
    await page.locator("#daemon-address").fill(`${daemonUrl}/changed`);
    while (deferred.length) deferred.shift()?.();
    scenario = "normal";
    await page.waitForTimeout(40);
    await assertPrivatePurged(page, "HOSTILE_PURPOSE");

    for (const lifecycle of ["pagehide", "pageshow", "controllerchange"]) {
      mark(`late-list-after-${lifecycle}`);
      if (await page.locator("#daemon-address").isHidden()) {
        await clickNavigation(page, "#connection-nav");
      }
      await page.locator("#daemon-address").fill(daemonUrl);
      await unlock(page, daemonUrl, ownerToken);
      await clickNavigation(page, "#activity-nav");
      await waitReady();
      scenario = `delay-list-${lifecycle}`;
      await refresh();
      await page.evaluate((name) => {
        if (name === "pagehide")
          window.dispatchEvent(new PageTransitionEvent("pagehide"));
        else if (name === "pageshow")
          window.dispatchEvent(
            new PageTransitionEvent("pageshow", { persisted: true }),
          );
        else
          navigator.serviceWorker.dispatchEvent(new Event("controllerchange"));
      }, lifecycle);
      while (deferred.length) deferred.shift()?.();
      scenario = "normal";
      await page.waitForTimeout(40);
      await assertPrivatePurged(page, "HOSTILE_PURPOSE");
    }
    assert(
      count.posts === 0 && count.unknownActivity === 0,
      "Activity emitted a write or unknown route",
    );
    assert(errors.length === 0, "deep Activity journey emitted a page error");
    return {
      caseIds,
      listRequests: count.list,
      detailRequests: count.detail,
      activityWrites: count.posts,
      unknownActivityRoutes: count.unknownActivity,
    };
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

async function unavailableVaultJourney({ webOrigin, daemonUrl, ownerToken }) {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1024, height: 768 },
  });
  const page = await context.newPage();
  let activityRequests = 0;
  const current = await api(daemonUrl, ownerToken, "/status");
  assert(
    current.status === 200,
    "unavailable-vault status fixture unavailable",
  );
  await page.route(`${daemonUrl}/status`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ...current.value,
        vault: { ...current.value.vault, available: false },
      }),
    }),
  );
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/v1/owner/activity"))
      activityRequests += 1;
  });
  try {
    await page.goto(`${webOrigin}/`, { waitUntil: "networkidle" });
    await unlock(page, daemonUrl, ownerToken);
    await clickNavigation(page, "#activity-nav");
    await page.waitForTimeout(50);
    assert(activityRequests === 0, "unavailable vault requested Activity");
    assert(
      (await page
        .locator("#activity-section")
        .getAttribute("data-activity-state")) === "vault-unavailable",
      "unavailable vault did not gate Activity",
    );
    assert(
      (await page
        .locator(
          "#activity-filters input:enabled, #activity-filters select:enabled, #activity-filters button:enabled",
        )
        .count()) === 0,
      "unavailable vault left Activity controls enabled",
    );
    return { activityRequests };
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

async function backendCounts(daemonUrl, ownerToken) {
  const [receipts, activity] = await Promise.all([
    api(daemonUrl, ownerToken, "/v1/receipts"),
    api(
      daemonUrl,
      ownerToken,
      "/v1/owner/activity?includeOperational=true&limit=100",
    ),
  ]);
  assert(
    receipts.status === 200 && activity.status === 200,
    "backend count read failed",
  );
  return {
    receipts: receipts.value.length,
    auditEvents: activity.value.activities.filter(
      (row) => row.kind === "audit_event",
    ).length,
    allActivity: activity.value.activities.length,
  };
}

async function main() {
  mkdirSync(shots, { recursive: true });
  const vault = mkdtempSync(join(tmpdir(), "memori-activity-e2e-"));
  chmodSync(vault, 0o700);
  const web = await startWeb();
  let daemon;
  let evidence;
  try {
    daemon = await startDaemon(vault, web.origin);
    const ownerToken = readFileSync(join(vault, "tokens/owner"), "utf8").trim();
    const before = await backendCounts(daemon.url, ownerToken);
    process.stderr.write("activity deep journey\n");
    const deep = await deepJourney({
      webOrigin: web.origin,
      daemonUrl: daemon.url,
      ownerToken,
    });
    const cells = [];
    for (const viewport of viewports)
      for (const mode of modes) {
        process.stderr.write(`activity cell ${viewport.label} ${mode.label}\n`);
        cells.push(
          await runCell({
            webOrigin: web.origin,
            daemonUrl: daemon.url,
            ownerToken,
            viewport,
            mode,
          }),
        );
      }
    const unavailableVault = await unavailableVaultJourney({
      webOrigin: web.origin,
      daemonUrl: daemon.url,
      ownerToken,
    });
    const after = await backendCounts(daemon.url, ownerToken);
    assert(
      after.receipts === before.receipts,
      "owner Activity reads created a receipt",
    );
    assert(
      after.auditEvents === before.auditEvents,
      "owner Activity reads created an audit event",
    );
    assert(
      after.allActivity === before.allActivity,
      "owner Activity reads changed backend Activity",
    );
    evidence = {
      gate: "web-activity-e2e",
      builtArtifacts: "apps/web/dist",
      backendProof: "real daemon before/after owner reads",
      syntheticProof: "intercepted Activity list/detail UI fixtures only",
      viewports: viewports.length,
      modes: modes.length,
      cells: cells.length,
      axeViolations: cells.reduce((sum, cell) => sum + cell.axeViolations, 0),
      unknownRoutes: cells.reduce((sum, cell) => sum + cell.unknownRoutes, 0),
      receiptDelta: after.receipts - before.receipts,
      auditEventDelta: after.auditEvents - before.auditEvents,
      activityDelta: after.allActivity - before.allActivity,
      deepJourney: deep,
      unavailableVault,
      screenshots: [
        ...modes.map(
          (mode) =>
            `docs/screenshots/web-activity/activity-mode-${mode.label}.png`,
        ),
        "docs/screenshots/web-activity/activity-list-1024x768-light.png",
        "docs/screenshots/web-activity/activity-list-390x844-light.png",
        "docs/screenshots/web-activity/activity-desktop-detail.png",
        "docs/screenshots/web-activity/activity-section-1440x900.png",
        "docs/screenshots/web-activity/activity-section-detail-1024x768.png",
        "docs/screenshots/web-activity/activity-desktop-filters.png",
      ].map((file) =>
        updateEvidence
          ? file
          : file.replace(
              "docs/screenshots/web-activity/",
              ".tmp/web-activity-e2e/",
            ),
      ),
      cases: cells,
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
  process.exitCode = 1;
}
