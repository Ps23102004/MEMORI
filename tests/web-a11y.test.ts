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
    it("keeps the auditable Memory Lens direction contract first in body", () => {
      assert.ok(
        /<body>\s*<!--[\s\S]*?memori-memory-lens-v1[\s\S]*?FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, and DESIGN\.md[\s\S]*?-->/.test(
          html,
        ),
      );
      assert.ok(html.includes("THESIS:"));
      assert.ok(html.includes("OWN-WORLD:"));
      assert.ok(html.includes("STORY:"));
      assert.ok(html.includes("FIRST VIEWPORT:"));
      assert.ok(html.includes("FORM: Memory Lens user-selected"));
    });

    it("provides a skip link and semantic page landmarks", () => {
      assert.ok(html.includes('class="skip-link" href="#main-content"'));
      assert.ok(
        /<header\b[^>]*class="[^"]*top-rail[^"]*orbit-header[^"]*"[^>]*id="app-header"/.test(
          html,
        ) ||
          /<header\b[^>]*id="app-header"[^>]*class="[^"]*top-rail/.test(html),
      );
      assert.ok(
        /<nav\b[^>]*aria-label="Primary"[^>]*id="primary-nav"/.test(html),
      );
      assert.ok(html.includes('<main id="main-content" tabindex="-1">'));
      assert.ok(/<footer\b[^>]*class="connection-boundary-note"/.test(html));
      assert.ok(html.includes("connection-boundary-note"));
      assert.ok(html.includes("Local boundary"));
      assert.eq(html.match(/id="app-header"/g)?.length, 1);
      assert.eq(html.match(/id="primary-nav"/g)?.length, 1);
      assert.eq(html.match(/id="main-content"/g)?.length, 1);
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
      assert.ok(!/<dialog\b[^>]*\bid="owner-form"/.test(html));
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

    it("models stable owner session states and a read-only review boundary", () => {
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
      assert.ok(html.includes('id="review-inbox"'));
      assert.ok(html.includes('id="proposal-decision-panel"'));
      assert.ok(html.includes('id="proposal-list"'));
      assert.ok(html.includes('id="proposal-detail-panel"'));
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
      const lockBody = main.slice(lockStart, lockEnd);
      assert.ok(lockBody.includes("clearReviewInbox("));
      assert.ok(
        lockBody.indexOf("clearReviewInbox(") <
          lockBody.indexOf("session?.close()"),
      );
    });

    it("uses semantic, keyboard-operable review list and detail regions", () => {
      assert.ok(html.includes('aria-labelledby="review-title"'));
      assert.ok(html.includes('id="review-status"'));
      assert.ok(html.includes('aria-live="polite"'));
      assert.ok(html.includes('class="review-queue"'));
      assert.ok(html.includes('aria-busy="false"'));
      assert.ok(html.includes('<ul id="proposal-list"'));
      assert.ok(html.includes("<article"));
      assert.ok(html.includes('id="proposal-detail-panel"'));
      assert.ok(html.includes('id="review-list-retry" type="button"'));
      assert.ok(html.includes('id="review-detail-back" type="button"'));
      assert.ok(html.includes('id="review-detail-retry" type="button"'));
      assert.ok(main.includes('if (event.key !== "Escape"'));
      assert.ok(main.includes('discardProposalDetail("idle", true)'));
      assert.ok(
        main.includes("proposalDetailTitle.focus({ preventScroll: true })"),
      );
    });

    it("loads only strict owner list and explicitly selected detail reads", () => {
      assert.ok(
        main.includes("session.proposalList({ signal: request.signal })"),
      );
      assert.ok(main.includes("session.proposalDetail(proposalId, {"));
      assert.ok(
        main.includes("if (result.value.status.vault.available) {") &&
          main.includes("void loadProposalList();") &&
          main.includes("void loadMemoryList();") &&
          main.includes("void loadAssistantList();"),
      );
      const listStart = main.indexOf("async function loadProposalList(");
      const listEnd = main.indexOf(
        "async function loadProposalDetail(",
        listStart,
      );
      const listBody = main.slice(listStart, listEnd);
      assert.ok(!listBody.includes("proposalDetail("));
      assert.ok(main.includes('button.addEventListener("click"'));
      assert.ok(main.includes("void loadProposalDetail(summary.id)"));
      for (const forbidden of [".verify(", "csrf", 'method: "POST"'])
        assert.ok(
          !main.includes(forbidden),
          `unexpected review transport: ${forbidden}`,
        );
    });

    it("keeps list rows content-free and reveals full content only in detail", () => {
      const listStart = main.indexOf("function renderProposalSummaries(");
      const listEnd = main.indexOf("function renderStringList(", listStart);
      const listRenderer = main.slice(listStart, listEnd);
      for (const forbidden of [
        "canonicalText",
        "rationale",
        "excerpt",
        "sourceHash",
        "candidate.title",
      ])
        assert.ok(
          !listRenderer.includes(forbidden),
          `content leaked into list renderer: ${forbidden}`,
        );
      const detailStart = main.indexOf("function renderProposalDetail(");
      const detailEnd = main.indexOf(
        "function reviewFailureFromError(",
        detailStart,
      );
      const detailRenderer = main.slice(detailStart, detailEnd);
      assert.ok(detailRenderer.includes("proposal.candidate.canonicalText"));
      assert.ok(detailRenderer.includes("proposal.rationale"));
      assert.ok(detailRenderer.includes("proposal.source.excerpt"));
      assert.ok(detailRenderer.includes("renderRelatedMemory(summary)"));
      assert.ok(detailRenderer.includes("Memory content is not included."));
    });

    it("purges proposal objects and DOM across every authority loss", () => {
      const clearStart = main.indexOf("function clearReviewInbox(");
      const clearEnd = main.indexOf(
        "function discardProposalDetail(",
        clearStart,
      );
      const clearBody = main.slice(clearStart, clearEnd);
      for (const required of [
        "reviewEpoch += 1",
        "activeReviewListRequest?.abort()",
        "activeReviewDetailRequest?.abort()",
        "reviewListSnapshot = undefined",
        "selectedProposalId = undefined",
        "proposalList.replaceChildren()",
        'reviewListMeta.textContent = "No owner data loaded"',
        'renderProposalDetailState("idle")',
      ])
        assert.ok(
          clearBody.includes(required),
          `missing purge step: ${required}`,
        );
      assert.ok(main.includes('address.addEventListener("input"'));
      assert.ok(main.includes('window.addEventListener("pagehide"'));
      assert.ok(main.includes('window.addEventListener("pageshow"'));
      assert.ok(main.includes('addEventListener("controllerchange"'));
      assert.ok(main.includes('clearReviewInbox("locked")'));
      const closeListener = main.slice(
        main.indexOf("ownerSessionCloseUnsubscribe = session.onClose("),
        main.indexOf('renderOwnerState("unlocked"'),
      );
      assert.ok(closeListener.includes('clearReviewInbox("locked")'));
      assert.ok(closeListener.includes("const restoreOwnerFocus ="));
      assert.ok(
        closeListener.includes(
          "if (restoreOwnerFocus) ownerCredential.focus({ preventScroll: true })",
        ),
      );
    });

    it("rejects late list and detail results with independent stale guards", () => {
      for (const required of [
        "activeReviewListRequest !== request",
        "activeReviewDetailRequest !== request",
        "reviewEpoch !== epoch",
        "ownerSession !== session",
        "session.closed",
        "selectedProposalId !== proposalId",
        "reviewListSnapshot !== snapshot",
        "result.value.vaultId !== snapshot.vaultId",
        "result.value.vaultRevision !== snapshot.vaultRevision",
      ])
        assert.ok(main.includes(required), `missing stale guard: ${required}`);
    });

    it("renders hostile daemon strings only through text DOM APIs", () => {
      assert.ok(main.includes("element.textContent = value"));
      assert.ok(
        main.includes("proposalDetailContent.replaceChildren(fragment)"),
      );
      assert.ok(main.includes("proposalList.replaceChildren(fragment)"));
      for (const sink of [
        ".innerHTML",
        ".outerHTML",
        "insertAdjacentHTML",
        "document.write",
        ".href =",
        ".src =",
      ])
        assert.ok(!main.includes(sink), `unsafe or remote sink: ${sink}`);
    });

    it("provides fixed loading, empty, error, rejection, and retry states", () => {
      for (const copy of [
        "Loading proposal summaries",
        "Review Inbox empty",
        "Owner authentication rejected",
        "Proposal list rejected",
        "No proposal response",
        "Proposal list timed out",
        "The response exceeded the safe size limit",
        "exact content-free proposal-list contract",
      ])
        assert.ok(main.includes(copy), `missing review state copy: ${copy}`);
      assert.ok(main.includes('reviewListRetry.addEventListener("click"'));
      assert.ok(main.includes('reviewDetailRetry.addEventListener("click"'));
      assert.ok(
        main.includes(
          'reviewNav.setAttribute("aria-label", "Review, unavailable");',
        ),
      );
      assert.ok(
        main.includes(
          'reviewNav.setAttribute("aria-label", "Review, retry required");',
        ),
      );
      assert.ok(main.includes('"Review, unavailable"'));
      assert.ok(main.includes('"Review, retry required"'));
      assert.ok(html.includes("Refresh list"));
      assert.ok(html.includes("Retry detail"));
    });

    it("gates proposal decision controls behind the owner session with no persistence surface", () => {
      // The F3 decision controls exist, but only inside a panel that starts
      // hidden and is purged whenever the owner session closes.
      assert.ok(html.includes('id="proposal-decision-panel"'));
      assert.ok(
        /<section[^>]*id="proposal-decision-panel"[^>]*\n\s*hidden/.test(html),
      );
      for (const required of [
        'id="decision-approve"',
        'id="decision-edit"',
        'id="decision-reject"',
        'id="decision-merge"',
        'id="proposal-decision-form"',
      ])
        assert.ok(
          html.includes(required),
          `missing decision control: ${required}`,
        );
      for (const required of [
        "function resetDecisionUi(): void {",
        "clearReviewInbox",
        "Two-step confirmation: select a decision, then confirm it within ten seconds.",
        "was not retried",
      ])
        assert.ok(
          main.includes(required),
          `missing decision guard: ${required}`,
        );
      const decisionSlice = main.slice(
        main.indexOf("function resetDecisionUi(): void {"),
        main.indexOf("function libraryStateCopy("),
      );
      for (const forbidden of [
        "clipboard",
        "history.pushState",
        "location.hash =",
        "sessionStorage",
      ])
        assert.ok(
          !decisionSlice.includes(forbidden),
          `unexpected review authority: ${forbidden}`,
        );
      {
        const assistantSlice = main.slice(
          main.indexOf("// ---- Assistant Profiles"),
        );
        const clipboardUses = assistantSlice.match(/clipboard/g) ?? [];
        assert.ok(clipboardUses.length >= 1);
        assert.ok(
          !main
            .slice(0, main.indexOf("// ---- Assistant Profiles"))
            .includes("clipboard"),
        );
      }
      const storageWrites = [
        ...main.matchAll(/localStorage\.setItem\(([^\n]+)/g),
      ];
      assert.eq(storageWrites.length, 1);
      assert.ok(Boolean(storageWrites[0]?.[1]?.startsWith("APPEARANCE_KEY")));
    });

    it("keeps review responsive, readable, and mode-safe", () => {
      assert.ok(css.includes(".review-workspace"));
      assert.ok(
        css.includes('.review-inbox[data-detail-open="true"] .review-queue'),
      );
      const tabletStart = css.indexOf("@media (max-width: 820px)");
      const phoneStart = css.indexOf("@media (max-width: 560px)");
      assert.ok(tabletStart >= 0 && phoneStart > tabletStart);
      assert.ok(
        css
          .slice(tabletStart, phoneStart)
          .includes('.review-inbox[data-detail-open="true"] .review-queue'),
      );
      assert.ok(css.includes("overflow-wrap: anywhere"));
      assert.ok(css.includes("white-space: pre-wrap"));
      assert.ok(css.includes("min-height: 44px"));
      assert.ok(css.includes(':root[data-high-contrast="true"]'));
      assert.ok(css.includes(':root[data-reduced-transparency="true"]'));
      assert.ok(css.includes(':root[data-reduced-motion="true"]'));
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

    it("moves focus before responsive detail loading and preserves auth rejection", () => {
      const detailStart = main.indexOf("async function loadProposalDetail(");
      const detailEnd = main.indexOf(
        "function clearOwnerCloseListener(",
        detailStart,
      );
      const detailBody = main.slice(detailStart, detailEnd);
      assert.ok(
        detailBody.indexOf('renderProposalDetailState("loading")') <
          detailBody.indexOf(
            "proposalDetailTitle.focus({ preventScroll: true })",
          ),
      );
      assert.ok(
        detailBody.indexOf(
          "proposalDetailTitle.focus({ preventScroll: true })",
        ) < detailBody.indexOf("await session.proposalDetail"),
      );
      assert.ok(main.includes("settleOwnerAuthenticationRejection(session)"));
      assert.ok(main.includes('clearReviewInbox("authentication-rejected")'));
      assert.ok(main.includes('renderOwnerState("authentication-rejected")'));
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
      assert.ok(html.includes('id="memory-lens-canvas"'));
      assert.ok(html.includes('class="lens-fallback"'));
      assert.ok(!html.includes("meter-bridge.png"));
      assert.ok(!css.includes("meter-bridge.png"));
      assert.ok(!html.includes("memory-lens.png"));
      assert.ok(!css.includes("memory-lens.png"));
    });

    it("provides accessible, semantic Memory Library, Quick Capture, and CRUD modal controls", () => {
      assert.ok(html.includes('id="memory-library"'));
      assert.ok(html.includes('id="memory-search-input"'));
      assert.ok(html.includes('id="memory-search-clear"'));
      assert.ok(html.includes('id="memory-type-filter"'));
      assert.ok(html.includes('id="memory-status-filter"'));
      assert.ok(html.includes('id="memory-sensitivity-filter"'));
      assert.ok(html.includes('id="library-refresh-btn"'));
      assert.ok(html.includes('id="memory-list"'));
      assert.ok(html.includes('id="memory-detail-panel"'));
      assert.ok(html.includes('id="memory-actions-bar"'));
      assert.ok(html.includes('id="memory-edit-btn"'));
      assert.ok(html.includes('id="memory-supersede-btn"'));
      assert.ok(html.includes('id="memory-expire-btn"'));
      assert.ok(html.includes('id="memory-delete-btn"'));
      assert.ok(html.includes('id="memory-history-toggle"'));
      assert.ok(html.includes('id="quick-capture-open"'));
      assert.ok(html.includes('id="quick-capture-modal"'));
      assert.ok(html.includes('id="memory-edit-modal"'));
      assert.ok(html.includes('id="memory-supersede-modal"'));
      assert.ok(html.includes('id="memory-expire-modal"'));
      assert.ok(html.includes('id="memory-delete-modal"'));

      for (const modalId of [
        "quick-capture-modal",
        "memory-edit-modal",
        "memory-supersede-modal",
        "memory-expire-modal",
        "memory-delete-modal",
      ]) {
        assert.ok(html.includes(`id="${modalId}"`));
        assert.ok(!new RegExp(`<dialog\\b[^>]*\\bid="${modalId}"`).test(html));
      }

      assert.ok(main.includes("clearMemoryLibrary("));
      assert.ok(main.includes("loadMemoryList("));
      assert.ok(main.includes("loadMemoryDetail("));
      assert.ok(main.includes("loadMemoryHistory("));
      assert.ok(main.includes("submitQuickCapture("));
      assert.ok(main.includes("submitMemoryEdit("));
      assert.ok(main.includes("submitMemorySupersede("));
      assert.ok(main.includes("submitMemoryExpire("));
      assert.ok(main.includes("submitMemoryDelete("));
    });
  },
  ["a11y"],
);
