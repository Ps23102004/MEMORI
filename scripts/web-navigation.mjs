/**
 * Shared navigation helpers for responsive liquid glass nav in E2E tests.
 */

function extractHashRoute(href) {
  if (!href || typeof href !== "string") return null;
  const hashIndex = href.indexOf("#");
  if (hashIndex === -1) return null;
  const hash = href
    .slice(hashIndex + 1)
    .replace(/^\//, "")
    .split("?")[0]
    .trim();
  return hash && /^[a-zA-Z0-9_-]+$/.test(hash) ? hash : null;
}

async function getExpectedRoute(target) {
  try {
    const targetEl = target.first ? target.first() : target;
    let href = await targetEl.getAttribute("href").catch(() => null);
    if (!href) {
      href = await targetEl
        .evaluate(
          (el) =>
            el.getAttribute("href") || el.closest("a")?.getAttribute("href"),
        )
        .catch(() => null);
    }
    return extractHashRoute(href);
  } catch {
    return null;
  }
}

async function waitForPendingHashRoute(page) {
  try {
    await page.waitForFunction(
      () => {
        const hash = window.location.hash;
        if (!hash || hash === "#") return true;
        const route = hash.slice(1).replace(/^\//, "").split("?")[0].trim();
        if (!route || !/^[a-zA-Z0-9_-]+$/.test(route)) return true;
        return document.body.dataset.page === route;
      },
      null,
      { timeout: 10000 },
    );
  } catch {
    // Preserve other selectors / non-route states
  }
}

async function waitForRouteSettled(page, expectedRoute) {
  await page.waitForFunction(
    (route) => {
      if (document.body.dataset.page !== route) {
        return false;
      }
      const toggle = document.querySelector("#workspace-menu-toggle");
      if (toggle && toggle.getAttribute("aria-expanded") === "true") {
        return false;
      }
      const menu =
        (toggle?.getAttribute("aria-controls")
          ? document.getElementById(toggle.getAttribute("aria-controls"))
          : null) ||
        document.querySelector(
          "#workspace-menu, [data-workspace-menu], .workspace-menu",
        );
      if (menu && toggle) {
        const toggleVisible = !!(
          toggle.offsetWidth ||
          toggle.offsetHeight ||
          toggle.getClientRects().length
        );
        if (
          toggleVisible &&
          !menu.hidden &&
          getComputedStyle(menu).display !== "none"
        ) {
          return false;
        }
      }
      return true;
    },
    expectedRoute,
    { timeout: 10000 },
  );
}

export async function ensureNavigationVisible(page, selector) {
  await waitForPendingHashRoute(page);
  const target =
    typeof selector === "string" ? page.locator(selector) : selector;
  const isVisible = await target.isVisible().catch(() => false);
  if (!isVisible) {
    const toggle = page.locator("#workspace-menu-toggle");
    if (await toggle.isVisible().catch(() => false)) {
      await toggle.click();
    }
  }
  await target.waitFor({ state: "visible", timeout: 10000 });
  return target;
}

export async function clickNavigation(page, selector) {
  const target = await ensureNavigationVisible(page, selector);
  const expectedRoute = await getExpectedRoute(target);
  await target.click();
  if (expectedRoute) {
    await waitForRouteSettled(page, expectedRoute);
  }
  return target;
}
