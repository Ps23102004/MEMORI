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

    it("defines visible focus and minimum action target contracts", () => {
      assert.ok(css.includes(":focus-visible"));
      assert.ok(css.includes("outline: 3px solid var(--focus)"));
      assert.ok(/button,\ninput,\nselect \{\n  min-height: 44px;/.test(css));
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

    it("stores presentation preferences only and keeps owner authority absent", () => {
      assert.ok(main.includes('const APPEARANCE_KEY = "memori.appearance.v1"'));
      assert.ok(main.includes("localStorage.setItem(APPEARANCE_KEY"));
      for (const forbidden of [
        "Authorization",
        "Bearer",
        "csrf",
        "ownerCreate",
        "ownerStatus",
        "document.cookie",
      ])
        assert.ok(
          !main.includes(forbidden),
          `unexpected authority surface: ${forbidden}`,
        );
      assert.ok(html.includes("Owner workflows stay locked"));
      assert.ok(html.includes("This slice requests no owner credential"));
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
