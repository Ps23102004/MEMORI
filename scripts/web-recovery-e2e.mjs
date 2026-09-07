import { createServer } from "node:http";
import { fork } from "node:child_process";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  chmodSync,
  copyFileSync,
  rmSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { chromium } from "playwright";
import { ensureNavigationVisible, clickNavigation } from "./web-navigation.mjs";
import { AxeBuilder } from "@axe-core/playwright";

const __filename = fileURLToPath(import.meta.url);
const __dirname = resolve(__filename, "..");
const root = resolve(__dirname, "..");
const webDist = resolve(root, "apps/web/dist");
const daemonEntry = resolve(root, "apps/daemon/dist/server.js");
const host = "127.0.0.1";

const updateEvidence =
  process.argv.length === 3 && process.argv[2] === "--update-evidence";
if (process.argv.length !== (updateEvidence ? 3 : 2))
  throw new Error("usage: web-recovery-e2e.mjs [--update-evidence]");
const evidenceDir = resolve(root, "release-evidence/recovery-ui");
const evidenceFile = resolve(evidenceDir, "browser-gate.json");
const screenshotDir = resolve(root, "docs/screenshots/web-recovery");
const baseTmpDir = resolve(root, ".tmp/web-recovery-e2e");

const SECRET_CANONICAL_TEXT = "RECOVERY_E2E_CANONICAL_SECRET";

const adminRoutes = [
  "/v1/admin/portable/export/preview",
  "/v1/admin/portable/export/commit",
  "/v1/admin/portable/import/preview",
  "/v1/admin/portable/import/commit",
  "/v1/admin/portable/status",
  "/v1/admin/portable/recover",
  "/v1/admin/backup/create",
  "/v1/admin/backup/status",
  "/v1/admin/restore/preview",
  "/v1/admin/restore/commit",
  "/v1/admin/restore/status",
  "/v1/admin/restore/recover",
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
    output += String(chunk).slice(0, Math.max(0, 32000 - output.length));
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
    ) {
      return fail(400);
    }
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
  for (const file of ["index.html", "assets/index.js", "assets/index.css"]) {
    assert(
      existsSync(join(webDist, file)),
      `built web artifact required: ${join(webDist, file)}`,
    );
  }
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

async function startDaemon(
  vaultDir,
  inboxDir,
  outboxDir,
  restoreParentDir,
  origin,
) {
  assert(
    existsSync(daemonEntry),
    `built daemon artifact required: ${daemonEntry}`,
  );
  const child = fork(daemonEntry, [], {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe", "ipc"],
    env: {
      ...process.env,
      MEMORI_VAULT_DIR: vaultDir,
      MEMORI_PORTABLE_INBOX_DIR: inboxDir,
      MEMORI_PORTABLE_OUTBOX_DIR: outboxDir,
      MEMORI_RESTORE_PARENT_DIR: restoreParentDir,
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
        child.once("exit", (code, signal) =>
          fail(
            new Error(
              `daemon exited before ready (code: ${code}, signal: ${signal})`,
            ),
          ),
        );
        child.once("error", fail);
      }),
      15000,
      "daemon readiness",
    );
    const token = resolveOwnerToken(ready, vaultDir);
    return { child, stderr, url: `http://${host}:${ready.port}`, token, ready };
  } catch (error) {
    await stop(child).catch(() => {});
    throw error;
  }
}

function resolveOwnerToken(_ready, vaultDir) {
  return readFileSync(join(vaultDir, "tokens/owner"), "utf8").trim();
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
  if (server?.listening) {
    await within(new Promise((ok) => server.close(ok)), 3000, "web shutdown");
  }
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

async function waitForText(locator, text, timeout = 12000) {
  const start = Date.now();
  let currentText = "";
  while (Date.now() - start < timeout) {
    try {
      currentText = await locator.innerText();
      if (currentText.includes(text)) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 60));
  }
  throw new Error(
    `Timed out waiting for text "${text}". Current: "${currentText}"`,
  );
}

async function waitForDisabled(locator, timeout = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await locator.isDisabled()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("Element failed to become disabled");
}

async function waitForEnabled(locator, timeout = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await locator.isEnabled()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("Element failed to become enabled");
}

function isKnownHandledError(err) {
  const msg = String(err?.message || err);
  return msg.includes("Route is already handled");
}

function holdResponse(context, urlPattern) {
  let release;
  const releasePromise = new Promise((resolve) => {
    release = resolve;
  });
  let signalObserved;
  const observed = new Promise((resolve) => {
    signalObserved = resolve;
  });
  let routeError = null;
  let hits = 0;

  const finished = new Promise((resolve) => {
    context.route(urlPattern, async (route) => {
      hits++;
      try {
        const response = await route.fetch();
        signalObserved(response);
        await releasePromise;
        try {
          await route.fulfill({ response });
        } catch (err) {
          if (!isKnownHandledError(err)) {
            routeError = err;
          }
        }
      } catch (err) {
        if (!isKnownHandledError(err)) {
          routeError = err;
        }
      } finally {
        resolve();
      }
    });
  });

  return {
    observed,
    release: () => release(),
    finished: async () => {
      await finished;
      if (routeError) throw routeError;
    },
    get hits() {
      return hits;
    },
  };
}

async function setupPageRoutingAndGuards(
  page,
  context,
  webOrigin,
  daemonUrl,
  routeCounts,
  consoleErrors,
) {
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      // The shipped page probes its default local address before the fixture is selected.
      if (
        msg.location().url === "http://127.0.0.1:8787/health" &&
        msg
          .text()
          .startsWith("Failed to load resource: net::ERR_BLOCKED_BY_CLIENT")
      )
        return;
      consoleErrors.push(`${msg.location().url}: ${msg.text()}`);
    }
  });
  page.on("pageerror", (err) => {
    consoleErrors.push(err.message);
  });

  page.on("request", (request) => {
    const url = new URL(request.url());
    if (
      url.origin === daemonUrl &&
      request.method() === "POST" &&
      adminRoutes.includes(url.pathname)
    )
      routeCounts[url.pathname] = (routeCounts[url.pathname] || 0) + 1;
  });
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    const isWeb = url.origin === webOrigin;
    const isDaemon = url.origin === new URL(daemonUrl).origin;
    if (!isWeb && !isDaemon) {
      if (url.href === "http://127.0.0.1:8787/health")
        routeCounts.bootstrapDefaultHealthDenied =
          (routeCounts.bootstrapDefaultHealthDenied || 0) + 1;
      await route.abort("blockedbyclient");
      return;
    }
    if (isDaemon && url.pathname.startsWith("/v1/admin/")) {
      if (!adminRoutes.includes(url.pathname)) {
        const msg = `Unknown admin route called: ${url.pathname}`;
        consoleErrors.push(msg);
        await route.abort("failed");
        throw new Error(msg);
      }
    }
    await route.continue();
  });
}

async function unlockRecoverySession(page, webOrigin, daemonUrl, token) {
  await page.goto(webOrigin, { waitUntil: "domcontentloaded" });

  const navAnchor = page.locator("#recovery-nav");
  await navAnchor.waitFor({ state: "attached", timeout: 10000 });
  const initialNav = await navAnchor.innerText();
  assert(
    initialNav.trim() === "Recovery" &&
      ((await navAnchor.getAttribute("class")) ?? "").includes("nav-locked"),
    `Nav must retain its locked state without changing its visible label, got: ${initialNav}`,
  );
  await assert(
    await page.locator("#recovery-workspace").isHidden(),
    "Recovery workspace must be hidden before unlock",
  );

  const addressInput = page.locator("#daemon-address");
  if (await addressInput.isHidden()) {
    await clickNavigation(page, "#connection-nav");
  }
  await addressInput.fill(daemonUrl);
  await addressInput.dispatchEvent("change");

  const retryBtn = page.locator(
    'button:has-text("Retry"), #retry-health, #retry-healthcheck',
  );
  if ((await retryBtn.count()) > 0 && (await retryBtn.first().isVisible())) {
    await retryBtn
      .first()
      .click()
      .catch(() => {});
  }

  const statusTitle = page.locator("#status-title");
  await waitForText(statusTitle, "Local route available", 15000);

  const credInput = page.locator("#owner-credential");
  if (await credInput.isHidden()) {
    await clickNavigation(page, "#connection-nav");
  }
  await credInput.fill(token);

  const unlockBtn = page.locator(
    'button:has-text("Unlock session"), #unlock-session, button:has-text("Unlock")',
  );
  await unlockBtn.first().click();

  await ensureNavigationVisible(page, navAnchor);
  assert(await navAnchor.isVisible(), "Recovery nav anchor must be visible");
  await waitForText(navAnchor, "Recovery", 10000);
  await clickNavigation(page, navAnchor);

  const workspace = page.locator("#recovery-workspace");
  await workspace.waitFor({ state: "visible", timeout: 10000 });
}

async function applyAppearanceMode(page, mode) {
  if (["highcontrast", "reducedtransparency", "reducedmotion"].includes(mode)) {
    await clickNavigation(page, "#settings-nav");
    const details = page.locator(".appearance-menu");
    const summary = details.locator("> summary");
    const isOpen = await details.evaluate((el) => el.hasAttribute("open"));
    if (!isOpen) {
      await summary.click();
    }
    const selectorMap = {
      highcontrast: "#high-contrast",
      reducedtransparency: "#reduced-transparency",
      reducedmotion: "#reduced-motion",
    };
    const selector = selectorMap[mode];
    const cb = page.locator(selector);
    assert(
      (await cb.count()) > 0,
      `Appearance checkbox ${selector} must exist`,
    );
    await cb.check();
    assert(
      await cb.isChecked(),
      `Appearance checkbox ${selector} must be checked`,
    );

    await clickNavigation(page, "#recovery-nav");

    const attrCorresponds = await page.evaluate((m) => {
      const root = document.documentElement;
      const body = document.body;
      const candidates = [
        `data-${m}`,
        m === "highcontrast" ? "data-high-contrast" : "",
        m === "reducedtransparency" ? "data-reduced-transparency" : "",
        m === "reducedmotion" ? "data-reduced-motion" : "",
      ].filter(Boolean);
      return candidates.some(
        (attr) =>
          root.getAttribute(attr) === "true" ||
          root.getAttribute(attr) === "" ||
          root.hasAttribute(attr) ||
          body.getAttribute(attr) === "true" ||
          body.getAttribute(attr) === "" ||
          body.hasAttribute(attr),
      );
    }, mode);
    assert(
      attrCorresponds,
      `Root data attribute for appearance mode ${mode} must correspond`,
    );
  }
}

async function runAxeAudit(page, contextLabel) {
  const results = await new AxeBuilder({ page }).analyze();
  const seriousOrCritical = results.violations.filter((v) =>
    ["serious", "critical"].includes(v.impact),
  );
  if (seriousOrCritical.length > 0) {
    const serialized = seriousOrCritical
      .map((v) => {
        const nodes = (v.nodes || [])
          .map((n) => {
            const target = Array.isArray(n.target)
              ? n.target.flat(Infinity).join(" ")
              : String(n.target || "unknown");
            const summary = n.failureSummary ? ` | ${n.failureSummary}` : "";
            return `target: ${target}${summary}`;
          })
          .join("; ");
        return `${v.id} [${v.impact}]: ${v.help}${nodes ? ` -> nodes: ${nodes}` : ""}`;
      })
      .join("; ");
    throw new Error(
      `Axe accessibility violation in ${contextLabel}: ${serialized}`,
    );
  }
}

async function assertSafetyInvariants(
  page,
  context,
  canonicalSecret,
  ownerToken,
  consoleErrors,
) {
  assert(
    consoleErrors.length === 0,
    `Browser console errors observed: ${consoleErrors.join(" | ")}`,
  );

  const outputEl = page.locator("#recovery-output");
  const outputText = (await outputEl.innerText().catch(() => "")) || "";
  assert(
    !outputText.includes(canonicalSecret),
    "Canonical secret leaked to #recovery-output",
  );
  assert(
    !outputText.includes(ownerToken),
    "Owner token leaked to #recovery-output",
  );

  const storages = await page.evaluate(() => ({
    local: JSON.stringify(window.localStorage),
    session: JSON.stringify(window.sessionStorage),
  }));
  assert(
    !storages.local.includes(canonicalSecret),
    "Canonical secret leaked to localStorage",
  );
  assert(
    !storages.local.includes(ownerToken),
    "Owner token leaked to localStorage",
  );
  assert(
    !storages.session.includes(canonicalSecret),
    "Canonical secret leaked to sessionStorage",
  );
  assert(
    !storages.session.includes(ownerToken),
    "Owner token leaked to sessionStorage",
  );

  const cookies = await context.cookies();
  for (const cookie of cookies) {
    assert(
      !cookie.value.includes(canonicalSecret),
      `Canonical secret leaked in cookie: ${cookie.name}`,
    );
    assert(
      !cookie.value.includes(ownerToken),
      `Owner token leaked in cookie: ${cookie.name}`,
    );
  }

  const overflow = await page.evaluate(() => {
    return (
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth
    );
  });
  assert(!overflow, "Horizontal overflow detected on viewport");
}

async function main() {
  const targetTmpBase = existsSync(baseTmpDir)
    ? baseTmpDir
    : existsSync(resolve(root, ".tmp"))
      ? resolve(root, ".tmp")
      : tmpdir();
  if (!existsSync(baseTmpDir)) {
    mkdirSync(baseTmpDir, { recursive: true });
  }

  const fixtureDir = mkdtempSync(join(baseTmpDir, "gate-run-"));
  chmodSync(fixtureDir, 0o700);

  const vaultDir = join(fixtureDir, "vault");
  const inboxDir = join(fixtureDir, "inbox");
  const outboxDir = join(fixtureDir, "outbox");
  const restoreParentDir = join(fixtureDir, "restoreparent");

  for (const dir of [vaultDir, inboxDir, outboxDir, restoreParentDir]) {
    mkdirSync(dir, { recursive: true });
    chmodSync(dir, 0o700);
  }

  let web;
  let daemon;
  let browser;

  const routeCounts = Object.fromEntries(adminRoutes.map((r) => [r, 0]));
  const recordedScreenshots = [];
  let passedCells = 0;
  let passedSynthetics = 0;

  try {
    web = await startWeb();
    daemon = await startDaemon(
      vaultDir,
      inboxDir,
      outboxDir,
      restoreParentDir,
      web.origin,
    );

    // Seed one memory via real /v1/owner/memories/create POST
    const mutationId = "mut_" + randomBytes(16).toString("hex");
    const seedRes = await api(
      daemon.url,
      daemon.token,
      "/v1/owner/memories/create",
      "POST",
      {
        mutationId,
        title: "Canonical Secret Memory",
        canonicalText: SECRET_CANONICAL_TEXT,
        type: "preference",
        scope: { kind: "global" },
        sensitivity: "normal",
        tags: [],
      },
    );
    assert(
      seedRes.status === 200 || seedRes.status === 201,
      `Failed to seed memory into daemon: HTTP ${seedRes.status} ${JSON.stringify(seedRes.json)}`,
    );

    browser = await chromium.launch({ headless: true });

    const viewports = [
      { width: 1440, height: 900 },
      { width: 1280, height: 800 },
      { width: 1024, height: 768 },
      { width: 390, height: 844 },
      { width: 360, height: 800 },
    ];
    const modes = [
      "light",
      "dark",
      "highcontrast",
      "reducedtransparency",
      "reducedmotion",
    ];

    const tmpScreenshotDir = join(baseTmpDir, "screenshots");
    if (!existsSync(tmpScreenshotDir)) {
      mkdirSync(tmpScreenshotDir, { recursive: true });
    }
    const passedCellIds = [];
    const passedSyntheticIds = [];

    let cellIndex = 0;
    for (const vp of viewports) {
      for (const mode of modes) {
        cellIndex++;
        const cellConsoleErrors = [];
        const context = await browser.newContext({
          viewport: vp,
          colorScheme: mode === "dark" ? "dark" : "light",
        });
        const page = await context.newPage();

        await setupPageRoutingAndGuards(
          page,
          context,
          web.origin,
          daemon.url,
          routeCounts,
          cellConsoleErrors,
        );

        await unlockRecoverySession(page, web.origin, daemon.url, daemon.token);
        await applyAppearanceMode(page, mode);

        await runAxeAudit(
          page,
          `Cell ${cellIndex} (${vp.width}x${vp.height} ${mode})`,
        );
        await assertSafetyInvariants(
          page,
          context,
          SECRET_CANONICAL_TEXT,
          daemon.token,
          cellConsoleErrors,
        );

        const exportName = `vault export ${cellIndex} 📁 测试.mem`;
        const backupName = `vault backup ${cellIndex} 💾 备份.mbak`;
        const restoreDest = `restored_vault_${cellIndex}_📦_测试`;

        // 1. Export Flow
        await page.locator("#recovery-operation").selectOption("export");
        await page.locator("#recovery-filename").fill(exportName);
        await page.locator("#recovery-preview").click();
        await waitForText(
          page.locator("#recovery-status"),
          "Preview generated",
        );
        await waitForDisabled(page.locator("#recovery-commit"));

        // Input change clears plan & approval
        await page.locator("#recovery-filename").fill(`${exportName} modified`);
        assert(
          (await page.locator("#recovery-output").innerText()).trim().length ===
            0,
          "Output must clear on input modification",
        );
        assert(
          !(await page.locator("#recovery-approval").isChecked()),
          "Approval checkbox must uncheck on input modification",
        );
        await waitForDisabled(page.locator("#recovery-commit"));

        // Re-preview export
        await page.locator("#recovery-filename").fill(exportName);
        await page.locator("#recovery-preview").click();
        await waitForText(
          page.locator("#recovery-status"),
          "Preview generated",
        );
        await page.locator("#recovery-approval").check();
        await waitForEnabled(page.locator("#recovery-commit"));

        const exportCommitsBefore =
          routeCounts["/v1/admin/portable/export/commit"];
        await page.locator("#recovery-commit").click();
        await waitForText(
          page.locator("#recovery-status"),
          "Export committed successfully.",
        );
        assert(
          routeCounts["/v1/admin/portable/export/commit"] ===
            exportCommitsBefore + 1,
          "Export commit route must be called exactly once",
        );

        await page.locator("#recovery-check").click();
        await waitForText(
          page.locator("#recovery-status"),
          "Status confirmed: committed.",
        );

        const exportedFilePath = join(outboxDir, exportName);
        assert(
          existsSync(exportedFilePath),
          `Exported file must exist in outbox: ${exportedFilePath}`,
        );

        // 2. Import Flow
        const inboxFilePath = join(inboxDir, exportName);
        copyFileSync(exportedFilePath, inboxFilePath);
        assert(
          existsSync(inboxFilePath),
          `Inbox copy failed: ${inboxFilePath}`,
        );

        await page.locator("#recovery-operation").selectOption("import");
        await page.locator("#recovery-filename").fill(exportName);
        await page.locator("#recovery-preview").click();
        await waitForText(
          page.locator("#recovery-status"),
          "Preview generated",
        );
        await waitForDisabled(page.locator("#recovery-commit"));

        await page.locator("#recovery-approval").check();
        await waitForEnabled(page.locator("#recovery-commit"));

        const importCommitsBefore =
          routeCounts["/v1/admin/portable/import/commit"];
        await page.locator("#recovery-commit").click();
        await waitForText(
          page.locator("#recovery-status"),
          "Import committed successfully.",
        );
        assert(
          routeCounts["/v1/admin/portable/import/commit"] ===
            importCommitsBefore + 1,
          "Import commit route must be called exactly once",
        );

        await page.locator("#recovery-check").click();
        await waitForText(
          page.locator("#recovery-status"),
          "Status confirmed: committed.",
        );

        // 3. Backup Flow
        await page.locator("#recovery-operation").selectOption("backup");
        await waitForDisabled(page.locator("#recovery-preview"));
        await page.locator("#recovery-filename").fill(backupName);
        await waitForDisabled(page.locator("#recovery-commit"));

        await page.locator("#recovery-approval").check();
        await waitForEnabled(page.locator("#recovery-commit"));

        const backupCreateBefore = routeCounts["/v1/admin/backup/create"];
        await page.locator("#recovery-commit").click();
        await waitForText(
          page.locator("#recovery-status"),
          "Backup published successfully.",
        );
        assert(
          routeCounts["/v1/admin/backup/create"] === backupCreateBefore + 1,
          "Backup create route must be called exactly once",
        );

        await page.locator("#recovery-check").click();
        await waitForText(
          page.locator("#recovery-status"),
          "Backup published and confirmed.",
        );

        // 4. Restore Flow
        await page.locator("#recovery-operation").selectOption("restore");
        await page.locator("#recovery-filename").fill(backupName);
        await page.locator("#recovery-destination").fill(restoreDest);
        await page.locator("#recovery-preview").click();
        await waitForText(
          page.locator("#recovery-status"),
          "Preview generated",
        );
        await waitForDisabled(page.locator("#recovery-commit"));

        await page.locator("#recovery-approval").check();
        await waitForEnabled(page.locator("#recovery-commit"));

        const restoreCommitBefore = routeCounts["/v1/admin/restore/commit"];
        await page.locator("#recovery-commit").click();

        await waitForText(
          page.locator("#recovery-status"),
          "Restore completed. Open the restored vault with fresh credentials.",
          15000,
        );
        assert(
          routeCounts["/v1/admin/restore/commit"] === restoreCommitBefore + 1,
          "Restore commit route must be called exactly once",
        );

        const restoredFolderPath = join(restoreParentDir, restoreDest);
        assert(
          existsSync(restoredFolderPath),
          `Restored directory must exist at ${restoredFolderPath}`,
        );

        const restoredOwnerTokenPath = join(restoredFolderPath, "tokens/owner");
        if (existsSync(restoredOwnerTokenPath)) {
          const val = readFileSync(restoredOwnerTokenPath, "utf8").trim();
          assert(
            val !== daemon.token,
            "Source owner token was improperly copied to restored vault",
          );
        }

        await assertSafetyInvariants(
          page,
          context,
          SECRET_CANONICAL_TEXT,
          daemon.token,
          cellConsoleErrors,
        );

        const cellId = `cell-${cellIndex}-${vp.width}x${vp.height}-${mode}`;
        passedCellIds.push(cellId);
        const shotName = `${cellId}.png`;
        const shotPath = join(tmpScreenshotDir, shotName);
        await page.screenshot({ path: shotPath, fullPage: true });
        recordedScreenshots.push(shotName);

        await context.close();
        passedCells++;
      }
    }

    // 8 Synthetic Cases outside the 25 cells
    // Case 1: malformed-preview
    {
      const synthConsoleErrors = [];
      const context = await browser.newContext();
      const page = await context.newPage();
      await setupPageRoutingAndGuards(
        page,
        context,
        web.origin,
        daemon.url,
        routeCounts,
        synthConsoleErrors,
      );
      await unlockRecoverySession(page, web.origin, daemon.url, daemon.token);

      let case1Intercepts = 0;
      await context.route(
        "**/v1/admin/portable/export/preview",
        async (route) => {
          case1Intercepts++;
          try {
            await route.fulfill({
              status: 200,
              contentType: "application/json",
              body: "{ not-json-schema-break-<<<",
            });
          } catch (e) {
            if (!isKnownHandledError(e)) throw e;
          }
        },
      );

      await page.locator("#recovery-operation").selectOption("export");
      await page.locator("#recovery-filename").fill("malformed.mem");
      await page.locator("#recovery-preview").click();
      await waitForText(
        page.locator("#recovery-status"),
        "Preview rejected: malformed_response",
      );
      await waitForDisabled(page.locator("#recovery-commit"));
      assert(
        case1Intercepts === 1,
        `Case 1 expected 1 intercept, got ${case1Intercepts}`,
      );
      for (const err of synthConsoleErrors) {
        assert(
          !err.includes(SECRET_CANONICAL_TEXT) && !err.includes(daemon.token),
          "Secret leaked in Case 1 console",
        );
      }
      await context.close();
      passedSyntheticIds.push("case-1-malformed-preview");
      passedSynthetics++;
    }

    // Case 2: wrong-preview-schema
    {
      const synthConsoleErrors = [];
      const context = await browser.newContext();
      const page = await context.newPage();
      await setupPageRoutingAndGuards(
        page,
        context,
        web.origin,
        daemon.url,
        routeCounts,
        synthConsoleErrors,
      );
      await unlockRecoverySession(page, web.origin, daemon.url, daemon.token);

      let case2Intercepts = 0;
      await context.route(
        "**/v1/admin/portable/export/preview",
        async (route) => {
          case2Intercepts++;
          try {
            await route.fulfill({
              status: 200,
              contentType: "application/json",
              body: JSON.stringify({
                schema: "memori-portable-plan/999",
              }),
            });
          } catch (e) {
            if (!isKnownHandledError(e)) throw e;
          }
        },
      );

      await page.locator("#recovery-operation").selectOption("export");
      await page.locator("#recovery-filename").fill("wrong_schema.mem");
      await page.locator("#recovery-preview").click();
      await waitForText(
        page.locator("#recovery-status"),
        "Preview rejected: malformed_response",
      );
      await waitForDisabled(page.locator("#recovery-commit"));
      assert(
        case2Intercepts === 1,
        `Case 2 expected 1 intercept, got ${case2Intercepts}`,
      );
      for (const err of synthConsoleErrors) {
        assert(
          !err.includes(SECRET_CANONICAL_TEXT) && !err.includes(daemon.token),
          "Secret leaked in Case 2 console",
        );
      }
      await context.close();
      passedSyntheticIds.push("case-2-wrong-preview-schema");
      passedSynthetics++;
    }

    // Case 3: delayed-preview-after-input
    {
      const synthConsoleErrors = [];
      const context = await browser.newContext();
      const page = await context.newPage();
      await setupPageRoutingAndGuards(
        page,
        context,
        web.origin,
        daemon.url,
        routeCounts,
        synthConsoleErrors,
      );
      await unlockRecoverySession(page, web.origin, daemon.url, daemon.token);

      const held = holdResponse(context, "**/v1/admin/portable/export/preview");

      await page.locator("#recovery-operation").selectOption("export");
      await page.locator("#recovery-filename").fill("delay_input.mem");
      await page.locator("#recovery-preview").click();
      await waitForText(page.locator("#recovery-status"), "Previewing plan...");

      await held.observed;
      try {
        await page
          .locator("#recovery-filename")
          .fill("delay_input_changed.mem");
      } finally {
        held.release();
      }
      await held.finished();

      assert(
        (await page.locator("#recovery-output").innerText()).trim().length ===
          0,
        "Output must remain cleared when late preview response arrives after input modification",
      );
      await waitForDisabled(page.locator("#recovery-commit"));
      assert(held.hits === 1, `Case 3 expected 1 intercept, got ${held.hits}`);
      for (const err of synthConsoleErrors) {
        assert(
          !err.includes(SECRET_CANONICAL_TEXT) && !err.includes(daemon.token),
          "Secret leaked in Case 3 console",
        );
      }
      await context.close();
      passedSyntheticIds.push("case-3-delayed-preview-after-input");
      passedSynthetics++;
    }

    // Case 4: delayed-preview-after-lock
    {
      const synthConsoleErrors = [];
      const context = await browser.newContext();
      const page = await context.newPage();
      await setupPageRoutingAndGuards(
        page,
        context,
        web.origin,
        daemon.url,
        routeCounts,
        synthConsoleErrors,
      );
      await unlockRecoverySession(page, web.origin, daemon.url, daemon.token);

      const held = holdResponse(context, "**/v1/admin/portable/export/preview");

      await page.locator("#recovery-operation").selectOption("export");
      await page.locator("#recovery-filename").fill("delay_lock.mem");
      await page.locator("#recovery-preview").click();
      await waitForText(page.locator("#recovery-status"), "Previewing plan...");

      await held.observed;
      try {
        const lockBtn = page.locator(
          'button:has-text("Lock session"), #lock-session, button:has-text("Lock")',
        );
        if ((await lockBtn.count()) > 0) {
          await lockBtn.first().click();
        }
        await page.evaluate(() =>
          window.dispatchEvent(new Event("memori-owner-session-cleared")),
        );
      } finally {
        held.release();
      }
      await held.finished();

      assert(
        await page.locator("#recovery-workspace").isHidden(),
        "Workspace must remain hidden after lock despite delayed preview release",
      );
      assert(
        (await page.locator("#recovery-filename").inputValue()) === "",
        "Filename must be cleared after session lock",
      );
      if ((await page.locator("#recovery-destination").count()) > 0) {
        assert(
          (await page.locator("#recovery-destination").inputValue()) === "",
          "Destination must be cleared after session lock",
        );
      }
      if ((await page.locator("#recovery-plan-hash").count()) > 0) {
        assert(
          (await page.locator("#recovery-plan-hash").inputValue()) === "",
          "Plan hash must be cleared after session lock",
        );
      }
      if ((await page.locator("#recovery-output-hash").count()) > 0) {
        assert(
          (await page.locator("#recovery-output-hash").inputValue()) === "",
          "Output hash must be cleared after session lock",
        );
      }
      if ((await page.locator("#recovery-hash").count()) > 0) {
        assert(
          (await page.locator("#recovery-hash").inputValue()) === "",
          "Hash must be cleared after session lock",
        );
      }
      assert(
        !(await page.locator("#recovery-approval").isChecked()),
        "Approval checkbox must be unchecked after session lock",
      );
      assert(
        (await page.locator("#recovery-output").innerText()).trim().length ===
          0,
        "Output must be empty after session lock",
      );
      assert(held.hits === 1, `Case 4 expected 1 intercept, got ${held.hits}`);
      for (const err of synthConsoleErrors) {
        assert(
          !err.includes(SECRET_CANONICAL_TEXT) && !err.includes(daemon.token),
          "Secret leaked in Case 4 console",
        );
      }
      await context.close();
      passedSyntheticIds.push("case-4-delayed-preview-after-lock");
      passedSynthetics++;
    }

    // Case 5: lost-export-response-status-resolution
    {
      const synthConsoleErrors = [];
      const context = await browser.newContext();
      const page = await context.newPage();
      await setupPageRoutingAndGuards(
        page,
        context,
        web.origin,
        daemon.url,
        routeCounts,
        synthConsoleErrors,
      );
      await unlockRecoverySession(page, web.origin, daemon.url, daemon.token);

      const lostFilename = "lost_export_resolution.mem";
      await page.locator("#recovery-operation").selectOption("export");
      await page.locator("#recovery-filename").fill(lostFilename);
      await page.locator("#recovery-preview").click();
      await waitForText(page.locator("#recovery-status"), "Preview generated");
      await page.locator("#recovery-approval").check();
      await waitForEnabled(page.locator("#recovery-commit"));

      await context.route(
        "**/v1/admin/portable/export/commit",
        async (route) => {
          await route.fetch();
          try {
            await route.abort("failed");
          } catch (e) {
            if (!isKnownHandledError(e)) throw e;
          }
        },
      );

      const commitCountBefore = routeCounts["/v1/admin/portable/export/commit"];
      await page.locator("#recovery-commit").click();
      await waitForText(
        page.locator("#recovery-status"),
        "Outcome unconfirmed. Check status before another write.",
      );
      await waitForDisabled(page.locator("#recovery-filename"));

      await context.unroute("**/v1/admin/portable/export/commit");

      await page.locator("#recovery-check").click();
      await waitForText(
        page.locator("#recovery-status"),
        "Status confirmed: committed.",
      );

      assert(
        routeCounts["/v1/admin/portable/export/commit"] ===
          commitCountBefore + 1,
        "Lost export must have performed exactly one commit on daemon",
      );
      assert(
        existsSync(join(outboxDir, lostFilename)),
        "Committed file must exist in outbox after status resolution",
      );
      for (const err of synthConsoleErrors) {
        assert(
          !err.includes(SECRET_CANONICAL_TEXT) && !err.includes(daemon.token),
          "Secret leaked in Case 5 console",
        );
      }
      await context.close();
      passedSyntheticIds.push("case-5-lost-export-response-status-resolution");
      passedSynthetics++;
    }

    // Case 6: pending-import-recovery
    {
      const synthConsoleErrors = [];
      const context = await browser.newContext();
      const page = await context.newPage();
      await setupPageRoutingAndGuards(
        page,
        context,
        web.origin,
        daemon.url,
        routeCounts,
        synthConsoleErrors,
      );
      await unlockRecoverySession(page, web.origin, daemon.url, daemon.token);

      const importSynthFile = "pending_import.mem";
      copyFileSync(
        join(
          outboxDir,
          existsSync(join(outboxDir, "lost_export_resolution.mem"))
            ? "lost_export_resolution.mem"
            : "vault export 1 📁 测试.mem",
        ),
        join(inboxDir, importSynthFile),
      );

      await page.locator("#recovery-operation").selectOption("import");
      await page.locator("#recovery-filename").fill(importSynthFile);
      await page.locator("#recovery-preview").click();
      await waitForText(page.locator("#recovery-status"), "Preview generated");
      await page.locator("#recovery-approval").check();
      await waitForEnabled(page.locator("#recovery-commit"));

      let synthCommitHits = 0;
      await context.route(
        "**/v1/admin/portable/import/commit",
        async (route) => {
          synthCommitHits++;
          try {
            await route.abort("failed");
          } catch (e) {
            if (!isKnownHandledError(e)) throw e;
          }
        },
      );

      await page.locator("#recovery-commit").click();
      await waitForText(
        page.locator("#recovery-status"),
        "Outcome unconfirmed. Check status before another write.",
      );
      await waitForDisabled(page.locator("#recovery-filename"));

      let synthStatusHits = 0;
      await context.route("**/v1/admin/portable/status", async (route) => {
        synthStatusHits++;
        try {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              status: "pending",
            }),
          });
        } catch (e) {
          if (!isKnownHandledError(e)) throw e;
        }
      });

      await page.locator("#recovery-check").click();
      await waitForText(
        page.locator("#recovery-status"),
        "Status: pending. Recovery available.",
      );
      await waitForEnabled(page.locator("#recovery-recover"));

      const synthTxId = "ptx_" + randomBytes(16).toString("hex");
      let synthRecoverHits = 0;
      await context.route("**/v1/admin/portable/recover", async (route) => {
        synthRecoverHits++;
        try {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              recovered: true,
              committed: true,
              cleanupPending: false,
              transactionId: synthTxId,
            }),
          });
        } catch (e) {
          if (!isKnownHandledError(e)) throw e;
        }
      });

      await page.locator("#recovery-recover").click();
      await waitForText(
        page.locator("#recovery-status"),
        "Portable transaction recovery completed.",
      );
      await waitForDisabled(page.locator("#recovery-recover"));

      assert(
        synthCommitHits === 1,
        `Case 6 expected 1 commit intercept, got ${synthCommitHits}`,
      );
      assert(
        synthStatusHits === 1,
        `Case 6 expected 1 status intercept, got ${synthStatusHits}`,
      );
      assert(
        synthRecoverHits === 1,
        `Case 6 expected 1 recover intercept, got ${synthRecoverHits}`,
      );
      for (const err of synthConsoleErrors) {
        assert(
          !err.includes(SECRET_CANONICAL_TEXT) && !err.includes(daemon.token),
          "Secret leaked in Case 6 console",
        );
      }
      await context.close();
      passedSyntheticIds.push("case-6-pending-import-recovery");
      passedSynthetics++;
    }

    // Case 7: restore-completion-after-pagehide
    {
      const synthConsoleErrors = [];
      const context = await browser.newContext();
      const page = await context.newPage();
      await setupPageRoutingAndGuards(
        page,
        context,
        web.origin,
        daemon.url,
        routeCounts,
        synthConsoleErrors,
      );
      await unlockRecoverySession(page, web.origin, daemon.url, daemon.token);

      const restoreFilename = "vault backup 1 💾 备份.mbak";
      const restoreDestSynth = "restore_pagehide_isolated";

      await page.locator("#recovery-operation").selectOption("restore");
      await page.locator("#recovery-filename").fill(restoreFilename);
      await page.locator("#recovery-destination").fill(restoreDestSynth);
      await page.locator("#recovery-preview").click();
      await waitForText(page.locator("#recovery-status"), "Preview generated");
      await page.locator("#recovery-approval").check();
      await waitForEnabled(page.locator("#recovery-commit"));

      const held = holdResponse(context, "**/v1/admin/restore/commit");

      await page.locator("#recovery-commit").click();
      await waitForText(
        page.locator("#recovery-status"),
        "Committing operation...",
      );

      await held.observed;
      try {
        await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
      } finally {
        held.release();
      }
      await held.finished();

      assert(
        await page.locator("#recovery-workspace").isHidden(),
        "Workspace must remain hidden and session closed after pagehide despite restore completion",
      );
      const statusText =
        (await page
          .locator("#recovery-status")
          .innerText()
          .catch(() => "")) || "";
      assert(
        !statusText.includes("Restore completed") &&
          !statusText.includes("committed successfully") &&
          !statusText.includes("completed:"),
        `Status must not contain completion after pagehide, got: "${statusText}"`,
      );
      assert(held.hits === 1, `Case 7 expected 1 intercept, got ${held.hits}`);
      for (const err of synthConsoleErrors) {
        assert(
          !err.includes(SECRET_CANONICAL_TEXT) && !err.includes(daemon.token),
          "Secret leaked in Case 7 console",
        );
      }
      await context.close();
      passedSyntheticIds.push("case-7-restore-completion-after-pagehide");
      passedSynthetics++;
    }

    // Case 8: invalid-manual-binding-correctable
    {
      const synthConsoleErrors = [];
      const context = await browser.newContext();
      const page = await context.newPage();
      await setupPageRoutingAndGuards(
        page,
        context,
        web.origin,
        daemon.url,
        routeCounts,
        synthConsoleErrors,
      );
      await unlockRecoverySession(page, web.origin, daemon.url, daemon.token);

      await page.locator("#recovery-operation").selectOption("export");
      await page.locator("#recovery-filename").fill("valid.mem");
      await page
        .getByText("Resolve an earlier operation", { exact: true })
        .click();
      await page.locator("#recovery-plan-hash").fill("abc");
      await page.locator("#recovery-output-hash").fill("def");
      const adminRequestsBefore = Object.values(routeCounts).reduce(
        (total, count) => total + count,
        0,
      );

      await page.locator("#recovery-load").click();
      await waitForText(
        page.locator("#recovery-status"),
        "Status query failed: invalid_options. Correct the loaded outcome and retry.",
      );
      await waitForEnabled(page.locator("#recovery-operation"));
      await waitForEnabled(page.locator("#recovery-filename"));
      await waitForEnabled(page.locator("#recovery-plan-hash"));
      await waitForEnabled(page.locator("#recovery-output-hash"));
      await waitForDisabled(page.locator("#recovery-commit"));
      assert(
        Object.values(routeCounts).reduce(
          (total, count) => total + count,
          0,
        ) === adminRequestsBefore,
        "Case 8 invalid manual binding must not send an admin request",
      );
      for (const err of synthConsoleErrors) {
        assert(
          !err.includes(SECRET_CANONICAL_TEXT) && !err.includes(daemon.token),
          "Secret leaked in Case 8 console",
        );
      }
      await context.close();
      passedSyntheticIds.push("case-8-invalid-manual-binding-correctable");
      passedSynthetics++;
    }

    assert(
      passedCells === 25,
      `Expected 25 cells to pass, got: ${passedCells}`,
    );
    assert(
      passedSynthetics === 8,
      `Expected 8 synthetic cases to pass, got: ${passedSynthetics}`,
    );

    const daemonStderr = daemon.stderr();
    assert(
      !daemonStderr.includes(SECRET_CANONICAL_TEXT),
      "Secret canonical text leaked to daemon stderr",
    );
    assert(
      !daemonStderr.includes(daemon.token),
      "Owner token leaked to daemon stderr",
    );

    if (browser) {
      await browser.close();
      browser = null;
    }
    if (daemon?.child) {
      await stop(daemon.child);
      daemon = null;
    }
    if (web?.server) {
      await close(web.server);
      web = null;
    }
    if (existsSync(fixtureDir)) {
      rmSync(fixtureDir, { recursive: true, force: true });
    }

    const isFullPass = passedCells === 25 && passedSynthetics === 8;
    const evidenceReport = {
      gate: "web-recovery-e2e",
      pass: isFullPass,
      timestamp: new Date().toISOString(),
      coverage: isFullPass,
      cells: passedCells,
      cellIds: passedCellIds,
      syntheticCases: passedSynthetics,
      syntheticCaseIds: passedSyntheticIds,
      routeCounts,
      screenshots: recordedScreenshots,
      cleanup: {
        daemonsStopped: true,
        webStopped: true,
        fixturesCleaned: true,
        noLeaks: true,
      },
    };

    const tmpEvidenceFile = join(baseTmpDir, "browser-gate.json");
    writeFileSync(tmpEvidenceFile, JSON.stringify(evidenceReport, null, 2));

    if (updateEvidence) {
      if (!existsSync(evidenceDir)) {
        mkdirSync(evidenceDir, { recursive: true });
      }
      writeFileSync(evidenceFile, JSON.stringify(evidenceReport, null, 2));

      if (!existsSync(screenshotDir)) {
        mkdirSync(screenshotDir, { recursive: true });
      }
      for (const shotName of recordedScreenshots) {
        copyFileSync(
          join(tmpScreenshotDir, shotName),
          join(screenshotDir, shotName),
        );
      }
    }

    console.log(
      `PASS web-recovery-e2e: ${passedCells} cells, ${passedSynthetics} synthetic cases, verified clean. Evidence: ${tmpEvidenceFile}`,
    );
  } finally {
    if (browser) {
      await browser.close();
    }
    if (daemon?.child) {
      await stop(daemon.child);
    }
    if (web?.server) {
      await close(web.server);
    }
    if (existsSync(fixtureDir)) {
      rmSync(fixtureDir, { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  process.stderr.write(`\nGate Failure: ${err?.stack || err}\n`);
  process.exit(1);
});
