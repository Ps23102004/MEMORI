import { AxeBuilder } from "@axe-core/playwright";
import { fork } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import {
  chmodSync,
  existsSync,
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

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const daemonEntry = join(repositoryRoot, "apps", "daemon", "dist", "server.js");
const webDist = join(repositoryRoot, "apps", "web", "dist");
const ownerTokenPath = (vaultRoot) => join(vaultRoot, "tokens", "owner");
const proposalDirectory = (vaultRoot) => join(vaultRoot, "proposals");
const host = "127.0.0.1";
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
  { width: 768, height: 1024, label: "768x1024", holdDetail: true },
  { width: 390, height: 844, label: "390x844" },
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

function staticWebServer() {
  const assets = new Map([
    ["/", ["index.html", "text/html; charset=utf-8"]],
    ["/index.html", ["index.html", "text/html; charset=utf-8"]],
    ["/assets/index.js", ["assets/index.js", "text/javascript; charset=utf-8"]],
    ["/assets/index.css", ["assets/index.css", "text/css; charset=utf-8"]],
  ]);
  let expectedHost = "";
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
  return { server: instance.server, origin: `http://${expectedHost}` };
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

function writeProposalFixtures(vaultRoot) {
  const first = proposal(HOSTILE_PROPOSAL_ID, HOSTILE_CANONICAL, {
    candidate: {
      canonicalText: HOSTILE_CANONICAL,
      title: 'HOSTILE_TITLE_MARKER <img src="x">',
      type: "preference",
      scope: { kind: "global" },
      sensitivity: "private",
      tags: ["HOSTILE_TAG_MARKER"],
    },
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
  await within(
    page.waitForFunction(
      ({ target, text }) =>
        document.querySelector(target)?.textContent?.trim() === text,
      { target: selector, text: expected },
    ),
    5_000,
    `${selector} state`,
  );
}

async function waitForTextIncludes(page, selector, fragment) {
  await within(
    page.waitForFunction(
      ({ target, text }) =>
        document.querySelector(target)?.textContent?.includes(text) === true,
      { target: selector, text: fragment },
    ),
    5_000,
    `${selector} state fragment`,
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
    !(await page.locator("#decision-merge").isVisible()),
    `${label} offered merge without duplicate candidates`,
  );
  assert(
    (await page.locator("#proposal-decision-status").textContent())?.includes(
      "Two-step confirmation",
    ) === true,
    `${label} omitted the two-step confirmation copy`,
  );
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
        ".proposal-canonical-text, .proposal-detail-section, .proposal-related-item",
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
  assert(
    (await page.locator("#review-nav").textContent())?.trim() ===
      "Review Inbox · locked",
    `${viewportLabel} navigation did not return to locked state`,
  );
}

async function runViewport(
  browser,
  viewport,
  webOrigin,
  daemonUrl,
  ownerToken,
  options,
) {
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
  let axeViolationCount = 0;
  try {
    await page.goto(webOrigin, { waitUntil: "domcontentloaded" });
    await page.locator("#daemon-address").fill(daemonUrl);
    await page.getByRole("button", { name: "Retry health check" }).click();
    await waitForText(page, "#status-title", "Local route available");
    await assertNoHorizontalOverflow(page, `${viewport.label} locked`);
    await assertNoDecisionControls(page, `${viewport.label} locked`);
    axeViolationCount += await axeScan(page, `${viewport.label} locked`);

    await page.locator("#owner-credential").fill(ownerToken);
    await page.getByRole("button", { name: "Unlock session" }).click();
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
          !(await page.locator(".review-queue").isVisible()),
          "768x1024 queue stayed visible",
        );
        assert(
          await page.locator("#proposal-detail-panel").isVisible(),
          "768x1024 detail stayed hidden",
        );
        assert(
          (await page.evaluate(() => document.activeElement?.id)) ===
            "proposal-detail-title",
          "768x1024 focus remained on a hidden proposal row during detail loading",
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
      (await page.locator(".proposal-canonical-text").textContent()) ===
        HOSTILE_CANONICAL,
      `${viewport.label} canonical detail changed`,
    );
    assert(
      (await page.locator("#proposal-detail-content img").count()) === 0 &&
        (await page.locator("#proposal-detail-content a").count()) === 0,
      `${viewport.label} hostile detail created active elements`,
    );
    assert(
      (await page.evaluate(() => document.activeElement?.id)) ===
        "proposal-detail-title",
      `${viewport.label} detail heading did not receive focus`,
    );
    if (viewport.width <= 820) {
      assert(
        !(await page.locator(".review-queue").isVisible()),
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
      await page.locator(".review-queue").isVisible(),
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
    await page.getByRole("button", { name: "Lock", exact: true }).click();
    await assertInboxPurged(
      page,
      viewport.label,
      listRevisionText,
      "Owner session locked",
      "Owner session required",
    );

    if (options.finalViewport === true) {
      await page.locator("#owner-credential").fill(ownerToken);
      await page.getByRole("button", { name: "Unlock session" }).click();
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
      daemonRequests,
      expectedPaths,
      viewport.label,
    );
    await assertNoHorizontalOverflow(page, `${viewport.label} relocked`);
    await assertNoDecisionControls(page, `${viewport.label} relocked`);
    return { axeViolationCount, reviewRouteCount };
  } finally {
    await context.close();
  }
}

let fixtureRoot;
let web;
let daemon;
let browser;
let ownerToken = "";
const sensitiveTokens = [];
let totalAxeViolations = 0;
let totalReviewRoutes = 0;
let failure;

try {
  fixtureRoot = mkdtempSync(join(tmpdir(), "memori-web-review-e2e-"));
  if (process.platform !== "win32") chmodSync(fixtureRoot, 0o700);
  web = await startWebServer();
  daemon = await startDaemon(fixtureRoot, web.origin);
  ownerToken = readFileSync(ownerTokenPath(fixtureRoot), "utf8");
  assert(ownerToken.length >= 32, "owner credential fixture is unavailable");
  sensitiveTokens.push(ownerToken);
  writeProposalFixtures(fixtureRoot);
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
        rotateOwnerToken: () => rotateDisposableOwnerToken(fixtureRoot),
        recordSensitiveToken: (token) => sensitiveTokens.push(token),
      },
    );
    totalAxeViolations += result.axeViolationCount;
    totalReviewRoutes += result.reviewRouteCount;
  }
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
  const raw =
    failure instanceof Error
      ? (failure.stack ?? failure.message)
      : String(failure);
  let safe = raw;
  for (const token of sensitiveTokens)
    safe = safe.replaceAll(token, "[redacted]");
  process.stderr.write(`web review e2e failed: ${safe}\n`);
  process.exit(1);
}

process.stdout.write(
  `web review e2e passed: viewports=${String(VIEWPORTS.length)} axeSeriousCritical=0 axeAll=${String(totalAxeViolations)} reviewRoutes=${String(totalReviewRoutes)}\n`,
);
