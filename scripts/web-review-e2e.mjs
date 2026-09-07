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
  writeFileSync,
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
const proposalDirectory = (vaultRoot) => join(vaultRoot, "proposals");
const host = "127.0.0.1";
const CANONICAL_SHOTS_DIR = join(
  repositoryRoot,
  "docs",
  "screenshots",
  "web-f1c",
);
const SHOTS_DIR = join(repositoryRoot, ".tmp", "web-review-e2e");
const SEED_MEMORY_TITLE = "SEED_MEMORY_TITLE_MARKER";
const SEED_MEMORY_CANONICAL =
  "SEED_MEMORY_CANONICAL_MARKER records the seeded synthetic fact verbatim.";
const SEED_FUTURE_TITLE = "SEED_FUTURE_TITLE_MARKER";
const SEED_FUTURE_CANONICAL =
  "SEED_FUTURE_CANONICAL_MARKER records future scheduled review.";
const E_JOURNEY_DISPOSABLE_TITLE = "E_JOURNEY_DISPOSABLE_TITLE_MARKER";
const REVIEW_E2E_DISPOSABLE_CANONICAL =
  "REVIEW_E2E_DISPOSABLE_CANONICAL_MARKER disposable record for journey expiration";
const MEMORY_LIBRARY_PAGE_SIZE = 100;
const PAGINATION_SEED_COUNT = MEMORY_LIBRARY_PAGE_SIZE + 1;
const PAGINATION_MEMORY_TITLE_PREFIX = "PAGINATION_MEMORY_TITLE_MARKER_";
const PAGINATION_MEMORY_CANONICAL =
  "PAGINATION_MEMORY_CANONICAL_MARKER synthetic record for cursor verification.";
const SYNTHETIC_MISSING_MEMORY_ID = "mem_missing_ref_synthetic";
const DECISION_NOTE_MARKER = "DECISION_NOTE_E2E_VERIFICATION";
const JOURNEY_MEMORY_TITLE = "JOURNEY_CAPTURE_TITLE_MARKER";
const JOURNEY_MEMORY_CANONICAL =
  "JOURNEY_CAPTURE_CANONICAL_MARKER zebra quantum ledger entry for the journey.";
const OUTCOME_MEMORY_TITLE = "OUTCOME_UNKNOWN_TITLE_MARKER";
const OUTCOME_MEMORY_CANONICAL =
  "OUTCOME_UNKNOWN_CANONICAL_MARKER resolved through mutation status.";
const MEMORY_ONLY_MARKERS = [
  SEED_MEMORY_CANONICAL,
  SEED_FUTURE_CANONICAL,
  REVIEW_E2E_DISPOSABLE_CANONICAL,
  JOURNEY_MEMORY_CANONICAL,
  OUTCOME_MEMORY_CANONICAL,
  "E_LINEAGE_ORIGINAL_CANONICAL",
  "E_LINEAGE_REPLACEMENT_CANONICAL",
  "PURGE_DRAFT_MARKER",
  "JOURNEY_STALE_DRAFT_MARKER",
];
const HOSTILE_PROPOSAL_ID = "prop_web_review_hostile";
const SECOND_PROPOSAL_ID = "prop_web_review_second";
const HOSTILE_CANONICAL =
  '<img src="x" onerror="alert(1)"><a href="javascript:alert(1)">HOSTILE_CANONICAL_MARKER</a>';
const DETAIL_ONLY_MARKERS = [
  "HOSTILE_CANONICAL_MARKER",
  "HOSTILE_TITLE_MARKER",
  "HOSTILE_RATIONALE_MARKER",
  "HOSTILE_EXCERPT_MARKER",
  "HOSTILE_TAG_MARKER",
  "SECOND_CANONICAL_MARKER",
];
const VIEWPORTS = [
  { width: 1440, height: 900, label: "1440x900" },
  { width: 1280, height: 800, label: "1280x800" },
  {
    width: 1024,
    height: 768,
    label: "1024x768",
    holdDetail: true,
    memoryJourney: true,
  },
  { width: 390, height: 844, label: "390x844", memoryShots: "mobile" },
  { width: 360, height: 800, label: "360x800" },
];
const FORBIDDEN_DECISION_LABELS = new Set([
  "approve",
  "accept",
  "apply",
  "save",
  "submit",
  "edit",
  "edit and approve",
  "reject",
  "merge",
  "resolve",
  "dismiss",
  "supersede",
  "expire",
  "delete",
  "delete request",
  "restore",
  "undo",
  "confirm",
]);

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

const failedRequests = [];
const daemonResponses = [];
const browserConsoleErrors = [];
let daemonChildExitCode = null;
let daemonChildExitSignal = null;

function captureFailedRequest(request) {
  let pathname = "";
  try {
    pathname = new URL(request.url(), "http://localhost").pathname;
  } catch {
    pathname = request.url().split("?")[0].split("#")[0];
  }
  failedRequests.push({
    method: request.method(),
    pathname,
    origin: request.headers().origin ?? null,
    corsRequestHeaders:
      request.headers()["access-control-request-headers"] ?? null,
    errorText: request.failure()?.errorText ?? null,
  });
}

function captureDaemonResponse(response, daemonUrl) {
  if (!response.url().startsWith(`${daemonUrl}/`)) return;
  let pathname = "";
  try {
    pathname = new URL(response.url()).pathname;
  } catch {
    pathname = response.url().split("?")[0].split("#")[0];
  }
  const headers = response.headers();
  daemonResponses.push({
    status: response.status(),
    pathname,
    allowOrigin: headers["access-control-allow-origin"] ?? null,
    allowCredentials: headers["access-control-allow-credentials"] ?? null,
  });
  if (daemonResponses.length > 48) daemonResponses.shift();
}

function captureBrowserConsole(message) {
  if (message.type() !== "error") return;
  const text = message.text();
  if (text.length > 1_024) return;
  browserConsoleErrors.push(text);
  if (browserConsoleErrors.length > 24) browserConsoleErrors.shift();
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
  let runtimeDaemonUrl;
  const server = createServer((request, response) => {
    const fail = (status) => {
      response.writeHead(status, {
        "cache-control": "no-store",
        "content-type": "text/plain; charset=utf-8",
      });
      response.end("request rejected\n");
    };
    if (request.headers.host !== expectedHost) return fail(400);
    if (request.method !== "GET" && request.method !== "HEAD") return fail(405);
    let pathname;
    try {
      const parsed = new URL(request.url ?? "", `http://${expectedHost}`);
      if (parsed.search !== "" || parsed.hash !== "") return fail(404);
      pathname = parsed.pathname;
    } catch {
      return fail(400);
    }
    if (pathname === "/runtime-config.json") {
      if (runtimeDaemonUrl === undefined) {
        response.writeHead(204, { "cache-control": "no-store" }).end();
        return;
      }
      const body = Buffer.from(
        JSON.stringify({ daemonUrl: runtimeDaemonUrl }),
        "utf8",
      );
      response.writeHead(200, {
        "cache-control": "no-store",
        "content-type": "application/json; charset=utf-8",
        "content-length": String(body.byteLength),
      });
      response.end(body);
      return;
    }
    const asset = assets.get(pathname);
    if (asset === undefined) return fail(404);
    const [relativePath, contentType] = asset;
    let body;
    try {
      body = readFileSync(join(webDist, relativePath));
    } catch {
      return fail(500);
    }
    response.writeHead(200, {
      "cache-control": "no-store",
      "content-length": String(body.byteLength),
      "content-security-policy":
        "default-src 'none'; script-src 'self'; style-src 'self'; " +
        "img-src 'self' data:; connect-src 'self' http://127.0.0.1:* http://localhost:*; " +
        "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      "content-type": contentType,
      "cross-origin-opener-policy": "same-origin",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
    });
    if (request.method === "HEAD") response.end();
    else response.end(body);
  });
  return {
    server,
    bindExpectedHost(value) {
      expectedHost = value;
    },
    setRuntimeDaemonUrl(value) {
      runtimeDaemonUrl = value;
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
    let timer;
    const cleanup = () => {
      clearTimeout(timer);
      instance.server.off("listening", onListening);
      instance.server.off("error", onError);
    };
    const onListening = () => {
      cleanup();
      resolveReady();
    };
    const onError = () => {
      cleanup();
      rejectReady(new Error("web server could not bind loopback"));
    };
    timer = setTimeout(() => {
      cleanup();
      rejectReady(new Error("web server readiness timed out"));
    }, 3_000);
    instance.server.once("listening", onListening);
    instance.server.once("error", onError);
  });
  try {
    instance.server.listen(0, host);
    await readiness;
  } catch (error) {
    instance.server.removeAllListeners("listening");
    instance.server.removeAllListeners("error");
    instance.server.unref();
    try {
      instance.server.close();
    } catch {
      // A listener that never bound has no remaining socket authority.
    }
    throw error;
  }
  const address = instance.server.address();
  assert(
    address !== null && typeof address === "object",
    "web server address is unavailable",
  );
  const expectedHost = `${host}:${String(address.port)}`;
  instance.bindExpectedHost(expectedHost);
  return {
    server: instance.server,
    origin: `http://${expectedHost}`,
    setRuntimeDaemonUrl: instance.setRuntimeDaemonUrl,
  };
}

function waitForDaemon(child) {
  return new Promise((resolveReady, rejectReady) => {
    let timer;
    const cleanup = () => {
      clearTimeout(timer);
      child.off("message", onMessage);
      child.off("exit", onExit);
      child.off("error", onError);
    };
    const reject = (message) => {
      cleanup();
      rejectReady(new Error(message));
    };
    const onMessage = (message) => {
      if (
        message === null ||
        typeof message !== "object" ||
        message.type !== "memori-daemon-ready" ||
        message.host !== host ||
        !Number.isSafeInteger(message.port) ||
        message.port < 1
      )
        return;
      cleanup();
      resolveReady(message);
    };
    const onExit = () => reject("daemon exited before readiness");
    const onError = () => reject("daemon failed before readiness");
    timer = setTimeout(() => reject("daemon readiness timed out"), 5_000);
    child.on("message", onMessage);
    child.once("exit", onExit);
    child.once("error", onError);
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
  child.on("exit", (code, signal) => {
    daemonChildExitCode = code;
    daemonChildExitSignal = signal;
  });
  const stdout = boundedCapture(child.stdout);
  const stderr = boundedCapture(child.stderr);
  let ready;
  try {
    ready = await waitForDaemon(child);
  } catch (error) {
    try {
      await stopChild(child);
    } catch {
      throw new Error(
        "daemon startup failed and child cleanup was incomplete",
        {
          cause: error,
        },
      );
    }
    throw error;
  }
  return {
    child,
    stdout,
    stderr,
    url: `http://${host}:${String(ready.port)}`,
    port: ready.port,
    get exitCode() {
      return daemonChildExitCode ?? child.exitCode ?? null;
    },
    get signalCode() {
      return daemonChildExitSignal ?? child.signalCode ?? null;
    },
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
    // `fork()` keeps its IPC channel referenced after the daemon has closed
    // its listener. The production process does not own that parent channel;
    // detach it here before treating graceful shutdown as stuck.
    if (child.connected) {
      child.disconnect();
      try {
        await within(exited, 3_000, "daemon IPC shutdown");
        return;
      } catch {
        // Fall through to force only when the detached daemon still lives.
      }
    }
    child.kill("SIGKILL");
    await within(exited, 1_000, "forced daemon shutdown");
    throw new Error("daemon required forced shutdown");
  }
}

async function closeServer(server) {
  if (server === undefined || !server.listening) return;
  await within(
    new Promise((resolveClose, rejectClose) =>
      server.close((error) =>
        error === undefined ? resolveClose() : rejectClose(error),
      ),
    ),
    3_000,
    "web server shutdown",
  );
}

function proposal(id, canonicalText, overrides = {}) {
  return {
    schemaVersion: 1,
    id,
    operation: "create",
    candidate: {
      canonicalText,
      type: "preference",
      scope: { kind: "global" },
      sensitivity: "private",
      tags: ["HOSTILE_TAG_MARKER"],
    },
    rationale: "HOSTILE_RATIONALE_MARKER <script>alert(1)</script>",
    confidence: 0.73,
    source: {
      assistantId: "asst_web_review_e2e",
      excerpt: "HOSTILE_EXCERPT_MARKER javascript:alert(1)",
      sourceHash: "d".repeat(64),
      createdAt: "2026-08-31T12:00:00.000Z",
    },
    duplicateCandidateIds: [],
    conflictCandidateIds: [],
    sensitivityFlags: ["private"],
    status: "pending",
    ...overrides,
  };
}

function writeProposalFixtures(
  vaultRoot,
  candidateIds = { duplicateCandidateIds: [], conflictCandidateIds: [] },
) {
  const first = proposal(HOSTILE_PROPOSAL_ID, HOSTILE_CANONICAL, {
    candidate: {
      canonicalText: HOSTILE_CANONICAL,
      title: 'HOSTILE_TITLE_MARKER <img src="x">',
      type: "preference",
      scope: { kind: "global" },
      sensitivity: "private",
      tags: ["HOSTILE_TAG_MARKER"],
    },
    duplicateCandidateIds: candidateIds.duplicateCandidateIds ?? [],
    conflictCandidateIds: candidateIds.conflictCandidateIds ?? [],
  });
  const second = proposal(SECOND_PROPOSAL_ID, "SECOND_CANONICAL_MARKER", {
    rationale: "Second synthetic proposal rationale",
    source: {
      assistantId: "asst_web_review_e2e",
      createdAt: "2026-08-31T12:01:00.000Z",
    },
    sensitivityFlags: [],
  });
  for (const fixture of [first, second])
    writeFileSync(
      join(proposalDirectory(vaultRoot), `${fixture.id}.json`),
      JSON.stringify(fixture),
      {
        mode: 0o600,
      },
    );
}

function rotateDisposableOwnerToken(vaultRoot) {
  const rotatedToken = randomBytes(32).toString("base64url");
  writeFileSync(ownerTokenPath(vaultRoot), rotatedToken, { mode: 0o600 });
  return rotatedToken;
}

async function waitForText(page, selector, expected) {
  try {
    await within(
      page.waitForFunction(
        ({ target, text }) =>
          document.querySelector(target)?.textContent?.trim() === text,
        { target: selector, text: expected },
      ),
      5_000,
      `${selector} state == ${JSON.stringify(expected)}`,
    );
  } catch (error) {
    let diagnostics = {};
    try {
      diagnostics = await page.evaluate(
        (targetSel) => ({
          targetText:
            document.querySelector(targetSel)?.textContent?.trim() ?? null,
          page: document.body?.dataset?.page ?? null,
          ownerSessionSummary:
            document
              .querySelector("#owner-session-summary")
              ?.textContent?.trim() ?? null,
          libraryStatusTitle:
            document
              .querySelector("#library-status-title")
              ?.textContent?.trim() ?? null,
          libraryStatusDetail:
            document
              .querySelector("#library-status-detail")
              ?.textContent?.trim() ?? null,
        }),
        selector,
      );
    } catch {}
    const viewport = page.viewportSize();
    try {
      const diagDir = join(repositoryRoot, ".tmp", "diagnostic");
      mkdirSync(diagDir, { recursive: true });
      const safeName = selector.replace(/[^a-zA-Z0-9_-]/g, "_");
      await page
        .screenshot({
          path: join(diagDir, `fail-${safeName}-${Date.now()}.png`),
        })
        .catch(() => {});
    } catch {}
    const diagnosticMessage = [
      `${selector} state timed out waiting for ${JSON.stringify(expected)}`,
      `  selector: ${selector}`,
      `  expected: ${JSON.stringify(expected)}`,
      `  actualTargetText: ${JSON.stringify(diagnostics.targetText)}`,
      `  body.dataset.page: ${JSON.stringify(diagnostics.page)}`,
      `  #owner-session-summary: ${JSON.stringify(diagnostics.ownerSessionSummary)}`,
      `  #library-status-title: ${JSON.stringify(diagnostics.libraryStatusTitle)}`,
      `  #library-status-detail: ${JSON.stringify(diagnostics.libraryStatusDetail)}`,
      `  currentViewport: ${viewport ? `${viewport.width}x${viewport.height}` : "unknown"}`,
    ].join("\n");
    throw new Error(diagnosticMessage, { cause: error });
  }
}

async function waitForTextIncludes(page, selector, fragment) {
  await within(
    page.waitForFunction(
      ({ target, text }) =>
        document.querySelector(target)?.textContent?.includes(text) === true,
      { target: selector, text: fragment },
    ),
    5_000,
    `${selector} state fragment missing: ${JSON.stringify(fragment)}`,
  );
}

async function assertNoHorizontalOverflow(page, label) {
  const dimensions = await page.evaluate(() => ({
    documentClient: document.documentElement.clientWidth,
    documentScroll: document.documentElement.scrollWidth,
    bodyClient: document.body.clientWidth,
    bodyScroll: document.body.scrollWidth,
  }));
  assert(
    dimensions.documentScroll <= dimensions.documentClient &&
      dimensions.bodyScroll <= dimensions.bodyClient,
    `${label} has horizontal overflow`,
  );
}

async function axeScan(page, label) {
  const result = await new AxeBuilder({ page }).analyze();
  const seriousOrCritical = result.violations.filter(
    (violation) =>
      violation.impact === "serious" || violation.impact === "critical",
  );
  assert(
    seriousOrCritical.length === 0,
    `${label} has serious or critical accessibility violations: ${seriousOrCritical
      .map((violation) => violation.id)
      .join(", ")}`,
  );
  return result.violations.length;
}

async function assertNoDecisionControls(page, label) {
  const labels = await page.getByRole("button").allTextContents();
  for (const value of labels) {
    const normalized = value.replace(/\s+/g, " ").trim().toLowerCase();
    assert(
      !FORBIDDEN_DECISION_LABELS.has(normalized),
      `${label} exposed a decision control`,
    );
  }
}

async function assertPendingDecisionControls(page, label) {
  assert(
    await page.locator("#proposal-decision-panel").isVisible(),
    `${label} pending proposal hid the decision panel`,
  );
  for (const id of ["decision-approve", "decision-edit", "decision-reject"])
    assert(
      await page.locator(`#${id}`).isVisible(),
      `${label} hid the ${id} control`,
    );
  assert(
    await page.locator("#decision-merge").isVisible(),
    `${label} did not offer merge with duplicate candidates`,
  );
  assert(
    (await page.locator("#proposal-decision-status").textContent())?.includes(
      "Two-step confirmation",
    ) === true,
    `${label} omitted the two-step confirmation copy`,
  );
}

function memoryRequests(requests) {
  return requests.filter(
    (request) =>
      request.pathname.startsWith("/v1/owner/memories") ||
      request.pathname.startsWith("/v1/owner/memory-mutations") ||
      request.pathname === "/v1/csrf",
  );
}

function memoryRouteCounters(requests) {
  const counters = {
    memoryListReads: 0,
    memoryDetailReads: 0,
    memoryHistoryReads: 0,
    memoryCreates: 0,
    memoryMutations: 0,
    memoryMutationStatusReads: 0,
    memoryCsrfCeremonies: 0,
    unexpected: 0,
  };
  for (const request of requests) {
    const { method, pathname } = request;
    if (pathname === "/v1/csrf" && method === "GET")
      counters.memoryCsrfCeremonies += 1;
    else if (pathname === "/v1/owner/memories" && method === "POST")
      counters.memoryListReads += 1;
    else if (pathname === "/v1/owner/memories/create" && method === "POST")
      counters.memoryCreates += 1;
    else if (
      pathname.startsWith("/v1/owner/memories/") &&
      pathname.endsWith("/history") &&
      method === "GET"
    )
      counters.memoryHistoryReads += 1;
    else if (
      pathname.startsWith("/v1/owner/memories/") &&
      pathname.endsWith("/mutation") &&
      method === "POST"
    )
      counters.memoryMutations += 1;
    else if (pathname.startsWith("/v1/owner/memories/") && method === "GET")
      counters.memoryDetailReads += 1;
    else if (
      pathname.startsWith("/v1/owner/memory-mutations/") &&
      method === "GET"
    )
      counters.memoryMutationStatusReads += 1;
    else counters.unexpected += 1;
  }
  return counters;
}

async function seedMemoryRecord(daemonUrl, ownerToken, overrides = {}) {
  const response = await fetch(`${daemonUrl}/v1/owner/memories/create`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${ownerToken}`,
    },
    body: JSON.stringify({
      mutationId: `mut_${randomBytes(12).toString("hex")}`,
      title: SEED_MEMORY_TITLE,
      canonicalText: SEED_MEMORY_CANONICAL,
      type: "preference",
      scope: { kind: "global" },
      sensitivity: "normal",
      tags: ["seed"],
      ...overrides,
    }),
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 200);
    throw new Error(
      `seed memory create failed: ${String(response.status)} ${detail}`,
    );
  }
  const created = await response.json();
  assert(
    typeof created?.memoryId === "string" && created.memoryId.length > 0,
    "seed memory id missing",
  );
  return created.memoryId;
}

async function seedPaginationFixture(daemonUrl, ownerToken) {
  const ids = [];
  for (let index = 0; index < PAGINATION_SEED_COUNT; index += 1) {
    ids.push(
      await seedMemoryRecord(daemonUrl, ownerToken, {
        title: `${PAGINATION_MEMORY_TITLE_PREFIX}${String(index).padStart(3, "0")}`,
        canonicalText: PAGINATION_MEMORY_CANONICAL,
        tags: ["pagination"],
      }),
    );
  }
  await seedMemoryRecord(daemonUrl, ownerToken, {
    title: "PAGINATION_FILTER_REFERENCE_MARKER",
    canonicalText: "PAGINATION_FILTER_REFERENCE_CANONICAL_MARKER",
    type: "reference",
    sensitivity: "private",
    tags: ["pagination-filter"],
  });
  return ids;
}

async function updateMemoryViaApi(
  daemonUrl,
  ownerToken,
  memoryId,
  expectedVersion,
  title,
) {
  const response = await fetch(
    `${daemonUrl}/v1/owner/memories/${memoryId}/mutation`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({
        operation: "update",
        mutationId: `mut_${randomBytes(12).toString("hex")}`,
        expectedVersion,
        patch: { title },
      }),
    },
  );
  assert(response.ok, "harness-side memory bump failed");
}

function proposalRequests(requests) {
  return requests.filter((request) =>
    request.pathname.startsWith("/v1/owner/proposals"),
  );
}

function assertReviewRouteSequence(requests, expectedPaths, label) {
  const reviewRequests = proposalRequests(requests);
  assert(
    reviewRequests.length === expectedPaths.length,
    `${label} review route count was not exact`,
  );
  for (const [index, expected] of expectedPaths.entries()) {
    const request = reviewRequests[index];
    const expectedMethod = expected.slice(0, expected.indexOf(" "));
    const expectedPath = expected.slice(expected.indexOf(" ") + 1);
    assert(
      request?.method === expectedMethod &&
        request.pathname === expectedPath &&
        request.search === "",
      `${label} review route ${String(index + 1)} was not the exact query-free ${expectedMethod}`,
    );
  }
  return reviewRequests.length;
}

async function assertInboxPurged(
  page,
  viewportLabel,
  listRevisionText,
  ownerStatusTitle,
  reviewStatusTitle,
) {
  assert(
    (await page.locator("#proposal-list > li").count()) === 0,
    `${viewportLabel} rows survived authority loss`,
  );
  assert(
    (await page
      .locator(
        "#review-inbox #proposal-detail-content .proposal-canonical-text, #review-inbox #proposal-detail-content .proposal-detail-section, #review-inbox #proposal-detail-content .proposal-related-item",
      )
      .count()) === 0,
    `${viewportLabel} proposal detail objects survived authority loss`,
  );
  const pageText = (await page.locator("body").textContent()) ?? "";
  for (const marker of [
    ...DETAIL_ONLY_MARKERS,
    HOSTILE_PROPOSAL_ID,
    SECOND_PROPOSAL_ID,
  ])
    assert(
      !pageText.includes(marker),
      `${viewportLabel} private marker survived authority loss`,
    );
  assert(
    !pageText.includes(listRevisionText.trim()) &&
      (await page.locator("#review-list-meta").textContent())?.trim() ===
        "No owner data loaded",
    `${viewportLabel} count or revision survived authority loss`,
  );
  assert(
    (await page.evaluate(() => document.activeElement?.id)) ===
      "owner-credential",
    `${viewportLabel} authority loss did not restore safe owner focus`,
  );
  assert(
    (await page.locator("#owner-session-summary").textContent())?.trim() ===
      ownerStatusTitle,
    `${viewportLabel} owner authentication truth was incorrect`,
  );
  assert(
    (await page.locator("#review-status-title").textContent())?.trim() ===
      reviewStatusTitle,
    `${viewportLabel} review authentication truth was incorrect`,
  );
  const reviewNav = page.locator("#review-nav");
  assert(
    (await reviewNav.textContent())?.trim() === "Review",
    `${viewportLabel} navigation text was not Review`,
  );
  assert(
    (await reviewNav.getAttribute("aria-label")) ===
      "Review, owner session required",
    `${viewportLabel} navigation did not return to locked state`,
  );
  const reviewNavClass = (await reviewNav.getAttribute("class")) ?? "";
  assert(
    reviewNavClass.includes("nav-locked"),
    `${viewportLabel} navigation did not have nav-locked class`,
  );
}

async function assertDelayedComparisonPurge(
  page,
  daemonUrl,
  viewportLabel,
  listRevisionText,
) {
  const compareButton = page
    .locator("#proposal-detail-content .proposal-compare-btn")
    .first();
  const memoryId = await compareButton.evaluate((button) =>
    button.closest("li")?.firstChild?.textContent?.trim(),
  );
  assert(
    typeof memoryId === "string" && /^[A-Za-z0-9_-]+$/.test(memoryId),
    `${viewportLabel} comparison memory id was not bounded`,
  );
  const memoryUrl = `${daemonUrl}/v1/owner/memories/${memoryId}`;
  let resolveObserved;
  let releaseRoute;
  let finishRoute;
  let locked = false;
  let routeHits = 0;
  const routeMethods = [];
  let routeError;
  const routeObserved = new Promise((resolve) => {
    resolveObserved = resolve;
  });
  const routeReleased = new Promise((resolve) => {
    releaseRoute = resolve;
  });
  const routeFinished = new Promise((resolve) => {
    finishRoute = resolve;
  });
  await page.route(memoryUrl, async (route) => {
    routeHits++;
    routeMethods.push(route.request().method());
    try {
      const response = await route.fetch();
      resolveObserved();
      await routeReleased;
      await route.fulfill({ response });
    } catch (error) {
      if (!locked || !String(error).includes("Route is already handled"))
        routeError = error;
    } finally {
      finishRoute();
    }
  });
  try {
    await compareButton.click();
    await within(
      routeObserved,
      3_000,
      `${viewportLabel} comparison route interception`,
    );
    locked = true;
    await page.getByRole("button", { name: "Lock", exact: true }).click();
    releaseRoute();
    await within(
      routeFinished,
      3_000,
      `${viewportLabel} comparison route release`,
    );
    if (routeError) throw routeError;
    await assertInboxPurged(
      page,
      viewportLabel,
      listRevisionText,
      "Owner session locked",
      "Owner session required",
    );
    assert(
      (await page.locator("#proposal-detail-content").textContent()) ===
        "Select a content-free proposal row after unlocking to inspect its full authenticated detail.",
      `${viewportLabel} proposal detail survived delayed comparison lock`,
    );
    assert(
      (await page
        .locator("#proposal-detail-content .proposal-comparison-host")
        .count()) === 0,
      `${viewportLabel} comparison host survived delayed comparison lock`,
    );
    assert(
      (await page.locator("#owner-credential").inputValue()) === "",
      `${viewportLabel} owner credential survived delayed comparison lock`,
    );
    assert(
      routeHits === 1 && routeMethods[0] === "GET",
      `${viewportLabel} delayed comparison did not make exactly one GET memory read`,
    );
    return 1;
  } finally {
    releaseRoute();
    await within(
      routeFinished,
      3_000,
      `${viewportLabel} comparison route cleanup`,
    );
    await page.unroute(memoryUrl);
  }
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

async function ensureMemoryRowVisible(page, row) {
  if (!(await row.isVisible())) {
    await page.locator("#memory-detail-back").click();
    await row.waitFor({ state: "visible" });
  }
}

async function unlockMemoryLibrary(page, token) {
  if (
    !(await page
      .locator("#owner-credential")
      .isVisible()
      .catch(() => false))
  ) {
    await clickNavigation(page, "#connection-nav");
  }
  await page.locator("#owner-credential").fill(token);
  await page.getByRole("button", { name: "Unlock session" }).click();
  await clickNavigation(page, "#memory-nav");
  await waitForText(page, "#library-status-title", "Memory Library active");
}

async function lockOwnerSessionFromUi(page) {
  const lockButton = page.getByRole("button", { name: "Lock", exact: true });
  if (!(await lockButton.isVisible().catch(() => false))) return;
  if (!(await lockButton.isEnabled().catch(() => false))) return;
  await lockButton.click();
  assert(
    (await page.locator("#memory-list > li").count()) === 0,
    "memory rows survived Lock",
  );
  assert(
    (await page.evaluate(() => document.activeElement?.id)) ===
      "owner-credential",
    "Lock did not restore safe owner focus",
  );
}

async function runMemoryLightPhase(page, viewport, shots) {
  const label = viewport.label;
  if (viewport.width <= 820) {
    await ensureNavigationVisible(page, "#memory-nav");
    assert(
      await page.locator("#memory-nav").isVisible(),
      `${label} primary navigation missing on the compact layout`,
    );
    await clickNavigation(page, "#memory-nav");
    await page.locator("#library-title").scrollIntoViewIfNeeded();
    assert(
      await page.locator("#library-title").isVisible(),
      `${label} Memory Library section was not reachable on the compact layout`,
    );
  } else {
    assert(
      await page.locator("#memory-nav").isVisible(),
      `${label} Memory Library navigation missing`,
    );
  }
  assert(
    await page.locator("#owner-lock").isVisible(),
    `${label} global Lock control not visible`,
  );
  const listText = (await page.locator("#memory-list").textContent()) ?? "";
  for (const marker of MEMORY_ONLY_MARKERS)
    assert(
      !listText.includes(marker),
      `${label} memory list exposed canonical content`,
    );
  await assertNoHorizontalOverflow(page, `${label} memory list`);
  if (shots?.list !== undefined)
    await page.screenshot({ path: join(SHOTS_DIR, shots.list) });

  const seededRow = page
    .locator("#memory-list > li .memory-row")
    .filter({ hasText: SEED_MEMORY_TITLE });
  assert(
    (await seededRow.count()) === 1,
    `${label} seeded memory row was not found uniquely`,
  );
  await seededRow.click();
  await page
    .locator('#memory-detail-panel[data-detail-state="ready"]')
    .waitFor({ state: "visible" });
  assert(
    ((await page.locator("#memory-detail-meta").textContent()) ?? "").includes(
      "· v",
    ),
    `${label} memory detail did not disclose a bounded version`,
  );
  {
    const gridTextElements = await page
      .locator("#memory-detail-content .memory-meta-grid")
      .allTextContents();
    const gridText = gridTextElements.join(" ");
    assert(
      gridText.includes("Review state") &&
        gridText.includes("Review due") &&
        gridText.includes("2025-01-01T00:00:00.000Z") &&
        gridText.includes("Last reviewed") &&
        gridText.includes("2024-01-01T00:00:00.000Z") &&
        gridText.includes("Expires at") &&
        gridText.includes("2030-01-01T00:00:00.000Z") &&
        gridText.includes("Supersedes") &&
        gridText.includes("None") &&
        gridText.includes("Superseded by") &&
        gridText.includes("None"),
      `${label} memory detail did not correctly render review due metadata or relations`,
    );
  }
  if (viewport.width <= 820) {
    assert(
      !(await page
        .locator('section.library-queue[aria-labelledby="library-queue-title"]')
        .isVisible()),
      `${label} memory queue stayed visible in the single-pane detail`,
    );
  }
  if (shots?.detail !== undefined)
    await page.screenshot({ path: join(SHOTS_DIR, shots.detail) });
  await page.getByRole("button", { name: "Back to memory list" }).click();
  assert(
    await page.evaluate(
      () => document.activeElement?.classList.contains("memory-row") === true,
    ),
    `${label} memory row focus was not restored`,
  );

  const futureRow = page
    .locator("#memory-list > li .memory-row")
    .filter({ hasText: SEED_FUTURE_TITLE });
  assert(
    (await futureRow.count()) === 1,
    `${label} future memory fixture must exist`,
  );
  await futureRow.click();
  await page
    .locator('#memory-detail-panel[data-detail-state="ready"]')
    .waitFor({ state: "visible" });
  const futureGridTextElements = await page
    .locator("#memory-detail-content .memory-meta-grid")
    .allTextContents();
  const futureGridText = futureGridTextElements.join(" ");
  assert(
    futureGridText.includes("Review scheduled") &&
      !futureGridText.includes("Review due"),
    `${label} future memory claimed review was due`,
  );
  await page.getByRole("button", { name: "Back to memory list" }).click();

  await page.locator("#library-quick-capture-btn").click();
  assert(
    await page.locator("#quick-capture-modal").isVisible(),
    `${label} Quick Capture dialog did not open`,
  );
  assert(
    (await page.evaluate(() => document.activeElement?.id)) === "qc-title",
    `${label} Quick Capture did not move focus to its first field`,
  );
  if (shots?.quickCapture !== undefined)
    await page.screenshot({ path: join(SHOTS_DIR, shots.quickCapture) });
  await page.locator("#qc-cancel").click();
  assert(
    !(await page.locator("#quick-capture-modal").isVisible()),
    `${label} Quick Capture dialog did not close`,
  );
  await assertNoHorizontalOverflow(page, `${label} memory controls`);
}

async function runMemoryJourney(page, viewport, daemonUrl, ownerToken) {
  const label = viewport.label;

  // ---- Quick Capture creates a synthetic memory ----
  await page.locator("#library-quick-capture-btn").click();
  await page.locator("#qc-title").fill(JOURNEY_MEMORY_TITLE);
  await page.locator("#qc-canonical").fill(JOURNEY_MEMORY_CANONICAL);
  await page.locator("#qc-type").selectOption("preference");
  await page.locator("#qc-scope").selectOption("global");
  await page.locator("#qc-sensitivity").selectOption("normal");
  await page.screenshot({
    path: join(SHOTS_DIR, "web-f1c-desktop-quick-capture.png"),
  });
  await page.locator("#qc-submit").click();
  await waitForRowCount(
    page,
    "#memory-list > li",
    4,
    `${label} journey create list refresh`,
  );
  const journeyRow = page
    .locator(".memory-row")
    .filter({ hasText: JOURNEY_MEMORY_TITLE });
  assert(
    (await journeyRow.count()) === 1,
    `${label} journey row missing after create`,
  );
  {
    const listText = (await page.locator("#memory-list").textContent()) ?? "";
    for (const marker of MEMORY_ONLY_MARKERS)
      assert(
        !listText.includes(marker),
        `${label} memory list leaked canonical content`,
      );
  }
  const journeyMemoryId = await journeyRow.getAttribute("data-memory-id");
  assert(
    typeof journeyMemoryId === "string" && journeyMemoryId.length > 0,
    `${label} journey memory id missing`,
  );

  // ---- deterministic SQLite FTS narrowing and restore ----
  await page.locator("#memory-search-input").fill("zebra");
  await waitForRowCount(page, "#memory-list > li", 1, `${label} FTS narrowing`);
  assert(
    (await page
      .locator(".memory-row")
      .filter({ hasText: E_JOURNEY_DISPOSABLE_TITLE })
      .count()) === 0,
    `${label} FTS matched a record without the query term`,
  );
  await page.locator("#memory-search-clear").click();
  await waitForRowCount(
    page,
    "#memory-list > li",
    4,
    `${label} FTS restore after clear`,
  );

  // ---- explicit selection discloses full detail ----
  await journeyRow.click();
  await page
    .locator('#memory-detail-panel[data-detail-state="ready"]')
    .waitFor({ state: "visible" });
  assert(
    ((await page.locator("#memory-detail-meta").textContent()) ?? "").includes(
      "v1",
    ),
    `${label} journey detail version missing`,
  );
  assert(
    ((await page.locator(".memory-canonical-text").textContent()) ?? "") ===
      JOURNEY_MEMORY_CANONICAL,
    `${label} journey canonical detail changed`,
  );
  await page.screenshot({
    path: join(SHOTS_DIR, "web-f1c-desktop-memory-detail.png"),
  });

  // ---- edit with expectedVersion increments the version ----
  await page.locator("#memory-edit-btn").click();
  await page.locator("#edit-title").fill("JOURNEY_EDITED_TITLE_MARKER");
  await page.screenshot({
    path: join(SHOTS_DIR, "web-f1c-desktop-edit-modal.png"),
  });
  await page.locator("#edit-submit").click();
  await waitForTextIncludes(page, "#memory-detail-meta", "v2");
  assert(
    (await page
      .locator(".memory-row")
      .filter({ hasText: "JOURNEY_EDITED_TITLE_MARKER" })
      .count()) === 1,
    `${label} edited row title missing`,
  );

  // ---- metadata-only version history ----
  await page.locator("#memory-history-toggle").click();
  await waitForTextIncludes(
    page,
    "#memory-history-meta",
    "2 version snapshots",
  );
  assert(
    (await page.locator("#memory-history-list > li").count()) === 2,
    `${label} history entry count`,
  );
  assert(
    (await page
      .locator("#memory-history-list > li")
      .filter({ hasText: "(Current version)" })
      .count()) === 1,
    `${label} history entry missing current version label`,
  );
  {
    const historyText =
      (await page.locator("#memory-history-list").textContent()) ?? "";
    assert(
      historyText.includes("v2 (Current version)") &&
        historyText.includes("v1 (Earlier version)") &&
        !MEMORY_ONLY_MARKERS.some((marker) => historyText.includes(marker)),
      `${label} history was not metadata-only or lacked version status labels`,
    );
  }
  await page.screenshot({
    path: join(SHOTS_DIR, "web-f1c-desktop-detail-history.png"),
  });
  await page.locator("#memory-history-toggle").click();

  // ---- deterministic stale-version conflict preserves the local draft ----
  await updateMemoryViaApi(
    daemonUrl,
    ownerToken,
    journeyMemoryId,
    2,
    "JOURNEY_SERVER_TITLE_MARKER",
  );
  await page.locator("#memory-edit-btn").click();
  await page.locator("#edit-title").fill("JOURNEY_STALE_DRAFT_MARKER");
  await page.locator("#edit-submit").click();
  await waitForText(
    page,
    "#memory-edit-status",
    "Conflict: Memory was updated concurrently. Current version changed.",
  );
  assert(
    (await page.locator("#edit-title").inputValue()) ===
      "JOURNEY_STALE_DRAFT_MARKER",
    `${label} conflict lost the local draft`,
  );
  await page.screenshot({
    path: join(SHOTS_DIR, "web-f1c-desktop-edit-conflict.png"),
  });
  await page.locator("#edit-cancel").click();

  // ---- safe reload adopts the current server state ----
  await page.locator("#library-refresh-btn").click();
  await waitForRowCount(
    page,
    "#memory-list > li",
    4,
    `${label} refresh after conflict`,
  );
  const serverRow = page
    .locator(".memory-row")
    .filter({ hasText: "JOURNEY_SERVER_TITLE_MARKER" });
  assert(
    (await serverRow.count()) === 1,
    `${label} refreshed row did not show the server title`,
  );
  await ensureMemoryRowVisible(page, serverRow);
  await serverRow.click();
  await page
    .locator('#memory-detail-panel[data-detail-state="ready"]')
    .waitFor({ state: "visible" });
  await waitForTextIncludes(page, "#memory-detail-meta", "v3");
  await page.locator("#memory-edit-btn").click();
  assert(
    (await page.locator("#edit-title").inputValue()) ===
      "JOURNEY_SERVER_TITLE_MARKER",
    `${label} reload did not adopt the server state`,
  );
  await page.locator("#edit-title").fill("JOURNEY_RECOVERED_TITLE_MARKER");
  await page.locator("#edit-submit").click();
  await waitForTextIncludes(page, "#memory-detail-meta", "v4");

  // ---- expire a synthetic memory ----
  const disposableRow = page
    .locator(".memory-row")
    .filter({ hasText: E_JOURNEY_DISPOSABLE_TITLE });
  await ensureMemoryRowVisible(page, disposableRow);
  await disposableRow.click();
  await page
    .locator('#memory-detail-panel[data-detail-state="ready"]')
    .waitFor({ state: "visible" });
  await page.locator("#memory-expire-btn").click();
  await page.locator("#expire-submit").click();
  await waitForTextIncludes(page, "#memory-detail-meta", "expired");
  assert(
    ((await disposableRow.textContent()) ?? "").includes("expired"),
    `${label} disposable row did not show the expired state`,
  );

  // ---- delete the synthetic memory; removal from list and FTS ----
  await page.locator("#memory-delete-btn").click();
  await page.locator("#delete-reason").fill("journey cleanup");
  await page.locator("#delete-submit").click();
  await waitForRowCount(
    page,
    "#memory-list > li",
    3,
    `${label} post-delete list`,
  );
  assert(
    (await disposableRow.count()) === 0,
    `${label} deleted disposable row remained in the active list`,
  );
  await page.locator("#memory-search-input").fill(E_JOURNEY_DISPOSABLE_TITLE);
  await waitForText(page, "#library-status-title", "No matching memories");
  await page.locator("#memory-search-clear").click();
  await waitForText(page, "#library-status-title", "Memory Library active");

  // ---- a delayed detail cannot repopulate after Lock ----
  const detailUrl = `${daemonUrl}/v1/owner/memories/${journeyMemoryId}`;
  let releaseDetailRoute;
  let finishDetailRoute;
  const detailRouteReleased = new Promise((resolveReleased) => {
    releaseDetailRoute = resolveReleased;
  });
  const detailRouteFinished = new Promise((resolveFinished) => {
    finishDetailRoute = resolveFinished;
  });
  await page.route(detailUrl, async (route) => {
    try {
      const response = await route.fetch();
      await detailRouteReleased;
      await route.fulfill({ response });
    } catch {
      // Locking aborts the browser-side request.
    } finally {
      finishDetailRoute();
    }
  });
  await page
    .locator(".memory-row")
    .filter({ hasText: "JOURNEY_RECOVERED_TITLE_MARKER" })
    .click();
  await waitForText(
    page,
    "#memory-detail-meta",
    "Fetching full canonical text and record verification",
  );
  await lockOwnerSessionFromUi(page);
  releaseDetailRoute();
  await within(detailRouteFinished, 3_000, `${label} delayed detail release`);
  await page.waitForTimeout(50);
  assert(
    (await page.locator("#memory-list > li").count()) === 0,
    `${label} delayed detail repopulated rows after Lock`,
  );
  assert(
    (await page
      .locator("#memory-detail-panel")
      .getAttribute("data-detail-state")) === "idle",
    `${label} delayed detail repopulated the detail panel after Lock`,
  );
  await page.unroute(detailUrl);

  // ---- typed drafts purge synchronously on Lock ----
  await unlockMemoryLibrary(page, ownerToken);
  await page.locator("#library-quick-capture-btn").click();
  await page.locator("#qc-title").fill("PURGE_DRAFT_MARKER title");
  await page.locator("#qc-canonical").fill("PURGE_DRAFT_MARKER canonical");
  // Escape closes the dialog but must keep the draft for an explicit reopen.
  await page.keyboard.press("Escape");
  assert(
    await page.locator("#quick-capture-modal").isHidden(),
    `${label} Escape did not close the draft dialog`,
  );
  await page.locator("#library-quick-capture-btn").click();
  assert(
    (await page.locator("#qc-title").inputValue()) ===
      "PURGE_DRAFT_MARKER title",
    `${label} modal close discarded the untouched draft`,
  );
  await page.keyboard.press("Escape");
  await lockOwnerSessionFromUi(page);
  await unlockMemoryLibrary(page, ownerToken);
  await page.locator("#library-quick-capture-btn").click();
  assert(
    await page.locator("#quick-capture-modal").isVisible(),
    `${label} Quick Capture dialog did not reopen after Lock`,
  );
  assert(
    (await page.locator("#qc-title").inputValue()) === "",
    `${label} draft title survived Lock`,
  );
  assert(
    (await page.locator("#qc-canonical").inputValue()) === "",
    `${label} draft canonical text survived Lock`,
  );
  await page.keyboard.press("Escape");

  // ---- outcome_unknown resolves through the durable status route ----
  let observedOutcomeCreates = 0;
  let releaseOutcomeRoute;
  let finishOutcomeRoute;
  const outcomeRouteReleased = new Promise((resolveReleased) => {
    releaseOutcomeRoute = resolveReleased;
  });
  const outcomeRouteFinished = new Promise((resolveFinished) => {
    finishOutcomeRoute = resolveFinished;
  });
  const createUrl = `${daemonUrl}/v1/owner/memories/create`;
  await page.route(createUrl, async (route) => {
    observedOutcomeCreates += 1;
    try {
      const response = await route.fetch();
      await outcomeRouteReleased;
      await route.fulfill({ response });
    } catch {
      // The client deadline elapsed while the dispatched create was held.
    } finally {
      finishOutcomeRoute();
    }
  });
  await page.locator("#library-quick-capture-btn").click();
  await page.locator("#qc-title").fill(OUTCOME_MEMORY_TITLE);
  await page.locator("#qc-canonical").fill(OUTCOME_MEMORY_CANONICAL);
  await page.locator("#qc-submit").click();
  // The 10s client deadline expires while the dispatched create is held, so
  // the UI must resolve the outcome through the durable mutation status.
  await waitForRowCount(
    page,
    "#memory-list > li",
    4,
    `${label} outcome resolution list`,
  );
  assert(
    (await page
      .locator(".memory-row")
      .filter({ hasText: OUTCOME_MEMORY_TITLE })
      .count()) === 1,
    `${label} outcome-resolved row missing`,
  );
  assert(
    observedOutcomeCreates === 1,
    `${label} outcome create was retried blindly`,
  );
  releaseOutcomeRoute();
  await within(outcomeRouteFinished, 3_000, `${label} outcome route release`);
  await page.unroute(createUrl);

  // ---- browser-readable storage and cookie truth ----
  const daemonCookies = await page.context().cookies(`${daemonUrl}/v1/csrf`);
  assert(
    daemonCookies.length >= 1,
    `${label} daemon CSRF cookie missing from the browser jar`,
  );
  for (const cookie of daemonCookies) {
    assert(
      cookie.httpOnly === true,
      `${label} daemon cookie was JavaScript-readable`,
    );
    assert(
      cookie.sameSite === "Strict",
      `${label} daemon cookie was not SameSite=Strict`,
    );
    assert(
      String(cookie.path).startsWith("/v1"),
      `${label} daemon cookie escaped the /v1 path scope`,
    );
  }
  const storageSnapshot = await page.evaluate(async (bearer) => {
    const localStorageEntries = Object.entries({
      ...window.localStorage,
    }).map(([key, value]) => [key, String(value)]);
    const sessionStorageEntries = Object.entries({
      ...window.sessionStorage,
    }).map(([key, value]) => [key, String(value)]);
    const databases =
      window.indexedDB && window.indexedDB.databases
        ? ((await window.indexedDB.databases()) ?? []).map(
            (database) => database?.name ?? "",
          )
        : [];
    const cacheKeys = window.caches ? await window.caches.keys() : [];
    return {
      localStorageEntries,
      sessionStorageEntries,
      databases,
      cacheKeys,
      documentCookie: window.document.cookie,
      href: window.location.href,
      bearer,
    };
  }, ownerToken);
  for (const [key, value] of storageSnapshot.localStorageEntries) {
    assert(
      key === "memori.appearance.v1" ||
        key === "memori.local-brain.preference.v1",
      `${label} unexpected localStorage key: ${key}`,
    );
    if (key === "memori.local-brain.preference.v1")
      assert(
        value === "gemma4:e4b-mlx" || value === "gemma4:e2b-mlx",
        `${label} local brain preference was not an approved Gemma tag`,
      );
    assert(
      !value.includes(storageSnapshot.bearer),
      `${label} localStorage leaked the bearer`,
    );
    for (const marker of MEMORY_ONLY_MARKERS)
      assert(
        !value.includes(marker),
        `${label} localStorage leaked memory content`,
      );
  }
  assert(
    storageSnapshot.sessionStorageEntries.length === 0,
    `${label} sessionStorage retained state`,
  );
  assert(
    storageSnapshot.databases.length === 0,
    `${label} IndexedDB retained state`,
  );
  assert(
    storageSnapshot.cacheKeys.length === 0,
    `${label} Cache API retained state`,
  );
  assert(
    !storageSnapshot.documentCookie.includes(storageSnapshot.bearer) &&
      !storageSnapshot.documentCookie.includes("csrf"),
    `${label} document.cookie exposed daemon state`,
  );
  assert(
    !storageSnapshot.href.includes(storageSnapshot.bearer) &&
      !storageSnapshot.href.includes("?") &&
      !MEMORY_ONLY_MARKERS.some((marker) =>
        storageSnapshot.href.includes(marker),
      ),
    `${label} URL retained sensitive state`,
  );
  await axeScan(page, `${label} resolved memory journey`);
  await lockOwnerSessionFromUi(page);
}

async function runViewport(
  browser,
  viewport,
  webOrigin,
  daemonUrl,
  ownerToken,
  options,
) {
  process.stdout.write(
    `\n[runViewport] ${viewport.label} (${viewport.width}x${viewport.height})\n`,
  );
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    serviceWorkers: "block",
  });
  const page = await context.newPage();
  const daemonRequests = [];
  page.on("request", (request) => {
    if (!request.url().startsWith(`${daemonUrl}/`)) return;
    const url = new URL(request.url());
    daemonRequests.push({
      method: request.method(),
      pathname: url.pathname,
      search: url.search,
    });
  });
  page.on("requestfailed", (request) => {
    captureFailedRequest(request);
  });
  page.on("response", (response) => {
    captureDaemonResponse(response, daemonUrl);
  });
  page.on("console", captureBrowserConsole);
  let axeViolationCount = 0;
  try {
    await page.goto(webOrigin, { waitUntil: "domcontentloaded" });
    await clickNavigation(page, "#connection-nav");
    await page.locator("#daemon-address").fill(daemonUrl);
    await page.getByRole("button", { name: "Retry health check" }).click();
    await waitForText(page, "#status-title", "Local route available");
    await assertNoHorizontalOverflow(page, `${viewport.label} locked`);
    await assertNoDecisionControls(page, `${viewport.label} locked`);
    axeViolationCount += await axeScan(page, `${viewport.label} locked`);

    await page.locator("#owner-credential").fill(ownerToken);
    await page.getByRole("button", { name: "Unlock session" }).click();
    await clickNavigation(page, "#review-nav");
    await waitForText(page, "#review-status-title", "Proposal summaries ready");
    assert(
      (await page.locator("#proposal-list > li").count()) === 2,
      `${viewport.label} list count`,
    );
    const listText = (await page.locator("#proposal-list").textContent()) ?? "";
    for (const marker of DETAIL_ONLY_MARKERS)
      assert(
        !listText.includes(marker),
        `${viewport.label} list exposed detail content`,
      );
    assert(
      listText.includes(HOSTILE_PROPOSAL_ID),
      `${viewport.label} first proposal missing`,
    );
    assert(
      listText.includes(SECOND_PROPOSAL_ID),
      `${viewport.label} second proposal missing`,
    );
    const proposalRequestsBeforeSelection = proposalRequests(daemonRequests);
    assert(
      proposalRequestsBeforeSelection.length === 1 &&
        proposalRequestsBeforeSelection[0]?.method === "GET" &&
        proposalRequestsBeforeSelection[0]?.pathname ===
          "/v1/owner/proposals" &&
        proposalRequestsBeforeSelection[0]?.search === "",
      `${viewport.label} prefetched detail or used an unexpected list route`,
    );
    let listRevisionText =
      (await page.locator("#review-list-meta").textContent()) ?? "";
    assert(
      listRevisionText.includes("2 proposal summaries"),
      `${viewport.label} list total missing`,
    );
    assert(
      listRevisionText.includes("vault revision"),
      `${viewport.label} revision missing`,
    );
    await assertNoHorizontalOverflow(page, `${viewport.label} list`);
    await assertNoDecisionControls(page, `${viewport.label} list`);
    axeViolationCount += await axeScan(page, `${viewport.label} list`);

    const hostileRow = () =>
      page.locator(".proposal-row").filter({ hasText: HOSTILE_PROPOSAL_ID });
    let row = hostileRow();
    assert(
      (await row.count()) === 1,
      `${viewport.label} selected row is ambiguous`,
    );
    const detailUrl = `${daemonUrl}/v1/owner/proposals/${HOSTILE_PROPOSAL_ID}`;
    if (viewport.holdDetail === true) {
      let releaseRoute;
      let observeRoute;
      let finishRoute;
      const routeObserved = new Promise((resolveObserved) => {
        observeRoute = resolveObserved;
      });
      const routeReleased = new Promise((resolveReleased) => {
        releaseRoute = resolveReleased;
      });
      const routeFinished = new Promise((resolveFinished) => {
        finishRoute = resolveFinished;
      });
      await page.route(detailUrl, async (route) => {
        try {
          const response = await route.fetch();
          observeRoute();
          await routeReleased;
          await route.fulfill({ response });
        } catch {
          // Locking is expected to abort the browser-side request on some engines.
        } finally {
          finishRoute();
        }
      });
      await row.click();
      await within(
        routeObserved,
        3_000,
        `${viewport.label} detail interception`,
      );
      try {
        await waitForText(
          page,
          "#proposal-detail-meta",
          "Bounded owner read in progress",
        );
        assert(
          (await page.locator("#review-inbox .review-queue").isVisible()) ===
            viewport.width > 820,
          `${viewport.label} queue visibility did not match the responsive contract`,
        );
        assert(
          await page.locator("#proposal-detail-panel").isVisible(),
          `${viewport.label} detail stayed hidden`,
        );
        assert(
          (await page.evaluate(() => document.activeElement?.id)) ===
            "proposal-detail-title",
          `${viewport.label} focus remained on a hidden proposal row during detail loading`,
        );

        await page.getByRole("button", { name: "Lock", exact: true }).click();
        await assertInboxPurged(
          page,
          viewport.label,
          listRevisionText,
          "Owner session locked",
          "Owner session required",
        );
      } finally {
        releaseRoute();
        await within(routeFinished, 3_000, `${viewport.label} detail release`);
      }
      await page.waitForTimeout(50);
      await assertInboxPurged(
        page,
        viewport.label,
        listRevisionText,
        "Owner session locked",
        "Owner session required",
      );
      await page.unroute(detailUrl);

      await page.locator("#owner-credential").fill(ownerToken);
      await page.getByRole("button", { name: "Unlock session" }).click();
      await clickNavigation(page, "#review-nav");
      await waitForText(
        page,
        "#review-status-title",
        "Proposal summaries ready",
      );
      assert(
        (await page.locator("#proposal-list > li").count()) === 2,
        `${viewport.label} list did not recover after interrupted detail`,
      );
      listRevisionText =
        (await page.locator("#review-list-meta").textContent()) ?? "";
      row = hostileRow();
      await row.click();
    } else {
      await row.click();
    }
    await page
      .locator('#proposal-detail-panel[data-detail-state="ready"]')
      .waitFor({ state: "visible" });
    assert(
      (await page
        .locator("#proposal-detail-content .proposal-canonical-text")
        .textContent()) === HOSTILE_CANONICAL,
      `${viewport.label} canonical detail changed`,
    );

    assert(
      (await page.evaluate(() => document.activeElement?.id)) ===
        "proposal-detail-title",
      `${viewport.label} detail heading did not receive focus`,
    );

    // Verify no memory reads occurred automatically before compare
    const preCompareMemoryRequests = memoryRequests(daemonRequests);
    const memoryDetailReadsBeforeCompare = memoryRouteCounters(
      preCompareMemoryRequests,
    ).memoryDetailReads;
    assert(
      memoryDetailReadsBeforeCompare === 0,
      `${viewport.label} automatically fetched memory details before compare`,
    );

    // Compare duplicate candidate: verify comparison panel, canonical text, version, no XSS
    const comparisonHost = page.locator(".proposal-comparison-host");
    const duplicateBtn = page
      .locator("#proposal-detail-content .proposal-compare-btn")
      .first();
    await duplicateBtn.click();
    await comparisonHost.waitFor({ state: "visible" });
    const comparisonMeta = comparisonHost
      .locator(".memory-canonical-text")
      .first();
    const comparisonCanonical = comparisonHost
      .locator(".memory-canonical-text")
      .nth(1);
    await waitForTextIncludes(
      page,
      ".proposal-comparison-host",
      SEED_MEMORY_CANONICAL,
    );
    const compMetaText = (await comparisonMeta.textContent()) ?? "";
    assert(
      compMetaText.includes("Version:") && compMetaText.includes("ID:"),
      `${viewport.label} comparison meta omitted id or version`,
    );
    assert(
      (await comparisonHost.locator("img, a").count()) === 0,
      `${viewport.label} comparison view rendered active elements`,
    );

    // Close comparison with Escape key after focusing close button, verify emptied/hide and focus return
    const closeCompareBtn = comparisonHost.getByRole("button", {
      name: "Close comparison",
    });
    await closeCompareBtn.focus();
    await page.keyboard.press("Escape");
    assert(
      (await comparisonHost.getAttribute("hidden")) !== null ||
        !(await comparisonHost.isVisible()),
      `${viewport.label} comparison host was not hidden after Escape`,
    );
    assert(
      (await comparisonCanonical.textContent()) === "",
      `${viewport.label} comparison content was not emptied after closing`,
    );
    assert(
      await page.evaluate(
        () =>
          document.activeElement?.classList.contains("proposal-compare-btn") ===
          true,
      ),
      `${viewport.label} focus was not restored to compare button on Escape`,
    );

    // Compare missing synthetic candidate: verify fixed unavailable status
    const missingBtn = page
      .locator("#proposal-detail-content .proposal-compare-btn")
      .nth(1);
    await missingBtn.click();
    await comparisonHost.waitFor({ state: "visible" });
    await waitForTextIncludes(
      page,
      ".proposal-comparison-host [role='status']",
      "Related memory is unavailable. Recheck the selection.",
    );
    await closeCompareBtn.click();
    assert(
      (await comparisonHost.getAttribute("hidden")) !== null ||
        !(await comparisonHost.isVisible()),
      `${viewport.label} comparison host was not hidden after closing missing reference`,
    );

    const memoryDetailReadsAfterCompare = memoryRouteCounters(
      memoryRequests(daemonRequests),
    ).memoryDetailReads;
    let comparisonCounter =
      memoryDetailReadsAfterCompare - memoryDetailReadsBeforeCompare;
    assert(
      comparisonCounter === 2,
      `${viewport.label} did not perform exact two memory detail reads for comparisons`,
    );
    assert(
      (await page.locator("#proposal-detail-content img").count()) === 0 &&
        (await page.locator("#proposal-detail-content a").count()) === 0,
      `${viewport.label} hostile detail created active elements`,
    );
    if (viewport.width <= 820) {
      assert(
        !(await page.locator("#review-inbox .review-queue").isVisible()),
        `${viewport.label} queue stayed visible`,
      );
      assert(
        await page.locator("#proposal-detail-panel").isVisible(),
        `${viewport.label} detail hidden`,
      );
    }
    await assertNoHorizontalOverflow(page, `${viewport.label} detail`);
    await assertPendingDecisionControls(page, `${viewport.label} detail`);
    axeViolationCount += await axeScan(page, `${viewport.label} detail`);

    await page.getByRole("button", { name: "Back to proposal queue" }).click();
    assert(
      await page.locator("#review-inbox .review-queue").isVisible(),
      `${viewport.label} queue not restored`,
    );
    assert(
      await page.evaluate(
        (proposalId) =>
          document.activeElement?.classList.contains("proposal-row") === true &&
          document.activeElement.textContent?.includes(proposalId) === true,
        HOSTILE_PROPOSAL_ID,
      ),
      `${viewport.label} row focus not restored`,
    );

    await row.click();
    await page
      .locator('#proposal-detail-panel[data-detail-state="ready"]')
      .waitFor({ state: "visible" });
    if (viewport.holdDetail === true)
      comparisonCounter += await assertDelayedComparisonPurge(
        page,
        daemonUrl,
        viewport.label,
        listRevisionText,
      );
    else {
      await page.getByRole("button", { name: "Lock", exact: true }).click();
      await assertInboxPurged(
        page,
        viewport.label,
        listRevisionText,
        "Owner session locked",
        "Owner session required",
      );
    }

    if (options.finalViewport === true) {
      await page.locator("#owner-credential").fill(ownerToken);
      await page.getByRole("button", { name: "Unlock session" }).click();
      await clickNavigation(page, "#review-nav");
      await waitForText(
        page,
        "#review-status-title",
        "Proposal summaries ready",
      );

      // ---- F3 decision lifecycle -----------------------------------------
      // The hostile proposal is edited, inspected, and approved through the
      // two-step owner controls; hostile text must stay inert in the editor.
      const decisionRow = hostileRow();
      await decisionRow.click();
      await page
        .locator('#proposal-detail-panel[data-detail-state="ready"]')
        .waitFor({ state: "visible" });
      await assertPendingDecisionControls(page, `${viewport.label} decided`);
      const decisionRequestsBefore = proposalRequests(daemonRequests).filter(
        (request) => request.pathname.endsWith("/decision"),
      ).length;
      assert(
        decisionRequestsBefore === 0,
        `${viewport.label} dispatched a decision before confirmation`,
      );

      await page.getByRole("button", { name: "Edit and approve" }).click();
      assert(
        (await page.locator("#decision-edit-text").inputValue()) ===
          HOSTILE_CANONICAL,
        `${viewport.label} edit form did not mirror the hostile candidate`,
      );
      assert(
        (await page.locator("#proposal-decision-form img").count()) === 0 &&
          (await page.locator("#proposal-decision-form a").count()) === 0,
        `${viewport.label} hostile edit form created active elements`,
      );
      await page
        .locator("#decision-edit-text")
        .fill("EDITED_CANONICAL_MARKER approved by the owner");
      await page.locator("#decision-note").fill(DECISION_NOTE_MARKER);
      await page
        .getByRole("button", { name: "Confirm edited approval" })
        .click();
      await waitForTextIncludes(
        page,
        "#proposal-decision-status",
        "Decision recorded. Memory",
      );
      await waitForTextIncludes(
        page,
        "#proposal-decision-panel",
        "Decision recorded: edited_and_approved",
      );
      assert(
        (
          await page.locator("#proposal-decision-panel").textContent()
        )?.includes("EDITED_CANONICAL_MARKER approved by the owner") !== true,
        `${viewport.label} echoed edited memory text into the decision panel`,
      );
      const recordedMetadataText = (
        await page
          .locator("#proposal-detail-content dl.proposal-metadata")
          .allTextContents()
      ).join(" ");
      assert(
        recordedMetadataText.includes(DECISION_NOTE_MARKER) &&
          recordedMetadataText.includes("Decided"),
        `${viewport.label} recorded decision metadata missing decision note or Decided timestamp`,
      );
      const decisionRequests = proposalRequests(daemonRequests).filter(
        (request) =>
          request.pathname.endsWith("/decision") && request.method === "POST",
      );
      assert(
        decisionRequests.length === 1 &&
          decisionRequests[0]?.pathname ===
            `/v1/owner/proposals/${HOSTILE_PROPOSAL_ID}/decision`,
        `${viewport.label} decision route was not the single exact POST`,
      );
      // Narrow viewports keep the queue hidden while detail is open; return
      // to the queue first so the refresh control is actionable.
      await page
        .getByRole("button", { name: "Back to proposal queue" })
        .click();
      await page.getByRole("button", { name: "Refresh list" }).click();
      await waitForText(
        page,
        "#review-status-title",
        "Proposal summaries ready",
      );
      const decidedRowText = (await hostileRow().textContent()) ?? "";
      assert(
        decidedRowText.includes("Edited and approved"),
        `${viewport.label} refreshed queue did not show the decided status`,
      );

      const rejectionRevisionText =
        (await page.locator("#review-list-meta").textContent()) ?? "";
      assert(
        rejectionRevisionText.includes("vault revision"),
        `${viewport.label} rejection setup revision missing`,
      );
      options.recordSensitiveToken(options.rotateOwnerToken());
      const secondRow = page
        .locator(".proposal-row")
        .filter({ hasText: SECOND_PROPOSAL_ID });
      await secondRow.click();
      await waitForText(
        page,
        "#review-status-title",
        "Owner authentication rejected",
      );
      await assertInboxPurged(
        page,
        viewport.label,
        rejectionRevisionText,
        "Owner credential rejected",
        "Owner authentication rejected",
      );
    }

    // ---- Memory Library acceptance evidence (P0-CRUD-F1C correction) ----
    const reviewRequestsEnd = daemonRequests.length;
    const memoryToken =
      options.finalViewport === true ? options.currentOwnerToken() : ownerToken;
    await unlockMemoryLibrary(page, memoryToken);
    await runMemoryLightPhase(
      page,
      viewport,
      viewport.memoryShots === "mobile"
        ? {
            list: "web-f1c-mobile-memory-library.png",
            detail: "web-f1c-mobile-memory-detail.png",
            quickCapture: "web-f1c-mobile-quick-capture.png",
          }
        : {},
    );
    if (viewport.memoryJourney === true)
      await runMemoryJourney(page, viewport, daemonUrl, memoryToken);
    await lockOwnerSessionFromUi(page);
    const memoryCounters = memoryRouteCounters(
      memoryRequests(daemonRequests.slice(reviewRequestsEnd)),
    );
    assert(
      memoryCounters.unexpected === 0,
      `${viewport.label} observed an unexpected owner-memory route`,
    );
    assert(
      memoryCounters.memoryCreates ===
        (viewport.memoryJourney === true ? 2 : 0),
      `${viewport.label} memory create count was not exact`,
    );
    assert(
      memoryCounters.memoryMutations ===
        (viewport.memoryJourney === true ? 5 : 0),
      `${viewport.label} memory mutation count was not exact (blind retry?)`,
    );
    assert(
      memoryCounters.memoryHistoryReads ===
        (viewport.memoryJourney === true ? 1 : 0),
      `${viewport.label} memory history count was not exact`,
    );
    assert(
      memoryCounters.memoryMutationStatusReads ===
        (viewport.memoryJourney === true ? 1 : 0),
      `${viewport.label} mutation status count was not exact`,
    );

    const expectedPaths = [
      "GET /v1/owner/proposals",
      `GET /v1/owner/proposals/${HOSTILE_PROPOSAL_ID}`,
    ];
    if (viewport.holdDetail === true)
      expectedPaths.push(
        "GET /v1/owner/proposals",
        `GET /v1/owner/proposals/${HOSTILE_PROPOSAL_ID}`,
      );
    expectedPaths.push(`GET /v1/owner/proposals/${HOSTILE_PROPOSAL_ID}`);
    if (options.finalViewport === true)
      expectedPaths.push(
        "GET /v1/owner/proposals",
        `GET /v1/owner/proposals/${HOSTILE_PROPOSAL_ID}`,
        `POST /v1/owner/proposals/${HOSTILE_PROPOSAL_ID}/decision`,
        `GET /v1/owner/proposals/${HOSTILE_PROPOSAL_ID}`,
        "GET /v1/owner/proposals",
        `GET /v1/owner/proposals/${SECOND_PROPOSAL_ID}`,
      );
    const reviewRouteCount = assertReviewRouteSequence(
      daemonRequests.slice(0, reviewRequestsEnd),
      expectedPaths,
      viewport.label,
    );
    await assertNoHorizontalOverflow(page, `${viewport.label} relocked`);
    await assertNoDecisionControls(page, `${viewport.label} relocked`);
    return {
      axeViolationCount,
      reviewRouteCount,
      memoryCounters,
      comparisonCounter,
    };
  } finally {
    await context.close();
  }
}

async function seedSupersessionFixture(daemonUrl, ownerToken) {
  const originalId = await seedMemoryRecord(daemonUrl, ownerToken, {
    title: "E_LINEAGE_ORIGINAL",
    canonicalText: "E_LINEAGE_ORIGINAL_CANONICAL",
  });
  assert(
    typeof originalId === "string" && originalId.length > 0,
    "originalId must be a nonempty string",
  );

  let res;
  try {
    res = await fetch(
      daemonUrl +
        "/v1/owner/memories/" +
        encodeURIComponent(originalId) +
        "/mutation",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer " + ownerToken,
        },
        body: JSON.stringify({
          operation: "supersede",
          mutationId: "mut_" + randomBytes(12).toString("hex"),
          expectedVersion: 1,
          replacement: {
            title: "E_LINEAGE_REPLACEMENT",
            canonicalText: "E_LINEAGE_REPLACEMENT_CANONICAL",
            type: "preference",
            scope: { kind: "global" },
            sensitivity: "normal",
          },
          supersedeNote: "Explicit lineage browser fixture",
        }),
      },
    );
  } catch (e) {
    throw new Error("Supersession fixture failed");
  }
  if (res.status !== 200) {
    throw new Error("Supersession fixture failed");
  }
  let parsed;
  try {
    parsed = await res.json();
  } catch (e) {
    throw new Error("Supersession fixture failed");
  }
  assert(
    parsed.operation === "supersede",
    "Supersession fixture operation mismatch",
  );
  const newId = parsed && parsed.memoryId;
  assert(
    typeof newId === "string" && newId.length > 0,
    "replacement memoryId must be a nonempty string",
  );
  assert(newId !== originalId, "replacementId must differ from originalId");
  return { originalId: originalId, replacementId: newId };
}

async function runSupersessionJourney(
  browser,
  webOrigin,
  daemonUrl,
  ownerToken,
  ids,
  viewport,
) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    serviceWorkers: "block",
  });
  const requests = [];
  let axeViolationCount = 0;
  try {
    const page = await context.newPage();
    page.on("requestfailed", (request) => {
      captureFailedRequest(request);
    });
    const daemonOrigin = new URL(daemonUrl).origin;
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin === daemonOrigin) {
        requests.push({
          method: route.request().method(),
          pathname: url.pathname,
        });
        return route.continue();
      }
      if (url.origin === new URL(webOrigin).origin) return route.continue();
      return route.abort();
    });

    await page.goto(webOrigin, { waitUntil: "domcontentloaded" });
    await clickNavigation(page, "#connection-nav");
    await page.fill("#daemon-address", daemonUrl);
    await page
      .getByRole("button", { name: "Retry health check", exact: true })
      .click();
    await waitForText(page, "#status-title", "Local route available");
    await unlockMemoryLibrary(page, ownerToken);
    await clickNavigation(page, "#memory-nav");

    const filterVal = await page.locator("#memory-status-filter").inputValue();
    assert(filterVal === "", "Default filter is all statuses");

    const listText = await page.locator("#memory-list").innerText();
    assert(
      !listText.includes("E_LINEAGE_ORIGINAL_CANONICAL"),
      "Original canonical hidden in list",
    );
    assert(
      !listText.includes("E_LINEAGE_REPLACEMENT_CANONICAL"),
      "Replacement canonical hidden in list",
    );

    await page
      .locator(`#memory-list [data-memory-id="${ids.originalId}"]`)
      .click();
    await page.waitForSelector(
      '#memory-detail-panel[data-detail-state="ready"]',
    );
    await waitForTextIncludes(page, "#memory-detail-meta", "superseded");

    const origMetaGrid = (
      await page
        .locator("#memory-detail-content .memory-meta-grid")
        .allTextContents()
    ).join(" ");
    assert(
      origMetaGrid.includes("Superseded by") &&
        origMetaGrid.includes(ids.replacementId),
      "Original shows superseded relation",
    );

    await assertNoHorizontalOverflow(page, "original-detail");
    axeViolationCount += await axeScan(page, "original-detail");

    await page.click("#memory-history-toggle");
    await waitForTextIncludes(
      page,
      "#memory-history-meta",
      "2 version snapshots",
    );
    const histText = await page.locator("#memory-history-panel").innerText();
    assert(histText.includes(ids.replacementId), "History references versions");
    assert(
      (histText.match(/Current version/g) || []).length === 1,
      "Exactly one Current version label",
    );
    assert(
      histText.includes("Earlier version"),
      "Includes Earlier version label",
    );
    assert(
      !histText.includes("E_LINEAGE_ORIGINAL_CANONICAL") &&
        !histText.includes("E_LINEAGE_REPLACEMENT_CANONICAL"),
      "History excludes canonicals",
    );

    await page.screenshot({
      path: join(SHOTS_DIR, `lineage-original-${viewport.width}.png`),
    });
    await page.click("#memory-history-toggle");
    await page
      .getByRole("button", { name: "Back to memory list", exact: true })
      .click();

    await page
      .locator(`#memory-list [data-memory-id="${ids.replacementId}"]`)
      .click();
    await page.waitForSelector(
      '#memory-detail-panel[data-detail-state="ready"]',
    );

    const repMetaGrid = (
      await page
        .locator("#memory-detail-content .memory-meta-grid")
        .allTextContents()
    ).join(" ");
    assert(
      repMetaGrid.includes("Supersedes") &&
        repMetaGrid.includes(ids.originalId),
      "Replacement shows supersedes relation",
    );
    await waitForTextIncludes(
      page,
      "#memory-detail-content",
      "E_LINEAGE_REPLACEMENT_CANONICAL",
    );

    await assertNoHorizontalOverflow(page, "replacement-detail");
    axeViolationCount += await axeScan(page, "replacement-detail");
    await page.screenshot({
      path: join(SHOTS_DIR, `lineage-replacement-${viewport.width}.png`),
    });

    await page.getByRole("button", { name: "Lock", exact: true }).click();
    assert(
      (await page
        .locator("#memory-detail-content .memory-canonical-text")
        .count()) === 0,
      "Canonical text cleared on lock",
    );
    assert(
      (await page.locator("#memory-list .memory-row").count()) === 0,
      "Memory list emptied on lock",
    );
    assert(
      (await page.locator("#owner-credential").inputValue()) === "",
      "Owner credential cleared on lock",
    );

    const routeCounters = memoryRouteCounters(memoryRequests(requests));
    assert(
      routeCounters.memoryDetailReads === 2,
      "memoryDetailReads count exact 2",
    );
    assert(
      routeCounters.memoryHistoryReads === 1,
      "historyReads count exact 1",
    );
    assert(routeCounters.memoryListReads === 1, "listReads count exact 1");
    assert(routeCounters.memoryCreates === 0, "memoryCreates count exact 0");
    assert(
      routeCounters.memoryMutations === 0,
      "memoryMutations count exact 0",
    );
    assert(routeCounters.unexpected === 0, "memoryUnexpected count exact 0");

    return { axeViolationCount, routeCounters };
  } finally {
    await context.close();
  }
}

async function runAppearanceScreenshots(
  browser,
  webOrigin,
  daemonUrl,
  currentToken,
) {
  const unlockAndOpen = async (page, colorSchemePreparation) => {
    await page.goto(webOrigin, { waitUntil: "domcontentloaded" });
    await clickNavigation(page, "#connection-nav");
    await page.locator("#daemon-address").fill(daemonUrl);
    await page.getByRole("button", { name: "Retry health check" }).click();
    await waitForText(page, "#status-title", "Local route available");
    if (colorSchemePreparation !== undefined)
      await colorSchemePreparation(page);
    await clickNavigation(page, "#connection-nav");
    await page.locator("#owner-credential").fill(currentToken());
    await page.getByRole("button", { name: "Unlock session" }).click();
    await waitForText(page, "#library-status-title", "Memory Library active");
    await clickNavigation(page, "#memory-nav");
    await assertNoHorizontalOverflow(page, "appearance screenshot state");
  };

  const dark = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: "dark",
    serviceWorkers: "block",
  });
  try {
    const page = await dark.newPage();
    page.on("requestfailed", (request) => {
      captureFailedRequest(request);
    });
    await unlockAndOpen(page);
    await page.screenshot({
      path: join(SHOTS_DIR, "web-f1c-dark-memory-library.png"),
    });
  } finally {
    await dark.close();
  }

  const contrast = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: "block",
  });
  try {
    const page = await contrast.newPage();
    page.on("requestfailed", (request) => {
      captureFailedRequest(request);
    });
    await unlockAndOpen(page, async (target) => {
      await clickNavigation(target, "#settings-nav");
      const details = target.locator(".appearance-menu");
      if ((await details.count()) > 0) {
        const isOpen = await details.evaluate((el) => el.hasAttribute("open"));
        if (!isOpen) {
          await details.locator("> summary, summary").first().click();
        }
      } else {
        const summary = target.getByText("Appearance", { exact: true });
        const isOpen = await summary.evaluate(
          (el) => el.closest("details")?.hasAttribute("open") ?? true,
        );
        if (!isOpen) {
          await summary.click();
        }
      }
      await target.locator("#high-contrast").check();
    });
    await page.screenshot({
      path: join(SHOTS_DIR, "web-f1c-high-contrast-memory-library.png"),
    });
  } finally {
    await contrast.close();
  }
}

async function runMemoryPaginationJourney(
  browser,
  webOrigin,
  daemonUrl,
  ownerToken,
) {
  await seedPaginationFixture(daemonUrl, ownerToken);
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: "block",
  });
  let axeViolationCount = 0;
  try {
    const page = await context.newPage();
    const listRequests = [];
    const waitForMemoryListRequest = () =>
      page.waitForRequest(
        (request) =>
          request.method() === "POST" &&
          request.url() === `${daemonUrl}/v1/owner/memories`,
      );
    await page.route("**/runtime-config.json", async (route) => {
      // The editable connection ceremony can finish before an optional runtime
      // config response. That late response must not start a second health
      // check and close the owner session that the user just opened.
      await new Promise((resolve) => setTimeout(resolve, 800));
      await route.fulfill({
        status: 204,
        headers: { "cache-control": "no-store" },
      });
    });
    page.on("requestfailed", (request) => {
      captureFailedRequest(request);
    });
    page.on("request", (request) => {
      if (
        request.method() !== "POST" ||
        request.url() !== `${daemonUrl}/v1/owner/memories`
      )
        return;
      try {
        listRequests.push(JSON.parse(request.postData() ?? "{}"));
      } catch {
        listRequests.push({ malformed: true });
      }
    });

    await page.goto(webOrigin, { waitUntil: "domcontentloaded" });
    await clickNavigation(page, "#connection-nav");
    await page.locator("#daemon-address").fill(daemonUrl);
    await page
      .getByRole("button", { name: "Retry health check", exact: true })
      .click();
    await waitForText(page, "#status-title", "Local route available");
    await unlockMemoryLibrary(page, ownerToken);
    await page.waitForTimeout(900);
    assert(
      (await page.locator("#owner-session-summary").textContent())?.trim() ===
        "Owner session unlocked",
      "late runtime configuration interrupted an owner session",
    );

    await waitForRowCount(
      page,
      "#memory-list .memory-row",
      MEMORY_LIBRARY_PAGE_SIZE,
      "pagination first page",
    );
    const firstPageIds = await page
      .locator("#memory-list .memory-row")
      .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-memory-id")));
    assert(
      firstPageIds.length === MEMORY_LIBRARY_PAGE_SIZE &&
        firstPageIds.every((id) => typeof id === "string" && id.length > 0) &&
        new Set(firstPageIds).size === MEMORY_LIBRARY_PAGE_SIZE,
      "pagination first page did not expose 100 distinct memory summaries",
    );
    await waitForTextIncludes(page, "#memory-page-info", "Page 1");
    assert(
      await page.locator("#memory-pagination").isVisible(),
      "pagination control is hidden for a vault with more than 100 records",
    );
    assert(
      await page.locator("#memory-prev-page").isDisabled(),
      "pagination Previous is enabled on the first page",
    );
    assert(
      await page.locator("#memory-next-page").isEnabled(),
      "pagination Next is disabled on the first page",
    );

    await page.locator("#memory-next-page").click();
    await waitForTextIncludes(page, "#memory-page-info", "Page 2");
    await within(
      page.waitForFunction((firstIds) => {
        const ids = [...document.querySelectorAll("#memory-list .memory-row")]
          .map((row) => row.getAttribute("data-memory-id"))
          .filter((id) => typeof id === "string" && id.length > 0);
        return ids.length > 0 && ids.every((id) => !firstIds.includes(id));
      }, firstPageIds),
      12_000,
      "pagination second page",
    );
    const secondPageIds = await page
      .locator("#memory-list .memory-row")
      .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-memory-id")));
    assert(
      secondPageIds.length > 0 &&
        secondPageIds.every((id) => typeof id === "string" && id.length > 0) &&
        secondPageIds.every((id) => !firstPageIds.includes(id)),
      "pagination second page did not replace the first page summaries",
    );
    const nextRequest = listRequests.at(-1);
    assert(
      nextRequest?.limit === MEMORY_LIBRARY_PAGE_SIZE &&
        nextRequest.cursor === firstPageIds.at(-1),
      "pagination Next did not send the preceding page cursor",
    );
    assert(
      await page.locator("#memory-prev-page").isEnabled(),
      "pagination Previous is disabled on the second page",
    );
    await assertNoHorizontalOverflow(page, "pagination second page");
    axeViolationCount += await axeScan(page, "pagination second page");

    await page.locator("#memory-prev-page").click();
    await waitForTextIncludes(page, "#memory-page-info", "Page 1");
    await within(
      page.waitForFunction((expectedIds) => {
        const ids = [...document.querySelectorAll("#memory-list .memory-row")].map(
          (row) => row.getAttribute("data-memory-id"),
        );
        return (
          ids.length === expectedIds.length &&
          ids.every((id, index) => id === expectedIds[index])
        );
      }, firstPageIds),
      12_000,
      "pagination first page restore",
    );

    const typeRequestPromise = waitForMemoryListRequest();
    await page.selectOption("#memory-type-filter", "preference");
    await typeRequestPromise;
    await waitForTextIncludes(
      page,
      "#library-list-meta",
      "matching filters",
    );
    const typeRequest = listRequests.at(-1);
    assert(
      typeRequest?.limit === MEMORY_LIBRARY_PAGE_SIZE &&
        typeRequest.type === "preference" &&
        typeRequest.cursor === undefined,
      "Type filter did not issue a fresh vault query",
    );
    assert(
      await page.locator("#memory-next-page").isEnabled(),
      "Type filter did not retain a second page of matching records",
    );

    const statusRequestPromise = waitForMemoryListRequest();
    await page.selectOption("#memory-status-filter", "active");
    await statusRequestPromise;
    await waitForTextIncludes(
      page,
      "#library-list-meta",
      "matching filters",
    );
    const statusRequest = listRequests.at(-1);
    assert(
      statusRequest?.type === "preference" &&
        statusRequest.status === "active" &&
        statusRequest.cursor === undefined,
      "Status filter did not join the fresh vault query",
    );

    const sensitivityRequestPromise = waitForMemoryListRequest();
    await page.selectOption("#memory-sensitivity-filter", "normal");
    await sensitivityRequestPromise;
    await waitForTextIncludes(
      page,
      "#library-list-meta",
      "matching filters",
    );
    const sensitivityRequest = listRequests.at(-1);
    assert(
      sensitivityRequest?.type === "preference" &&
        sensitivityRequest.status === "active" &&
        sensitivityRequest.sensitivity === "normal" &&
        sensitivityRequest.cursor === undefined,
      "Sensitivity filter did not join the fresh vault query",
    );
    const filteredFirstPageIds = await page
      .locator("#memory-list .memory-row")
      .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-memory-id")));
    const filteredNextRequestPromise = waitForMemoryListRequest();
    await page.locator("#memory-next-page").click();
    await filteredNextRequestPromise;
    await waitForTextIncludes(page, "#memory-page-info", "Page 2");
    const filteredNextRequest = listRequests.at(-1);
    assert(
      filteredNextRequest?.type === "preference" &&
        filteredNextRequest.status === "active" &&
        filteredNextRequest.sensitivity === "normal" &&
        filteredNextRequest.cursor === filteredFirstPageIds.at(-1),
      "Filtered pagination did not retain filters and cursor",
    );

    const queryRequestPromise = waitForMemoryListRequest();
    await page.locator("#memory-search-input").fill(PAGINATION_MEMORY_TITLE_PREFIX);
    await queryRequestPromise;
    await waitForTextIncludes(
      page,
      "#library-list-meta",
      "PAGINATION_MEMORY_TITLE_MARKER",
    );
    const clearRequestPromise = waitForMemoryListRequest();
    await page.locator("#memory-search-clear").click();
    await clearRequestPromise;
    await waitForTextIncludes(
      page,
      "#library-list-meta",
      "matching filters",
    );
    assert(
      (await page.evaluate(() => document.activeElement?.id)) ===
        "memory-search-input",
      "Clearing search did not restore focus after the list refreshed",
    );

    await lockOwnerSessionFromUi(page);
    assert(
      await page.locator("#memory-pagination").isHidden(),
      "pagination controls remained visible after Lock",
    );

    return {
      firstPageCount: firstPageIds.length,
      secondPageCount: secondPageIds.length,
      axeViolationCount,
    };
  } finally {
    await context.close();
  }
}

let fixtureRoot;
let web;
let daemon;
let browser;
let ownerToken = "";
let currentOwnerTokenValue = "";
const sensitiveTokens = [];
let totalAxeViolations = 0;
let totalReviewRoutes = 0;
const totalMemoryCounters = {
  memoryListReads: 0,
  memoryDetailReads: 0,
  memoryHistoryReads: 0,
  memoryCreates: 0,
  memoryMutations: 0,
  memoryMutationStatusReads: 0,
  memoryCsrfCeremonies: 0,
  unexpected: 0,
};
let totalComparisonReads = 0;
const lineageEvidence = [];
let paginationEvidence;
let failure;

try {
  fixtureRoot = mkdtempSync(join(tmpdir(), "memori-web-review-e2e-"));
  if (process.platform !== "win32") chmodSync(fixtureRoot, 0o700);
  web = await startWebServer();
  daemon = await startDaemon(fixtureRoot, web.origin);
  web.setRuntimeDaemonUrl(daemon.url);
  ownerToken = readFileSync(ownerTokenPath(fixtureRoot), "utf8");
  assert(ownerToken.length >= 32, "owner credential fixture is unavailable");
  sensitiveTokens.push(ownerToken);
  currentOwnerTokenValue = ownerToken;
  const seededMemoryId = await seedMemoryRecord(daemon.url, ownerToken, {
    title: SEED_MEMORY_TITLE,
    canonicalText: SEED_MEMORY_CANONICAL,
    validity: {
      reviewAfter: "2025-01-01T00:00:00.000Z",
      lastReviewedAt: "2024-01-01T00:00:00.000Z",
      expiresAt: "2030-01-01T00:00:00.000Z",
    },
  });
  const seededFutureMemoryId = await seedMemoryRecord(daemon.url, ownerToken, {
    title: SEED_FUTURE_TITLE,
    canonicalText: SEED_FUTURE_CANONICAL,
    validity: {
      reviewAfter: "2099-01-01T00:00:00.000Z",
    },
  });
  const disposableMemoryId = await seedMemoryRecord(daemon.url, ownerToken, {
    title: E_JOURNEY_DISPOSABLE_TITLE,
    canonicalText: REVIEW_E2E_DISPOSABLE_CANONICAL,
  });
  writeProposalFixtures(fixtureRoot, {
    duplicateCandidateIds: [seededMemoryId],
    conflictCandidateIds: [SYNTHETIC_MISSING_MEMORY_ID],
  });
  mkdirSync(SHOTS_DIR, { recursive: true });
  browser = await chromium.launch({ headless: true });
  for (const [index, viewport] of VIEWPORTS.entries()) {
    const result = await runViewport(
      browser,
      viewport,
      web.origin,
      daemon.url,
      ownerToken,
      {
        finalViewport: index === VIEWPORTS.length - 1,
        rotateOwnerToken: () => {
          currentOwnerTokenValue = rotateDisposableOwnerToken(fixtureRoot);
          sensitiveTokens.push(currentOwnerTokenValue);
          return currentOwnerTokenValue;
        },
        recordSensitiveToken: (token) => sensitiveTokens.push(token),
        currentOwnerToken: () => currentOwnerTokenValue,
      },
    );
    totalAxeViolations += result.axeViolationCount;
    totalReviewRoutes += result.reviewRouteCount;
    totalComparisonReads += result.comparisonCounter;
    for (const [key, value] of Object.entries(result.memoryCounters))
      totalMemoryCounters[key] += value;
    // Each viewport builds and disposes a full WebGL observatory. Use a fresh
    // browser for the next independent viewport so retained GPU work from a
    // prior journey cannot turn the next static-document load into a timeout.
    if (index < VIEWPORTS.length - 1) {
      await browser.close();
      browser = await chromium.launch({ headless: true });
    }
  }
  const lineageIds = await seedSupersessionFixture(
    daemon.url,
    currentOwnerTokenValue,
  );
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    const result = await runSupersessionJourney(
      browser,
      web.origin,
      daemon.url,
      currentOwnerTokenValue,
      lineageIds,
      viewport,
    );
    totalAxeViolations += result.axeViolationCount;
    lineageEvidence.push({ viewport, ...result });
  }
  await runAppearanceScreenshots(
    browser,
    web.origin,
    daemon.url,
    () => currentOwnerTokenValue,
  );
  paginationEvidence = await runMemoryPaginationJourney(
    browser,
    web.origin,
    daemon.url,
    currentOwnerTokenValue,
  );
  totalAxeViolations += paginationEvidence.axeViolationCount;
} catch (error) {
  failure = error;
} finally {
  try {
    await browser?.close();
  } catch {
    failure ??= new Error("browser cleanup failed");
  }
  try {
    await stopChild(daemon?.child);
    if (daemon !== undefined) {
      assert(daemon.stdout() === "", "daemon wrote unexpected stdout");
      assert(
        daemon.stderr().includes("daemon ready") &&
          daemon.stderr().includes("daemon shutting down"),
        "daemon lifecycle diagnostics were incomplete",
      );
      for (const token of sensitiveTokens)
        assert(
          !daemon.stderr().includes(token),
          "daemon diagnostics exposed an owner credential",
        );
    }
  } catch {
    failure ??= new Error("daemon cleanup failed");
  }
  try {
    await closeServer(web?.server);
  } catch {
    failure ??= new Error("web server cleanup failed");
  }
  if (fixtureRoot !== undefined)
    rmSync(fixtureRoot, { recursive: true, force: true });
}

if (failure !== undefined) {
  const daemonExitCode = daemonChildExitCode ?? daemon?.child?.exitCode ?? null;
  const daemonExitSignal =
    daemonChildExitSignal ?? daemon?.child?.signalCode ?? null;
  const daemonStderr =
    typeof daemon?.stderr === "function" ? daemon.stderr().slice(0, 4096) : "";
  const daemonStdout =
    typeof daemon?.stdout === "function" ? daemon.stdout().slice(0, 4096) : "";
    const diagnostics = [
    `daemon child exit code: ${String(daemonExitCode)}`,
    `daemon child exit signal: ${String(daemonExitSignal)}`,
    `daemonExitCode: ${JSON.stringify(daemonExitCode)}`,
    `daemonExitSignal: ${JSON.stringify(daemonExitSignal)}`,
    `failed requests: ${JSON.stringify(failedRequests)}`,
    `failedRequests: ${JSON.stringify(failedRequests)}`,
    `daemon responses: ${JSON.stringify(daemonResponses)}`,
    `daemonResponses: ${JSON.stringify(daemonResponses)}`,
    `browser console errors: ${JSON.stringify(browserConsoleErrors)}`,
    `browserConsoleErrors: ${JSON.stringify(browserConsoleErrors)}`,
    `daemon stderr: ${daemonStderr}`,
    `daemon stdout: ${daemonStdout}`,
    `daemonStderr: ${JSON.stringify(daemonStderr)}`,
    `daemonStdout: ${JSON.stringify(daemonStdout)}`,
  ].join("\n");
  const raw =
    failure instanceof Error
      ? (failure.stack ?? failure.message)
      : String(failure);
  let safe = `${raw}\n${diagnostics}`;
  for (const token of sensitiveTokens) {
    if (token) safe = safe.replaceAll(token, "[redacted]");
  }
  for (const marker of MEMORY_ONLY_MARKERS) {
    if (marker) safe = safe.replaceAll(marker, "[redacted]");
  }
  for (const marker of DETAIL_ONLY_MARKERS) {
    if (marker) safe = safe.replaceAll(marker, "[redacted]");
  }
  if (failure instanceof Error) {
    let sanitizedMessage = `${failure.message}\n${diagnostics}`;
    for (const token of sensitiveTokens) {
      if (token)
        sanitizedMessage = sanitizedMessage.replaceAll(token, "[redacted]");
    }
    for (const marker of MEMORY_ONLY_MARKERS) {
      if (marker)
        sanitizedMessage = sanitizedMessage.replaceAll(marker, "[redacted]");
    }
    for (const marker of DETAIL_ONLY_MARKERS) {
      if (marker)
        sanitizedMessage = sanitizedMessage.replaceAll(marker, "[redacted]");
    }
    failure.message = sanitizedMessage;
    failure.daemonChildExitCode = daemonExitCode;
    failure.daemonChildExitSignal = daemonExitSignal;
    failure.daemonExitCode = daemonExitCode;
    failure.daemonExitSignal = daemonExitSignal;
    failure.failedRequests = failedRequests;
    failure.daemonStderr = daemonStderr;
    failure.daemonStdout = daemonStdout;
  }
  process.stderr.write(`web review e2e failed: ${safe}\n`);
  process.exit(1);
}

const memory = totalMemoryCounters;
assert(
  memory.unexpected === 0,
  "the run observed an unexpected owner-memory route",
);
assert(
  totalComparisonReads === 11,
  "comparison reads must match five explicit pairs and one delayed purge check",
);
assert(
  lineageEvidence.length === 2,
  "desktop and mobile lineage evidence required",
);
writeFileSync(
  join(SHOTS_DIR, "browser-gate.json"),
  JSON.stringify(
    {
      gate: "web-review-e2e",
      coverage: true,
      viewports: VIEWPORTS.map(({ width, height }) => ({ width, height })),
      axeViolations: totalAxeViolations,
      reviewRoutes: totalReviewRoutes,
      comparisonReads: totalComparisonReads,
      memory,
      lineageEvidence,
      paginationEvidence,
      cleanup: "completed",
    },
    null,
    2,
  ) + "\n",
);
if (updateEvidence) cpSync(SHOTS_DIR, CANONICAL_SHOTS_DIR, { recursive: true });
process.stdout.write(
  `web review e2e passed: viewports=${String(VIEWPORTS.length)} axeSeriousCritical=0 axeAll=${String(totalAxeViolations)} reviewRoutes=${String(totalReviewRoutes)} comparisonReads=${String(totalComparisonReads)} memoryListReads=${String(memory.memoryListReads)} memoryDetailReads=${String(memory.memoryDetailReads)} memoryHistoryReads=${String(memory.memoryHistoryReads)} memoryCreates=${String(memory.memoryCreates)} memoryMutations=${String(memory.memoryMutations)} memoryMutationStatusReads=${String(memory.memoryMutationStatusReads)} memoryCsrfCeremonies=${String(memory.memoryCsrfCeremonies)}\n`,
);
