import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { assert, describe, it } from "@memori/testkit";

const repositoryRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(repositoryRoot, "apps/web/index.html"), "utf8");
const css = readFileSync(
  join(repositoryRoot, "apps/web/src/styles.css"),
  "utf8",
);
const main = readFileSync(join(repositoryRoot, "apps/web/src/main.ts"), "utf8");
const webServer = readFileSync(
  join(repositoryRoot, "scripts/serve-web.mjs"),
  "utf8",
);

describe(
  "web health shell: static accessibility and truth contracts",
  () => {
    it("keeps the auditable Meter Bridge direction contract first in body", () => {
      assert.ok(
        /<body>\s*<!--[\s\S]*?8566ec1a[\s\S]*?FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, and DESIGN\.md[\s\S]*?-->/.test(
          html,
        ),
      );
      assert.ok(html.includes("THESIS: One visible local route"));
      assert.ok(html.includes("FORM: Meter Bridge, ordered option 2"));
    });

    it("provides a skip link and semantic page landmarks", () => {
      assert.ok(html.includes('class="skip-link" href="#main-content"'));
      assert.ok(html.includes('<header class="top-rail">'));
      assert.ok(html.includes('<nav aria-label="Primary">'));
      assert.ok(html.includes('<main id="main-content" tabindex="-1">'));
      assert.ok(html.includes("<footer>"));
      assert.ok(html.includes('<h1 id="page-title">Vault status</h1>'));
      assert.ok(html.includes('<h2 id="bridge-title">Local signal route</h2>'));
    });

    it("labels the health form and announces state changes politely", () => {
      assert.ok(
        html.includes('<label for="daemon-address">Daemon address</label>'),
      );
      assert.ok(html.includes('aria-describedby="address-note"'));
      assert.ok(
        /role="status"\s+aria-live="polite"\s+aria-atomic="true"/.test(html),
      );
      assert.ok(
        html.includes('aria-label="Browser to daemon to vault health route"'),
      );
      assert.ok(html.includes('<button id="retry" type="submit">'));
    });

    it("keeps the owner bearer ceremony explicit, inline, and constrained", () => {
      assert.ok(
        /<div[\s\S]*?id="owner-form"[\s\S]*?class="owner-form"/.test(html),
      );
      assert.ok(
        html.includes('<label for="owner-credential">Owner bearer</label>'),
      );
      assert.ok(html.includes('id="owner-credential"'));
      assert.ok(html.includes('type="password"'));
      assert.ok(html.includes('minlength="32"'));
      assert.ok(html.includes('maxlength="1024"'));
      assert.ok(html.includes('pattern="[!-~]{32,1024}"'));
      assert.ok(html.includes('autocomplete="off"'));
      assert.ok(html.includes("visible printable ASCII characters"));
      assert.ok(html.includes('<button id="owner-unlock" type="button">'));
      assert.ok(html.includes('<button id="owner-lock" type="button"'));
      assert.ok(!html.includes('name="owner-credential"'));
      assert.ok(!html.includes('id="owner-form" method='));
      assert.ok(!html.includes("<dialog"));
    });

    it("defines visible focus and minimum action target contracts", () => {
      assert.ok(css.includes(":focus-visible"));
      assert.ok(css.includes("outline: 3px solid var(--focus)"));
      assert.ok(/button,\ninput,\nselect\s*\{\n\s*min-height: 44px;/.test(css));
      assert.ok(css.includes("min-height: 44px;"));
      assert.ok(css.includes(".skip-link:focus"));
    });

    it("supports system, light, dark, high-contrast, and reduced behaviors", () => {
      for (const value of ['value="system"', 'value="light"', 'value="dark"'])
        assert.ok(html.includes(value));
      assert.ok(html.includes('id="high-contrast"'));
      assert.ok(html.includes('id="reduced-transparency"'));
      assert.ok(html.includes('id="reduced-motion"'));
      assert.ok(css.includes(':root[data-high-contrast="true"]'));
      assert.ok(css.includes(':root[data-reduced-transparency="true"]'));
      assert.ok(css.includes(':root[data-reduced-motion="true"]'));
      assert.ok(css.includes("@media (prefers-reduced-motion: reduce)"));
      assert.ok(css.includes("@media (prefers-color-scheme: dark)"));
    });

    it("keeps all required health states recoverable through retry", () => {
      for (const state of [
        '"loading"',
        '"available"',
        '"degraded"',
        '"vault-unavailable"',
        '"unreachable"',
        '"timeout"',
        '"http-error"',
        '"too-large"',
        '"malformed"',
      ])
        assert.ok(main.includes(state), `missing state ${state}`);
      assert.ok(main.includes('form.addEventListener("submit"'));
      assert.ok(main.includes("void checkHealth()"));
      assert.ok(html.includes("Retry health check"));
    });

    it("models stable owner session states without exposing product actions", () => {
      for (const state of [
        '"locked"',
        '"ready"',
        '"health-required"',
        '"opening"',
        '"unlocked"',
        '"invalid-address"',
        '"unsafe-page"',
        '"origin-mismatch"',
        '"service-worker-controlled"',
        '"credential-refused"',
        '"authentication-rejected"',
        '"request-rejected"',
        '"unreachable"',
        '"timeout"',
        '"too-large"',
        '"malformed"',
        '"cancelled"',
        '"unknown"',
      ])
        assert.ok(main.includes(state), `missing owner state ${state}`);
      assert.ok(html.includes("Owner workflows stay locked"));
      assert.ok(html.includes("Still unavailable"));
      assert.ok(!html.includes(">Verify"));
      assert.ok(!html.includes(">Rebuild"));
      assert.ok(!html.includes("owner-verify"));
      assert.ok(!html.includes("owner-rebuild"));
    });

    it("requires unchanged health verification before owner unlock", () => {
      assert.ok(
        main.includes("import {\\n  openBrowserOwnerSession,") ||
          main.includes("openBrowserOwnerSession"),
      );
      assert.ok(main.includes("normalizeBrowserLoopbackBaseUrl"));
      assert.ok(main.includes("let lastVerifiedHealthBase"));
      assert.ok(
        main.includes("const submittedBase = normalizeBrowserLoopbackBaseUrl"),
      );
      assert.ok(main.includes("lastVerifiedHealthBase = submittedBase"));
      assert.ok(main.includes("if (lastVerifiedHealthBase !== base)"));
      assert.ok(main.includes('renderOwnerState("health-required")'));
      assert.ok(main.includes("fetchBrowserHealth(submittedAddress"));
    });

    it("passes page origin and actual service-worker controller state", () => {
      assert.ok(main.includes("window.location.origin"));
      assert.ok(main.includes("serviceWorkerControlled()"));
      assert.ok(main.includes('"serviceWorker" in navigator'));
      assert.ok(main.includes("navigator.serviceWorker.controller !== null"));
      assert.ok(
        main.includes("serviceWorkerControlled: serviceWorkerControlled()"),
      );
      assert.ok(
        main.includes(
          'navigator.serviceWorker.addEventListener("controllerchange"',
        ),
      );
    });

    it("ships the IPv6 listener through localhost without weakening CSP", () => {
      assert.ok(
        webServer.includes(
          'const browserHost = host === "::1" ? "localhost" : host;',
        ),
      );
      assert.ok(
        webServer.includes(
          "connect-src 'self' http://127.0.0.1:* http://localhost:*",
        ),
      );
      assert.ok(!webServer.includes("http://[::1]"));
      assert.ok(!/connect-src[^;]*\shttp:(?:\s|;)/.test(webServer));
      assert.ok(main.includes('window.location.hostname === "localhost"'));
      assert.ok(main.includes('address.value = "http://localhost:8787"'));
    });

    it("locks and aborts owner authority on explicit and lifecycle exits", () => {
      assert.ok(main.includes('ownerLock.addEventListener("click"'));
      assert.ok(main.includes('address.addEventListener("input"'));
      assert.ok(main.includes('window.addEventListener("pagehide"'));
      assert.ok(main.includes('window.addEventListener("pageshow"'));
      assert.ok(main.includes("event.persisted"));
      assert.ok(main.includes('addEventListener("controllerchange"'));
      assert.ok(main.includes("activeOwnerRequest?.abort()"));
      assert.ok(main.includes("session?.close()"));
      assert.ok(main.includes("session.onClose"));
      assert.ok(main.includes("if (activeOwnerRequest !== request)"));
      assert.ok(main.includes("if (result.ok) result.value.session.close()"));
      const lockStart = main.indexOf("function lockOwnerSession(");
      const lockEnd = main.indexOf("function renderState(", lockStart);
      assert.ok(lockStart >= 0 && lockEnd > lockStart);
      assert.ok(
        main.slice(lockStart, lockEnd).includes('ownerCredential.value = "";'),
      );
    });

    it("preserves the finish-review corrections", () => {
      for (const copy of [
        "Health request rejected",
        "Health response too large",
        "Health response refused",
      ])
        assert.ok(
          main.includes(copy),
          `missing distinct failure copy: ${copy}`,
        );
      assert.ok(css.includes("--signal-ink: #071012"));
      assert.ok(
        css.includes(
          '.signal-bridge[data-route="vault"] .station-daemon::after',
        ),
      );
      assert.ok(main.includes('renderState("unreachable", undefined, code)'));
      assert.ok(main.includes("classifyHealthRecord(result.health)"));
      assert.ok(main.includes("its overall health flag is false"));
    });

    it("stores presentation preferences only and keeps owner bearer private", () => {
      assert.ok(main.includes('const APPEARANCE_KEY = "memori.appearance.v1"'));
      assert.ok(main.includes("localStorage.setItem(APPEARANCE_KEY"));
      assert.ok(main.includes("const credential = ownerCredential.value"));
      assert.ok(main.includes('ownerCredential.value = "";'));
      assert.ok(main.includes("openBrowserOwnerSession(base, credential"));
      assert.ok(main.includes('ownerUnlock.addEventListener("click"'));
      assert.ok(main.includes('ownerCredential.addEventListener("keydown"'));
      assert.ok(main.includes('if (event.key !== "Enter") return;'));
      for (const forbidden of [
        "Authorization",
        "csrf",
        "ownerCreate",
        ".verify(",
        "ownerRebuild",
        "sessionStorage",
        "indexedDB",
        "caches.",
        "document.cookie",
      ])
        assert.ok(
          !main.includes(forbidden),
          `unexpected authority surface: ${forbidden}`,
        );
      assert.ok(!main.includes('localStorage.setItem("owner'));
      assert.ok(!main.includes("ownerCredential.textContent"));
      assert.ok(/never\s+rendered/.test(html));
      assert.ok(
        /held\s+only\s+inside\s+the\s+private\s+browser\s+session/.test(html),
      );
    });

    it("uses authored interface geometry and never ships the raster comp", () => {
      assert.ok(html.includes('class="signal-trace"'));
      assert.ok(html.includes('class="trace-signal trace-daemon"'));
      assert.ok(!html.includes("meter-bridge.png"));
      assert.ok(!css.includes("meter-bridge.png"));
      assert.ok(!css.includes("linear-gradient"));
      assert.ok(!css.includes("radial-gradient"));
    });
  },
  ["a11y"],
);
