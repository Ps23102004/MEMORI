import type {
  BrowserOwnerHandoffCapsule,
  BrowserOwnerHandoffDraft,
  BrowserOwnerHandoffOperation,
  BrowserOwnerSession,
} from "@memori/api-client/browser-owner";

type Dependencies = { getSession: () => BrowserOwnerSession | undefined };
type Snapshot = Pick<
  BrowserOwnerHandoffCapsule,
  "id" | "version" | "contentHash" | "status"
>;
type PendingOutcome = {
  mutationId: string;
  operation: BrowserOwnerHandoffOperation;
  handoffId?: string;
  version?: number;
  vaultId?: string;
  vaultRevision?: string;
};

const text = (tag: string, value: string) => {
  const element = document.createElement(tag);
  element.textContent = value;
  return element;
};
const newMutationId = () => `mut_${crypto.randomUUID().replaceAll("-", "")}`;

export function initHandoffUi({ getSession }: Dependencies): void {
  const required = <T extends Element>(selector: string) =>
    document.querySelector<T>(selector)!;
  const nav = required<HTMLAnchorElement>("#handoff-nav"),
    workspace = required<HTMLElement>("#handoff-workspace"),
    status = required<HTMLElement>("#handoff-status"),
    list = required<HTMLUListElement>("#handoff-list"),
    more = required<HTMLButtonElement>("#handoff-more"),
    refresh = required<HTMLButtonElement>("#handoff-refresh"),
    create = required<HTMLButtonElement>("#handoff-new"),
    project = required<HTMLInputElement>("#handoff-project-filter"),
    title = required<HTMLInputElement>("#handoff-title-filter"),
    state = required<HTMLSelectElement>("#handoff-status-filter"),
    detail = required<HTMLElement>("#handoff-detail-content"),
    detailTitle = required<HTMLElement>("#handoff-detail-title"),
    detailMeta = required<HTMLElement>("#handoff-detail-meta"),
    detailBack = required<HTMLButtonElement>("#handoff-back"),
    revise = required<HTMLButtonElement>("#handoff-revise"),
    previewButton = required<HTMLButtonElement>("#handoff-preview"),
    approve = required<HTMLButtonElement>("#handoff-approve"),
    checkStatus = required<HTMLButtonElement>("#handoff-check-status"),
    history = required<HTMLButtonElement>("#handoff-history");
  const historyPanel = required<HTMLElement>("#handoff-history-panel"),
    historyMeta = required<HTMLElement>("#handoff-history-meta"),
    historyList = required<HTMLOListElement>("#handoff-history-list"),
    historyMore = required<HTMLButtonElement>("#handoff-history-more"),
    historyClose = required<HTMLButtonElement>("#handoff-history-close"),
    diff = required<HTMLElement>("#handoff-diff"),
    diffMeta = required<HTMLElement>("#handoff-diff-meta"),
    diffContent = required<HTMLElement>("#handoff-diff-content");
  const wizard = required<HTMLDialogElement>("#handoff-wizard"),
    wizardForm = required<HTMLFormElement>("#handoff-wizard-form"),
    wizardTitle = required<HTMLElement>("#handoff-wizard-title"),
    wizardStatus = required<HTMLElement>("#handoff-wizard-status"),
    wizardClose = required<HTMLButtonElement>("#handoff-wizard-close"),
    save = required<HTMLButtonElement>("#hw-save"),
    review = required<HTMLButtonElement>("#hw-review-button"),
    reviewOutput = required<HTMLElement>("#hw-review"),
    assistantChoices = required<HTMLElement>("#hw-assistant-choices");
  const decisionRows = required<HTMLElement>("#hw-decisions-rows"),
    taskRows = required<HTMLElement>("#hw-tasks-rows"),
    fileRows = required<HTMLElement>("#hw-files-rows");
  const confirmDialog = required<HTMLDialogElement>(
      "#handoff-approval-confirm",
    ),
    confirmForm = required<HTMLFormElement>("#handoff-approval-confirm-form"),
    confirmClose = required<HTMLButtonElement>(
      "#handoff-approval-confirm-close",
    ),
    confirmCancel = required<HTMLButtonElement>("#handoff-approval-cancel"),
    confirmSubmit = required<HTMLButtonElement>("#handoff-approval-submit"),
    confirmSummary = required<HTMLElement>("#handoff-approval-confirm-summary"),
    confirmAdvisory = required<HTMLElement>(
      "#handoff-approval-confirm-advisory",
    );
  const field = (name: string) =>
    required<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
      `#hw-${name}`,
    );
  let selected: BrowserOwnerHandoffCapsule | undefined,
    cursor: string | undefined,
    historyCursor: string | undefined,
    historySnapshot: Snapshot | undefined,
    detailOrigin: HTMLButtonElement | undefined,
    wizardSnapshot: Snapshot | undefined,
    approvalSnapshot: Snapshot | undefined,
    approvalPreview:
      | {
          version: number;
          contentHash: string;
          reason: string;
          checkedAt: string;
          policyVersion: number | null;
        }
      | undefined,
    pendingOutcome: PendingOutcome | undefined,
    requestedDetailId: string | undefined,
    observedVaultId: string | undefined,
    observedVaultRevision: string | undefined,
    writeActive = false,
    wizardEpoch = 0,
    historyEpoch = 0,
    epoch = 0,
    reviewed = false;
  const controllers = new Set<AbortController>();
  const snapshotOf = (capsule: BrowserOwnerHandoffCapsule): Snapshot => ({
    id: capsule.id,
    version: capsule.version,
    contentHash: capsule.contentHash,
    status: capsule.status,
  });
  const current = (
    session: BrowserOwnerSession,
    request: number,
    selectedId?: string,
    snapshot?: Snapshot,
  ) =>
    request === epoch &&
    session === getSession() &&
    !session.closed &&
    (!selectedId ||
      selected?.id === selectedId ||
      requestedDetailId === selectedId) &&
    (!snapshot ||
      (selected?.id === snapshot.id &&
        selected.version === snapshot.version &&
        selected.contentHash === snapshot.contentHash));
  const requestOptions = () => {
    const controller = new AbortController();
    controllers.add(controller);
    return {
      signal: controller.signal,
      done: () => controllers.delete(controller),
    };
  };
  const clearModal = () => {
    wizardSnapshot = undefined;
    approvalSnapshot = undefined;
    approvalPreview = undefined;
    reviewed = false;
    wizardForm.reset();
    wizardTitle.textContent = "Draft handoff";
    save.textContent = "Save draft";
    for (const select of [
      field("source") as HTMLSelectElement,
      field("target") as HTMLSelectElement,
    ]) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent =
        select.id === "hw-source"
          ? "No source assistant"
          : "No target assistant";
      select.replaceChildren(option);
    }
    decisionRows.replaceChildren();
    taskRows.replaceChildren();
    fileRows.replaceChildren();
    assistantChoices.textContent = "";
    wizardStatus.textContent = "";
    reviewOutput.textContent = "Complete the fields to review this draft.";
    confirmSummary.textContent = "";
    confirmAdvisory.textContent = "";
  };
  const closeWizard = () => {
    wizardEpoch++;
    if (wizard.open) wizard.close();
    clearModal();
  };
  const closeConfirm = () => {
    wizardEpoch++;
    if (confirmDialog.open) confirmDialog.close();
    approvalSnapshot = undefined;
    approvalPreview = undefined;
    confirmSummary.textContent = "";
    confirmAdvisory.textContent = "";
  };
  const abortAll = () => {
    for (const controller of controllers) controller.abort();
    controllers.clear();
  };
  const setActionState = (capsule: BrowserOwnerHandoffCapsule) => {
    const blocked = pendingOutcome !== undefined || writeActive;
    revise.disabled = blocked;
    previewButton.disabled = blocked || capsule.status !== "draft";
    approve.disabled = true;
    checkStatus.disabled = !blocked;
    history.disabled = false;
  };
  const clearHistory = () => {
    historyEpoch++;
    historyCursor = undefined;
    historySnapshot = undefined;
    historyPanel.hidden = true;
    historyList.replaceChildren();
    historyMeta.textContent = "";
    historyMore.disabled = true;
    diff.hidden = true;
    diffMeta.textContent = "";
    diffContent.replaceChildren();
  };
  const purge = () => {
    workspace.hidden = true;
    epoch++;
    abortAll();
    workspace.classList.remove("handoff-mobile-detail");
    detailBack.hidden = true;
    selected = undefined;
    requestedDetailId = undefined;
    observedVaultId = undefined;
    observedVaultRevision = undefined;
    cursor = undefined;
    pendingOutcome = undefined;
    list.replaceChildren();
    detail.replaceChildren();
    detailTitle.textContent = "Handoff detail";
    detailMeta.textContent = "Select a handoff to inspect its stored state.";
    detailOrigin = undefined;
    project.value = "";
    title.value = "";
    state.value = "";
    clearHistory();
    closeWizard();
    closeConfirm();
    [
      more,
      refresh,
      create,
      revise,
      previewButton,
      approve,
      checkStatus,
      history,
    ].forEach((button) => {
      button.disabled = true;
    });
    nav.classList.add("nav-locked");
    nav.textContent = "Handoffs";
    nav.setAttribute("aria-label", "Handoffs, owner session required");
    status.textContent = "Owner session locked. Handoff data was cleared.";
  };
  const capsuleFields = (
    capsule: BrowserOwnerHandoffCapsule,
  ): Array<[string, string]> => [
    ["Project", capsule.projectId],
    ["Title", capsule.title],
    ["Stored status", capsule.status],
    ["Version", String(capsule.version)],
    ["Content hash", capsule.contentHash],
    ["Goal", capsule.goal],
    ["Current state", capsule.currentState],
    ["Completed", capsule.completed.join("\n") || "None"],
    [
      "Decisions",
      capsule.decisions
        .map(
          (item) =>
            `${item.decision}${item.rationale ? ` — ${item.rationale}` : ""}${item.memoryIds.length ? ` [${item.memoryIds.join(", ")}]` : ""}`,
        )
        .join("\n") || "None",
    ],
    [
      "Open tasks",
      capsule.openTasks
        .map((task) => `${task.status}: ${task.text}`)
        .join("\n") || "None",
    ],
    ["Blockers", capsule.blockers.join("\n") || "None"],
    ["Constraints", capsule.constraints.join("\n") || "None"],
    [
      "Relevant files",
      capsule.relevantFiles
        .map((file) => `${file.path}${file.note ? ` — ${file.note}` : ""}`)
        .join("\n") || "None",
    ],
    ["Failed approaches", capsule.failedApproaches.join("\n") || "None"],
    ["Next action", capsule.nextRecommendedAction],
    ["Memory references", capsule.memoryIds.join("\n") || "None"],
    ["Source assistant", capsule.sourceAssistantId ?? "None"],
    ["Target assistant", capsule.targetAssistantId ?? "None"],
    ["Expiry", capsule.expiresAt ?? "None"],
    ["Token budget", String(capsule.tokenBudget)],
  ];
  const render = (capsule: BrowserOwnerHandoffCapsule) => {
    selected = capsule;
    requestedDetailId = undefined;
    clearHistory();
    detailTitle.textContent = capsule.title;
    detailMeta.textContent = `Stored ${capsule.status} · version ${capsule.version} · ${capsule.projectId}`;
    detail.replaceChildren();
    for (const [label, value] of capsuleFields(capsule)) {
      const section = document.createElement("section");
      section.append(text("h4", label), text("pre", value));
      detail.append(section);
    }
    setActionState(capsule);
  };
  const clearSelection = () => {
    requestedDetailId = undefined;
    selected = undefined;
    approvalPreview = undefined;
    detail.replaceChildren();
    detailTitle.textContent = "Handoff detail";
    detailMeta.textContent = "Select a handoff to inspect its stored state.";
    clearHistory();
    [revise, previewButton, approve, history].forEach((button) => {
      button.disabled = true;
    });
  };
  const load = async (append = false) => {
    const session = getSession();
    if (!session || session.closed) return purge();
    const request = ++epoch,
      pending = requestOptions();
    status.textContent = "Loading handoffs…";
    try {
      const result = await session.listHandoffs(
        {
          ...(state.value
            ? {
                status: state.value as
                  "draft" | "approved" | "superseded" | "expired" | "consumed",
              }
            : {}),
          ...(project.value.trim() ? { projectId: project.value.trim() } : {}),
          ...(title.value.trim() ? { query: title.value.trim() } : {}),
          ...(append && cursor ? { cursor } : {}),
          limit: 50,
        },
        { signal: pending.signal },
      );
      if (!current(session, request)) return;
      if (!result.ok) throw new Error(result.error.code);
      const vaultChanged =
        observedVaultId !== undefined &&
        (result.value.vaultId !== observedVaultId ||
          result.value.vaultRevision !== observedVaultRevision);
      if (vaultChanged) {
        clearSelection();
        list.replaceChildren();
        cursor = undefined;
        append = false;
      }
      if (!append) list.replaceChildren();
      observedVaultId = result.value.vaultId;
      observedVaultRevision = result.value.vaultRevision;
      for (const summary of result.value.handoffs) {
        const item = document.createElement("li"),
          button = document.createElement("button");
        button.type = "button";
        button.textContent = `${summary.status} · ${summary.title} · ${summary.projectId}`;
        button.addEventListener("click", () => {
          showDetail(button);
          void loadDetail(summary.id);
        });
        item.append(button);
        list.append(item);
      }
      cursor = result.value.nextCursor;
      more.disabled = !cursor;
      status.textContent = result.value.handoffs.length
        ? `Loaded ${result.value.handoffs.length} handoff summaries.`
        : "No handoffs match these filters.";
    } catch {
      if (current(session, request))
        status.textContent =
          "Could not load handoffs. Retry when the owner session is available.";
    } finally {
      pending.done();
    }
  };
  const loadDetail = async (handoffId: string) => {
    const session = getSession();
    if (!session || session.closed) return purge();
    requestedDetailId = handoffId;
    selected = undefined;
    approvalPreview = undefined;
    clearHistory();
    detail.replaceChildren();
    [revise, previewButton, approve, history].forEach((button) => {
      button.disabled = true;
    });
    const request = ++epoch,
      pending = requestOptions();
    detailTitle.textContent = "Loading handoff…";
    try {
      const result = await session.handoffDetail(handoffId, {
        signal: pending.signal,
      });
      if (
        !current(session, request, handoffId) ||
        requestedDetailId !== handoffId
      )
        return;
      if (!result.ok || result.value.handoff.id !== handoffId)
        throw new Error("detail");
      if (
        (observedVaultId !== undefined &&
          result.value.vaultId !== observedVaultId) ||
        (observedVaultRevision !== undefined &&
          result.value.vaultRevision !== observedVaultRevision)
      )
        return;
      observedVaultId = result.value.vaultId;
      observedVaultRevision = result.value.vaultRevision;
      render(result.value.handoff);
    } catch {
      if (
        current(session, request, handoffId) &&
        requestedDetailId === handoffId
      )
        detailMeta.textContent = "The selected handoff could not be loaded.";
    } finally {
      pending.done();
    }
  };
  const preview = async () => {
    const session = getSession(),
      capsule = selected;
    if (!session || session.closed || !capsule || pendingOutcome) return;
    const snapshot = snapshotOf(capsule),
      request = ++epoch,
      pending = requestOptions();
    previewButton.disabled = true;
    approve.disabled = true;
    try {
      const result = await session.handoffApprovalPreview(snapshot.id, {
        signal: pending.signal,
      });
      if (!current(session, request, snapshot.id, snapshot)) return;
      if (!result.ok) throw new Error(result.error.code);
      const value = result.value;
      if (
        value.handoffId !== snapshot.id ||
        value.version !== snapshot.version ||
        value.contentHash !== snapshot.contentHash
      )
        throw new Error("approval_snapshot_mismatch");
      if (
        value.vaultId !== observedVaultId ||
        value.vaultRevision !== observedVaultRevision
      )
        throw new Error("approval_vault_mismatch");
      const counts = value.referenceCounts
        ? `References: ${value.referenceCounts.eligible} eligible, ${value.referenceCounts.denied} denied, ${value.referenceCounts.deleted} deleted, ${value.referenceCounts.unavailable} unavailable.`
        : "References were not checked at this gate.";
      approvalPreview = {
        version: value.version,
        contentHash: value.contentHash,
        reason: value.reason,
        checkedAt: value.checkedAt,
        policyVersion: value.targetPolicy?.policyVersion ?? null,
      };
      status.textContent = `Approval check: ${value.reason.replaceAll("_", " ")}. ${counts} Checked ${value.checkedAt}.`;
      approve.disabled = value.reason !== "eligible";
    } catch {
      if (current(session, request, snapshot.id, snapshot))
        status.textContent =
          "Approval check was unavailable; no approval can be sent.";
    } finally {
      pending.done();
      if (current(session, request, snapshot.id, snapshot))
        previewButton.disabled = false;
    }
  };
  const lines = (name: string) =>
    field(name)
      .value.split("\n")
      .map((value) => value.trim())
      .filter(Boolean);
  const rowInput = (label: string, value = "", requiredInput = false) => {
    const wrapper = document.createElement("label"),
      input = document.createElement("input");
    wrapper.textContent = label;
    input.value = value;
    input.required = requiredInput;
    wrapper.append(input);
    return { wrapper, input };
  };
  const removeButton = (row: HTMLElement, label: string) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", () => {
      row.remove();
      reviewed = false;
    });
    return button;
  };
  const addDecision = (value?: {
    decision: string;
    rationale?: string;
    memoryIds: string[];
  }) => {
    const row = document.createElement("div");
    row.className = "hw-row";
    const decision = rowInput("Decision", value?.decision ?? "", true),
      rationale = rowInput("Rationale (optional)", value?.rationale ?? ""),
      memory = rowInput(
        "Memory IDs (comma separated)",
        value?.memoryIds.join(", ") ?? "",
      );
    row.append(
      decision.wrapper,
      rationale.wrapper,
      memory.wrapper,
      removeButton(row, "Remove decision"),
    );
    decisionRows.append(row);
  };
  const addTask = (value?: {
    text: string;
    status: "todo" | "doing" | "blocked";
  }) => {
    const row = document.createElement("div");
    row.className = "hw-row";
    const task = rowInput("Task", value?.text ?? "", true),
      label = document.createElement("label"),
      select = document.createElement("select");
    label.textContent = "Status";
    for (const statusValue of ["todo", "doing", "blocked"] as const) {
      const option = document.createElement("option");
      option.value = statusValue;
      option.textContent = statusValue;
      option.selected =
        value?.status === statusValue || (!value && statusValue === "todo");
      select.append(option);
    }
    label.append(select);
    row.append(task.wrapper, label, removeButton(row, "Remove task"));
    taskRows.append(row);
  };
  const addFile = (value?: { path: string; note?: string }) => {
    const row = document.createElement("div");
    row.className = "hw-row";
    const path = rowInput("Path", value?.path ?? "", true),
      note = rowInput("Note (optional)", value?.note ?? "");
    row.append(path.wrapper, note.wrapper, removeButton(row, "Remove file"));
    fileRows.append(row);
  };
  const collection = <T>(
    container: HTMLElement,
    map: (row: HTMLElement) => T,
  ) => Array.from(container.querySelectorAll<HTMLElement>(".hw-row"), map);
  const draft = (): BrowserOwnerHandoffDraft => ({
    projectId: field("project").value.trim(),
    title: field("title").value.trim(),
    goal: field("goal").value.trim(),
    currentState: field("state").value.trim(),
    completed: lines("completed"),
    decisions: collection(decisionRows, (row) => {
      const inputs = row.querySelectorAll<HTMLInputElement>("input");
      return {
        decision: inputs[0]!.value.trim(),
        ...(inputs[1]!.value.trim()
          ? { rationale: inputs[1]!.value.trim() }
          : {}),
        memoryIds: inputs[2]!.value
          .split(",")
          .map((value) => value.trim())
          .filter(Boolean),
      };
    }),
    openTasks: collection(taskRows, (row) => ({
      text: row.querySelector<HTMLInputElement>("input")!.value.trim(),
      status: row.querySelector<HTMLSelectElement>("select")!.value as
        "todo" | "doing" | "blocked",
    })),
    blockers: lines("blockers"),
    constraints: lines("constraints"),
    failedApproaches: lines("failed"),
    relevantFiles: collection(fileRows, (row) => {
      const inputs = row.querySelectorAll<HTMLInputElement>("input");
      return {
        path: inputs[0]!.value.trim(),
        ...(inputs[1]!.value.trim() ? { note: inputs[1]!.value.trim() } : {}),
        contentIncluded: false as const,
      };
    }),
    nextRecommendedAction: field("next").value.trim(),
    memoryIds: lines("memory"),
    tokenBudget: Number(field("budget").value),
    ...(field("source").value.trim()
      ? { sourceAssistantId: field("source").value.trim() }
      : {}),
    ...(field("target").value.trim()
      ? { targetAssistantId: field("target").value.trim() }
      : {}),
    ...(field("expiry").value.trim()
      ? { expiresAt: field("expiry").value.trim() }
      : {}),
  });
  const ensureChoice = (select: HTMLSelectElement, assistantId?: string) => {
    if (
      !assistantId ||
      Array.from(select.options).some((option) => option.value === assistantId)
    )
      return;
    const option = document.createElement("option");
    option.value = assistantId;
    option.textContent = `${assistantId} (stored ID; profile unavailable)`;
    select.append(option);
  };
  const populate = (capsule: BrowserOwnerHandoffCapsule) => {
    field("project").value = capsule.projectId;
    field("title").value = capsule.title;
    ensureChoice(
      field("source") as HTMLSelectElement,
      capsule.sourceAssistantId,
    );
    ensureChoice(
      field("target") as HTMLSelectElement,
      capsule.targetAssistantId,
    );
    field("source").value = capsule.sourceAssistantId ?? "";
    field("target").value = capsule.targetAssistantId ?? "";
    field("goal").value = capsule.goal;
    field("state").value = capsule.currentState;
    field("completed").value = capsule.completed.join("\n");
    field("blockers").value = capsule.blockers.join("\n");
    field("constraints").value = capsule.constraints.join("\n");
    field("failed").value = capsule.failedApproaches.join("\n");
    field("next").value = capsule.nextRecommendedAction;
    field("budget").value = String(capsule.tokenBudget);
    field("expiry").value = capsule.expiresAt ?? "";
    field("memory").value = capsule.memoryIds.join("\n");
    capsule.decisions.forEach(addDecision);
    capsule.openTasks.forEach(addTask);
    capsule.relevantFiles.forEach(addFile);
  };
  const validDraft = (value: BrowserOwnerHandoffDraft) =>
    Boolean(
      value.projectId &&
      value.title &&
      value.goal &&
      value.currentState &&
      value.nextRecommendedAction &&
      Number.isInteger(value.tokenBudget) &&
      value.tokenBudget >= 1,
    );
  const showStep = (step: "details" | "work" | "references" | "review") => {
    for (const name of ["details", "work", "references", "review"] as const) {
      required<HTMLElement>(`#hw-panel-${name}`).hidden = name !== step;
      const button = required<HTMLButtonElement>(`#hw-step-${name}`);
      if (name === step) button.setAttribute("aria-current", "step");
      else button.removeAttribute("aria-current");
    }
    required<HTMLElement>(`#hw-panel-${step}`)
      .querySelector<HTMLElement>("input, textarea, select, button")
      ?.focus();
  };
  const renderReview = () => {
    const value = draft();
    reviewOutput.replaceChildren();
    const add = (label: string, valueText: string) => {
      const section = document.createElement("section");
      section.append(text("h3", label), text("p", valueText || "None"));
      reviewOutput.append(section);
    };
    add("Project", value.projectId);
    add("Title", value.title);
    add("Source assistant", value.sourceAssistantId ?? "None");
    add("Target assistant", value.targetAssistantId ?? "None");
    add("Goal", value.goal);
    add("Current state", value.currentState);
    add("Completed", value.completed.join("\n"));
    add(
      "Decisions",
      value.decisions
        .map(
          (item) =>
            `${item.decision}${item.rationale ? ` — ${item.rationale}` : ""}${item.memoryIds.length ? ` [${item.memoryIds.join(", ")}]` : ""}`,
        )
        .join("\n"),
    );
    add(
      "Open tasks",
      value.openTasks.map((item) => `${item.status}: ${item.text}`).join("\n"),
    );
    add("Blockers", value.blockers.join("\n"));
    add("Constraints", value.constraints.join("\n"));
    add(
      "Relevant files",
      value.relevantFiles
        .map((item) => `${item.path}${item.note ? ` — ${item.note}` : ""}`)
        .join("\n"),
    );
    add("Failed approaches", value.failedApproaches.join("\n"));
    add("Next recommended action", value.nextRecommendedAction);
    add("Memory IDs", value.memoryIds.join("\n"));
    add("Token budget", String(value.tokenBudget));
    add("Expiry", value.expiresAt ?? "None");
    reviewed = validDraft(value);
    wizardStatus.textContent = reviewed
      ? "Review is current. Save when ready."
      : "Complete the required fields before saving.";
    showStep("review");
  };
  const loadAssistantChoices = async () => {
    const session = getSession();
    if (!session || session.closed) return;
    const selectedId = selected?.id,
      snapshot = selected ? snapshotOf(selected) : undefined,
      request = epoch,
      dialogRequest = wizardEpoch,
      pending = requestOptions();
    assistantChoices.textContent = "Loading available assistant profiles…";
    try {
      const result = await session.assistantProfiles({
        signal: pending.signal,
      });
      if (
        !current(session, request, selectedId, snapshot) ||
        dialogRequest !== wizardEpoch ||
        !wizard.open
      )
        return;
      if (!result.ok) throw new Error(result.error.code);
      for (const select of [
        field("source") as HTMLSelectElement,
        field("target") as HTMLSelectElement,
      ]) {
        const existing = select.value;
        select.replaceChildren();
        const none = document.createElement("option");
        none.value = "";
        none.textContent =
          select.id === "hw-source"
            ? "No source assistant"
            : "No target assistant";
        select.append(none);
        for (const profile of result.value.profiles) {
          const option = document.createElement("option");
          option.value = profile.assistantId;
          option.textContent = `${profile.displayName} · ${profile.assistantId} · ${profile.enabled && !profile.expired ? "active" : profile.expired ? "expired" : "disabled"}`;
          select.append(option);
        }
        ensureChoice(select, existing);
        select.value = existing;
      }
      assistantChoices.textContent = result.value.truncated
        ? `Loaded ${result.value.profiles.length} assistant profiles; the owner list is truncated.`
        : `Loaded ${result.value.profiles.length} assistant profiles.`;
    } catch {
      if (
        current(session, request, selectedId, snapshot) &&
        dialogRequest === wizardEpoch &&
        wizard.open
      )
        assistantChoices.textContent =
          "Assistant profiles are unavailable. Stored assistant IDs remain visible when revising.";
    } finally {
      pending.done();
    }
  };
  const inspectAssistantChoice = async (select: HTMLSelectElement) => {
    const assistantId = select.value,
      session = getSession();
    if (!assistantId || !session || session.closed) return;
    const selectedId = selected?.id,
      snapshot = selected ? snapshotOf(selected) : undefined,
      request = epoch,
      dialogRequest = wizardEpoch,
      pending = requestOptions();
    try {
      const result = await session.assistantProfile(assistantId, {
        signal: pending.signal,
      });
      if (
        !current(session, request, selectedId, snapshot) ||
        dialogRequest !== wizardEpoch ||
        !wizard.open ||
        select.value !== assistantId
      )
        return;
      if (!result.ok) throw new Error(result.error.code);
      const policy = result.value.policy;
      assistantChoices.textContent = `${policy.displayName} · ${policy.assistantId} · ${policy.enabled && !result.value.expired ? "active" : result.value.expired ? "expired" : "disabled"}.`;
    } catch {
      if (
        current(session, request, selectedId, snapshot) &&
        dialogRequest === wizardEpoch &&
        wizard.open &&
        select.value === assistantId
      )
        assistantChoices.textContent =
          "The selected assistant profile could not be confirmed; no assistant data was inferred.";
    } finally {
      pending.done();
    }
  };
  const markUnknown = (outcome: PendingOutcome) => {
    pendingOutcome = {
      ...outcome,
      ...(observedVaultId === undefined ? {} : { vaultId: observedVaultId }),
      ...(observedVaultRevision === undefined
        ? {}
        : { vaultRevision: observedVaultRevision }),
    };
    writeActive = true;
    if (selected) setActionState(selected);
    checkStatus.disabled = false;
    create.disabled = true;
    refresh.disabled = false;
    status.textContent =
      "Outcome unconfirmed. Check status before any further handoff write; it will not be resent.";
  };
  const afterCommit = async (
    session: BrowserOwnerSession,
    request: number,
    handoffId: string,
  ) => {
    if (session !== getSession() || session.closed) return;
    pendingOutcome = undefined;
    writeActive = false;
    const refreshEpoch = epoch + 1;
    await load(false);
    if (epoch === refreshEpoch && session === getSession() && !session.closed) {
      showDetail();
      await loadDetail(handoffId);
    }
  };
  const openCreate = () => {
    if (pendingOutcome || writeActive) return;
    clearModal();
    save.disabled = false;
    wizardTitle.textContent = "Draft handoff";
    save.textContent = "Save draft";
    wizard.showModal();
    showStep("details");
    void loadAssistantChoices();
  };
  const openRevise = () => {
    const capsule = selected;
    if (!capsule || pendingOutcome || writeActive) return;
    clearModal();
    save.disabled = false;
    wizardSnapshot = snapshotOf(capsule);
    populate(capsule);
    wizardTitle.textContent = "Revise handoff";
    save.textContent = "Save revision";
    wizardStatus.textContent =
      capsule.status === "approved"
        ? "Saving this full replacement will return the approved handoff to draft."
        : "Saving replaces the complete handoff draft.";
    wizard.showModal();
    showStep("details");
    void loadAssistantChoices();
  };
  required<HTMLButtonElement>("#hw-add-decision").addEventListener(
    "click",
    () => addDecision(),
  );
  required<HTMLButtonElement>("#hw-add-task").addEventListener("click", () =>
    addTask(),
  );
  required<HTMLButtonElement>("#hw-add-file").addEventListener("click", () =>
    addFile(),
  );
  for (const step of ["details", "work", "references", "review"] as const)
    required<HTMLButtonElement>(`#hw-step-${step}`).addEventListener(
      "click",
      () => (step === "review" ? renderReview() : showStep(step)),
    );
  (field("source") as HTMLSelectElement).addEventListener(
    "change",
    (event) =>
      void inspectAssistantChoice(event.currentTarget as HTMLSelectElement),
  );
  (field("target") as HTMLSelectElement).addEventListener(
    "change",
    (event) =>
      void inspectAssistantChoice(event.currentTarget as HTMLSelectElement),
  );
  wizardForm.addEventListener("input", () => {
    reviewed = false;
  });
  wizardForm.addEventListener("change", () => {
    reviewed = false;
  });
  review.addEventListener("click", renderReview);
  wizardClose.addEventListener("click", closeWizard);
  wizard.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeWizard();
  });
  wizardForm.addEventListener("submit", (event) => {
    event.preventDefault();
    void (async () => {
      const session = getSession(),
        snapshot = wizardSnapshot,
        value = draft();
      if (!session || session.closed) return purge();
      if (pendingOutcome || writeActive) {
        wizardStatus.textContent =
          "A handoff write is still unconfirmed. Check status; do not resend.";
        return;
      }
      if (!wizardForm.reportValidity() || !validDraft(value)) {
        wizardStatus.textContent =
          "Complete each required field and use a token budget from 1 to 20,000.";
        return;
      }
      if (!reviewed) {
        wizardStatus.textContent =
          "Review the current draft before saving. Editing a field makes the review stale.";
        showStep("review");
        return;
      }
      const request = ++epoch,
        dialogRequest = wizardEpoch,
        pending = requestOptions(),
        mutation = newMutationId();
      save.disabled = true;
      writeActive = true;
      try {
        const result = snapshot
          ? await session.mutateHandoff(
              snapshot.id,
              {
                mutationId: mutation,
                operation: "revise",
                expectedVersion: snapshot.version,
                expectedContentHash: snapshot.contentHash,
                draft: value,
              },
              { signal: pending.signal },
            )
          : await session.createHandoff(
              { mutationId: mutation, draft: value },
              { signal: pending.signal },
            );
        if (!current(session, request, snapshot?.id, snapshot)) return;
        if (!result.ok) {
          if (result.error.code === "outcome_unknown")
            markUnknown({
              mutationId: mutation,
              operation: snapshot ? "revise" : "create",
              ...(snapshot
                ? { handoffId: snapshot.id, version: snapshot.version + 1 }
                : {}),
            });
          if (dialogRequest === wizardEpoch && wizard.open)
            wizardStatus.textContent =
              result.error.code === "outcome_unknown"
                ? "Outcome unconfirmed. Check status; do not resend."
                : "Save failed. Your full replacement draft remains open for review.";
          if (result.error.code !== "outcome_unknown") writeActive = false;
          return;
        }
        if (dialogRequest === wizardEpoch && wizard.open) closeWizard();
        await afterCommit(session, request, result.value.handoffId);
      } finally {
        pending.done();
        if (
          current(session, request, snapshot?.id, snapshot) &&
          dialogRequest === wizardEpoch &&
          wizard.open &&
          !pendingOutcome &&
          !writeActive
        )
          save.disabled = false;
      }
    })();
  });
  const openApprovalConfirmation = () => {
    const capsule = selected,
      previewResult = approvalPreview;
    if (
      pendingOutcome ||
      writeActive ||
      !capsule ||
      !previewResult ||
      capsule.status !== "draft" ||
      previewResult.reason !== "eligible" ||
      previewResult.version !== capsule.version ||
      previewResult.contentHash !== capsule.contentHash
    ) {
      status.textContent =
        "Run a fresh matching approval check before confirming approval.";
      approve.disabled = true;
      return;
    }
    approvalSnapshot = snapshotOf(capsule);
    confirmSubmit.disabled = false;
    confirmSummary.textContent = `Approve “${capsule.title}” for project ${capsule.projectId}, version ${capsule.version}. Target: ${capsule.targetAssistantId ?? "none"}. Policy version: ${previewResult.policyVersion ?? "unavailable"}.`;
    confirmAdvisory.textContent = `The advisory check was eligible at ${previewResult.checkedAt}. The backend will recheck approval conditions when you submit.`;
    confirmDialog.showModal();
    confirmSubmit.focus();
  };
  const submitApproval = async () => {
    const session = getSession(),
      snapshot = approvalSnapshot,
      previewResult = approvalPreview;
    if (!session || session.closed) return purge();
    if (pendingOutcome || writeActive) return;
    if (
      !snapshot ||
      !previewResult ||
      !selected ||
      selected.id !== snapshot.id ||
      selected.version !== snapshot.version ||
      selected.contentHash !== snapshot.contentHash ||
      selected.status !== "draft" ||
      previewResult.reason !== "eligible" ||
      previewResult.version !== snapshot.version ||
      previewResult.contentHash !== snapshot.contentHash
    ) {
      closeConfirm();
      status.textContent =
        "Approval confirmation is stale. Run a fresh approval check.";
      return;
    }
    const mutation = newMutationId(),
      request = ++epoch,
      pending = requestOptions();
    confirmSubmit.disabled = true;
    writeActive = true;
    try {
      const result = await session.mutateHandoff(
        snapshot.id,
        {
          mutationId: mutation,
          operation: "approve",
          expectedVersion: snapshot.version,
          expectedContentHash: snapshot.contentHash,
        },
        { signal: pending.signal },
      );
      if (!current(session, request, snapshot.id, snapshot)) return;
      if (!result.ok) {
        if (result.error.code === "outcome_unknown")
          markUnknown({
            mutationId: mutation,
            operation: "approve",
            handoffId: snapshot.id,
            version: snapshot.version + 1,
          });
        confirmAdvisory.textContent =
          result.error.code === "outcome_unknown"
            ? "Outcome unconfirmed. Close this dialog and use Check status; do not resend."
            : "Approval was not committed. Run a fresh approval check before trying again.";
        if (result.error.code !== "outcome_unknown") writeActive = false;
        return;
      }
      closeConfirm();
      await afterCommit(session, request, snapshot.id);
    } finally {
      pending.done();
      if (
        current(session, request, snapshot.id, snapshot) &&
        !pendingOutcome &&
        !writeActive
      )
        confirmSubmit.disabled = false;
    }
  };
  const resolveOutcome = async () => {
    const session = getSession(),
      outcome = pendingOutcome;
    if (!session || session.closed) return purge();
    if (!outcome) return;
    const selectedId = selected?.id,
      selectedSnapshot = selected ? snapshotOf(selected) : undefined,
      request = ++epoch,
      pending = requestOptions();
    checkStatus.disabled = true;
    status.textContent = "Checking the prior mutation outcome…";
    try {
      const result = await session.handoffMutationStatus(outcome.mutationId, {
        signal: pending.signal,
      });
      if (!current(session, request, selectedId, selectedSnapshot)) return;
      if (
        !result.ok ||
        result.value.operation !== outcome.operation ||
        // A confirmed local write advances the vault revision, so bind vault
        // identity here and let the guarded list/detail reread establish it.
        (outcome.vaultId !== undefined &&
          result.value.vaultId !== outcome.vaultId) ||
        (outcome.handoffId !== undefined &&
          result.value.handoffId !== outcome.handoffId) ||
        (outcome.version !== undefined &&
          result.value.version !== outcome.version)
      ) {
        status.textContent =
          "The mutation outcome is still unconfirmed. Do not resend it.";
        checkStatus.disabled = false;
        return;
      }
      pendingOutcome = undefined;
      writeActive = false;
      create.disabled = false;
      status.textContent = "The prior mutation was confirmed committed.";
      const refreshEpoch = epoch + 1;
      await load(false);
      if (
        epoch === refreshEpoch &&
        session === getSession() &&
        !session.closed
      ) {
        showDetail();
        await loadDetail(result.value.handoffId);
      }
    } catch {
      if (current(session, request, selectedId, selectedSnapshot)) {
        status.textContent =
          "The mutation outcome is still unconfirmed. Do not resend it.";
        checkStatus.disabled = false;
      }
    } finally {
      pending.done();
    }
  };
  const renderDiff = (
    older: BrowserOwnerHandoffCapsule,
    currentCapsule: BrowserOwnerHandoffCapsule,
  ) => {
    diff.hidden = false;
    diffMeta.textContent = `Version ${older.version} compared with current version ${currentCapsule.version}.`;
    diffContent.replaceChildren();
    const oldFields = new Map(capsuleFields(older)),
      currentFields = new Map(capsuleFields(currentCapsule));
    for (const [label, oldValue] of oldFields) {
      const newValue = currentFields.get(label) ?? "None",
        section = document.createElement("section");
      section.append(
        text(
          "h4",
          `${label}${oldValue === newValue ? " (unchanged)" : " (changed)"}`,
        ),
        text("p", `Previous: ${oldValue}`),
        text("p", `Current: ${newValue}`),
      );
      diffContent.append(section);
    }
  };
  const loadVersion = async (version: number) => {
    const capsule = selected,
      session = getSession(),
      snapshot = historySnapshot;
    if (!capsule || !session || session.closed || !snapshot) return;
    const request = ++epoch,
      panelRequest = historyEpoch,
      pending = requestOptions();
    diff.hidden = false;
    diffMeta.textContent = "Loading retained version…";
    diffContent.replaceChildren();
    try {
      const result = await session.handoffVersion(snapshot.id, version, {
        signal: pending.signal,
      });
      if (
        !current(session, request, snapshot.id, snapshot) ||
        panelRequest !== historyEpoch ||
        historyPanel.hidden ||
        historySnapshot?.id !== snapshot.id ||
        historySnapshot.version !== snapshot.version ||
        (result.ok &&
          (result.value.handoffId !== snapshot.id ||
            result.value.version !== version ||
            result.value.handoff.id !== snapshot.id ||
            result.value.handoff.version !== version))
      )
        return;
      if (!result.ok) throw new Error(result.error.code);
      if (
        result.value.vaultId !== observedVaultId ||
        result.value.vaultRevision !== observedVaultRevision
      )
        return;
      renderDiff(result.value.handoff, capsule);
    } catch {
      if (
        current(session, request, snapshot.id, snapshot) &&
        panelRequest === historyEpoch &&
        !historyPanel.hidden &&
        historySnapshot?.id === snapshot.id &&
        historySnapshot.version === snapshot.version
      ) {
        diff.hidden = false;
        diffMeta.textContent =
          "That retained version could not be read. The comparison was cleared.";
        diffContent.replaceChildren();
      }
    } finally {
      pending.done();
    }
  };
  const loadHistory = async (append = false) => {
    const capsule = selected,
      session = getSession();
    if (!capsule || !session || session.closed) return;
    const snapshot = historySnapshot ?? snapshotOf(capsule),
      request = ++epoch,
      panelRequest = historyEpoch,
      pending = requestOptions();
    historyPanel.hidden = false;
    historyMeta.textContent = "Loading retained versions…";
    if (!append) {
      historyList.replaceChildren();
      diff.hidden = true;
      diffContent.replaceChildren();
      historySnapshot = snapshot;
    }
    try {
      const result = await session.handoffHistory(
        snapshot.id,
        {
          limit: 50,
          ...(append && historyCursor ? { cursor: historyCursor } : {}),
        },
        { signal: pending.signal },
      );
      if (
        !current(session, request, snapshot.id, snapshot) ||
        panelRequest !== historyEpoch ||
        historyPanel.hidden ||
        historySnapshot?.id !== snapshot.id ||
        historySnapshot.version !== snapshot.version
      )
        return;
      if (!result.ok) throw new Error(result.error.code);
      if (
        result.value.handoffId !== snapshot.id ||
        result.value.vaultId !== observedVaultId ||
        result.value.vaultRevision !== observedVaultRevision
      )
        return;
      for (const version of result.value.versions) {
        const item = document.createElement("li"),
          button = document.createElement("button");
        button.type = "button";
        button.textContent = `Version ${version.version} · ${version.status} · ${version.updatedAt}${version.isCurrent ? " · current" : ""}`;
        button.addEventListener(
          "click",
          () => void loadVersion(version.version),
        );
        item.append(button);
        historyList.append(item);
      }
      historyCursor = result.value.nextCursor;
      historyMore.disabled = !historyCursor;
      historyMeta.textContent = `Retains ${result.value.total} versions from version ${result.value.earliestRetainedVersion}; continuity is ${result.value.continuity.replaceAll("_", " ")}. ${result.value.truncated ? "More retained versions may be available." : "No additional retained versions are available."}`;
    } catch {
      if (
        current(session, request, snapshot.id, snapshot) &&
        panelRequest === historyEpoch &&
        !historyPanel.hidden &&
        historySnapshot?.id === snapshot.id
      ) {
        clearHistory();
        status.textContent = "History is unavailable.";
      }
    } finally {
      pending.done();
    }
  };
  refresh.addEventListener("click", () => void load());
  for (const filter of [project, title, state])
    filter.addEventListener("change", clearSelection);
  project.addEventListener("input", clearSelection);
  title.addEventListener("input", clearSelection);
  more.addEventListener("click", () => void load(true));
  previewButton.addEventListener("click", () => void preview());
  create.addEventListener("click", openCreate);
  revise.addEventListener("click", openRevise);
  approve.addEventListener("click", openApprovalConfirmation);
  checkStatus.addEventListener("click", () => void resolveOutcome());
  confirmClose.addEventListener("click", closeConfirm);
  confirmCancel.addEventListener("click", closeConfirm);
  confirmDialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeConfirm();
  });
  confirmForm.addEventListener("submit", (event) => {
    event.preventDefault();
    void submitApproval();
  });
  history.addEventListener("click", () => void loadHistory());
  historyMore.addEventListener("click", () => void loadHistory(true));
  historyClose.addEventListener("click", clearHistory);
  const isMobile = () => window.matchMedia("(max-width: 820px)").matches;
  const showDetail = (origin?: HTMLButtonElement) => {
    if (origin) detailOrigin = origin;
    if (isMobile()) {
      workspace.classList.add("handoff-mobile-detail");
      detailBack.hidden = false;
      detail.focus({ preventScroll: true });
    }
  };
  const returnToList = () => {
    if (!isMobile()) return;
    workspace.classList.remove("handoff-mobile-detail");
    detailBack.hidden = true;
    clearHistory();
    detailOrigin?.focus({ preventScroll: true });
  };
  detailBack.addEventListener("click", returnToList);
  window.addEventListener("keydown", (event) => {
    if (
      event.key === "Escape" &&
      isMobile() &&
      !wizard.open &&
      !confirmDialog.open
    ) {
      event.preventDefault();
      returnToList();
    }
  });
  window.addEventListener("resize", () => {
    if (!isMobile()) {
      workspace.classList.remove("handoff-mobile-detail");
      detailBack.hidden = true;
    } else if (
      selected &&
      workspace.classList.contains("handoff-mobile-detail")
    )
      detailBack.hidden = false;
  });
  nav.addEventListener("click", () => {
    const session = getSession();
    if (session && !session.closed) {
      workspace.hidden = false;
      nav.classList.remove("nav-locked");
      nav.textContent = "Handoffs";
      nav.removeAttribute("aria-label");
      refresh.disabled = false;
      create.disabled = pendingOutcome !== undefined || writeActive;
      void load();
    }
  });
  window.addEventListener("memori-owner-session-cleared", purge);
  window.addEventListener("pagehide", purge);
  window.addEventListener("pageshow", purge);
}
