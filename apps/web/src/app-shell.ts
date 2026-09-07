/**
 * Route-based App Shell for Memory Lens
 * Manages hash routing, active page states via [data-page-hidden], document titles,
 * aria-current attributes, focus management on explicit navigation, and auth boundary observers.
 */

export interface RouteConfig {
  id: string;
  title: string;
  pageElementId: string;
  navElementId: string;
  headingSelector: string;
}

const HOME_ROUTE: RouteConfig = {
  id: "home",
  title: "Home — MEMORI",
  pageElementId: "workspace-home",
  navElementId: "home-nav",
  headingSelector: "#home-headline",
};

const ROUTES: Record<string, RouteConfig> = {
  home: HOME_ROUTE,
  "signal-bridge": {
    id: "signal-bridge",
    title: "Connection — MEMORI",
    pageElementId: "connection-page",
    navElementId: "connection-nav",
    headingSelector: "#page-title",
  },
  "memory-library": {
    id: "memory-library",
    title: "Memory Library — MEMORI",
    pageElementId: "memory-library",
    navElementId: "memory-nav",
    headingSelector: "#library-title",
  },
  "review-inbox": {
    id: "review-inbox",
    title: "Review Inbox — MEMORI",
    pageElementId: "review-inbox",
    navElementId: "review-nav",
    headingSelector: "#review-title",
  },
  "assistant-profiles": {
    id: "assistant-profiles",
    title: "Assistant Profiles — MEMORI",
    pageElementId: "assistant-profiles",
    navElementId: "assistant-nav",
    headingSelector: "#assistant-title",
  },
  "activity-section": {
    id: "activity-section",
    title: "Activity — MEMORI",
    pageElementId: "activity-section",
    navElementId: "activity-nav",
    headingSelector: "#activity-title",
  },
  "handoff-workspace": {
    id: "handoff-workspace",
    title: "Handoffs — MEMORI",
    pageElementId: "handoff-workspace",
    navElementId: "handoff-nav",
    headingSelector: "#handoff-title",
  },
  recovery: {
    id: "recovery",
    title: "Recovery — MEMORI",
    pageElementId: "recovery",
    navElementId: "recovery-nav",
    headingSelector: "#recovery-title",
  },
  "context-passport": {
    id: "context-passport",
    title: "Context Passport — MEMORI",
    pageElementId: "context-passport",
    navElementId: "context-passport-nav",
    headingSelector: "#context-passport-title",
  },
  settings: {
    id: "settings",
    title: "Settings — MEMORI",
    pageElementId: "settings",
    navElementId: "settings-nav",
    headingSelector: "#settings-title",
  },
};

const DEFAULT_ROUTE_ID = "home";

function resolveRouteId(hash: string): string {
  const clean = hash.replace(/^#\/?/, "").trim();
  if (!clean || clean === "main-content") return DEFAULT_ROUTE_ID;
  if (Object.prototype.hasOwnProperty.call(ROUTES, clean)) {
    return clean;
  }
  return DEFAULT_ROUTE_ID;
}

let isDispatchingNav = false;
let genuineNavClick = false;
let isInitialized = false;
let isPageShow = false;

export function initAppShell(): void {
  const pageElements = Object.values(ROUTES)
    .map((r) => document.getElementById(r.pageElementId))
    .filter((el): el is HTMLElement => el !== null);

  // Monitor handoff workspace top-level hidden state so routed locked state stays truthful
  const handoffEl = document.getElementById("handoff-workspace");
  if (handoffEl) {
    const observer = new MutationObserver(() => {
      if (
        document.body.dataset.page === "handoff-workspace" &&
        handoffEl.hasAttribute("hidden")
      ) {
        handoffEl.removeAttribute("hidden");
      }
    });
    observer.observe(handoffEl, {
      attributes: true,
      attributeFilter: ["hidden"],
    });
  }

  const menuToggle = document.getElementById("workspace-menu-toggle");
  const workspaceMenu = document.getElementById("workspace-menu");
  const workspaceToggleText = menuToggle?.querySelector<HTMLElement>(
    ".toggle-text",
  );

  function labelWorkspaceToggle(config: RouteConfig): void {
    const label = config.title.replace(/\s+—\s+MEMORI$/, "");
    const compact = window.matchMedia("(max-width: 1000px)").matches;
    if (workspaceToggleText)
      workspaceToggleText.textContent = compact ? label : "Workspace";
    menuToggle?.setAttribute(
      "aria-label",
      `Open workspace menu. Current route: ${label}`,
    );
  }

  function closeWorkspaceMenu(returnFocus = false): void {
    if (!workspaceMenu || !menuToggle) return;
    if (workspaceMenu.hasAttribute("hidden")) return;
    workspaceMenu.setAttribute("hidden", "");
    menuToggle.setAttribute("aria-expanded", "false");
    workspaceMenu.removeAttribute("role");
    workspaceMenu.removeAttribute("aria-modal");
    workspaceMenu.removeAttribute("aria-label");
    if (returnFocus) {
      menuToggle.focus();
    }
  }

  function openWorkspaceMenu(): void {
    if (!workspaceMenu || !menuToggle) return;
    workspaceMenu.removeAttribute("hidden");
    menuToggle.setAttribute("aria-expanded", "true");
    if (window.matchMedia("(max-width: 1000px)").matches) {
      workspaceMenu.setAttribute("role", "dialog");
      workspaceMenu.setAttribute("aria-modal", "true");
      workspaceMenu.setAttribute("aria-label", "Workspace navigation");
    }
    const firstAction = workspaceMenu.querySelector<HTMLElement>(
      "#workspace-menu-close, a, button:not([disabled])",
    );
    firstAction?.focus();
  }

  function renderRoute(
    routeId: string,
    isInitial: boolean,
    allowSynthesis = true,
  ): void {
    const config: RouteConfig = ROUTES[routeId] ?? HOME_ROUTE;

    // Set active route attribute on body
    document.body.dataset.page = config.id;
    document.title = config.title;
    labelWorkspaceToggle(config);

    // Toggle [data-page-hidden] on top-level pages only
    for (const page of pageElements) {
      const isTarget = page.id === config.pageElementId;
      page.setAttribute("data-page-hidden", isTarget ? "false" : "true");
    }

    // Close workspace popover menu on route change
    closeWorkspaceMenu(false);

    // Ensure handoff workspace is visible if active
    if (config.id === "handoff-workspace" && handoffEl) {
      handoffEl.removeAttribute("hidden");
    }

    // Update aria-current="page" on primary navigation
    const navLinks = document.querySelectorAll<HTMLAnchorElement>(
      "header.top-rail nav a, .top-rail nav a",
    );
    for (const link of navLinks) {
      const href = link.getAttribute("href") ?? "";
      const targetRoute = href.replace(/^#\/?/, "").trim();
      if (
        targetRoute === config.id ||
        (config.id === "home" && (targetRoute === "" || targetRoute === "home"))
      ) {
        link.setAttribute("aria-current", "page");
      } else {
        link.removeAttribute("aria-current");
      }
    }

    // Fire existing loaders on nav elements only when synthesized (deep link/back/forward/external jump)
    // Avoid double dispatch after genuine nav click. Do not synthesize for context-passport.
    if (allowSynthesis && !isDispatchingNav && config.navElementId) {
      const navEl = document.getElementById(config.navElementId);
      if (
        navEl &&
        (config.id === "activity-section" ||
          config.id === "handoff-workspace" ||
          config.id === "recovery")
      ) {
        isDispatchingNav = true;
        try {
          navEl.dispatchEvent(
            new MouseEvent("click", {
              bubbles: false,
              cancelable: true,
            }),
          );
        } catch {
          // ignore
        } finally {
          isDispatchingNav = false;
        }
      }
    }

    // Prevent unwanted hidden focus from main nav handler when routing to context-passport
    if (config.id === "context-passport") {
      setTimeout(() => {
        const queueTitle = document.getElementById("assistant-queue-title");
        if (document.activeElement === queueTitle) {
          const passportTitle = document.getElementById(
            "context-passport-title",
          );
          passportTitle?.focus({ preventScroll: true });
        }
      }, 0);
    }

    // Focus heading on explicit user navigation (skip on initial load)
    if (!isInitial) {
      const targetPage = document.getElementById(config.pageElementId);
      if (targetPage) {
        const heading =
          targetPage.querySelector<HTMLElement>(config.headingSelector) ??
          targetPage.querySelector<HTMLElement>("h1, h2, h3, [tabindex]");
        if (heading) {
          if (!heading.hasAttribute("tabindex")) {
            heading.setAttribute("tabindex", "-1");
          }
          heading.focus({ preventScroll: true });
        }
      }
    }

    scrollToTopForRoute(config.id);
  }

  function scrollToTopForRoute(expectedRouteId: string): void {
    const runScroll = () => {
      if (
        document.body.dataset.page === expectedRouteId &&
        window.location.hash !== "#main-content"
      ) {
        window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
      }
    };

    runScroll();
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        runScroll();
      });
    });
    setTimeout(runScroll, 0);
  }

  // Intercept primary nav clicks to track genuine navigation and avoid double dispatch
  const primaryNav = document.querySelector(
    "header.top-rail nav, .top-rail nav",
  );
  if (primaryNav) {
    primaryNav.addEventListener("click", (e) => {
      const target = (e.target as HTMLElement).closest("a");
      if (!target) return;
      const href = target.getAttribute("href");
      if (href && href.startsWith("#")) {
        const clean = href.replace(/^#\/?/, "").trim();
        if (clean === "main-content") return;
        genuineNavClick = true;
        const routeId = resolveRouteId(href);
        if (
          window.location.hash === `#${routeId}` ||
          (routeId === "home" &&
            (!window.location.hash ||
              window.location.hash === "#home" ||
              window.location.hash === "#"))
        ) {
          genuineNavClick = false;
          renderRoute(routeId, false, false);
          scrollToTopForRoute(routeId);
        }
      }
    });
  }

  // Workspace menu interactions (toggle, Escape, click-outside, close button)
  const menuClose = document.getElementById("workspace-menu-close");
  if (menuClose) {
    menuClose.addEventListener("click", () => {
      closeWorkspaceMenu(true);
    });
  }

  // Reparent original .nav-group-primary on <=1000px into workspace-menu-inner
  const mediaQuery = window.matchMedia("(max-width: 1000px)");
  const navGroupPrimary =
    document.querySelector<HTMLElement>(".nav-group-primary");
  const navLinksWrap = document.querySelector<HTMLElement>(".nav-links-wrap");
  const workspaceMenuInner =
    document.getElementById("workspace-menu-inner") ||
    document.querySelector<HTMLElement>(".workspace-menu-inner");

  function syncNavReparenting(): void {
    if (!navGroupPrimary || !workspaceMenuInner || !navLinksWrap || !menuToggle)
      return;
    if (mediaQuery.matches) {
      if (!workspaceMenuInner.contains(navGroupPrimary)) {
        const heading = workspaceMenuInner.querySelector(".menu-heading");
        workspaceMenuInner.insertBefore(
          navGroupPrimary,
          heading || workspaceMenuInner.firstChild,
        );
      }
    } else {
      if (navGroupPrimary.parentElement !== navLinksWrap) {
        navLinksWrap.insertBefore(navGroupPrimary, menuToggle);
      }
      if (workspaceMenu) {
        workspaceMenu.removeAttribute("role");
        workspaceMenu.removeAttribute("aria-modal");
        workspaceMenu.removeAttribute("aria-label");
      }
    }
    labelWorkspaceToggle(
      ROUTES[document.body.dataset.page ?? DEFAULT_ROUTE_ID] ?? HOME_ROUTE,
    );
  }

  if (typeof mediaQuery.addEventListener === "function") {
    mediaQuery.addEventListener("change", syncNavReparenting);
  } else {
    // Legacy Safari fallback
    (mediaQuery as MediaQueryList).addListener(syncNavReparenting);
  }
  syncNavReparenting();

  if (menuToggle && workspaceMenu) {
    menuToggle.addEventListener("click", (e) => {
      e.stopPropagation();
      const isExpanded = menuToggle.getAttribute("aria-expanded") === "true";
      if (isExpanded) {
        closeWorkspaceMenu(false);
      } else {
        openWorkspaceMenu();
      }
    });

    document.addEventListener("keydown", (e) => {
      if (menuToggle.getAttribute("aria-expanded") !== "true") return;

      if (e.key === "Escape") {
        closeWorkspaceMenu(true);
        return;
      }

      if (e.key === "Tab" && mediaQuery.matches) {
        const focusable = Array.from(
          workspaceMenu.querySelectorAll<HTMLElement>(
            "#workspace-menu-close, a[href]:not([disabled]), button:not([disabled])",
          ),
        ).filter(
          (el) =>
            el.offsetWidth > 0 ||
            el.offsetHeight > 0 ||
            el.getClientRects().length > 0,
        );

        if (focusable.length === 0) return;
        const firstEl = focusable[0];
        const lastEl = focusable[focusable.length - 1];
        if (!firstEl || !lastEl) return;

        if (e.shiftKey) {
          if (
            document.activeElement === firstEl ||
            !workspaceMenu.contains(document.activeElement)
          ) {
            e.preventDefault();
            lastEl.focus();
          }
        } else {
          if (
            document.activeElement === lastEl ||
            !workspaceMenu.contains(document.activeElement)
          ) {
            e.preventDefault();
            firstEl.focus();
          }
        }
      }
    });

    document.addEventListener("click", (e) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        !workspaceMenu.contains(target) &&
        !menuToggle.contains(target)
      ) {
        closeWorkspaceMenu(false);
      }
    });
  }

  // Stage controls toggling safe and DOM inert in journey stages
  const homeSection = document.getElementById("workspace-home");
  const exploreOverlay = document.getElementById("orbit-explore-overlay");
  const heroContent = document.querySelector<HTMLElement>(".hero-content");
  if (homeSection && exploreOverlay) {
    const updateStageInert = () => {
      const stage = homeSection.dataset.journeyStage;
      if (stage === "explore") {
        exploreOverlay.removeAttribute("inert");
        if (heroContent) heroContent.setAttribute("inert", "");
      } else {
        exploreOverlay.setAttribute("inert", "");
        if (heroContent) heroContent.removeAttribute("inert");
      }
    };
    updateStageInert();
    const journeyObserver = new MutationObserver(() => {
      updateStageInert();
    });
    journeyObserver.observe(homeSection, {
      attributes: true,
      attributeFilter: ["data-journey-stage"],
    });
  }

  // Wire explore bottom bar actions
  const orbitAll = document.getElementById("orbit-all");
  if (orbitAll) {
    orbitAll.addEventListener("click", () => {
      window.location.hash = "#memory-library";
      const searchInput = document.getElementById(
        "memory-search-input",
      ) as HTMLInputElement | null;
      if (searchInput && !searchInput.disabled) {
        searchInput.value = "";
        searchInput.dispatchEvent(new Event("input", { bubbles: true }));
        searchInput.dispatchEvent(new Event("change", { bubbles: true }));
      }
      const typeFilter = document.getElementById(
        "memory-type-filter",
      ) as HTMLSelectElement | null;
      if (typeFilter && !typeFilter.disabled) {
        typeFilter.value = "";
        typeFilter.dispatchEvent(new Event("change", { bubbles: true }));
      }
      const statusFilter = document.getElementById(
        "memory-status-filter",
      ) as HTMLSelectElement | null;
      if (statusFilter && !statusFilter.disabled) {
        statusFilter.value = "";
        statusFilter.dispatchEvent(new Event("change", { bubbles: true }));
      }
      const sensitivityFilter = document.getElementById(
        "memory-sensitivity-filter",
      ) as HTMLSelectElement | null;
      if (sensitivityFilter && !sensitivityFilter.disabled) {
        sensitivityFilter.value = "";
        sensitivityFilter.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });
  }

  const orbitSearch = document.getElementById("orbit-search");
  if (orbitSearch) {
    orbitSearch.addEventListener("click", () => {
      const searchInput = document.getElementById(
        "memory-search-input",
      ) as HTMLInputElement | null;
      const isUnlocked = Boolean(searchInput && !searchInput.disabled);
      const targetRoute = isUnlocked ? "memory-library" : "signal-bridge";

      if (window.location.hash !== `#${targetRoute}`) {
        window.location.hash = `#${targetRoute}`;
      }

      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (document.body.dataset.page === targetRoute) {
            if (isUnlocked && searchInput) {
              searchInput.focus();
            } else {
              const ownerInput = document.getElementById("owner-credential");
              ownerInput?.focus();
            }
          }
        });
      });
    });
  }

  // Intercept context passport nav in capture phase to prevent main.ts unconditionally focusing hidden assistant queue
  const contextPassportNav = document.getElementById("context-passport-nav");
  if (contextPassportNav) {
    contextPassportNav.addEventListener(
      "click",
      (e) => {
        e.stopImmediatePropagation();
        genuineNavClick = true;
        if (window.location.hash === "#context-passport") {
          genuineNavClick = false;
          renderRoute("context-passport", false, false);
          scrollToTopForRoute("context-passport");
        } else {
          window.location.hash = "#context-passport";
        }
      },
      true,
    );
  }

  // Intercept skip link and fragment clicks to preserve route and focus element
  document.addEventListener("click", (e) => {
    const target = (e.target as HTMLElement).closest<HTMLAnchorElement>(
      "a[href^='#']",
    );
    if (!target) return;
    const href = target.getAttribute("href") ?? "";
    const clean = href.replace(/^#\/?/, "").trim();
    if (clean === "main-content") {
      e.preventDefault();
      const mainEl = document.getElementById("main-content");
      if (mainEl) {
        if (!mainEl.hasAttribute("tabindex"))
          mainEl.setAttribute("tabindex", "-1");
        mainEl.focus();
      }
      try {
        history.replaceState(null, "", "#main-content");
      } catch {
        // ignore
      }
    }
  });

  // Handle hashchange for native back/forward & jump navigation
  window.addEventListener("hashchange", () => {
    const hash = window.location.hash;
    const clean = hash.replace(/^#\/?/, "").trim();
    if (clean === "main-content") {
      const mainEl = document.getElementById("main-content");
      if (mainEl) {
        if (!mainEl.hasAttribute("tabindex"))
          mainEl.setAttribute("tabindex", "-1");
        mainEl.focus();
      }
      return;
    }
    const routeId = resolveRouteId(hash);
    const wasGenuine = genuineNavClick;
    genuineNavClick = false;
    renderRoute(routeId, false, !wasGenuine);
  });

  let hasOwnerSession = false;
  window.addEventListener("memori-owner-session-opened", () => {
    hasOwnerSession = true;
  });

  // Safe reveal of connection page synchronously without heading focus on active owner session loss
  window.addEventListener("memori-owner-session-cleared", () => {
    if (!hasOwnerSession) return;
    hasOwnerSession = false;
    if (document.body.dataset.page === "signal-bridge") return;
    try {
      history.replaceState(null, "", "#signal-bridge");
    } catch {
      // ignore
    }
    renderRoute("signal-bridge", true, false);
  });

  // Focusin listener to safely reveal connection page when owner auth credential receives focus
  document.addEventListener("focusin", (e) => {
    if (!isInitialized) return;
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (
      target.id === "owner-credential" ||
      target.closest("#connection-page #owner-form")
    ) {
      if (document.body.dataset.page !== "signal-bridge") {
        try {
          history.replaceState(null, "", "#signal-bridge");
        } catch {
          // ignore
        }
        renderRoute("signal-bridge", true, false);
      }
    }
  });

  // Initial routing
  const initialRouteId = resolveRouteId(window.location.hash);
  if (!window.location.hash || window.location.hash === "#") {
    try {
      history.replaceState(null, "", "#home");
    } catch {
      window.location.hash = "#home";
    }
  }
  renderRoute(initialRouteId, true, false);
  scrollToTopForRoute(initialRouteId);

  if (document.readyState !== "complete") {
    window.addEventListener(
      "load",
      () => {
        scrollToTopForRoute(document.body.dataset.page || initialRouteId);
      },
      { once: true },
    );
  }

  setTimeout(() => {
    isInitialized = true;
  }, 0);
}
