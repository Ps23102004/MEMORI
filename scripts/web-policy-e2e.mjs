import { AxeBuilder } from "@axe-core/playwright";
import { fork } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import {
  chmodSync,
  cpSync,
  existsSync,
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

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
if (args.some((arg) => arg !== "--update-evidence"))
  throw new Error("unknown argument");
const updateEvidence = args.includes("--update-evidence");
const daemonEntry = join(repositoryRoot, "apps", "daemon", "dist", "server.js");
const webDist = join(repositoryRoot, "apps", "web", "dist");
const ownerTokenPath = (vaultRoot) => join(vaultRoot, "tokens", "owner");
const assistantTokenPath = (vaultRoot, assistantId) =>
  join(vaultRoot, "tokens", assistantId);
const host = "127.0.0.1";
const CANONICAL_SHOTS_DIR = join(
  repositoryRoot,
  "docs",
  "screenshots",
  "web-policy",
);
const SHOTS_DIR = join(repositoryRoot, ".tmp", "web-policy-e2e");
const SEED_ASSISTANT_ID = "seed-assistant";
const SEED_ASSISTANT_NAME = "SEED_ASSISTANT_NAME_MARKER";
const JOURNEY_ASSISTANT_ID = "journey-assistant";
const JOURNEY_ASSISTANT_NAME = "JOURNEY_ASSISTANT_NAME_MARKER";
const SERVER_POLICY_NAME = "SERVER_POLICY_NAME_MARKER";
const SIM_MEMORY_TITLE = "SIM_SEED_MEMORY_TITLE_MARKER";
const SIM_MEMORY_CANONICAL =
  "SIM_SEED_MEMORY_CANONICAL_MARKER body stays inside the vault and out of the simulator.";
const VIEWPORTS = [
  { width: 1440, height: 900, label: "1440x900" },
  { width: 1280, height: 800, label: "1280x800" },
  {
    width: 1024,
    height: 768,
    label: "1024x768",
    policyJourney: true,
    desktopShots: true,
  },
  { width: 390, height: 844, label: "390x844", mobileShots: true },
  { width: 360, height: 800, label: "360x800" },
];
const JOURNEY = VIEWPORTS.find((viewport) => viewport.policyJourney);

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
  const server = createServer((request, response) => {
    const fail = (status) => {
      response.writeHead(status, {
        "cache-control": "no-store",
        "content-type": "text/plain; charset=utf-8",
      });
      response.end("no\n");
    };
    if (request.method !== "GET" && request.method !== "HEAD") {
      fail(405);
      return;
    }
    if (request.headers.host !== expectedHost) {
      fail(400);
      return;
    }
    let pathname;
    try {
      pathname = new URL(request.url ?? "", `http://${expectedHost}`).pathname;
    } catch {
      fail(400);
      return;
    }
    if (pathname === "/runtime-config.json") {
      response.writeHead(204, { "cache-control": "no-store" }).end();
      return;
    }
    const asset = assets.get(pathname);
    if (asset === undefined) {
      fail(404);
      return;
    }
    const [relativePath, contentType] = asset;
    const body = readFileSync(join(webDist, relativePath));
    response.writeHead(200, {
      "cache-control": "no-store",
      "content-security-policy":
        "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' http://127.0.0.1:* http://localhost:*; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      "content-type": contentType,
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    });
    response.end(body);
  });
  return {
    server,
    bindExpectedHost(value) {
      expectedHost = value;
    },
  };
}

async function startWebServer() {
  for (const pathname of [
    join(webDist, "index.html"),
    join(webDist, "assets", "index.js"),
    join(webDist, "assets", "index.css"),
  ])
    assert(existsSync(pathname), "built web artifacts are required");
  const instance = staticWebServer();
  const readiness = new Promise((resolveReady, rejectReady) => {
    const timer = setTimeout(
      () => rejectReady(new Error("web server readiness timed out")),
      3_000,
    );
    instance.server.once("listening", () => {
      clearTimeout(timer);
      resolveReady();
    });
    instance.server.once("error", (error) => {
      clearTimeout(timer);
      rejectReady(error);
    });
  });
  instance.server.listen(0, host);
  await readiness;
  const address = instance.server.address();
  assert(
    address !== null && typeof address === "object",
    "web server address is unavailable",
  );
  const expectedHost = `${host}:${String(address.port)}`;
  instance.bindExpectedHost(expectedHost);
  return { server: instance.server, origin: `http://${expectedHost}` };
}

function waitForDaemon(child) {
  return new Promise((resolveReady, rejectReady) => {
    const timer = setTimeout(
      () => rejectReady(new Error("daemon readiness timed out")),
      5_000,
    );
    child.on("message", (message) => {
      if (
        message === null ||
        typeof message !== "object" ||
        message.type !== "memori-daemon-ready" ||
        message.host !== host
      )
        return;
      clearTimeout(timer);
      resolveReady(message);
    });
    child.once("exit", () => {
      clearTimeout(timer);
      rejectReady(new Error("daemon exited before readiness"));
    });
    child.once("error", (error) => {
      clearTimeout(timer);
      rejectReady(error);
    });
  });
}

async function startDaemon(vaultRoot, allowedOrigin) {
  assert(existsSync(daemonEntry), "built daemon artifact is required");
  const child = fork(daemonEntry, [], {
    cwd: repositoryRoot,
    stdio: ["ignore", "pipe", "pipe", "ipc"],
    env: {
      ...process.env,
      MEMORI_VAULT_DIR: vaultRoot,
      MEMORI_HOST: host,
      MEMORI_PORT: "0",
      MEMORI_DAEMON_CREATE: "1",
      MEMORI_INIT: "1",
      MEMORI_ALLOWED_ORIGINS: allowedOrigin,
      NODE_NO_WARNINGS: "1",
    },
  });
  const stdout = boundedCapture(child.stdout);
  const stderr = boundedCapture(child.stderr);
  const ready = await waitForDaemon(child);
  return {
    child,
    stdout,
    stderr,
    url: `http://${host}:${String(ready.port)}`,
    port: ready.port,
  };
}

async function stopChild(child) {
  if (
    child === undefined ||
    child.exitCode !== null ||
    child.signalCode !== null
  )
    return;
  const exited = once(child, "exit");
  child.kill("SIGTERM");
  try {
    await within(exited, 3_000, "daemon shutdown");
  } catch {
    child.kill("SIGKILL");
    await within(exited, 1_000, "forced daemon shutdown");
    throw new Error("daemon required forced shutdown");
  }
}

async function closeServer(server) {
  if (server === undefined || !server.listening) return;
  await within(
    new Promise((resolveClose) => server.close(() => resolveClose())),
    3_000,
    "web server shutdown",
  );
}

function generateMutationId() {
  return `mut_${randomBytes(12).toString("hex")}`;
}

async function ownerPost(daemonUrl, ownerToken, pathname, body) {
  const response = await fetch(`${daemonUrl}${pathname}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${ownerToken}`,
    },
    body: JSON.stringify(body),
  });
  const json = await response.json().catch(() => undefined);
  return { status: response.status, json };
}

async function seedAssistantProfile(daemonUrl, ownerToken) {
  const { status, json } = await ownerPost(
    daemonUrl,
    ownerToken,
    "/v1/owner/assistants/create",
    {
      mutationId: generateMutationId(),
      assistantId: SEED_ASSISTANT_ID,
      displayName: SEED_ASSISTANT_NAME,
      enabled: false,
      sensitivityCeiling: "normal",
      allowedScopes: [],
      allowedMemoryTypes: [],
      allowedPurposes: [],
      tokenBudget: 800,
      maxItems: 8,
      requirePreview: true,
    },
  );
  assert(status === 200, `seed assistant profile create failed: ${status}`);
  return json;
}

async function serverPolicyRename(
  daemonUrl,
  ownerToken,
  assistantId,
  expectedPolicyVersion,
  displayName,
) {
  const { status, json } = await ownerPost(
    daemonUrl,
    ownerToken,
    `/v1/owner/assistants/${assistantId}/mutation`,
    {
      operation: "update",
      mutationId: generateMutationId(),
      expectedPolicyVersion,
      patch: { displayName },
    },
  );
  assert(status === 200, `server policy rename failed: ${status}`);
  assert(json?.status === "committed", "server policy rename did not commit");
  assert(
    json?.policyVersion === expectedPolicyVersion + 1,
    "server policy version mismatch",
  );
  return json;
}

async function seedSimulationMemory(daemonUrl, ownerToken) {
  const { status, json } = await ownerPost(
    daemonUrl,
    ownerToken,
    "/v1/owner/memories/create",
    {
      mutationId: generateMutationId(),
      title: SIM_MEMORY_TITLE,
      canonicalText: SIM_MEMORY_CANONICAL,
      type: "preference",
      scope: { kind: "global" },
      sensitivity: "normal",
      sharing: {
        defaultDecision: "allow",
        allowedAssistantIds: [],
        deniedAssistantIds: [],
        allowedPurposes: ["research"],
        deniedPurposes: [],
        allowedProjectIds: [],
      },
    },
  );
  assert(status === 200, `simulation memory seed failed: ${status}`);
  return json;
}

function assistantRouteCounters(requests) {
  const counters = {
    assistantListReads: 0,
    assistantDetailReads: 0,
    assistantCreates: 0,
    assistantMutations: 0,
    assistantMutationStatusReads: 0,
    assistantConfigReads: 0,
    assistantConnectionTests: 0,
    assistantSimulations: 0,
    assistantCsrfCeremonies: 0,
    localBrainDiscoveries: 0,
    memoryMapReads: 0,
    unexpected: 0,
    unexpectedPaths: [],
  };
  for (const { method, pathname } of requests) {
    if (pathname === "/v1/owner/assistants" && method === "GET")
      counters.assistantListReads += 1;
    else if (pathname === "/v1/owner/assistants/create" && method === "POST")
      counters.assistantCreates += 1;
    else if (
      pathname.startsWith("/v1/owner/assistants/") &&
      pathname.endsWith("/mutation") &&
      method === "POST"
    )
      counters.assistantMutations += 1;
    else if (
      pathname.startsWith("/v1/owner/assistants/") &&
      pathname.endsWith("/config") &&
      method === "GET"
    )
      counters.assistantConfigReads += 1;
    else if (
      pathname.startsWith("/v1/owner/assistants/") &&
      pathname.endsWith("/connection-test") &&
      method === "POST"
    )
      counters.assistantConnectionTests += 1;
    else if (
      pathname.startsWith("/v1/owner/assistants/") &&
      pathname.endsWith("/simulate") &&
      method === "POST"
    )
      counters.assistantSimulations += 1;
    else if (
      /^\/v1\/owner\/assistants\/[^/]+$/.test(pathname) &&
      method === "GET"
    )
      counters.assistantDetailReads += 1;
    else if (
      pathname.startsWith("/v1/owner/assistant-mutations/") &&
      method === "GET"
    )
      counters.assistantMutationStatusReads += 1;
    else if (pathname === "/v1/csrf" && method === "GET")
      counters.assistantCsrfCeremonies += 1;
    else if (pathname === "/local-brain" && method === "GET")
      counters.localBrainDiscoveries += 1;
    else if (pathname === "/v1/owner/memory-map" && method === "GET")
      counters.memoryMapReads += 1;
    else {
      counters.unexpected += 1;
      counters.unexpectedPaths.push(`${method} ${pathname}`);
    }
  }
  return counters;
}

async function assertNoHorizontalOverflow(page, label) {
  const overflow = await page.evaluate(() => {
    const wide = [];
    for (const element of document.querySelectorAll("*")) {
      const rect = element.getBoundingClientRect();
      if (rect.right > document.documentElement.clientWidth + 1) {
        wide.push(
          `${element.tagName}.${String(element.className).slice(0, 40)}#${element.id} right=${Math.round(rect.right)}`,
        );
        if (wide.length >= 6) break;
      }
    }
    return {
      client: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth,
      wide,
    };
  });
  assert(
    overflow.scroll <= overflow.client + 1,
    `${label} produced horizontal overflow (${overflow.scroll} > ${overflow.client}); wide elements: ${overflow.wide.join(" | ") || "none detected"}`,
  );
}

async function axeScan(page, label) {
  const builder = new AxeBuilder({ page }).withTags([
    "wcag2a",
    "wcag2aa",
    "wcag21a",
    "wcag21aa",
  ]);
  const results = await builder.analyze();
  const serious = results.violations.filter((violation) =>
    ["serious", "critical"].includes(String(violation.impact)),
  );
  const all = results.violations.length;
  assert(
    serious.length === 0,
    `${label} has serious or critical accessibility violations: ${serious
      .map(
        (violation) =>
          `${violation.id} [${violation.impact}] ${violation.nodes
            .slice(0, 4)
            .map(
              (node) =>
                `${node.target.join(" ")} :: ${(node.failureSummary ?? "").replace(/\s+/g, " ").slice(0, 220)}`,
            )
            .join(" || ")}`,
      )
      .join(" === ")}`,
  );
  return all;
}

async function waitForText(page, selector, expected, label = selector) {
  await within(
    page.waitForFunction(
      ({ target, text }) =>
        document.querySelector(target)?.textContent?.trim() === text,
      { target: selector, text: expected },
    ),
    8_000,
    `${label} state`,
  );
}

async function waitForTextIncludes(page, selector, fragment, label = selector) {
  await within(
    page.waitForFunction(
      ({ target, text }) =>
        document.querySelector(target)?.textContent?.includes(text) === true,
      { target: selector, text: fragment },
    ),
    8_000,
    `${label} state fragment`,
  );
}

async function waitForRowCount(page, selector, expected, label) {
  await within(
    page.waitForFunction(
      ({ target, count }) => document.querySelectorAll(target).length === count,
      { target: selector, count: expected },
    ),
    12_000,
    label,
  );
}

async function unlockOwnerSession(page, token, daemonUrl) {
  await clickNavigation(page, "#connection-nav");
  await page.locator("#daemon-address").fill(daemonUrl);
  await page.getByRole("button", { name: "Retry health check" }).click();
  await waitForText(page, "#status-title", "Local route available");
  await page
    .locator(
      '#local-brain-panel[data-state="ready"], #local-brain-panel[data-state="degraded"], #local-brain-panel[data-state="error"]',
    )
    .waitFor({ state: "attached" });
  const memoryMapResponse = page.waitForResponse(
    (response) =>
      response.url() === `${daemonUrl}/v1/owner/memory-map` &&
      response.request().method() === "GET",
    { timeout: 12_000 },
  );
  await page.locator("#owner-credential").fill(token);
  await page.getByRole("button", { name: "Unlock session" }).click();
  const memoryMap = await memoryMapResponse;
  assert(
    memoryMap.status() === 200,
    `owner memory map returned ${memoryMap.status()} after unlock`,
  );
  await clickNavigation(page, "#assistant-nav");
  await waitForText(
    page,
    "#assistant-status-title",
    "Assistant Profiles active",
    "assistant unlock",
  );
}

async function lockOwnerSessionFromUi(page) {
  const lockButton = page.getByRole("button", { name: "Lock", exact: true });
  assert(
    await lockButton.isVisible(),
    "lock step: the Lock control was not visible",
  );
  assert(
    await lockButton.isEnabled(),
    "lock step: the Lock control was disabled",
  );
  await lockButton.click();
  assert(
    (await page.locator("#assistant-list > li").count()) === 0,
    "assistant rows survived Lock",
  );
  assert(
    (await page.evaluate(() => document.activeElement?.id)) ===
      "owner-credential",
    "Lock did not restore safe owner focus",
  );
}

async function runAssistantLightPhase(page, viewport, shots) {
  const label = viewport.label;
  if (viewport.width <= 820) {
    await ensureNavigationVisible(page, "#assistant-nav");
    assert(
      await page.locator("#assistant-nav").isVisible(),
      `${label} primary navigation missing on the compact layout`,
    );
    await clickNavigation(page, "#assistant-nav");
    await page.locator("#assistant-title").scrollIntoViewIfNeeded();
    assert(
      await page.locator("#assistant-title").isVisible(),
      `${label} Assistant Profiles section was not reachable on the compact layout`,
    );
  } else {
    assert(
      await page.locator("#assistant-nav").isVisible(),
      `${label} Assistant Profiles navigation missing`,
    );
  }
  assert(
    await page.locator("#owner-lock").isVisible(),
    `${label} global Lock control not visible`,
  );
  assert(
    (await page.locator("#assistant-list > li").count()) >= 1,
    `${label} assistant list rendered no rows`,
  );
  assert(
    (await page
      .locator(".assistant-row")
      .filter({ hasText: SEED_ASSISTANT_NAME })
      .count()) === 1,
    `${label} seeded assistant row count`,
  );
  const listText = (await page.locator("#assistant-list").textContent()) ?? "";
  for (const forbidden of ["Bearer ", "token", "mem_"]) {
    if (forbidden === "token") continue;
    assert(
      !listText.includes(forbidden),
      `${label} assistant list leaked credential-like text: ${forbidden}`,
    );
  }
  const row = page
    .locator(".assistant-row")
    .filter({ hasText: SEED_ASSISTANT_NAME });
  assert((await row.count()) === 1, `${label} seeded assistant row missing`);
  if (shots?.list !== undefined) {
    await page.screenshot({ path: join(SHOTS_DIR, shots.list) });
  }
  await row.click();
  await page
    .locator('#assistant-detail-panel[data-detail-state="ready"]')
    .waitFor({ state: "visible" });
  assert(
    (
      (await page.locator("#assistant-detail-meta").textContent()) ?? ""
    ).includes("policy v1"),
    `${label} assistant detail did not disclose the policy version`,
  );
  assert(
    await page.locator("#assistant-policy-panel").isVisible(),
    `${label} policy panel did not open with the detail`,
  );
  assert(
    (
      (await page.locator("#assistant-policy-view").textContent()) ?? ""
    ).includes("none (deny all)"),
    `${label} policy snapshot did not show the deny-all scope posture`,
  );
  if (viewport.width <= 820) {
    assert(
      (await page.locator("#assistant-profiles .library-queue").isVisible()) ===
        false,
      `${label} assistant queue stayed visible in the single-pane detail`,
    );
  }
  if (shots?.detail !== undefined) {
    await page.screenshot({ path: join(SHOTS_DIR, shots.detail) });
  }
  await page.getByRole("button", { name: "Back to profile list" }).click();
  assert(
    await page.evaluate(
      () =>
        document.activeElement?.classList.contains("assistant-row") === true,
    ),
    `${label} assistant row focus was not restored`,
  );
  await assertNoHorizontalOverflow(page, `${label} assistant controls`);
}

async function runPolicyJourney(page, daemonUrl, vaultRoot, shots) {
  const ownerToken = readFileSync(ownerTokenPath(vaultRoot), "utf8").trim();
  assert(ownerToken.length > 0, "owner token file was empty");

  // ---- Create an assistant through the UI; defaults are explicit deny-all
  await page.locator("#assistant-create-btn").click();
  assert(
    await page.locator("#assistant-create-modal").isVisible(),
    "assistant create dialog did not open",
  );
  const createHint =
    (await page.locator("#assistant-create-modal").textContent()) ?? "";
  assert(
    createHint.includes("disabled") && createHint.includes("deny-all"),
    "create dialog did not state its deny-all defaults",
  );
  await page.locator("#as-create-id").fill(JOURNEY_ASSISTANT_ID);
  await page.locator("#as-create-name").fill(JOURNEY_ASSISTANT_NAME);
  if (shots?.create !== undefined) {
    await page.screenshot({ path: join(SHOTS_DIR, shots.create) });
  }
  await page.locator("#as-create-submit").click();
  await waitForRowCount(
    page,
    "#assistant-list > li",
    2,
    "assistant create list refresh",
  );
  const newRow = page
    .locator(".assistant-row")
    .filter({ hasText: JOURNEY_ASSISTANT_NAME });
  assert(
    (await newRow.count()) === 1,
    "created assistant row missing after create",
  );
  assert(
    (await newRow.textContent())?.includes("disabled") === true,
    "created assistant row did not show the disabled state",
  );
  assert(
    (await newRow.textContent())?.includes("policy v1") === true,
    "created assistant row did not show policy v1",
  );

  // ---- Select the new assistant; inspect content-free detail + policy view
  await newRow.click();
  await page
    .locator('#assistant-detail-panel[data-detail-state="ready"]')
    .waitFor({ state: "visible" });
  const meta =
    (await page.locator("#assistant-detail-meta").textContent()) ?? "";
  assert(
    meta.includes(JOURNEY_ASSISTANT_ID),
    "assistant id not disclosed in detail",
  );
  assert(meta.includes("policy v1"), "detail did not show policy v1");
  assert(meta.includes("disabled"), "detail did not show the disabled state");
  assert(
    (
      (await page.locator("#assistant-policy-meta").textContent()) ?? ""
    ).includes("propose-only writes"),
    "policy view did not explain propose-only writes",
  );
  const policyViewText =
    (await page.locator("#assistant-policy-view").textContent()) ?? "";
  assert(
    policyViewText.includes("none (deny all)"),
    "created assistant policy did not start deny-all",
  );
  assert(
    (await page.locator("#assistant-policy-panel").isVisible()) === true,
    "policy panel missing",
  );
  if (shots?.detail !== undefined) {
    await page.screenshot({ path: join(SHOTS_DIR, shots.detail) });
  }

  // ---- Policy Editor: scoped allow-list update
  await page.locator("#assistant-policy-btn").click();
  assert(
    await page.locator("#assistant-policy-modal").isVisible(),
    "policy editor did not open",
  );
  assert(
    (await page.locator("#as-policy-name").inputValue()) ===
      JOURNEY_ASSISTANT_NAME,
    "policy editor did not preload the display name",
  );
  await page.locator('#as-policy-scopes input[value="global"]').check();
  await page.locator('#as-policy-types input[value="preference"]').check();
  await page.locator("#as-policy-purposes").fill("research");
  if (shots?.editor !== undefined) {
    await page.screenshot({ path: join(SHOTS_DIR, shots.editor) });
  }
  await page.locator("#as-policy-submit").click();
  await waitForTextIncludes(
    page,
    "#assistant-detail-meta",
    "policy v2",
    "policy update",
  );
  const policyAfterUpdate =
    (await page.locator("#assistant-policy-view").textContent()) ?? "";
  assert(
    policyAfterUpdate.includes("global") &&
      policyAfterUpdate.includes("preference"),
    "policy view did not reflect the granted scope and type",
  );

  // ---- Deterministic version conflict: the daemon commits v3 under the editor
  await page.locator("#assistant-policy-btn").click();
  await page.locator("#as-policy-name").fill("CONFLICT_DRAFT_NAME_MARKER");
  await serverPolicyRename(
    daemonUrl,
    ownerToken,
    JOURNEY_ASSISTANT_ID,
    2,
    SERVER_POLICY_NAME,
  );
  await page.locator("#as-policy-submit").click();
  await waitForTextIncludes(
    page,
    "#assistant-policy-status",
    "Conflict: The policy changed concurrently",
    "policy conflict",
  );
  assert(
    (await page.locator("#as-policy-name").inputValue()) ===
      "CONFLICT_DRAFT_NAME_MARKER",
    "policy conflict destroyed the operator draft",
  );
  await page.locator("#assistant-policy-close").click();
  await page.locator("#assistant-refresh-btn").click();
  await waitForRowCount(
    page,
    "#assistant-list > li",
    2,
    "assistant list refresh after conflict",
  );
  const serverRow = page
    .locator(".assistant-row")
    .filter({ hasText: SERVER_POLICY_NAME });
  assert(
    (await serverRow.count()) === 1,
    "server-side rename did not appear after refresh",
  );
  await serverRow.click();
  await page
    .locator('#assistant-detail-panel[data-detail-state="ready"]')
    .waitFor({ state: "visible" });
  await waitForTextIncludes(
    page,
    "#assistant-detail-meta",
    "policy v3",
    "adopted server policy",
  );

  // ---- Two-step enable with fail-closed consequence copy
  await page.locator("#assistant-enable-disable-btn").click();
  assert(
    await page.locator("#assistant-state-modal").isVisible(),
    "state dialog did not open",
  );
  const enableConsequence =
    (await page.locator("#assistant-state-consequence").textContent()) ?? "";
  assert(
    enableConsequence.includes("four read/propose MCP operations"),
    "enable dialog did not explain the assistant surface",
  );
  await page.getByRole("button", { name: "Confirm enable" }).click();
  await waitForTextIncludes(
    page,
    "#assistant-detail-meta",
    "enabled",
    "enable",
  );
  await waitForTextIncludes(
    page,
    "#assistant-detail-meta",
    "policy v4",
    "enable version",
  );
  assert(
    (
      (await page.locator("#assistant-enable-disable-btn").textContent()) ?? ""
    ).trim() === "Disable assistant",
    "enable toggle label did not flip",
  );

  // ---- Configuration view: token file path only; raw token never in the DOM
  await page.locator("#assistant-config-btn").click();
  await page.locator("#assistant-config-modal").waitFor({ state: "visible" });
  await waitForTextIncludes(
    page,
    "#assistant-config-view",
    "Credential file path:",
    "config load",
  );
  const configText =
    (await page.locator("#assistant-config-view").textContent()) ?? "";
  assert(
    configText.includes("Credential file path:") &&
      configText.includes(JOURNEY_ASSISTANT_ID),
    "config view did not disclose the token file path",
  );
  assert(
    configText.includes("the raw token is never returned or displayed"),
    "config view did not state its token boundary",
  );
  assert(
    configText.includes("MEMORI_ASSISTANT_ID") &&
      configText.includes(JOURNEY_ASSISTANT_ID),
    "config view did not bind the assistant id",
  );
  assert(
    configText.includes("Generic") && configText.includes("Qwen"),
    "config view did not render both descriptor blocks",
  );
  const rawAssistantToken = readFileSync(
    assistantTokenPath(vaultRoot, JOURNEY_ASSISTANT_ID),
    "utf8",
  ).trim();
  assert(rawAssistantToken.length > 0, "assistant token file was empty");
  const pageText = (await page.locator("body").textContent()) ?? "";
  assert(
    !pageText.includes(rawAssistantToken),
    "assistant bearer token leaked into the DOM",
  );
  assert(
    (await page.locator("#assistant-config-view textarea").count()) === 0,
    "config view rendered raw JSON as the primary editor",
  );
  if (shots?.config !== undefined) {
    await page.screenshot({ path: join(SHOTS_DIR, shots.config) });
  }
  await page.getByRole("button", { name: "Copy Generic JSON" }).click();
  await waitForTextIncludes(
    page,
    "#assistant-config-status",
    "Generic configuration copied",
    "copy status",
  );
  await page.locator("#assistant-config-done").click();

  // ---- Connection test: pass/fail classification only, never "online"
  await page.locator("#assistant-test-btn").click();
  await page.locator("#assistant-test-modal").waitFor({ state: "visible" });
  await waitForText(
    page,
    ".assistant-test-headline",
    "Connection test passed",
    "connection test",
  );
  const testHeadline =
    (await page.locator(".assistant-test-headline").textContent()) ?? "";
  assert(
    testHeadline.trim() === "Connection test passed",
    `connection headline invented a status: ${testHeadline}`,
  );
  const testChecks =
    (await page.locator("#assistant-test-view").textContent()) ?? "";
  assert(
    testChecks.includes("Credential accepted") &&
      testChecks.includes("Initialize handshake") &&
      testChecks.includes("Tool surface"),
    "connection checks missing",
  );
  const testText =
    (await page.locator("#assistant-test-modal").textContent()) ?? "";
  assert(!/online/i.test(testText), "connection test claimed an online state");
  if (shots?.test !== undefined) {
    await page.screenshot({ path: join(SHOTS_DIR, shots.test) });
  }
  await page.locator("#assistant-test-done").click();

  // ---- Simulator: content-free request, redacted response
  await seedSimulationMemory(daemonUrl, ownerToken);
  await page.locator("#assistant-simulate-btn").click();
  assert(
    await page.locator("#assistant-simulate-modal").isVisible(),
    "simulator did not open",
  );
  await page.locator("#as-sim-query").fill(SIM_MEMORY_TITLE);
  await page.locator("#as-sim-purpose").fill("research");
  if (shots?.simulateForm !== undefined) {
    await page.screenshot({ path: join(SHOTS_DIR, shots.simulateForm) });
  }
  await page.locator("#as-sim-submit").click();
  await waitForTextIncludes(
    page,
    "#assistant-simulate-status",
    "Simulation complete",
    "simulation",
  );
  const simText =
    (await page.locator("#assistant-simulate-view").textContent()) ?? "";
  assert(
    simText.includes("1 of max 8"),
    "simulator did not report the selection count",
  );
  assert(
    !simText.includes(SIM_MEMORY_CANONICAL),
    "simulator leaked canonical memory content",
  );
  assert(
    simText.includes("Payload hash"),
    "simulator did not disclose the payload hash line",
  );
  const simModalText =
    (await page.locator("#assistant-simulate-modal").textContent()) ?? "";
  assert(!/online/i.test(simModalText), "simulator claimed an online state");
  if (shots?.simulate !== undefined) {
    await page.screenshot({ path: join(SHOTS_DIR, shots.simulate) });
  }
  await page.locator("#assistant-simulate-close").click();

  // ---- Expiry: set a past instant, verify fail-closed, then clear
  await page.locator("#assistant-expiry-btn").click();
  assert(
    await page.locator("#assistant-expiry-modal").isVisible(),
    "expiry dialog did not open",
  );
  const pastDate = new Date(Date.now() - 6 * 3_600_000);
  const pad = (value) => String(value).padStart(2, "0");
  const pastLocal = `${pastDate.getFullYear()}-${pad(pastDate.getMonth() + 1)}-${pad(pastDate.getDate())}T${pad(pastDate.getHours())}:${pad(pastDate.getMinutes())}`;
  await page.locator("#as-expiry-input").fill(pastLocal);
  await page.locator("#as-expiry-submit").click();
  await waitForTextIncludes(
    page,
    "#assistant-detail-meta",
    "expired",
    "expiry",
  );
  await waitForTextIncludes(
    page,
    "#assistant-detail-meta",
    "policy v5",
    "expiry version",
  );
  const expiredPolicyView =
    (await page.locator("#assistant-policy-view").textContent()) ?? "";
  assert(
    !expiredPolicyView.includes("never"),
    "policy view did not surface the scheduled expiry",
  );
  await page.locator("#assistant-test-btn").click();
  await waitForText(
    page,
    ".assistant-test-headline",
    "Connection test did not pass: profile expired",
    "expired connection",
  );
  await page.locator("#assistant-test-done").click();
  await page.locator("#assistant-expiry-btn").click();
  await page.locator("#as-expiry-clear").check();
  await page.locator("#as-expiry-submit").click();
  await within(
    page.waitForFunction(
      () =>
        !document
          .querySelector("#assistant-detail-meta")
          ?.textContent?.includes("expired"),
    ),
    12_000,
    "expiry clear",
  );
  await waitForTextIncludes(
    page,
    "#assistant-detail-meta",
    "policy v6",
    "expiry clear version",
  );
  const clearedPolicyView =
    (await page.locator("#assistant-policy-view").textContent()) ?? "";
  assert(
    clearedPolicyView.includes("never"),
    "policy view did not clear the scheduled expiry",
  );

  // ---- Rotation: credential-only; policy version unchanged
  await page.locator("#assistant-rotate-btn").click();
  assert(
    await page.locator("#assistant-rotate-modal").isVisible(),
    "rotation dialog did not open",
  );
  const rotateCopy =
    (await page.locator("#assistant-rotate-modal").textContent()) ?? "";
  const rotateCopyNormalized = rotateCopy.replace(/\s+/g, " ");
  assert(
    rotateCopyNormalized.includes("policy version does not change") ||
      rotateCopyNormalized.includes("policy version is unchanged"),
    "rotation copy did not promise a stable policy version",
  );
  await page.locator("#as-rotate-submit").click();
  await waitForTextIncludes(
    page,
    "#assistant-rotate-status",
    "Credential rotated",
    "rotation",
  );
  await page.locator("#assistant-rotate-close").click();
  await waitForTextIncludes(
    page,
    "#assistant-detail-meta",
    "policy v6",
    "rotation kept version",
  );

  // ---- Disable
  await page.locator("#assistant-enable-disable-btn").click();
  const disableConsequence =
    (await page.locator("#assistant-state-consequence").textContent()) ?? "";
  assert(
    disableConsequence.includes("fails closed across all four MCP operations"),
    "disable dialog did not explain fail-closed behavior",
  );
  await page.getByRole("button", { name: "Confirm disable" }).click();
  await waitForTextIncludes(
    page,
    "#assistant-detail-meta",
    "disabled",
    "disable",
  );
  await waitForTextIncludes(
    page,
    "#assistant-detail-meta",
    "policy v7",
    "disable version",
  );
  await page.locator("#assistant-test-btn").click();
  await waitForText(
    page,
    ".assistant-test-headline",
    "Connection test did not pass: profile disabled",
    "disabled connection",
  );
  await page.locator("#assistant-test-done").click();

  // ---- outcome_unknown: hold the enable commit past the client deadline
  const mutationUrl = `${daemonUrl}/v1/owner/assistants/${JOURNEY_ASSISTANT_ID}/mutation`;
  let releaseMutation = () => {};
  const mutationGate = new Promise((resolveGate) => {
    releaseMutation = resolveGate;
  });
  let heldMutation = false;
  await page.route(mutationUrl, async (route) => {
    heldMutation = true;
    await new Promise((resolveGate) => setTimeout(resolveGate, 11_500));
    const response = await route.fetch();
    await route.fulfill({ response });
    releaseMutation();
  });
  await page.locator("#assistant-enable-disable-btn").click();
  await page.getByRole("button", { name: "Confirm enable" }).click();
  // The client deadline fires while the commit is still held: the UI must
  // resolve the outcome through the mutation status route, never retry.
  await within(
    page.waitForFunction(
      () =>
        document
          .querySelector("#assistant-state-status")
          ?.textContent?.includes("still pending") === true,
    ),
    25_000,
    "outcome_unknown resolution",
  );
  assert(
    await page.locator("#assistant-state-modal").isVisible(),
    "state dialog closed before the daemon confirmed the outcome",
  );
  await page.locator("#as-state-cancel").click();
  await mutationGate;
  assert(heldMutation, "mutation route interception never fired");
  await page.locator("#assistant-refresh-btn").click();
  await waitForRowCount(
    page,
    "#assistant-list > li",
    2,
    "assistant list refresh after held commit",
  );
  const resolvedRow = page
    .locator(".assistant-row")
    .filter({ hasText: SERVER_POLICY_NAME });
  await resolvedRow.click();
  await page
    .locator('#assistant-detail-panel[data-detail-state="ready"]')
    .waitFor({ state: "visible" });
  await waitForTextIncludes(
    page,
    "#assistant-detail-meta",
    "policy v8",
    "resolved enable",
  );
  assert(
    (
      (await page.locator("#assistant-detail-meta").textContent()) ?? ""
    ).includes("enabled"),
    "resolved outcome was not enabled",
  );
  await page.unroute(mutationUrl);

  // ---- Lock purges assistant state and restores owner focus
  await lockOwnerSessionFromUi(page);
}

async function assertOwnerStorageIsClean(page, daemonUrl, ownerToken, label) {
  const cookies = await page.context().cookies(`${daemonUrl}/v1/csrf`);
  assert(cookies.length >= 1, `${label} daemon issued no cookies at all`);
  for (const cookie of cookies) {
    assert(
      cookie.httpOnly === true,
      `${label} cookie ${cookie.name} is readable by scripts`,
    );
    assert(
      cookie.sameSite === "Strict",
      `${label} cookie ${cookie.name} is not SameSite=Strict`,
    );
    assert(
      typeof cookie.path === "string" && cookie.path.startsWith("/v1"),
      `${label} cookie ${cookie.name} escaped the /v1 path scope`,
    );
    assert(
      !`${cookie.name}=${cookie.value}`.includes(ownerToken),
      `${label} cookie surface contains bearer material`,
    );
  }
  const surface = await page.evaluate(() => ({
    cookie: document.cookie,
    local: Object.fromEntries(
      Object.entries({ ...localStorage }).map(([k, v]) => [
        k,
        String(v).slice(0, 128),
      ]),
    ),
    session: Object.keys({ ...sessionStorage }),
    idb: typeof indexedDB.databases === "function" ? undefined : "unsupported",
    origin: location.origin,
    search: location.search,
    hash: location.hash,
  }));
  assert(
    !surface.cookie.includes(ownerToken),
    `${label} document.cookie exposes bearer material`,
  );
  const localKeys = Object.keys(surface.local);
  assert(
    localKeys.every(
      (key) =>
        key === "memori.appearance.v1" ||
        key === "memori.local-brain.preference.v1",
    ),
    `${label} unexpected localStorage keys: ${localKeys.join(", ")}`,
  );
  const localBrainPreference = surface.local["memori.local-brain.preference.v1"];
  assert(
    localBrainPreference === undefined ||
      localBrainPreference === "gemma4:e4b-mlx" ||
      localBrainPreference === "gemma4:e2b-mlx",
    `${label} local brain preference was not an approved Gemma tag`,
  );
  assert(surface.session.length === 0, `${label} sessionStorage was not empty`);
  assert(
    surface.search === "" &&
      (surface.hash === "" ||
        surface.hash === "#assistant-profiles" ||
        surface.hash === "#signal-bridge"),
    `${label} document location carries unexpected state`,
  );
}

async function runViewport({ daemonUrl, vaultRoot, viewport, shots }) {
  const browser = await chromium.launch({
    headless: true,
    channel: "chrome",
  });
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
    forceDarkMode: false,
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));
  const daemonRequests = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin === daemonUrl)
      daemonRequests.push({ method: request.method(), pathname: url.pathname });
  });
  try {
    await page.goto(`${webOrigin}/`, { waitUntil: "networkidle" });
    await unlockOwnerSession(
      page,
      readFileSync(ownerTokenPath(vaultRoot), "utf8").trim(),
      daemonUrl,
    );
    const sliceStart = daemonRequests.length;
    await runAssistantLightPhase(page, viewport, shots);
    if (viewport.policyJourney) {
      await runPolicyJourney(page, daemonUrl, vaultRoot, shots);
    }
    await assertNoHorizontalOverflow(page, `${viewport.label} final state`);
    const axeAll = await axeScan(page, viewport.label);
    await assertOwnerStorageIsClean(
      page,
      daemonUrl,
      readFileSync(ownerTokenPath(vaultRoot), "utf8").trim(),
      viewport.label,
    );
    assert(
      pageErrors.length === 0,
      `${viewport.label} page errors: ${pageErrors.join(" | ")}`,
    );
    return {
      label: viewport.label,
      axeAll,
      counters: assistantRouteCounters(daemonRequests.slice(sliceStart)),
    };
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

async function runAppearanceScreenshots(daemonUrl, vaultRoot) {
  const ownerToken = readFileSync(ownerTokenPath(vaultRoot), "utf8").trim();
  const browser = await chromium.launch({ headless: true, channel: "chrome" });
  try {
    for (const appearance of [
      { scheme: "dark", file: "web-policy-dark-assistant-library.png" },
      {
        scheme: "light",
        file: "web-policy-high-contrast-assistant-library.png",
      },
    ]) {
      const context = await browser.newContext({
        viewport: { width: JOURNEY.width, height: JOURNEY.height },
        colorScheme: appearance.scheme,
        reducedMotion: "reduce",
      });
      const page = await context.newPage();
      try {
        await page.goto(`${webOrigin}/`, { waitUntil: "networkidle" });
        await unlockOwnerSession(page, ownerToken, daemonUrl);
        await axeScan(
          page,
          `${appearance.scheme} assistant library appearance`,
        );
        await page.screenshot({ path: join(SHOTS_DIR, appearance.file) });
      } finally {
        await context.close().catch(() => {});
      }
    }
  } finally {
    await browser.close().catch(() => {});
  }
}

let webOrigin = "";

async function main() {
  const { mkdirSync: ensureDir } = await import("node:fs");
  ensureDir(SHOTS_DIR, { recursive: true });
  const vaultRoot = mkdtempSync(join(tmpdir(), "memori-policy-e2e-"));
  chmodSync(vaultRoot, 0o700);
  const web = await startWebServer();
  webOrigin = web.origin;
  let daemon;
  try {
    daemon = await startDaemon(vaultRoot, web.origin);
    await seedAssistantProfile(
      daemon.url,
      readFileSync(ownerTokenPath(vaultRoot), "utf8").trim(),
    );
    const results = [];
    for (const viewport of VIEWPORTS) {
      results.push(
        await runViewport({
          daemonUrl: daemon.url,
          vaultRoot,
          viewport,
          shots: viewport.policyJourney
            ? {
                create: "web-policy-desktop-create-assistant.png",
                detail: "web-policy-desktop-assistant-detail.png",
                editor: "web-policy-desktop-policy-editor.png",
                config: "web-policy-desktop-config.png",
                test: "web-policy-desktop-connection-test.png",
                simulateForm: "web-policy-desktop-simulator-form.png",
                simulate: "web-policy-desktop-simulator-result.png",
              }
            : viewport.mobileShots
              ? {
                  list: "web-policy-mobile-assistant-list.png",
                  detail: "web-policy-mobile-assistant-detail.png",
                }
              : undefined,
        }),
      );
      console.log(`viewport ${viewport.label} passed`);
    }
    await runAppearanceScreenshots(daemon.url, vaultRoot);
    for (const result of results) {
      console.log(
        `${result.label}: axeViolations(all)=${result.axeAll} ${Object.entries(
          result.counters,
        )
          .map(([key, value]) => `${key}=${value}`)
          .join(" ")}`,
      );
    }
    for (const result of results) {
      const counters = result.counters;
      assert(
        counters.unexpected === 0,
        `${result.label} captured unexpected daemon routes: ${counters.unexpected} (${counters.unexpectedPaths.join(", ")})`,
      );
      if (result.label === JOURNEY.label) {
        const expected = {
          assistantListReads: 9,
          assistantDetailReads: 11,
          assistantCreates: 1,
          assistantMutations: 8,
          assistantMutationStatusReads: 1,
          assistantConfigReads: 1,
          assistantConnectionTests: 3,
          assistantSimulations: 1,
          assistantCsrfCeremonies: 13,
          localBrainDiscoveries: 0,
          memoryMapReads: 0,
        };
        for (const [key, value] of Object.entries(expected)) {
          assert(
            counters[key] === value,
            `${result.label} ${key} was ${counters[key]}, expected ${value}`,
          );
        }
      } else {
        const expected = {
          assistantListReads: 0,
          assistantDetailReads: 1,
          assistantCreates: 0,
          assistantMutations: 0,
          assistantMutationStatusReads: 0,
          assistantConfigReads: 0,
          assistantConnectionTests: 0,
          assistantSimulations: 0,
          assistantCsrfCeremonies: 0,
          localBrainDiscoveries: 0,
          memoryMapReads: 0,
        };
        for (const [key, value] of Object.entries(expected)) {
          assert(
            counters[key] === value,
            `${result.label} ${key} was ${counters[key]}, expected ${value}`,
          );
        }
      }
    }
    const journey = results.find((result) => result.label === JOURNEY.label);
    console.log(
      `web policy e2e passed: viewports=${VIEWPORTS.length} journey=${JOURNEY.label} axeSeriousCritical=0 reviewRoutesIncluded=false assistantListReads=${journey.counters.assistantListReads} assistantDetailReads=${journey.counters.assistantDetailReads} assistantCreates=${journey.counters.assistantCreates} assistantMutations=${journey.counters.assistantMutations} assistantMutationStatusReads=${journey.counters.assistantMutationStatusReads} assistantConfigReads=${journey.counters.assistantConfigReads} assistantConnectionTests=${journey.counters.assistantConnectionTests} assistantSimulations=${journey.counters.assistantSimulations} assistantCsrfCeremonies=${journey.counters.assistantCsrfCeremonies}`,
    );
  } finally {
    const cleanup = await Promise.allSettled([
      closeServer(web.server),
      stopChild(daemon?.child),
    ]);
    rmSync(vaultRoot, { recursive: true, force: true });
    assert(
      cleanup.every((result) => result.status === "fulfilled"),
      "owned process cleanup failed",
    );
  }
}

try {
  await main();
  if (updateEvidence)
    cpSync(SHOTS_DIR, CANONICAL_SHOTS_DIR, { recursive: true });
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
