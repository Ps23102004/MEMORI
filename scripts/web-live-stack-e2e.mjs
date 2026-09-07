/**
 * Verifies the actual configured local preview. It never supplies an owner
 * bearer or requests owner data: the assertions stop at health, local-model
 * discovery, route mechanics, and the owner-entry focus handoff.
 */

import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const evidenceDir = join(repositoryRoot, ".tmp", "live-stack-e2e");
mkdirSync(evidenceDir, { recursive: true });

function exactLoopbackOrigin(value, label) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${label} must be an exact HTTP loopback URL`);
  }
  const hostname = parsed.hostname.replace(/^\[|\]$/g, "");
  if (
    parsed.protocol !== "http:" ||
    !["127.0.0.1", "localhost", "::1"].includes(hostname) ||
    parsed.port === "" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.pathname !== "/" ||
    parsed.search !== "" ||
    parsed.hash !== ""
  )
    throw new Error(`${label} must be an exact HTTP loopback URL`);
  return parsed.origin;
}

function expect(value, message) {
  if (!value) throw new Error(message);
}

const webUrl = exactLoopbackOrigin(
  process.env.MEMORI_WEB_BASE ?? "http://127.0.0.1:4176",
  "MEMORI_WEB_BASE",
);
const runtimeResponse = await fetch(`${webUrl}/runtime-config.json`, {
  redirect: "error",
});
expect(runtimeResponse.ok, "runtime config is unavailable");
const runtimeConfig = await runtimeResponse.json();
expect(
  runtimeConfig !== null &&
    typeof runtimeConfig === "object" &&
    !Array.isArray(runtimeConfig) &&
    Object.keys(runtimeConfig).length === 1 &&
    typeof runtimeConfig.daemonUrl === "string",
  "runtime config did not publish exactly one local daemon URL",
);
const daemonUrl = exactLoopbackOrigin(
  runtimeConfig.daemonUrl,
  "runtime daemon URL",
);

const routes = [
  {
    selector: "#memory-nav",
    routeId: "memory-library",
    guideId: "memory-library",
    name: "Library",
  },
  {
    selector: "#review-nav",
    routeId: "review-inbox",
    guideId: "review-inbox",
    name: "Review",
  },
  {
    selector: "#assistant-nav",
    routeId: "assistant-profiles",
    guideId: "assistant-profiles",
    name: "Assistants",
  },
  {
    selector: "#activity-nav",
    routeId: "activity-section",
    guideId: "activity-section",
    name: "Activity",
  },
  {
    selector: "#handoff-nav",
    routeId: "handoff-workspace",
    guideId: "handoff-workspace",
    name: "Handoffs",
  },
  {
    selector: "#recovery-nav",
    routeId: "recovery",
    guideId: "recovery",
    name: "Recovery",
  },
  {
    selector: "#context-passport-nav",
    routeId: "context-passport",
    guideId: "context-passport",
    name: "Context Passport",
  },
  {
    selector: "#settings-nav",
    routeId: "settings",
    guideId: "settings",
    name: "Settings",
  },
  {
    selector: "#connection-nav",
    routeId: "signal-bridge",
    guideId: "connection-page",
    name: "Connection",
  },
];

async function selectRoute(page, selector, routeId) {
  const nav = page.locator(selector);
  if (!(await nav.isVisible().catch(() => false))) {
    await page.locator("#workspace-menu-toggle").click({ timeout: 5_000 });
    await nav.waitFor({ state: "visible", timeout: 5_000 });
  }
  process.stdout.write(`    navigating to ${routeId}\n`);
  await nav.click({ timeout: 5_000, noWaitAfter: true });
  process.stdout.write(`    clicked ${routeId}\n`);
  await page.waitForFunction(
    (id) => document.body.dataset.page === id && window.location.hash === `#${id}`,
    routeId,
    { timeout: 8_000 },
  );
  process.stdout.write(`    routed to ${routeId}\n`);
}

async function verifyViewport(browser, name, viewport) {
  process.stdout.write(`Checking ${name} live preview…\n`);
  const page = await browser.newPage({ viewport });
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));
  try {
    await page.goto(`${webUrl}/index.html#signal-bridge`, {
      waitUntil: "domcontentloaded",
    });
    await page.waitForFunction(
      () => document.body.dataset.healthState === "available",
      undefined,
      { timeout: 10_000 },
    );
    expect(
      (await page.locator("#daemon-address").inputValue()) === daemonUrl,
      `${name}: configured daemon address was not applied`,
    );
    expect(
      (await page.locator("#status-title").textContent())?.trim() ===
        "Local route available",
      `${name}: health does not render as available`,
    );

    const panel = page.locator("#local-brain-panel[data-state=ready]");
    await panel.waitFor({ state: "visible", timeout: 10_000 });
    await panel.scrollIntoViewIfNeeded();
    const [panelBox, headerBox, healthBox, ownerBox] = await Promise.all([
      panel.boundingBox(),
      page.locator("#app-header").boundingBox(),
      page.locator("#health-form").boundingBox(),
      page.locator("#owner-form").boundingBox(),
    ]);
    expect(
      panelBox !== null &&
        headerBox !== null &&
        panelBox.y >= headerBox.y + headerBox.height - 4,
      `${name}: local model panel is clipped beneath the fixed header`,
    );
    expect(
      healthBox !== null &&
        ownerBox !== null &&
        panelBox !== null &&
        healthBox.y < panelBox.y &&
        panelBox.y < ownerBox.y,
      `${name}: model selection is not between health verification and owner unlock`,
    );

    const detected = page.locator(
      ".local-brain-model-card[data-detected=true]",
    );
    expect(
      (await detected.count()) === 2,
      `${name}: expected both approved Gemma models`,
    );
    for (let index = 0; index < 2; index++)
      expect(
        !(await detected.nth(index).isDisabled()),
        `${name}: an installed Gemma model is disabled`,
      );
    const gemma2b = page.getByRole("radio", { name: /Gemma 2B/ });
    await gemma2b.click();
    await page.waitForFunction(
      () =>
        document
          .querySelector(".local-brain-model-card[aria-label^='Gemma 2B']")
          ?.getAttribute("data-selected") === "true",
      undefined,
      { timeout: 4_000 },
    );
    expect(
      (await page
        .locator(".local-brain-model-card[aria-label^='Gemma 2B']")
        .getAttribute("aria-checked")) === "true",
      `${name}: selected Gemma 2B state is not exposed`,
    );
    expect(
      (await page.evaluate(() =>
        localStorage.getItem("memori.local-brain.preference.v1"),
      )) === "gemma4:e2b-mlx",
      `${name}: selected model preference is not the approved 2B tag`,
    );
    await page.screenshot({
      path: join(evidenceDir, `${name}-connection.png`),
      fullPage: true,
    });
    await page.evaluate(() => {
      document.documentElement.dataset.localBrainClearObserved = "false";
      window.addEventListener("memori-local-brain-preference", (event) => {
        const detail = event instanceof CustomEvent ? event.detail : undefined;
        if (detail?.model === undefined)
          document.documentElement.dataset.localBrainClearObserved = "true";
      });
    });
    let abortLocalBrainProbe = true;
    const localBrainRoute = async (route) => {
      if (abortLocalBrainProbe) await route.abort("failed");
      else await route.continue();
    };
    await page.route("**/local-brain", localBrainRoute);
    await page.getByRole("button", { name: "Test local brain" }).click();
    await page
      .locator('#local-brain-panel[data-state="error"]')
      .waitFor({ state: "attached", timeout: 4_000 });
    expect(
      (await page.evaluate(() =>
        localStorage.getItem("memori.local-brain.preference.v1"),
      )) === null,
      `${name}: failed probe retained a local brain preference`,
    );
    expect(
      (await page.locator('.local-brain-model-card[data-selected="true"]').count()) ===
        0,
      `${name}: failed probe left a model visibly selected`,
    );
    expect(
      (await page.evaluate(
        () => document.documentElement.dataset.localBrainClearObserved,
      )) === "true",
      `${name}: failed probe did not publish preference clearing`,
    );
    abortLocalBrainProbe = false;
    await page.unroute("**/local-brain", localBrainRoute);
    process.stdout.write(`  ${name}: local runtime verified\n`);

    for (const route of routes) {
      process.stdout.write(`  ${name}: opening ${route.name}…\n`);
      await selectRoute(page, route.selector, route.routeId);
      const guide = page.locator(`[data-guide-for="${route.guideId}"]`);
      await guide.scrollIntoViewIfNeeded();
      if (route.routeId === "memory-library") {
        expect(
          await page.locator("#memory-search-input").isDisabled(),
          `${name}: locked Library search must remain owner-protected`,
        );
        const unlockLibrary = page.getByRole("button", {
          name: "Open secure connection",
        });
        expect(
          await unlockLibrary.isVisible(),
          `${name}: locked Library has no direct connection path`,
        );
        await unlockLibrary.click();
        await page.waitForFunction(
          () => document.body.dataset.page === "signal-bridge",
          undefined,
          { timeout: 8_000 },
        );
        await page.waitForFunction(
          () => document.activeElement?.id === "owner-credential",
          undefined,
          { timeout: 1_000 },
        );
        await page.waitForTimeout(100);
        await selectRoute(page, "#memory-nav", "memory-library");
      }
      const activeGuide = page.locator(
        `[data-guide-for="${route.guideId}"]`,
      );
      await activeGuide.scrollIntoViewIfNeeded();
      const phases = activeGuide.getByRole("tab");
      expect(
        (await phases.count()) >= 3,
        `${name}: ${route.name} has too few route phases`,
      );
      const secondPhase = phases.nth(1);
      await secondPhase.click();
      await page.waitForFunction(
        ({ route, phase }) =>
          document.querySelector(`[data-guide-for="${route}"]`)?.dataset
            .phase === phase,
        { route: route.guideId, phase: "2" },
        { timeout: 2_000 },
      );
      expect(
        (await secondPhase.getAttribute("aria-selected")) === "true",
        `${name}: ${route.name} phase selection is not exposed`,
      );
      const thirdPhase = phases.nth(2);
      await secondPhase.press("ArrowRight");
      await page.waitForFunction(
        ({ route, phase }) =>
          document.querySelector(`[data-guide-for="${route}"]`)?.dataset
            .phase === phase,
        { route: route.guideId, phase: "3" },
        { timeout: 2_000 },
      );
      expect(
        (await thirdPhase.getAttribute("aria-selected")) === "true",
        `${name}: ${route.name} does not expose keyboard phase changes`,
      );
      const sceneInspect = page.locator("#route-scene-inspect");
      expect(
        await sceneInspect.isVisible(),
        `${name}: ${route.name} has no visible route-scene control`,
      );
      await sceneInspect.click();
      await page.waitForFunction(
        () => document.activeElement?.getAttribute("role") === "tab",
        undefined,
        { timeout: 2_000 },
      );
      process.stdout.write(`    ${name}: ${route.name} atlas changed phase and focused its live scene control\n`);
    }
    expect(
      pageErrors.length === 0,
      `${name}: browser errors: ${pageErrors.join(" | ")}`,
    );
    process.stdout.write(`✓ ${name} live preview\n`);
  } finally {
    await page.context().close();
  }
}

let browser;
try {
  process.stdout.write(`Starting live preview verification: ${webUrl}\n`);
  try {
    browser = await chromium.launch({ headless: true, channel: "chrome" });
  } catch {
    browser = await chromium.launch({ headless: true });
  }
  await verifyViewport(browser, "desktop", { width: 1440, height: 900 });
  await verifyViewport(browser, "mobile", { width: 390, height: 844 });
  process.stdout.write(`Live preview verified: ${webUrl} -> ${daemonUrl}\n`);
} finally {
  await browser?.close();
}
