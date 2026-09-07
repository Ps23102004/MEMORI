import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { assert, describe, it } from "@memori/testkit";

const repositoryRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(repositoryRoot, "apps/web/index.html"), "utf8");
const main = readFileSync(join(repositoryRoot, "apps/web/src/main.ts"), "utf8");
const css = readFileSync(
  join(repositoryRoot, "apps/web/src/styles.css"),
  "utf8",
);

function slice(startMarker: string, endMarker: string): string {
  const start = main.indexOf(startMarker);
  const end = main.indexOf(endMarker);
  assert.ok(start !== -1, `missing ${startMarker}`);
  assert.ok(end > start, `missing ${endMarker}`);
  return main.slice(start, end);
}

describe("Context Passport owner composer UI", () => {
  it("is reachable from the explicit assistant profile workflow", () => {
    assert.ok(html.includes('id="context-passport-nav"'));
    assert.ok(html.includes('aria-describedby="context-passport-nav-note"'));
    assert.ok(
      /id="assistant-queue-title"[^>]*tabindex="-1"|tabindex="-1"[^>]*id="assistant-queue-title"/s.test(
        html,
      ),
    );
    assert.ok(html.includes('id="assistant-context-preview-btn"'));
    assert.ok(html.includes('id="assistant-context-preview-modal"'));
    assert.ok(html.includes('id="assistant-context-preview-form"'));
    assert.ok(html.includes('id="assistant-context-preview-profile"'));
    assert.ok(html.includes("This does not deliver context to an assistant"));
    assert.ok(html.includes("creates no receipt"));
  });

  it("collects only the supported preview inputs with accessible labels", () => {
    for (const id of [
      "as-context-query",
      "as-context-purpose",
      "as-context-project",
      "as-context-budget",
      "as-context-handoff",
    ]) {
      assert.ok(html.includes(`id="${id}"`), id);
    }
    assert.ok(html.includes('for="as-context-query"'));
    assert.ok(html.includes('for="as-context-budget"'));
  });

  it("uses the owner preview route and guards stale output by epoch, session, and assistant", () => {
    const submit = slice(
      "async function submitAssistantContextPreview",
      "async function copyAssistantContextPreview",
    );
    assert.ok(submit.includes("session.contextPreviewAssistant("));
    assert.ok(submit.includes("assistantContextEpoch !== epoch"));
    assert.ok(submit.includes("ownerSession !== session"));
    assert.ok(submit.includes("selectedAssistantId !== assistantId"));
    assert.ok(submit.includes("{ signal: request.signal }"));
    assert.ok(submit.includes('lockOwnerSession("authentication-rejected")'));
  });

  it("purges preview, cancels its request, and invalidates copying on authority loss", () => {
    const clear = slice(
      "function clearAssistantProfiles",
      "function renderAssistantRow",
    );
    assert.ok(clear.includes("purgeAssistantContextPreview()"));
    const purge = slice(
      "function purgeAssistantContextPreview",
      "function invalidateAssistantContextPreview",
    );
    assert.ok(purge.includes("assistantContextEpoch += 1"));
    assert.ok(purge.includes("activeAssistantContextRequest?.abort()"));
    assert.ok(purge.includes("assistantContextMarkdown = undefined"));
    assert.ok(purge.includes("assistantContextPreviewCopy.disabled = true"));
    assert.ok(
      purge.includes('assistantContextPreviewProfile.textContent = ""'),
    );
  });

  it("identifies the selected profile inside the composer before composition", () => {
    const wire = slice(
      "function wireAssistantControls",
      "wireAssistantControls();",
    );
    assert.ok(wire.includes("selectedAssistantDetail"));
    assert.ok(wire.includes("policy.displayName"));
    assert.ok(wire.includes("policy.assistantId"));
    assert.ok(wire.includes("assistantContextPreviewProfile.textContent"));
  });

  it("clears prior content and copying immediately whenever an input changes", () => {
    const invalidate = slice(
      "function invalidateAssistantContextPreview",
      "function selectedAssistantCannotCompose",
    );
    assert.ok(invalidate.includes("purgeAssistantContextPreview(false)"));
    assert.ok(
      main.includes(
        'input.addEventListener("input", invalidateAssistantContextPreview)',
      ),
    );
    assert.ok(
      main.includes(
        'input.addEventListener("change", invalidateAssistantContextPreview)',
      ),
    );
  });

  it("purges hidden context content on every modal dismissal and profile boundary", () => {
    const close = slice("function closeActiveModal", "function wireModal");
    assert.ok(close.includes("activeModal === assistantContextPreviewModal"));
    assert.ok(close.includes("purgeAssistantContextPreview()"));
    const discard = slice(
      "function discardAssistantDetail",
      "wireAssistantControls();",
    );
    assert.ok(discard.includes("purgeAssistantContextPreview()"));
    const reload = slice(
      "async function loadAssistantList",
      "function selectAssistant",
    );
    assert.ok(reload.includes("purgeAssistantContextPreview()"));
  });

  it("renders server canonical Markdown and structure through text-only DOM sinks", () => {
    const render = slice(
      "function renderAssistantContextPreview",
      "async function submitAssistantContextPreview",
    );
    assert.ok(render.includes("result.passport.markdown"));
    assert.ok(
      render.includes("JSON.stringify(result.passport.structure, null, 2)"),
    );
    assert.ok(render.includes("result.passport.omittedMemoryIds"));
    assert.ok(render.includes("result.policyTokenBudget"));
    assert.ok(render.includes("result.effectiveTokenBudget"));
    assert.ok(render.includes("result.utf8Bytes"));
    assert.ok(render.includes("contextPassportExplanations"));
    assert.ok(render.includes("explanation.rationale"));
    assert.ok(render.includes("assistant-context-inclusion-rationale"));
    assert.ok(render.includes("explanation.score"));
    assert.ok(render.includes("explanation.sensitivity"));
    assert.ok(render.includes("explanation.verification"));
    assert.ok(render.includes("explanation.stale"));
    assert.ok(render.includes("explanation.conflict"));
    assert.ok(!render.includes("innerHTML"));
  });

  it("copies only the current canonical Markdown and reports clipboard failures", () => {
    const copy = slice(
      "async function copyAssistantContextPreview",
      "function wireAssistantControls",
    );
    assert.ok(copy.includes("navigator.clipboard.writeText(markdown)"));
    assert.ok(copy.includes("const epoch = assistantContextEpoch"));
    assert.ok(copy.includes("isCurrentAssistantContextPreview"));
    assert.ok(copy.includes("Clipboard copy failed"));
    assert.ok(copy.includes("Exact canonical Markdown copied."));
    assert.ok(
      copy.match(
        /isCurrentAssistantContextPreview\(epoch, session, assistantId, markdown\)/g,
      )?.length === 3,
    );
  });

  it("keeps a bounded readable output surface at narrow widths", () => {
    assert.ok(css.includes(".context-passport-card"));
    assert.ok(css.includes(".assistant-context-markdown"));
    assert.ok(css.includes("max-height: 300px"));
    assert.ok(css.includes("@media (max-width: 640px)"));
  });
});
