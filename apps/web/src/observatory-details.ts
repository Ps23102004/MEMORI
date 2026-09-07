import {
  fetchBrowserLocalBrain,
  normalizeBrowserLoopbackBaseUrl,
  type BrowserLocalBrain,
} from "@memori/api-client/browser";

type InstrumentKind =
  | "index"
  | "prism"
  | "policy"
  | "ribbon"
  | "relay"
  | "archive"
  | "passport"
  | "dial"
  | "gateway";

interface RouteGuide {
  route: string;
  eyebrow: string;
  title: string;
  detail: string;
  preview: string;
  steps: [string, string, string];
  instrument: InstrumentKind;
}

type LocalGemmaModel = "gemma4:e4b-mlx" | "gemma4:e2b-mlx";

const LOCAL_BRAIN_PREFERENCE_KEY = "memori.local-brain.preference.v1";
const LOCAL_GEMMA_MODELS: ReadonlyArray<{
  displayName: string;
  tag: LocalGemmaModel;
}> = [
  { displayName: "Gemma 4B", tag: "gemma4:e4b-mlx" },
  { displayName: "Gemma 2B", tag: "gemma4:e2b-mlx" },
];

function isLocalGemmaModel(value: unknown): value is LocalGemmaModel {
  return value === "gemma4:e4b-mlx" || value === "gemma4:e2b-mlx";
}

function modelName(tag: LocalGemmaModel | null | undefined): string {
  return tag === "gemma4:e4b-mlx"
    ? "Gemma 4B"
    : tag === "gemma4:e2b-mlx"
      ? "Gemma 2B"
      : "No approved Gemma model";
}

function storedModelPreference(): LocalGemmaModel | undefined {
  try {
    const stored = window.localStorage.getItem(LOCAL_BRAIN_PREFERENCE_KEY);
    return isLocalGemmaModel(stored) ? stored : undefined;
  } catch {
    return undefined;
  }
}

function storeModelPreference(model: LocalGemmaModel): void {
  try {
    window.localStorage.setItem(LOCAL_BRAIN_PREFERENCE_KEY, model);
  } catch {
    // The choice is still available for this rendered page when storage is unavailable.
  }
}

function clearModelPreference(): void {
  try {
    window.localStorage.removeItem(LOCAL_BRAIN_PREFERENCE_KEY);
  } catch {
    // The in-memory selection is still cleared when storage is unavailable.
  }
}

const ROUTE_GUIDES: RouteGuide[] = [
  {
    route: "memory-library",
    eyebrow: "Living index",
    title: "A map of the structure, before a view of the memories.",
    detail:
      "Types, sensitivity ceilings, and provenance stay visible without revealing a single record. Unlock to search the index and open its reader.",
    preview:
      "Classification stays local first; the active policy then limits what the owner can inspect in the reader.",
    steps: ["Type strata", "Policy boundary", "Owner reader"],
    instrument: "index",
  },
  {
    route: "review-inbox",
    eyebrow: "Decision chamber",
    title: "Every proposal arrives as a decision, not a surprise.",
    detail:
      "The prism holds compare, edit, accept, and reject paths until an owner session supplies the protected queue.",
    preview:
      "A proposal follows a visible comparison path before the owner can accept, edit, reject, or merge it.",
    steps: ["Captured", "Compared", "Owner decision"],
    instrument: "prism",
  },
  {
    route: "assistant-profiles",
    eyebrow: "Policy matrix",
    title: "Assistants work through rules, never around them.",
    detail:
      "A profile only receives a bounded context passport after the owner has granted a purpose, scope, and sensitivity ceiling.",
    preview:
      "Each assistant receives a purpose-bound passport assembled from the policy lane you can inspect before sending it.",
    steps: ["Assistant", "Policy", "Bounded context"],
    instrument: "policy",
  },
  {
    route: "activity-section",
    eyebrow: "Flight recorder",
    title: "A chronology that keeps the signal connected to its receipt.",
    detail:
      "When an owner session opens, the ribbon resolves into retained events and current detail reads without flattening the audit trail.",
    preview:
      "The event timeline preserves the link between an observed action, its boundary, and the receipt that records it.",
    steps: ["Observed", "Bound", "Receipted"],
    instrument: "ribbon",
  },
  {
    route: "handoff-workspace",
    eyebrow: "Relay station",
    title: "Context moves in a sealed, reviewable capsule.",
    detail:
      "A handoff has an explicit route: draft the capsule, inspect references, approve the boundary, then let the next task receive it.",
    preview:
      "A capsule is drafted, reviewed against its source references, and only then relayed to the next task.",
    steps: ["Draft", "Review", "Relay"],
    instrument: "relay",
  },
  {
    route: "recovery",
    eyebrow: "Archive aperture",
    title: "A recovery path is designed before it is needed.",
    detail:
      "Integrity checks, local-only destinations, and isolated restore planning are kept legible before any protected archive is opened.",
    preview:
      "Recovery begins with an integrity inspection, keeps the restore destination local, and asks for an explicit restore decision.",
    steps: ["Inspect", "Verify", "Restore"],
    instrument: "archive",
  },
  {
    route: "context-passport",
    eyebrow: "Provenance lens",
    title: "Context is assembled with its boundaries intact.",
    detail:
      "The passport makes sources, constraints, omissions, and delivery limits reviewable before information crosses an assistant boundary.",
    preview:
      "The passport keeps source selection, policy constraints, and the final delivery limit visible as separate stages.",
    steps: ["Sources", "Constraints", "Delivery"],
    instrument: "passport",
  },
  {
    route: "settings",
    eyebrow: "Calibration",
    title: "Tune the observatory around how you work.",
    detail:
      "Appearance and motion settings stay available without a vault session, so the interface remains comfortable before connection.",
    preview:
      "Display, motion, and contrast settings remain local to this browser and take effect without opening a memory session.",
    steps: ["Appearance", "Motion", "Contrast"],
    instrument: "dial",
  },
  {
    route: "connection-page",
    eyebrow: "Local brain gateway",
    title: "Connect the local route, then decide what may cross it.",
    detail:
      "Health and model discovery are credential-free checks. Memory access still requires a short-lived owner session in this browser.",
    preview:
      "The route verifies loopback health, inspects approved Gemma tags without a prompt, and only then offers owner entry.",
    steps: ["Loopback", "Gemma check", "Owner session"],
    instrument: "gateway",
  },
];

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function openConnection(): void {
  window.location.hash = "#signal-bridge";
  const focusEntry = () => {
    if (document.body.dataset.page !== "signal-bridge") return;
    const ownerInput = document.getElementById(
      "owner-credential",
    ) as HTMLInputElement | null;
    const addressInput = document.getElementById(
      "daemon-address",
    ) as HTMLInputElement | null;
    const ownerState = document.getElementById("owner-form")?.dataset
      .sessionState;
    (ownerState === "ready" && ownerInput && !ownerInput.disabled
      ? ownerInput
      : addressInput
    )?.focus({ preventScroll: true });
  };
  // The shell moves focus to the page heading during a hash route change.
  // Run after its route/scroll callbacks so this CTA keeps its promised focus.
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(focusEntry);
  });
  window.setTimeout(focusEntry, 72);
}

function createInstrument(kind: InstrumentKind): HTMLElement {
  const root = el("div", `observatory-instrument observatory-instrument--${kind}`);
  root.setAttribute("aria-hidden", "true");

  if (kind === "index") {
    const lattice = el("div", "instrument-index-lattice");
    for (let index = 0; index < 16; index++) lattice.append(el("i"));
    const axis = el("div", "instrument-index-axis");
    axis.append(el("i"), el("i"), el("i"));
    root.append(lattice, axis);
  } else if (kind === "prism") {
    const prism = el("div", "instrument-prism-core");
    prism.append(el("i"), el("i"), el("i"), el("i"));
    root.append(prism, el("div", "instrument-prism-beam"));
  } else if (kind === "passport") {
    const flow = el("div", "instrument-passport-flow");
    const sources = el("div", "instrument-passport-sources");
    sources.append(el("i"), el("i"), el("i"));
    const gate = el("div", "instrument-passport-gate");
    gate.append(el("i"), el("span"), el("b"));
    const capsule = el("div", "instrument-passport-capsule");
    capsule.append(el("i"), el("i"));
    flow.append(sources, gate, capsule);
    root.append(flow);
  } else if (kind === "policy") {
    const matrix = el("div", "instrument-policy-matrix");
    for (const lane of ["assistant", "rules", "context"]) {
      const row = el("div", `instrument-policy-row is-${lane}`);
      row.dataset.lane = lane;
      if (lane === "rules") row.classList.add("is-selected");
      row.append(el("i"), el("span"), el("b"));
      matrix.append(row);
    }
    root.append(matrix);
  } else if (kind === "ribbon") {
    const ribbon = el("div", "instrument-ribbon-path");
    for (let index = 0; index < 7; index++) ribbon.append(el("i"));
    root.append(ribbon, el("div", "instrument-ribbon-rule"));
  } else if (kind === "relay") {
    const relay = el("div", "instrument-relay-path");
    for (let index = 0; index < 4; index++) {
      const station = el("span", "instrument-relay-station");
      station.append(el("i"), el("b"));
      relay.append(station);
    }
    root.append(relay);
  } else if (kind === "archive") {
    const seal = el("div", "instrument-archive-seal");
    seal.append(el("i"), el("i"), el("i"), el("b"));
    root.append(seal, el("div", "instrument-archive-ledger"));
  } else if (kind === "dial") {
    const dial = el("div", "instrument-dial-face");
    for (let index = 0; index < 12; index++) dial.append(el("i"));
    root.append(dial, el("div", "instrument-dial-needle"));
  } else {
    const gate = el("div", "instrument-gateway-core");
    gate.append(el("i"), el("i"), el("b"));
    root.append(gate, el("div", "instrument-gateway-path"));
  }

  return root;
}

function createRouteGuide(guide: RouteGuide): HTMLElement {
  const section = el("section", "atlas-route-dock");
  section.dataset.guideFor = guide.route;
  section.dataset.phase = "1";
  const titleId = `atlas-route-title-${guide.route}`;
  section.setAttribute("aria-labelledby", titleId);

  const copy = el("div", "atlas-route-copy");
  const title = el("h2", "atlas-route-title", guide.title);
  title.id = titleId;
  copy.append(title, el("p", "atlas-route-detail", guide.detail));

  const rail = el("div", "atlas-workflow-rail");
  rail.setAttribute("role", "tablist");
  rail.setAttribute("aria-label", `${guide.title} workflow`);

  const panelId = `atlas-route-panel-${guide.route}`;
  const panel = el("div", "atlas-workflow-panel");
  panel.id = panelId;
  panel.setAttribute("role", "tabpanel");
  panel.setAttribute("aria-live", "polite");
  const stageTitle = el("h3", "atlas-stage-title");
  const stageDetail = el("p", "atlas-stage-detail");
  const boundary = el("details", "atlas-boundary");
  boundary.append(
    el("summary", undefined, "Why this stays private"),
    el(
      "p",
      undefined,
      "This tour is content-free until an owner session is explicitly opened in this browser. It explains the route without inventing memories, proposals, or activity.",
    ),
  );

  const primaryAction = el("button", "atlas-primary-action");
  primaryAction.type = "button";
  const focusSettings = () => {
    const control = document.querySelector<HTMLElement>(
      "#settings input, #settings select, #settings button:not([disabled])",
    );
    control?.scrollIntoView({ behavior: "smooth", block: "center" });
    window.requestAnimationFrame(() => control?.focus({ preventScroll: true }));
  };
  const focusLocalBrain = () => {
    window.location.hash = "#signal-bridge";
    const focusPanel = () => {
      if (document.body.dataset.page !== "signal-bridge") return;
      const panel = document.getElementById("local-brain-panel");
      panel?.scrollIntoView({ behavior: "smooth", block: "start" });
      panel
        ?.querySelector<HTMLButtonElement>(".local-brain-test:not([disabled])")
        ?.focus({ preventScroll: true });
    };
    window.requestAnimationFrame(() => window.requestAnimationFrame(focusPanel));
    window.setTimeout(focusPanel, 96);
  };
  if (guide.route === "connection-page") {
    primaryAction.textContent = "Choose local ranking model";
    primaryAction.addEventListener("click", focusLocalBrain);
  } else if (guide.route === "settings") {
    primaryAction.textContent = "Tune preferences";
    primaryAction.addEventListener("click", focusSettings);
  } else {
    primaryAction.textContent = "Open local connection";
    primaryAction.addEventListener("click", openConnection);
  }
  panel.append(stageTitle, stageDetail, primaryAction, boundary);

  const phaseDetails = guide.steps.map((step, index) => {
    if (index === 0) return `${step} comes into view first. ${guide.preview}`;
    if (index === 1)
      return `${step} makes the route's limit visible before any private content is loaded.`;
    return `${step} becomes operational only after the owner session is opened.`;
  });
  const phaseButtons: HTMLButtonElement[] = [];
  const selectPhase = (index: number) => {
    const step = guide.steps[index];
    if (!step) return;
    section.dataset.phase = String(index + 1);
    stageTitle.textContent = step;
    stageDetail.textContent = phaseDetails[index] ?? guide.preview;
    for (const [candidateIndex, candidate] of phaseButtons.entries()) {
      const selected = candidateIndex === index;
      candidate.setAttribute("aria-selected", String(selected));
      candidate.tabIndex = selected ? 0 : -1;
    }
    const activeTab = phaseButtons[index];
    if (activeTab) panel.setAttribute("aria-labelledby", activeTab.id);
  };
  for (const [index, step] of guide.steps.entries()) {
    const phase = el("button", "atlas-workflow-stage", step);
    phase.type = "button";
    phase.id = `atlas-stage-${guide.route}-${index + 1}`;
    phase.dataset.phase = String(index + 1);
    phase.setAttribute("role", "tab");
    phase.setAttribute("aria-controls", panelId);
    phase.setAttribute("aria-selected", String(index === 0));
    phase.tabIndex = index === 0 ? 0 : -1;
    phase.addEventListener("click", () => selectPhase(index));
    phase.addEventListener("keydown", (event) => {
      if (![
        "ArrowLeft",
        "ArrowRight",
        "ArrowUp",
        "ArrowDown",
        "Home",
        "End",
      ].includes(event.key))
        return;
      event.preventDefault();
      const next =
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? phaseButtons.length - 1
            : (index + (event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1) + phaseButtons.length) % phaseButtons.length;
      selectPhase(next);
      phaseButtons[next]?.focus();
    });
    phaseButtons.push(phase);
    rail.append(phase);
  }

  const journey = el("div", "atlas-route-journey");
  journey.append(rail, panel);
  section.append(copy, journey);
  selectPhase(0);
  return section;
}

function insertRouteGuides(): void {
  for (const guide of ROUTE_GUIDES) {
    const host = document.getElementById(guide.route);
    if (!host || host.querySelector(`[data-guide-for="${guide.route}"]`)) continue;
    const section = createRouteGuide(guide);
    const firstSection = host.querySelector(":scope > section");
    if (firstSection) firstSection.before(section);
    else host.prepend(section);
  }
}

function addHomeReadout(): void {
  const actions = document.querySelector<HTMLElement>(
    "#workspace-home .lens-home-actions",
  );
  if (!actions || actions.parentElement?.querySelector(".home-observatory-readout"))
    return;
  const readout = el("ul", "home-observatory-readout");
  for (const item of ["Private vault", "Bounded context", "Owner decides"]) {
    const row = el("li");
    row.append(el("span", "home-readout-dot"), document.createTextNode(item));
    readout.append(row);
  }
  actions.after(readout);
}

function localBrainCopy(result: BrowserLocalBrain | undefined): string {
  if (result === undefined) return "Awaiting a local loopback check.";
  if (!result.ok)
    return result.provider === "none"
      ? "Local inference is off in the daemon configuration."
      : "The local provider did not pass its bounded health check.";
  if (result.models.length === 0)
    return "The provider responded, but neither approved Gemma model was found.";
  const active = isLocalGemmaModel(result.activeModel)
    ? result.activeModel
    : undefined;
  return `${modelName(active)} is the active local runtime. No memory or prompt was sent by this check.`;
}

function createModelCard(
  displayName: string,
  expectedTag: LocalGemmaModel,
  localBrain: BrowserLocalBrain | undefined,
  selectedModel: LocalGemmaModel | undefined,
  onSelect: (model: LocalGemmaModel) => void,
): HTMLElement {
  const detected = localBrain?.models.some(
    (model) => model.id === expectedTag || model.tag === expectedTag,
  );
  const active = localBrain?.activeModel === expectedTag;
  // A stored preference is pending until the current loopback inventory
  // verifies its tag. Never expose a disabled, undiscovered model as selected.
  const selected = Boolean(detected) && selectedModel === expectedTag;
  const card = el("button", "local-brain-model-card");
  card.type = "button";
  card.disabled = !detected;
  card.dataset.detected = String(Boolean(detected));
  card.dataset.active = String(Boolean(active));
  card.dataset.selected = String(Boolean(selected));
  card.setAttribute("role", "radio");
  card.setAttribute("aria-checked", String(Boolean(selected)));
  card.setAttribute(
    "aria-label",
    detected
      ? `${displayName}, ${selected ? "selected for owner-approved memory ranking requests" : active ? "active local runtime" : "available local runtime"}`
      : `${displayName}, not detected`,
  );
  if (detected) card.addEventListener("click", () => onSelect(expectedTag));
  const heading = el("div", "local-brain-model-heading");
  heading.append(
    el("span", "local-brain-model-mark"),
    el("strong", undefined, displayName),
    el(
      "span",
      "local-brain-model-state",
      !detected
        ? "Not detected"
        : selected
          ? "Selected for next search"
          : active
            ? "Use for semantic ranking"
            : "Available for ranking",
    ),
  );
  card.append(
    heading,
    el("code", "local-brain-model-tag", expectedTag),
    el(
      "p",
      "local-brain-model-note",
      !detected
        ? "Discovery never downloads a model. Install it locally, then test again."
        : selected
          ? "This browser will send this exact tag with the next owner-approved memory-ranking request while it remains selected."
        : active
            ? "The active daemon default. Select it to use this tag for owner-approved semantic ranking."
            : "Installed locally. Select it for owner-approved semantic ranking.",
    ),
  );
  return card;
}

function installLocalBrainPanel(): void {
  const bridge = document.getElementById("signal-bridge");
  if (!bridge || document.getElementById("local-brain-panel")) return;

  const panel = el("section", "local-brain-panel");
  panel.id = "local-brain-panel";
  panel.setAttribute("aria-labelledby", "local-brain-title");
  const heading = el("div", "local-brain-heading");
  const title = el("h2", undefined, "Choose a local ranking model");
  title.id = "local-brain-title";
  heading.append(
    title,
    el(
      "p",
      "local-brain-intro",
      "First verify the local MEMORI daemon. Discovery reads approved Gemma tags without sending a prompt, a bearer, or any memory.",
    ),
  );

  const control = el("div", "local-brain-control");
  const status = el("p", "local-brain-status", "Awaiting a local loopback check.");
  status.id = "local-brain-status";
  status.setAttribute("role", "status");
  const selection = el(
    "p",
    "local-brain-selection",
    "Verify the daemon before selecting a model for your next owner-approved search.",
  );
  selection.setAttribute("role", "status");
  const probe = el("button", "local-brain-test", "Test local brain");
  probe.type = "button";
  control.append(status, selection, probe);

  const models = el("fieldset", "local-brain-models");
  models.setAttribute("role", "radiogroup");
  models.setAttribute("aria-describedby", "local-brain-selection");
  const modelsLegend = el(
    "legend",
    "local-brain-models-legend",
    "Available Gemma runtimes",
  );
  models.append(modelsLegend);
  models.setAttribute("aria-live", "polite");
  let renderedLocalBrain: BrowserLocalBrain | undefined;
  let selectedModel = storedModelPreference();
  const connectionBrief = document.getElementById("connection-runtime-brief");
  const navState = document.getElementById("local-brain-nav-state");
  const setNavState = (value: string) => {
    navState?.replaceChildren(value);
  };
  const publishPreference = (model?: LocalGemmaModel) => {
    window.dispatchEvent(
      new CustomEvent("memori-local-brain-preference", { detail: { model } }),
    );
  };
  const clearSelection = () => {
    selectedModel = undefined;
    clearModelPreference();
    publishPreference();
  };
  const render = (localBrain: BrowserLocalBrain | undefined) => {
    renderedLocalBrain = localBrain;
    const detected = new Set(
      localBrain?.models.flatMap((model) => [model.id, model.tag]) ?? [],
    );
    if (
      localBrain?.ok &&
      (!selectedModel || !detected.has(selectedModel)) &&
      isLocalGemmaModel(localBrain.activeModel)
    ) {
      selectedModel = localBrain.activeModel;
    }
    const selectedIsDetected =
      selectedModel !== undefined && detected.has(selectedModel);
    // An explicit completed probe is the source of truth. Do not keep a
    // preference selected if its tag disappeared or the local provider failed.
    // `undefined` is reserved for the initial, not-yet-probed render so a
    // stored preference can still be verified on the first health check.
    if (localBrain !== undefined && (!localBrain.ok || !selectedIsDetected)) {
      clearSelection();
    }
    if (selectedIsDetected && selectedModel !== undefined) {
      selection.textContent = `${modelName(selectedModel)} is selected in this browser for your next owner-approved memory search.`;
      storeModelPreference(selectedModel);
      publishPreference(selectedModel);
    } else {
      selection.textContent =
        "Verify a local Gemma runtime before a per-browser ranking preference can be selected.";
    }
    if (connectionBrief) {
      connectionBrief.textContent =
        localBrain?.ok && isLocalGemmaModel(localBrain.activeModel)
          ? `Active local runtime: ${modelName(localBrain.activeModel)}. Select an installed model below only for owner-approved memory-ranking requests.`
          : "Local routing is limited to Gemma 4B and Gemma 2B. The loopback check below reads installed tags only.";
    }
    setNavState(
      localBrain?.ok && isLocalGemmaModel(localBrain.activeModel)
        ? modelName(localBrain.activeModel)
        : localBrain?.ok
          ? "No approved model"
          : "Needs setup",
    );
    models.replaceChildren(
      modelsLegend,
      ...LOCAL_GEMMA_MODELS.map(({ displayName, tag }) =>
        createModelCard(
          displayName,
          tag,
          localBrain,
          selectedModel,
          (model) => {
            selectedModel = model;
            render(renderedLocalBrain);
          },
        ),
      ),
    );
  };
  render(undefined);

  const probeLocalBrain = async () => {
    const address = document.getElementById(
      "daemon-address",
    ) as HTMLInputElement | null;
    const base = normalizeBrowserLoopbackBaseUrl(address?.value ?? "");
    if (base === undefined) {
      panel.dataset.state = "invalid";
      status.textContent = "Enter an exact loopback daemon address before testing the local brain.";
      address?.focus();
      return;
    }

    panel.dataset.state = "checking";
    probe.disabled = true;
    status.textContent = "Checking the local provider and its approved model tags…";
    setNavState("Checking");
    const result = await fetchBrowserLocalBrain(base);
    probe.disabled = false;
    if (!result.ok) {
      panel.dataset.state = "error";
      status.textContent =
        result.error.code === "timeout"
          ? "The local brain check timed out. No model request was made."
          : "The local brain could not be verified through this loopback route.";
      clearSelection();
      render(undefined);
      return;
    }

    panel.dataset.state = result.localBrain.ok ? "ready" : "degraded";
    status.textContent = localBrainCopy(result.localBrain);
    render(result.localBrain);
  };

  probe.addEventListener("click", () => void probeLocalBrain());
  window.addEventListener("memori-health-ready", () => void probeLocalBrain());
  panel.append(heading, control, models);
  const healthForm = bridge.querySelector("#health-form");
  if (healthForm) healthForm.after(panel);
  else bridge.after(panel);
}

/** Install structured, content-free wayfinding around the protected workflows. */
export function initObservatoryDetails(): void {
  insertRouteGuides();
  addHomeReadout();
  installLocalBrainPanel();
}
