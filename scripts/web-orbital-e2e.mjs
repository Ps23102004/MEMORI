import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const webDist = join(root, "apps", "web", "dist");
const evidenceDir = join(root, ".tmp", "orbital-e2e");
mkdirSync(evidenceDir, { recursive: true });

const results = [];
function check(name, pass, detail = "") {
  results.push({ name, pass: Boolean(pass), detail: String(detail) });
  process.stdout.write(
    `  ${pass ? "✓" : "✗"} ${name}${detail ? ` (${detail})` : ""}\n`,
  );
}

async function runStep(name, fn) {
  try {
    const detail = await fn();
    check(name, true, detail || "");
    return true;
  } catch (err) {
    check(name, false, err.message || String(err));
    return false;
  }
}

const assets = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/index.html", ["index.html", "text/html; charset=utf-8"]],
  ["/assets/index.js", ["assets/index.js", "text/javascript; charset=utf-8"]],
  ["/assets/index.css", ["assets/index.css", "text/css; charset=utf-8"]],
  ["/assets/astronaut.glb", ["assets/astronaut.glb", "model/gltf-binary"]],
  ["/assets/favicon.svg", ["assets/favicon.svg", "image/svg+xml"]],
]);

for (const [, [file]] of assets) {
  if (!existsSync(join(webDist, file)))
    throw new Error(`Missing built artifact: ${file}`);
}

let authority = "";
const server = createServer((req, res) => {
  const fail = (s) => {
    res.writeHead(s, { "content-type": "text/plain" }).end();
  };
  if (req.headers.host !== authority) return fail(400);
  if (req.method !== "GET" && req.method !== "HEAD") return fail(405);
  let parsed;
  try {
    parsed = new URL(req.url ?? "", `http://${authority}`);
  } catch {
    return fail(400);
  }
  if (parsed.search || parsed.hash) return fail(404);
  if (parsed.pathname === "/runtime-config.json") {
    res.writeHead(204, {
      "cache-control": "no-store",
      "cross-origin-opener-policy": "same-origin",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
    });
    return res.end();
  }
  const entry = assets.get(parsed.pathname);
  if (!entry) return fail(404);
  const [relPath, type] = entry;
  try {
    const body = readFileSync(join(webDist, relPath));
    res.writeHead(200, {
      "cache-control": "no-store",
      "content-length": String(body.byteLength),
      "content-security-policy":
        "default-src 'none'; script-src 'self'; style-src 'self'; " +
        "img-src 'self' data:; connect-src 'self' http://127.0.0.1:* http://localhost:*; " +
        "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      "content-type": type,
      "cross-origin-opener-policy": "same-origin",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
    });
    if (req.method === "HEAD") res.end();
    else res.end(body);
  } catch {
    fail(500);
  }
});

await new Promise((res, rej) => {
  server.once("error", rej);
  server.listen(0, "127.0.0.1", res);
});
authority = `127.0.0.1:${server.address().port}`;
const baseUrl = `http://${authority}`;

const routes = [
  { id: "home", navId: "home-nav", heading: "#home-headline" },
  { id: "signal-bridge", navId: "connection-nav", heading: "#page-title" },
  { id: "memory-library", navId: "memory-nav", heading: "#library-title" },
  { id: "review-inbox", navId: "review-nav", heading: "#review-title" },
  {
    id: "assistant-profiles",
    navId: "assistant-nav",
    heading: "#assistant-title",
  },
  { id: "activity-section", navId: "activity-nav", heading: "#activity-title" },
  { id: "handoff-workspace", navId: "handoff-nav", heading: "#handoff-title" },
  { id: "recovery", navId: "recovery-nav", heading: "#recovery-title" },
  {
    id: "context-passport",
    navId: "context-passport-nav",
    heading: "#context-passport-title",
  },
  { id: "settings", navId: "settings-nav", heading: "#settings-title" },
];

async function setupRoutingInterception(context, state) {
  await context.route("**", async (route) => {
    const rawUrl = route.request().url();
    if (rawUrl.startsWith("data:")) return route.continue();
    try {
      const u = new URL(rawUrl);
      if (u.origin === baseUrl) return route.continue();
      if (["127.0.0.1", "localhost", "::1"].includes(u.hostname)) {
        state.blockedHealthProbes++;
        return route.abort();
      }
    } catch {}
    state.externalRequests++;
    return route.abort();
  });
}

async function navigateAndAssertRoute(page, route, viewportName) {
  const link = page.locator(`#${route.navId}`);
  const isVis = await link.isVisible().catch(() => false);
  if (!isVis) {
    const menuToggle = page.locator("#workspace-menu-toggle");
    const isHidden = await page.evaluate(() =>
      document.getElementById("workspace-menu")?.hasAttribute("hidden"),
    );
    if (isHidden && (await menuToggle.isVisible())) {
      await menuToggle.click({ timeout: 4000 });
      await page.waitForFunction(
        () =>
          !document.getElementById("workspace-menu")?.hasAttribute("hidden"),
        undefined,
        { timeout: 4000 },
      );
    }
  }
  await link.click({ timeout: 4000 });
  await page.waitForFunction(
    (rid) =>
      document.body.dataset.page === rid && window.location.hash === `#${rid}`,
    route.id,
    { timeout: 6000 },
  );
  await page.waitForFunction(() => window.scrollY <= 2, undefined, {
    timeout: 4000,
  });
  if (route.id === "home") {
    await page.waitForFunction(
      () =>
        document.getElementById("workspace-home")?.dataset.journeyStage ===
        "approach",
      undefined,
      { timeout: 4000 },
    );
  }
  await page.waitForTimeout(120);

  const cur = await link.getAttribute("aria-current");
  const noOverflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth <=
      document.documentElement.clientWidth + 2,
  );
  const headerBox = await page.locator("#app-header").boundingBox();
  const headerBottom = headerBox ? headerBox.y + headerBox.height : 0;
  const headingEl = page.locator(route.heading);
  const headingVis = await headingEl.isVisible();
  const hBox = await headingEl.boundingBox();
  const notObscured = Boolean(
    hBox && hBox.height > 0 && hBox.y >= headerBottom - 4,
  );

  const ok = cur === "page" && noOverflow && headingVis && notObscured;
  check(
    `${viewportName} route: ${route.id}`,
    ok,
    ok
      ? "aria-current, visible heading unobstructed"
      : `cur=${cur} overflow=${noOverflow} vis=${headingVis} y=${hBox?.y} (hdrBottom=${headerBottom})`,
  );
  return ok;
}

let browser;
try {
  process.stdout.write(`\nStarting Orbital E2E on ${baseUrl}\n`);
  try {
    browser = await chromium.launch({ headless: true, channel: "chrome" });
  } catch {
    browser = await chromium.launch({ headless: true });
  }

  const netState = {
    blockedHealthProbes: 0,
    externalRequests: 0,
    astronautStatus: 0,
    cspErrors: [],
    unexpectedConsoleErrors: [],
    pageErrors: [],
  };

  function trackPage(p) {
    p.on("pageerror", (e) => netState.pageErrors.push(String(e)));
    p.on("console", (m) => {
      const text = m.text();
      if (
        /Content Security Policy|violates.*directive|refused to load/i.test(
          text,
        )
      ) {
        netState.cspErrors.push(text);
      } else if (m.type() === "error") {
        const loc = m.location()?.url ?? "";
        const isBlockedHealth =
          text.includes("net::ERR_FAILED") &&
          (["127.0.0.1", "localhost", "::1"].some(
            (h) => loc.includes(h) || text.includes(h),
          ) ||
            /health/i.test(loc) ||
            /health/i.test(text));
        if (!isBlockedHealth) {
          netState.unexpectedConsoleErrors.push(text);
        }
      }
    });
    p.on("response", (res) => {
      if (res.url().endsWith("/assets/astronaut.glb"))
        netState.astronautStatus = res.status();
    });
  }

  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  await setupRoutingInterception(context, netState);

  const page = await context.newPage();
  trackPage(page);

  // Initial Load & WebGL Readiness
  await page.goto(`${baseUrl}/#home`, {
    waitUntil: "domcontentloaded",
    timeout: 60000,
  });
  await page.waitForFunction(
    () =>
      document.getElementById("memory-lens-stage")?.dataset.webgl === "ready",
    undefined,
    { timeout: 30000 },
  );
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);

  const canvas = page.locator("#memory-lens-canvas");
  await runStep("Home stage WebGL ready", async () => {
    const stageData = await page
      .locator("#memory-lens-stage")
      .getAttribute("data-webgl");
    if (stageData !== "ready") throw new Error(`stage.data-webgl=${stageData}`);
    return `stage.data-webgl=${stageData}`;
  });

  await runStep("Lens cursor communicates click entry", async () => {
    const cursor = await canvas.evaluate((element) =>
      window.getComputedStyle(element).cursor,
    );
    if (cursor !== "pointer") {
      throw new Error(`Expected pointer cursor, received ${cursor}`);
    }
    return "canvas uses pointer for its click-to-enter interaction";
  });

  await runStep("Header connection action names its destination", async () => {
    const action = page.locator("#open-workspace-btn");
    const [label, href] = await Promise.all([
      action.getAttribute("aria-label"),
      action.getAttribute("href"),
    ]);
    if (label !== "Connect workspace" || href !== "#signal-bridge") {
      throw new Error(`label=${label ?? "none"} href=${href ?? "none"}`);
    }
    return "Connect workspace links to the local connection surface";
  });

  // Ambient Motion Detection (~350ms diff)
  await runStep("Ambient canvas renders motion over time", async () => {
    const ambientShot1 = await canvas.screenshot();
    await page.waitForTimeout(350);
    const ambientShot2 = await canvas.screenshot();
    writeFileSync(join(evidenceDir, "ambient-1.png"), ambientShot1);
    writeFileSync(join(evidenceDir, "ambient-2.png"), ambientShot2);
    if (Buffer.compare(ambientShot1, ambientShot2) === 0)
      throw new Error("Screenshots identical; no ambient motion");
    return "canvas changed over 350ms";
  });

  // Pause Motion (Stable screenshots)
  const motionToggle = page.locator("#lens-motion-toggle");
  const pausedOk = await runStep("Pause motion toggle click", async () => {
    await motionToggle.click({ timeout: 5000 });
    const isPaused =
      (await page.locator("#workspace-home").getAttribute("data-paused")) ===
      "true";
    if (!isPaused)
      throw new Error("Toggle click did not set data-paused='true'");
    return "clicked natively";
  });

  await runStep("Paused motion canvas screenshot remains stable", async () => {
    if (!pausedOk)
      throw new Error("Skipped: initial native pause toggle failed");
    await page.waitForTimeout(150);
    const pauseShot1 = await canvas.screenshot();
    await page.waitForTimeout(350);
    const pauseShot2 = await canvas.screenshot();
    writeFileSync(join(evidenceDir, "paused-1.png"), pauseShot1);
    writeFileSync(join(evidenceDir, "paused-2.png"), pauseShot2);
    if (Buffer.compare(pauseShot1, pauseShot2) !== 0)
      throw new Error("Screenshots differed while paused");
    return "canvas remained identical over 350ms";
  });

  // Enter Journey While Paused -> Explore Stage & Workflow Labels
  const enterBtn = page.locator("#orbit-enter");
  await runStep("Paused enter reaches explore stage", async () => {
    await enterBtn.click({ timeout: 5000 });
    await page.waitForFunction(
      () =>
        document.getElementById("workspace-home")?.dataset.journeyStage ===
        "explore",
      undefined,
      { timeout: 12000 },
    );
    return "reached explore stage";
  });

  await runStep("Explore shows visible workflow label buttons", async () => {
    const workflowButtons = page.locator("#orbit-node-labels button:visible");
    const wfCount = await workflowButtons.count();
    if (wfCount < 3)
      throw new Error(`Only ${wfCount} workflow buttons visible`);
    await page.screenshot({ path: join(evidenceDir, "desktop-explore.png") });
    return `${wfCount} buttons visible`;
  });

  await runStep("Explore explains the locked memory field", async () => {
    const status = page.locator("#orbit-cluster-status");
    const connect = page.locator("#orbit-connect-vault");
    const [visible, text, connectVisible, href] = await Promise.all([
      status.isVisible(),
      status.textContent(),
      connect.isVisible(),
      connect.getAttribute("href"),
    ]);
    if (!visible || !/memory field locked.*aggregate density/i.test(text ?? "")) {
      throw new Error(`statusVisible=${visible} text=${text ?? "none"}`);
    }
    if (!connectVisible || href !== "#signal-bridge") {
      throw new Error(`connectVisible=${connectVisible} href=${href ?? "none"}`);
    }
    return "locked aggregate field status and connection path are visible";
  });

  // Native Wheel Scroll using computed scroll track
  await runStep("Wheel scroll reverse returns to approach", async () => {
    const canvasBox = await canvas.boundingBox();
    if (canvasBox)
      await page.mouse.move(
        canvasBox.x + canvasBox.width / 2,
        canvasBox.y + canvasBox.height / 2,
      );
    const scrollDelta = await page.evaluate(() => {
      const h = document.getElementById("workspace-home");
      return Math.max(
        800,
        (h ? h.scrollHeight : 2000) - window.innerHeight + 100,
      );
    });
    await page.mouse.wheel(0, -scrollDelta);
    try {
      await page.waitForFunction(
        () =>
          document.getElementById("workspace-home")?.dataset.journeyStage ===
          "approach",
        undefined,
        { timeout: 10000 },
      );
    } catch (err) {
      const diag = await page.evaluate(() => {
        const h = document.getElementById("workspace-home");
        return {
          scrollY: window.scrollY,
          offsetHeight: h ? h.offsetHeight : 0,
          stage: h ? h.dataset.journeyStage : "unknown",
          progress: h
            ? h.style.getPropertyValue("--journey-progress")
            : "unknown",
        };
      });
      throw new Error(
        `Failed to return to approach (scrollY=${diag.scrollY}, targetHeight=${diag.offsetHeight}, stage=${diag.stage}, progress=${diag.progress}): ${err.message}`,
      );
    }
    return "returned to approach";
  });

  await runStep("Opening preserves readable hero copy", async () => {
    await page.evaluate(() => {
      const home = document.getElementById("workspace-home");
      const track = Math.max(
        0,
        (home?.scrollHeight ?? window.innerHeight) - window.innerHeight,
      );
      window.scrollTo({ top: Math.round(track * 0.5), behavior: "instant" });
    });
    await page.waitForFunction(
      () =>
        document.getElementById("workspace-home")?.dataset.journeyStage ===
        "open",
      undefined,
      { timeout: 10000 },
    );
    // The scene changes stage before the 300 ms opacity transition settles.
    // Sample the stable composition the visitor sees after that transition.
    await page.waitForTimeout(360);
    const opacity = await page.locator("#home.lens-hero").evaluate((element) =>
      Number.parseFloat(window.getComputedStyle(element).opacity),
    );
    if (!Number.isFinite(opacity) || opacity < 0.8) {
      throw new Error(`hero opacity=${opacity}`);
    }
    return `opening copy opacity=${opacity}`;
  });

  await runStep("Wheel scroll advances to explore", async () => {
    const scrollDelta = await page.evaluate(() => {
      const h = document.getElementById("workspace-home");
      return Math.max(
        800,
        (h ? h.scrollHeight : 2000) - window.innerHeight + 100,
      );
    });
    await page.mouse.wheel(0, scrollDelta);
    await page.waitForFunction(
      () =>
        document.getElementById("workspace-home")?.dataset.journeyStage ===
        "explore",
      undefined,
      { timeout: 10000 },
    );
    return "advanced to explore";
  });

  // Reverse Return to Orbit Button
  const returnBtn = page.locator("#orbit-return");
  await runStep("Return to orbit button reaches approach stage", async () => {
    await returnBtn.click({ timeout: 5000 });
    await page.waitForFunction(
      () =>
        document.getElementById("workspace-home")?.dataset.journeyStage ===
        "approach",
      undefined,
      { timeout: 10000 },
    );
    return "returned to approach via button";
  });

  // Meaningful actual globe raycast click check while paused
  await runStep("Actual globe canvas click advances to explore", async () => {
    const vp = page.viewportSize() ?? { width: 1440, height: 900 };
    await page.mouse.click(vp.width * 0.72, vp.height * 0.55);
    await page.waitForFunction(
      () =>
        document.getElementById("workspace-home")?.dataset.journeyStage ===
        "explore",
      undefined,
      { timeout: 6000 },
    );
    await returnBtn.click({ timeout: 5000 });
    await page.waitForFunction(
      () =>
        document.getElementById("workspace-home")?.dataset.journeyStage ===
        "approach",
      undefined,
      { timeout: 6000 },
    );
    return "raycast click entered explore and natively returned to approach";
  });

  // Reduced Motion Emulation Enter
  await runStep("Reduced motion mode allows entering explore", async () => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await enterBtn.click({ timeout: 5000 });
    await page.waitForFunction(
      () =>
        document.getElementById("workspace-home")?.dataset.journeyStage ===
        "explore",
      undefined,
      { timeout: 10000 },
    );
    await page.emulateMedia({ reducedMotion: "no-preference" });
    return "explore reached under reduced motion";
  });

  // Projected Library Button Click -> Memory Library Route
  await runStep(
    "Projected Library button navigates to memory-library",
    async () => {
      const libraryLabel = page.locator(
        '#orbit-node-labels button:has-text("Memory Library")',
      );
      await libraryLabel.click({ timeout: 5000 });
      await page.waitForFunction(
        () => document.body.dataset.page === "memory-library",
        undefined,
        { timeout: 8000 },
      );
      const vis = await page.locator("#library-title").isVisible();
      if (!vis) throw new Error("Library title not visible after click");
      return "navigated to memory-library";
    },
  );

  // Menu Escape Key Closes and Returns Focus
  await runStep("Menu Escape closes and returns focus", async () => {
    const menuToggle = page.locator("#workspace-menu-toggle");
    await menuToggle.click({ timeout: 4000 });
    await page.waitForFunction(
      () => !document.getElementById("workspace-menu")?.hasAttribute("hidden"),
      undefined,
      { timeout: 4000 },
    );
    await page.keyboard.press("Escape");
    await page.waitForFunction(
      () => document.getElementById("workspace-menu")?.hasAttribute("hidden"),
      undefined,
      { timeout: 4000 },
    );
    const focusReturned = await page.evaluate(
      () => document.activeElement?.id === "workspace-menu-toggle",
    );
    if (!focusReturned)
      throw new Error("Focus did not return to workspace-menu-toggle");
    return "menu closed and focus returned";
  });

  // Desktop 1440x900: All 10 Routes Navigation
  const desktopRoutesDir = join(evidenceDir, "routes", "1440x900");
  mkdirSync(desktopRoutesDir, { recursive: true });
  for (const r of routes) {
    try {
      await navigateAndAssertRoute(page, r, "1440x900");
      await page.screenshot({
        path: join(desktopRoutesDir, `${r.id}.png`),
      });
    } catch (err) {
      check(`1440x900 route: ${r.id}`, false, err.message);
    }
  }
  await page.screenshot({
    path: join(evidenceDir, "desktop-nav-complete.png"),
  });

  // Dedicated WebGL Context Loss & Fallback Test
  await runStep(
    "WebGL context loss triggers fallback and navigation remains functional",
    async () => {
      await page.goto(`${baseUrl}/#home`);
      await page.waitForFunction(
        () =>
          document.getElementById("memory-lens-stage")?.dataset.webgl ===
          "ready",
        undefined,
        { timeout: 10000 },
      );
      const simulated = await page.evaluate(() => {
        const c = document.getElementById("memory-lens-canvas");
        const gl = c?.getContext("webgl2") || c?.getContext("webgl");
        const ext = gl?.getExtension("WEBGL_lose_context");
        if (ext) {
          ext.loseContext();
          return true;
        }
        return false;
      });
      if (!simulated)
        return "WEBGL_lose_context not supported in environment (skipped)";

      await page.waitForFunction(
        () =>
          document.getElementById("memory-lens-stage")?.dataset.webgl ===
          "fallback",
        undefined,
        { timeout: 8000 },
      );
      const fallbackVis = await page.locator(".lens-fallback").isVisible();
      const navStillWorks = await navigateAndAssertRoute(
        page,
        routes[9],
        "1440x900-fallback",
      );
      if (!fallbackVis || !navStillWorks)
        throw new Error(
          `fallbackVis=${fallbackVis} navStillWorks=${navStillWorks}`,
        );

      await page.evaluate(() => {
        const c = document.getElementById("memory-lens-canvas");
        const gl = c?.getContext("webgl2") || c?.getContext("webgl");
        gl?.getExtension("WEBGL_lose_context")?.restoreContext();
      });
      await page.waitForTimeout(500);
      return "fallback displayed and settings route operable";
    },
  );

  await context.close();

  // Mobile 390x844 Navigation & Reparenting
  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  await setupRoutingInterception(mobileContext, netState);
  const mobilePage = await mobileContext.newPage();
  trackPage(mobilePage);
  await mobilePage.goto(`${baseUrl}/#home`, {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });
  await mobilePage.waitForTimeout(400);

  await runStep(
    "Mobile <=1000px reparents primary nav into workspace-menu",
    async () => {
      const isReparented = await mobilePage.evaluate(() => {
        const menuInner = document.getElementById("workspace-menu-inner");
        const navGroup = document.querySelector(".nav-group-primary");
        return Boolean(menuInner && navGroup && menuInner.contains(navGroup));
      });
      if (!isReparented)
        throw new Error("nav-group-primary not inside workspace-menu-inner");
      return "nav-group-primary successfully reparented";
    },
  );

  const mobileRoutesDir = join(evidenceDir, "routes", "390x844");
  mkdirSync(mobileRoutesDir, { recursive: true });
  for (const r of routes) {
    try {
      await navigateAndAssertRoute(mobilePage, r, "390x844");
      await mobilePage.screenshot({
        path: join(mobileRoutesDir, `${r.id}.png`),
      });
    } catch (err) {
      check(`390x844 route: ${r.id}`, false, err.message);
    }
  }
  await mobilePage.screenshot({
    path: join(evidenceDir, "mobile-nav-complete.png"),
  });
  await mobileContext.close();

  // Global Security and Network Invariants
  check(
    "Astronaut GLB model requested and returned HTTP 200",
    netState.astronautStatus === 200,
    `status ${netState.astronautStatus}`,
  );
  check(
    "No CSP console errors or violations",
    netState.cspErrors.length === 0,
    netState.cspErrors.join("; "),
  );
  check(
    "No unexpected console errors",
    netState.unexpectedConsoleErrors.length === 0,
    netState.unexpectedConsoleErrors.join("; "),
  );
  check(
    "No unhandled page errors",
    netState.pageErrors.length === 0,
    netState.pageErrors.join("; "),
  );
  check(
    "Blocked local health probes without contacting user daemon",
    netState.blockedHealthProbes > 0,
    `${netState.blockedHealthProbes} probes intercepted`,
  );
  check(
    "Zero external network requests",
    netState.externalRequests === 0,
    `${netState.externalRequests} external requests`,
  );
} catch (err) {
  check("Fatal execution error", false, String(err));
} finally {
  if (browser) await browser.close();
  await new Promise((res) => server.close(res));
  writeFileSync(
    join(evidenceDir, "report.json"),
    JSON.stringify({ timestamp: new Date().toISOString(), results }, null, 2),
  );
}

const failed = results.filter((r) => !r.pass);
process.stdout.write(
  `\nOrbital E2E complete: ${results.length - failed.length} passed, ${failed.length} failed\n`,
);
if (failed.length > 0) {
  process.stderr.write(
    `Failures:\n${failed.map((f) => `  - ${f.name}: ${f.detail}`).join("\n")}\n`,
  );
  process.exit(1);
}
