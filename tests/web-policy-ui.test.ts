import { existsSync, readFileSync } from "node:fs";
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

function scopedCssRules(stylesheet: string, selectorPattern: RegExp): string {
  const clean = stylesheet.replace(/\/\*[\s\S]*?\*\//g, "");
  const ruleRegex = /([^{};]+)\{([^{}]+)\}/g;
  const matched: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = ruleRegex.exec(clean)) !== null) {
    const rawSelector = match[1];
    const rawBody = match[2];
    if (rawSelector === undefined || rawBody === undefined) {
      continue;
    }
    const selector = rawSelector.trim();
    if (!selector) {
      continue;
    }
    if (selectorPattern.test(selector)) {
      matched.push(`${selector} { ${rawBody} }`);
    }
  }
  return matched.join("\n");
}

function mainSlice(startMarker: string, endMarker: string): string {
  const start = main.indexOf(startMarker);
  const end = main.indexOf(endMarker);
  assert.ok(start !== -1, `missing source marker: ${startMarker}`);
  assert.ok(end !== -1 && end > start, `bad marker range: ${endMarker}`);
  return main.slice(start, end);
}

describe("assistant profiles and policy editor UI: static controller contracts", () => {
  it("adds primary navigation for Assistant Profiles with an owner-session state", () => {
    assert.ok(
      /<a\s+id="assistant-nav"\s+class="nav-locked"\s+href="#assistant-profiles"/s.test(
        html,
      ),
    );
    assert.ok(main.includes('assistantNav.textContent = "Assistants"'));
    assert.ok(main.includes('"Assistants, owner session required"'));
  });

  it("keeps the assistant section labelled, status-announced, and content-free", () => {
    assert.ok(html.includes('id="assistant-profiles"'));
    assert.ok(html.includes('aria-labelledby="assistant-title"'));
    assert.ok(html.includes(">Assistant Profiles</h1>"));
    assert.ok(html.includes('id="assistant-status"'));
    assert.ok(
      /role="status"\s+aria-live="polite"\s+aria-atomic="true"/.test(html),
    );
    assert.ok(html.includes('aria-label="Owner assistant profile summaries"'));
    assert.ok(html.includes('id="assistant-detail-panel"'));
  });

  it("exposes exactly nine assistant action surfaces in the detail panel", () => {
    for (const id of [
      "assistant-policy-btn",
      "assistant-config-btn",
      "assistant-test-btn",
      "assistant-simulate-btn",
      "assistant-enable-disable-btn",
      "assistant-expiry-btn",
      "assistant-rotate-btn",
      "assistant-detail-back",
      "assistant-detail-retry",
    ]) {
      assert.ok(html.includes(`id="${id}"`), id);
    }
  });

  it("creates assistants with explicit conservative deny-all defaults", () => {
    const createFn = mainSlice(
      "async function submitAssistantCreate",
      "function openAssistantPolicyEditor",
    );
    assert.ok(createFn.includes("enabled: false"));
    assert.ok(createFn.includes('sensitivityCeiling: "normal"'));
    assert.ok(createFn.includes("allowedScopes: []"));
    assert.ok(createFn.includes("allowedMemoryTypes: []"));
    assert.ok(createFn.includes("allowedPurposes: []"));
    assert.ok(createFn.includes("tokenBudget: 800"));
    assert.ok(createFn.includes("maxItems: 8"));
    assert.ok(createFn.includes("requirePreview: true"));
    assert.ok(html.includes("conservative deny-all"));
  });

  it("structures the Policy Editor with canonical vocabularies only", () => {
    const editor = mainSlice(
      "function openAssistantPolicyEditor",
      "function openAssistantStateModal",
    );
    assert.ok(editor.includes("expectedPolicyVersion: policy.version"));
    for (const kind of [
      "global",
      "workspace",
      "project",
      "person",
      "organization",
      "topic",
    ]) {
      assert.ok(html.includes(`value="${kind}"`), kind);
    }
    for (const sensitivity of [
      "normal",
      "personal",
      "private",
      "highly_sensitive",
    ]) {
      assert.ok(html.includes(`value="${sensitivity}"`), sensitivity);
    }
    for (const memoryType of [
      "identity",
      "preference",
      "boundary",
      "project",
      "decision",
      "procedure",
      "commitment",
      "relationship",
      "correction",
      "temporary",
      "handoff",
      "reference",
    ]) {
      assert.ok(html.includes(`value="${memoryType}"`), memoryType);
    }
    assert.ok(!html.includes('value="fact"'));
    assert.ok(!html.includes('value="goal"'));
    assert.ok(!html.includes('value="internal"'));
    assert.ok(!html.includes('value="confidential"'));
    assert.ok(!html.includes('value="user"'));
    assert.ok(!html.includes('value="assistant"'));
    assert.ok(!html.includes('value="vault"'));
  });

  it("submits versioned updates and handles conflicts by preserving the draft", () => {
    const submit = mainSlice(
      "async function submitAssistantPolicy",
      "function openAssistantStateModal",
    );
    assert.ok(submit.includes("expectedPolicyVersion: policy.version"));
    assert.ok(
      submit.includes(
        "Conflict: The policy changed concurrently. Your edits are preserved; reload the profile and reapply.",
      ),
    );
    assert.ok(
      submit.includes('assistantPolicyStatus.dataset.type = "conflict"'),
    );
  });

  it("resolves outcome_unknown through the durable mutation-status route", () => {
    assert.ok(main.includes("async function resolveAssistantOutcome"));
    const resolver = mainSlice(
      "async function resolveAssistantOutcome",
      "function setModalBusy",
    );
    assert.ok(resolver.includes("assistantMutationStatus(mutationId)"));
    assert.ok(
      main.includes(
        "The mutation outcome could not be confirmed; resolving through the durable mutation status.",
      ),
    );
  });

  it("rotates credentials without touching the policy version", () => {
    assert.ok(html.includes("Token-only rotation"));
    assert.ok(
      main.includes(
        "The policy version is unchanged; copy the configuration again.",
      ),
    );
  });

  it("reports connection tests as pass/fail and never as online", () => {
    assert.ok(main.includes('"Connection test passed"'));
    assert.ok(main.includes("ASSISTANT_CONNECTION_LABELS"));
    for (const classification of [
      "daemon_unreachable",
      "credential_invalid",
      "identity_mismatch",
      "disabled",
      "expired",
      "mcp_start_failed",
      "protocol_failed",
      "timeout",
    ]) {
      assert.ok(
        main.includes(classification) || html.includes(classification),
        classification,
      );
    }
    assert.ok(!/online/i.test(main));
    assert.ok(!/online/i.test(html));
  });

  it("discloses only the token file path and never raw credential content", () => {
    const configRender = mainSlice(
      "function renderAssistantConfig",
      "async function runAssistantConnectionTest",
    );
    assert.ok(configRender.includes("config.tokenFile"));
    assert.ok(
      configRender.includes("the raw token is never returned or displayed"),
    );
    assert.ok(!/assistantToken|tokenValue|bearerValue/.test(main));
    assert.ok(main.includes('"Credential file path: "'));
  });

  it("copies Generic and Qwen configuration blocks from the config view", () => {
    assert.ok(main.includes("navigator.clipboard.writeText"));
    assert.ok(main.includes("`Copy ${heading} JSON`"));
    assert.ok(main.includes('"Generic"'));
    assert.ok(main.includes('"Qwen"'));
    assert.ok(main.includes("config.qwen.mcpServers.memori"));
  });

  it("keeps the simulator content-free, animation-free, and owner-only", () => {
    assert.ok(html.includes('aria-labelledby="assistant-simulate-title"'));
    assert.ok(css.includes(".assistant-sim-view"));
    const render = mainSlice(
      "function renderAssistantSimulation",
      "function wireAssistantControls",
    );
    assert.ok(render.includes("result.payloadHash"));
    assert.ok(render.includes("result.omittedReasonCounts"));
    assert.ok(render.includes("result.estimatedTokens"));
    assert.ok(render.includes("result.effectiveTokenBudget"));
    assert.ok(!render.includes("canonicalText"));
    const simCss = scopedCssRules(css, /assistant-sim/i);
    assert.ok(simCss.length > 0);
    assert.ok(!/animation:|transition:/.test(simCss));
  });

  it("purges assistant state synchronously on lock and authentication rejection", () => {
    assert.ok(main.includes('clearAssistantProfiles("locked")'));
    assert.ok(
      main.includes('clearAssistantProfiles("authentication-rejected")'),
    );
    assert.ok(main.includes('clearAssistantProfiles("vault-unavailable")'));
    const clear = mainSlice(
      "function clearAssistantProfiles",
      "function renderAssistantRow",
    );
    assert.ok(clear.includes("assistantEpoch += 1"));
    assert.ok(clear.includes("activeAssistantListRequest?.abort()"));
    assert.ok(clear.includes("activeAssistantDetailRequest?.abort()"));
    assert.ok(clear.includes("assistantCreateForm.reset()"));
    assert.ok(clear.includes("assistantPolicyForm.reset()"));
  });

  it("gates assistant creation behind the unlocked owner session", () => {
    assert.ok(main.includes("assistantCreateBtn.disabled = !unlocked"));
    const buttonStart = html.indexOf('id="assistant-create-btn"');
    const button = html.slice(buttonStart - 200, buttonStart + 200);
    assert.ok(button.includes("disabled"));
  });

  it("persists the intended selection across post-mutation list reloads", () => {
    const load = mainSlice(
      "async function loadAssistantList",
      "function selectAssistant",
    );
    assert.ok(
      load.includes("selectedAssistantId = selectAssistantId ?? undefined") ===
        false,
    );
    assert.ok(load.includes('renderAssistantDetailState("idle")'));
    assert.ok(load.includes("session.assistantProfiles("));
  });

  it("keeps the assistant nav anchor locked-state styling in sync with the review and memory navs", () => {
    const navBlock = mainSlice(
      "function renderOwnerState",
      "function readableToken",
    );
    assert.ok(navBlock.includes('assistantNav.classList.remove("nav-locked")'));
    assert.ok(navBlock.includes('assistantNav.classList.add("nav-locked")'));
    assert.ok(
      navBlock.includes("ownerAssistantSession.textContent = copy.workflow"),
    );
    assert.ok(html.includes('id="owner-assistant-session"'));
  });

  it("announces the assistant library state through the shared status shape", () => {
    assert.ok(main.includes("assistantStatus.dataset.libraryState = state"));
    assert.ok(main.includes("assistantStatus.setAttribute"));
    const copy = mainSlice(
      "function assistantStateCopy",
      "function assistantFailureState",
    );
    for (const state of [
      '"locked"',
      '"loading"',
      '"empty"',
      '"unreachable"',
      '"timeout"',
      '"too-large"',
      '"malformed"',
      '"vault-unavailable"',
      '"authentication-rejected"',
      '"ready"',
    ]) {
      assert.ok(copy.includes(state), state);
    }
  });

  it("maps owner error codes to fail-closed assistant states without retry storms", () => {
    const map = mainSlice(
      "function assistantFailureState",
      "function renderAssistantState",
    );
    for (const code of [
      "timeout",
      "aborted",
      "session_closed",
      "response_too_large",
      "malformed_response",
      "unreachable_or_origin_not_configured",
    ]) {
      assert.ok(map.includes(code), code);
    }
    assert.ok(map.includes('return "malformed";'));
  });

  it("keeps epoch guards and abort wiring on every assistant request path", () => {
    const loadList = mainSlice(
      "async function loadAssistantList",
      "function selectAssistant",
    );
    assert.ok(loadList.includes("assistantEpoch = epoch"));
    assert.ok(loadList.includes("activeAssistantListRequest = request"));
    const loadDetail = mainSlice(
      "async function loadAssistantDetail",
      "function policyListText",
    );
    assert.ok(loadDetail.includes("assistantEpoch !== epoch"));
    assert.ok(loadDetail.includes("activeAssistantDetailRequest = request"));
    assert.ok(loadDetail.includes("selectedAssistantId !== assistantId"));
  });

  it("locks the whole owner session when the daemon rejects assistant authentication", () => {
    const authPaths = [
      mainSlice("async function loadAssistantList", "function selectAssistant"),
      mainSlice(
        "async function loadAssistantDetail",
        "function policyListText",
      ),
    ];
    for (const segment of authPaths) {
      assert.ok(
        segment.includes('lockOwnerSession("authentication-rejected")'),
      );
    }
  });

  it("renders the policy snapshot with deny-all surfaces and propose-only writes", () => {
    const render = mainSlice(
      "function renderAssistantPolicyView",
      "function renderAssistantDetail(",
    );
    assert.ok(render.includes("propose-only writes"));
    assert.ok(render.includes("none (deny all)"));
    assert.ok(render.includes("policy.defaultDecision"));
    assert.ok(render.includes("policy.writeMode"));
    assert.ok(render.includes("policy.deniedScopes"));
    assert.ok(render.includes("policy.deniedMemoryTypes"));
    assert.ok(render.includes("policy.deniedPurposes"));
    assert.ok(render.includes("policy.expiresAt"));
  });

  it("reflects enabled state and configuration availability on the detail header", () => {
    const render = mainSlice(
      "function renderAssistantDetail",
      "function splitList",
    );
    assert.ok(render.includes('? "enabled" : "disabled"'));
    assert.ok(render.includes("detail.expired"));
    assert.ok(
      render.includes(
        "assistantConfigBtn.disabled = !detail.configurationAvailable",
      ),
    );
    assert.ok(
      render.includes("assistantEnableDisableBtn.textContent = policy.enabled"),
    );
  });

  it("populates the editor from the loaded policy and resets on purge", () => {
    const open = mainSlice(
      "function openAssistantPolicyEditor",
      "async function submitAssistantPolicy",
    );
    assert.ok(open.includes("asPolicyName.value = policy.displayName"));
    assert.ok(
      open.includes("asPolicyCeiling.value = policy.sensitivityCeiling"),
    );
    assert.ok(open.includes("setCheckedValues("));
    assert.ok(open.includes("asPolicyPreview.checked = policy.requirePreview"));
    assert.ok(
      open.includes("asPolicyBudget.value = String(policy.tokenBudget)"),
    );
  });

  it("validates editor input before dispatching versioned updates", () => {
    const submit = mainSlice(
      "async function submitAssistantPolicy",
      "function openAssistantStateModal",
    );
    assert.ok(submit.includes("positiveSafeInteger(tokenBudget)"));
    assert.ok(submit.includes("positiveSafeInteger(maxItems)"));
    assert.ok(submit.includes("A display name, a positive token budget"));
    assert.ok(submit.includes("projectInput.length > 0 ? projectInput : null"));
  });

  it("keeps two-step confirmation for enable and disable with explicit consequences", () => {
    const modal = mainSlice(
      "function openAssistantStateModal",
      "async function submitAssistantState",
    );
    assert.ok(modal.includes('"Enable Assistant"'));
    assert.ok(modal.includes('"Disable Assistant"'));
    assert.ok(modal.includes("fails closed across all four MCP operations"));
    assert.ok(modal.includes('"Confirm enable"'));
    assert.ok(modal.includes('"Confirm disable"'));
    assert.ok(modal.includes("pendingAssistantStateAction = action"));
  });

  it("treats the daemon clock as authoritative for expiry and clears to none", () => {
    const expiry = mainSlice(
      "function openAssistantExpiryModal",
      "async function submitAssistantExpiry",
    );
    assert.ok(
      expiry.includes("The daemon clock is authoritative") ||
        html.includes("The daemon clock is authoritative"),
    );
    assert.ok(expiry.includes("toLocalInputValue(policy.expiresAt)"));
    const submit = mainSlice(
      "async function submitAssistantExpiry",
      "function openAssistantRotateModal",
    );
    assert.ok(submit.includes("expiresAt: string | null = null"));
    assert.ok(submit.includes("new Date(raw).toISOString()"));
  });

  it("renders connection test checks, duration, and tool counts without status invention", () => {
    const render = mainSlice(
      "function renderAssistantConnectionTest",
      "async function submitAssistantSimulation",
    );
    assert.ok(render.includes("headline.dataset.classification"));
    assert.ok(render.includes("result.durationMs"));
    assert.ok(render.includes("result.observedToolCount"));
    assert.ok(render.includes("yes") && render.includes("no"));
    assert.ok(!/online/i.test(render));
  });

  it("keeps the simulation request free of identity, credentials, and authority time", () => {
    const submit = mainSlice(
      "async function submitAssistantSimulation",
      "function renderAssistantSimulation",
    );
    for (const key of [
      "query",
      "purpose",
      "projectId",
      "tokenBudget",
      "includeActiveHandoff",
    ]) {
      assert.ok(submit.includes(key), key);
    }
    assert.ok(!submit.includes("nowIso"));
    assert.ok(!submit.includes("authorization"));
  });

  it("declares assistant list selection semantics identical to the memory library", () => {
    const select = mainSlice(
      "function selectAssistant",
      "async function loadAssistantDetail",
    );
    assert.ok(select.includes('setAttribute("aria-current", "true")'));
    assert.ok(
      select.includes("assistantDetailTitle.focus({ preventScroll: true })"),
    );
    const back = mainSlice(
      "function discardAssistantDetail",
      "wireAssistantControls();",
    );
    assert.ok(back.includes('removeAttribute("aria-current")'));
    assert.ok(
      back.includes("assistantDetailTitle.focus({ preventScroll: true })"),
    );
  });

  it("wires escape, backdrop, focus-trap, and retry semantics for every assistant dialog", () => {
    const wire = mainSlice(
      "function wireAssistantControls",
      "function discardAssistantDetail",
    );
    for (const modal of [
      "assistantCreateModal",
      "assistantPolicyModal",
      "assistantConfigModal",
      "assistantTestModal",
      "assistantSimulateModal",
      "assistantStateModal",
      "assistantExpiryModal",
      "assistantRotateModal",
    ]) {
      assert.ok(
        wire.includes(`wireModal(\n    ${modal}`) ||
          wire.includes(`wireModal(${modal}`) ||
          wire.includes(`${modal},`),
        modal,
      );
    }
    assert.ok(wire.includes("assistantListRetry.addEventListener"));
    assert.ok(wire.includes("assistantDetailRetry.addEventListener"));
  });

  it("keeps the HTML modals dialog-semantic with labelled titles and status regions", () => {
    for (const id of [
      "assistant-create-modal",
      "assistant-policy-modal",
      "assistant-config-modal",
      "assistant-test-modal",
      "assistant-simulate-modal",
      "assistant-state-modal",
      "assistant-expiry-modal",
      "assistant-rotate-modal",
    ]) {
      assert.ok(
        html.includes(`aria-labelledby="${id.replace("-modal", "-title")}"`),
        id,
      );
    }
    for (const status of [
      "assistant-create-status",
      "assistant-policy-status",
      "assistant-config-status",
      "assistant-test-status",
      "assistant-simulate-status",
      "assistant-state-status",
      "assistant-expiry-status",
      "assistant-rotate-status",
    ]) {
      assert.ok(html.includes(`id="${status}"`), status);
    }
  });

  it("never adds counters, fake lights, or animations to assistant administration", () => {
    const assistantCss = scopedCssRules(css, /assistant/i);
    assert.ok(assistantCss.length > 0);
    assert.ok(!/animation:/.test(assistantCss));
    assert.ok(!/online|live|heartbeat|status-light/i.test(assistantCss));
    assert.ok(
      !/progress|spinner|fake/i.test(
        main.slice(main.indexOf("// ---- Assistant Profiles")),
      ),
    );
  });

  it("loads assistant profiles automatically after unlock when the vault is available", () => {
    const unlock = mainSlice(
      'renderOwnerState("unlocked", result.value.status);',
      "ownerLock.focus({ preventScroll: true });",
    );
    assert.ok(unlock.includes("void loadAssistantList();"));
    assert.ok(unlock.includes('clearAssistantProfiles("vault-unavailable");'));
  });

  it("ships the built-browser policy gate with the exact assistant route counters", () => {
    const gatePath = join(repositoryRoot, "scripts", "web-policy-e2e.mjs");
    assert.ok(existsSync(gatePath), "scripts/web-policy-e2e.mjs is missing");
    const gate = readFileSync(gatePath, "utf8");
    for (const counter of [
      "assistantListReads",
      "assistantDetailReads",
      "assistantCreates",
      "assistantMutations",
      "assistantMutationStatusReads",
      "assistantConfigReads",
      "assistantConnectionTests",
      "assistantSimulations",
      "assistantCsrfCeremonies",
    ]) {
      assert.ok(gate.includes(counter), `gate is missing counter ${counter}`);
    }
    for (const viewport of ["1440", "1280", "1024", "390", "360"]) {
      assert.ok(
        gate.includes(`width: ${viewport}`),
        `gate is missing viewport ${viewport}`,
      );
    }
    assert.ok(gate.includes("web-policy"));
    const pkg = JSON.parse(
      readFileSync(join(repositoryRoot, "package.json"), "utf8"),
    );
    assert.ok(
      String(pkg.scripts["test:e2e:built"]).includes(
        "test:e2e:web-policy:built",
      ),
      "built e2e chain does not run the policy gate",
    );
  });

  it("keeps strict text DOM APIs with no HTML injection sinks or browser secrets", () => {
    assert.ok(!/innerHTML|outerHTML|document\.write/.test(main));
    assert.ok(!main.includes("document.cookie"));
    assert.ok(!/csrf/i.test(main));
    assert.ok(!/Authorization/i.test(main));
    const localStorageUses = main.match(/localStorage/g) ?? [];
    assert.ok(localStorageUses.length === 2);
    assert.ok(main.includes('APPEARANCE_KEY = "memori.appearance.v1"'));
  });
});
