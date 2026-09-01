import { BRAND } from "@memori/brand";
import {
  fetchBrowserHealth,
  normalizeBrowserLoopbackBaseUrl,
  type BrowserHealth,
  type BrowserHealthErrorCode,
} from "@memori/api-client/browser";
import {
  openBrowserOwnerSession,
  type BrowserOwnerErrorCode,
  type BrowserOwnerProposal,
  type BrowserOwnerDecisionEdit,
  type BrowserOwnerProposalDecision,
  type BrowserOwnerDecisionKind,
  type BrowserOwnerProposalDetail,
  type BrowserOwnerProposalList,
  type BrowserOwnerProposalMemorySummary,
  type BrowserOwnerProposalSummary,
  type BrowserOwnerSession,
  type BrowserOwnerStatus,
} from "@memori/api-client/browser-owner";

import { classifyHealthRecord } from "./health-state.js";

type HealthViewState =
  | "loading"
  | "available"
  | "degraded"
  | "vault-unavailable"
  | "unreachable"
  | "timeout"
  | "http-error"
  | "too-large"
  | "malformed"
  | "invalid-address"
  | "cancelled";

type OwnerSessionState =
  | "locked"
  | "ready"
  | "health-required"
  | "opening"
  | "unlocked"
  | "invalid-address"
  | "unsafe-page"
  | "origin-mismatch"
  | "service-worker-controlled"
  | "credential-refused"
  | "authentication-rejected"
  | "request-rejected"
  | "unreachable"
  | "timeout"
  | "too-large"
  | "malformed"
  | "cancelled"
  | "unknown";

type ReviewFailureState =
  | "authentication-rejected"
  | "request-rejected"
  | "unreachable"
  | "timeout"
  | "too-large"
  | "malformed"
  | "cancelled";

type ReviewInboxState =
  | "locked"
  | "vault-unavailable"
  | "loading"
  | "empty"
  | "ready"
  | ReviewFailureState;

type ProposalDetailState =
  "idle" | "loading" | "ready" | "stale" | ReviewFailureState;

interface AppearancePreferences {
  theme: "system" | "light" | "dark";
  highContrast: boolean;
  reducedTransparency: boolean;
  reducedMotion: boolean;
}

const APPEARANCE_KEY = "memori.appearance.v1";
const DEFAULT_APPEARANCE: AppearancePreferences = {
  theme: "system",
  highContrast: false,
  reducedTransparency: false,
  reducedMotion: false,
};

function required<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (element === null)
    throw new Error(`Missing required interface element: ${selector}`);
  return element;
}

const bridge = required<HTMLElement>("#signal-bridge");
const form = required<HTMLFormElement>("#health-form");
const address = required<HTMLInputElement>("#daemon-address");
const retry = required<HTMLButtonElement>("#retry");
const daemonState = required<HTMLElement>("#daemon-state");
const vaultState = required<HTMLElement>("#vault-state");
const statusTitle = required<HTMLElement>("#status-title");
const statusDetail = required<HTMLElement>("#status-detail");
const providerValue = required<HTMLElement>("#provider-value");
const vaultValue = required<HTMLElement>("#vault-value");
const versionValue = required<HTMLElement>("#version-value");
const loopbackValue = required<HTMLElement>("#loopback-value");
const ownerForm = required<HTMLElement>("#owner-form");
const ownerCredential = required<HTMLInputElement>("#owner-credential");
const ownerUnlock = required<HTMLButtonElement>("#owner-unlock");
const ownerLock = required<HTMLButtonElement>("#owner-lock");
const ownerSessionSummary = required<HTMLElement>("#owner-session-summary");
const ownerSessionStatus = required<HTMLElement>("#owner-session-status");
const ownerWorkflowSession = required<HTMLElement>("#owner-workflow-session");
const reviewNav = required<HTMLAnchorElement>("#review-nav");
const reviewInbox = required<HTMLElement>("#review-inbox");
const reviewStatus = required<HTMLElement>("#review-status");
const reviewStatusTitle = required<HTMLElement>("#review-status-title");
const reviewStatusDetail = required<HTMLElement>("#review-status-detail");
const reviewListMeta = required<HTMLElement>("#review-list-meta");
const reviewListRetry = required<HTMLButtonElement>("#review-list-retry");
const reviewQueue = required<HTMLElement>(".review-queue");
const proposalList = required<HTMLUListElement>("#proposal-list");
const proposalDetailPanel = required<HTMLElement>("#proposal-detail-panel");
const proposalDetailTitle = required<HTMLElement>("#proposal-detail-title");
const proposalDetailMeta = required<HTMLElement>("#proposal-detail-meta");
const reviewDetailBack = required<HTMLButtonElement>("#review-detail-back");
const reviewDetailRetry = required<HTMLButtonElement>("#review-detail-retry");
const proposalDetailContent = required<HTMLElement>("#proposal-detail-content");
const proposalDecisionPanel = required<HTMLElement>("#proposal-decision-panel");
const proposalDecisionStatus = required<HTMLElement>(
  "#proposal-decision-status",
);
const decisionApprove = required<HTMLButtonElement>("#decision-approve");
const decisionEdit = required<HTMLButtonElement>("#decision-edit");
const decisionReject = required<HTMLButtonElement>("#decision-reject");
const decisionMerge = required<HTMLButtonElement>("#decision-merge");
const decisionForm = required<HTMLFormElement>("#proposal-decision-form");
const decisionEditText = required<HTMLTextAreaElement>("#decision-edit-text");
const decisionEditTitle = required<HTMLInputElement>("#decision-edit-title");
const decisionNote = required<HTMLInputElement>("#decision-note");
const decisionSubmit = required<HTMLButtonElement>("#decision-submit");
const decisionCancel = required<HTMLButtonElement>("#decision-cancel");

const theme = required<HTMLSelectElement>("#theme");
const highContrast = required<HTMLInputElement>("#high-contrast");
const reducedTransparency = required<HTMLInputElement>("#reduced-transparency");
const reducedMotion = required<HTMLInputElement>("#reduced-motion");

let activeRequest: AbortController | undefined;
let activeOwnerRequest: AbortController | undefined;
let ownerSession: BrowserOwnerSession | undefined;
let ownerSessionCloseUnsubscribe: (() => void) | undefined;
let lastVerifiedHealthBase: string | undefined;
let activeReviewListRequest: AbortController | undefined;
let activeReviewDetailRequest: AbortController | undefined;
let reviewListSnapshot: BrowserOwnerProposalList | undefined;
let selectedProposalId: string | undefined;
let selectedProposalButton: HTMLButtonElement | undefined;
let reviewEpoch = 0;
let activeDecisionRequest: AbortController | undefined;
let decisionArmed:
  "approve" | "edit_and_approve" | "reject" | "merge" | undefined;
let decisionArmTimer: ReturnType<typeof globalThis.setTimeout> | undefined;
let decisionDetail: BrowserOwnerProposalDetail | undefined;

function resetLedger(): void {
  providerValue.textContent = "Not verified";
  vaultValue.textContent = "Not verified";
  versionValue.textContent = "Not verified";
  loopbackValue.textContent = "Not verified";
}

function writeHealth(health: BrowserHealth): void {
  providerValue.textContent = health.provider;
  vaultValue.textContent = health.vaultState;
  versionValue.textContent = health.version;
  loopbackValue.textContent = health.loopback ? "Confirmed" : "Not verified";
}

function serviceWorkerControlled(): boolean {
  return (
    "serviceWorker" in navigator && navigator.serviceWorker.controller !== null
  );
}

function ownerStateFromError(code: BrowserOwnerErrorCode): OwnerSessionState {
  if (code === "invalid_base_url" || code === "invalid_options")
    return "invalid-address";
  if (code === "unsafe_page_context") return "unsafe-page";
  if (code === "cross_site_base_url") return "origin-mismatch";
  if (code === "service_worker_controlled") return "service-worker-controlled";
  if (code === "invalid_credential") return "credential-refused";
  if (code === "authentication_rejected") return "authentication-rejected";
  if (code === "request_rejected" || code === "http_error")
    return "request-rejected";
  if (code === "timeout") return "timeout";
  if (code === "aborted" || code === "session_closed") return "cancelled";
  if (code === "response_too_large") return "too-large";
  if (code === "malformed_response") return "malformed";
  if (code === "unreachable_or_origin_not_configured") return "unreachable";
  return "unknown";
}

function ownerSessionCopy(
  state: OwnerSessionState,
  status?: BrowserOwnerStatus,
): { title: string; detail: string; workflow: string } {
  switch (state) {
    case "ready":
      return {
        title: "Owner entry ready",
        detail:
          "A valid health response verified this exact daemon address. Enter the owner bearer inline to open a private session.",
        workflow: "Ready for entry",
      };
    case "health-required":
      return {
        title: "Health check required",
        detail:
          "Run a valid credential-free health check for this exact daemon address before owner entry.",
        workflow: "Health required",
      };
    case "opening":
      return {
        title: "Opening owner session",
        detail:
          "The bearer input has been cleared. MEMORI is checking owner status without storing or rendering the credential.",
        workflow: "Opening",
      };
    case "unlocked":
      return {
        title: "Owner session unlocked",
        detail:
          status?.vault.available === false
            ? "The daemon accepted the owner credential, but the owner status says the vault is unavailable. The Review Inbox was not requested."
            : "The daemon accepted the owner credential for this route. The Review Inbox and its owner decision controls are available.",
        workflow:
          status?.vault.available === false
            ? "Unlocked; vault unavailable"
            : "Unlocked; review decisions",
      };
    case "invalid-address":
      return {
        title: "Exact loopback required",
        detail:
          "Owner entry requires the same exact HTTP loopback daemon address that health can verify.",
        workflow: "Address refused",
      };
    case "unsafe-page":
      return {
        title: "Page origin refused",
        detail:
          "Owner entry requires this page to be served from an exact local HTTP loopback origin.",
        workflow: "Origin refused",
      };
    case "origin-mismatch":
      return {
        title: "Origin mismatch",
        detail:
          "Owner entry requires the page origin and daemon address to use the same loopback host.",
        workflow: "Origin mismatch",
      };
    case "service-worker-controlled":
      return {
        title: "Service worker control refused",
        detail:
          "Owner entry is blocked while a service worker controls this page. The session is locked.",
        workflow: "Service worker blocked",
      };
    case "credential-refused":
      return {
        title: "Bearer format refused",
        detail:
          "Enter 32 to 1024 visible printable ASCII characters. The field was cleared.",
        workflow: "Credential refused",
      };
    case "authentication-rejected":
      return {
        title: "Owner credential rejected",
        detail:
          "The daemon did not accept the owner credential. The private session is locked.",
        workflow: "Rejected",
      };
    case "request-rejected":
      return {
        title: "Owner request rejected",
        detail:
          "The daemon rejected the owner status request. No product workflow was exposed.",
        workflow: "Rejected",
      };
    case "unreachable":
      return {
        title: "No owner response",
        detail:
          "The daemon may be unreachable, this origin may not be configured, or the browser refused to expose a response.",
        workflow: "No response",
      };
    case "timeout":
      return {
        title: "Owner request timed out",
        detail:
          "The owner status request exceeded the time limit. The session remains locked.",
        workflow: "Timed out",
      };
    case "too-large":
      return {
        title: "Owner response too large",
        detail:
          "The owner status response exceeded the safe size limit and was refused.",
        workflow: "Too large",
      };
    case "malformed":
      return {
        title: "Owner response refused",
        detail:
          "The daemon did not return the exact owner status record this ceremony requires.",
        workflow: "Malformed",
      };
    case "cancelled":
      return {
        title: "Owner session locked",
        detail:
          "The owner ceremony was cancelled and any private session was closed.",
        workflow: "Locked",
      };
    case "unknown":
      return {
        title: "Owner outcome unknown",
        detail:
          "A protected owner request could not be confirmed. MEMORI did not retry it.",
        workflow: "Unknown",
      };
    case "locked":
    default:
      return {
        title: "Owner session locked",
        detail:
          "Health remains credential-free. Owner entry is inline, memory-only, and exposes no product action controls.",
        workflow: "Locked",
      };
  }
}

function renderOwnerState(
  state: OwnerSessionState,
  status?: BrowserOwnerStatus,
): void {
  const copy = ownerSessionCopy(state, status);
  ownerForm.dataset.sessionState = state;
  ownerSessionSummary.textContent = copy.title;
  ownerSessionStatus.textContent = copy.detail;
  ownerWorkflowSession.textContent = copy.workflow;

  const opening = state === "opening";
  const unlocked = state === "unlocked";
  ownerCredential.disabled = opening || unlocked;
  ownerUnlock.disabled = opening || unlocked;
  ownerUnlock.setAttribute("aria-busy", String(opening));
  ownerLock.disabled =
    ownerSession === undefined && activeOwnerRequest === undefined;
}

function readableToken(value: string): string {
  const spaced = value.replaceAll("_", " ");
  return `${spaced.slice(0, 1).toUpperCase()}${spaced.slice(1)}`;
}

function textElement<K extends keyof HTMLElementTagNameMap>(
  name: K,
  className: string,
  value: string,
): HTMLElementTagNameMap[K] {
  const element = document.createElement(name);
  element.className = className;
  element.textContent = value;
  return element;
}

function appendDefinition(
  list: HTMLDListElement,
  term: string,
  value: string,
): void {
  const row = document.createElement("div");
  row.append(
    textElement("dt", "proposal-term", term),
    textElement("dd", "proposal-value", value),
  );
  list.append(row);
}

function scopeValue(scope: {
  kind: string;
  id?: string;
  label?: string;
}): string {
  return [readableToken(scope.kind), scope.id, scope.label]
    .filter((value): value is string => value !== undefined)
    .join(" · ");
}

function countLine(summary: BrowserOwnerProposalSummary): string {
  return [
    `${String(summary.duplicateCandidateCount)} duplicate candidate${summary.duplicateCandidateCount === 1 ? "" : "s"}`,
    `${String(summary.conflictCandidateCount)} conflict candidate${summary.conflictCandidateCount === 1 ? "" : "s"}`,
    `${String(summary.sensitivityFlagCount)} sensitivity flag${summary.sensitivityFlagCount === 1 ? "" : "s"}`,
  ].join(" · ");
}

function renderProposalSummaries(
  summaries: BrowserOwnerProposalSummary[],
): void {
  const fragment = document.createDocumentFragment();
  for (const summary of summaries) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "proposal-row";

    const heading = document.createElement("span");
    heading.className = "proposal-row-heading";
    heading.append(
      textElement(
        "strong",
        "proposal-operation",
        readableToken(summary.operation),
      ),
      textElement("span", "proposal-status", readableToken(summary.status)),
    );

    const metadata = document.createElement("span");
    metadata.className = "proposal-row-metadata";
    const candidateMetadata = [
      summary.candidate.type === undefined
        ? undefined
        : `Type ${readableToken(summary.candidate.type)}`,
      summary.candidate.scope === undefined
        ? undefined
        : `Scope ${scopeValue(summary.candidate.scope)}`,
      summary.candidate.sensitivity === undefined
        ? undefined
        : `Sensitivity ${readableToken(summary.candidate.sensitivity)}`,
    ].filter((value): value is string => value !== undefined);
    metadata.textContent =
      candidateMetadata.length === 0
        ? "Candidate metadata not supplied"
        : candidateMetadata.join(" · ");

    button.append(
      heading,
      textElement("code", "proposal-id", summary.id),
      metadata,
      textElement(
        "span",
        "proposal-source",
        `From ${summary.source.assistantId} · ${summary.source.createdAt}`,
      ),
      textElement(
        "span",
        "proposal-confidence",
        `Confidence ${String(summary.confidence)}`,
      ),
      textElement("span", "proposal-counts", countLine(summary)),
      textElement("span", "proposal-row-action", "View details"),
    );
    if (summary.targetMemoryId !== undefined)
      button.append(
        textElement(
          "span",
          "proposal-target",
          `Target memory ${summary.targetMemoryId}`,
        ),
      );

    button.addEventListener("click", () => {
      if (selectedProposalButton !== button) {
        selectedProposalButton?.removeAttribute("aria-current");
        selectedProposalButton = button;
        button.setAttribute("aria-current", "true");
      }
      selectedProposalId = summary.id;
      void loadProposalDetail(summary.id);
    });
    item.append(button);
    fragment.append(item);
  }
  proposalList.replaceChildren(fragment);
}

function renderStringList(
  heading: string,
  values: string[],
): HTMLElement | undefined {
  if (values.length === 0) return;
  const group = document.createElement("div");
  group.className = "proposal-list-group";
  group.append(textElement("h5", "proposal-subheading", heading));
  const list = document.createElement("ul");
  for (const value of values) {
    const item = document.createElement("li");
    item.textContent = value;
    list.append(item);
  }
  group.append(list);
  return group;
}

function renderRelatedMemory(
  summary: BrowserOwnerProposalMemorySummary,
): HTMLLIElement {
  const item = document.createElement("li");
  item.className = "related-memory";
  item.append(
    textElement("h5", "related-memory-title", summary.title),
    textElement("code", "related-memory-id", summary.id),
  );
  const metadata = document.createElement("dl");
  metadata.className = "related-memory-metadata";
  appendDefinition(metadata, "Type", readableToken(summary.type));
  appendDefinition(metadata, "Status", readableToken(summary.status));
  appendDefinition(metadata, "Scope", scopeValue(summary.scope));
  appendDefinition(metadata, "Sensitivity", readableToken(summary.sensitivity));
  appendDefinition(metadata, "Confidence", String(summary.confidence));
  appendDefinition(metadata, "Version", String(summary.version));
  appendDefinition(metadata, "Updated", summary.updatedAt);
  item.append(metadata);
  return item;
}

function proposalMetadata(proposal: BrowserOwnerProposal): HTMLDListElement {
  const metadata = document.createElement("dl");
  metadata.className = "proposal-metadata";
  appendDefinition(metadata, "Proposal ID", proposal.id);
  appendDefinition(metadata, "Operation", readableToken(proposal.operation));
  appendDefinition(metadata, "Status", readableToken(proposal.status));
  appendDefinition(metadata, "Confidence", String(proposal.confidence));
  if (proposal.targetMemoryId !== undefined)
    appendDefinition(metadata, "Target memory", proposal.targetMemoryId);
  if (proposal.candidate.title !== undefined)
    appendDefinition(metadata, "Candidate title", proposal.candidate.title);
  if (proposal.candidate.type !== undefined)
    appendDefinition(
      metadata,
      "Candidate type",
      readableToken(proposal.candidate.type),
    );
  if (proposal.candidate.scope !== undefined)
    appendDefinition(
      metadata,
      "Candidate scope",
      scopeValue(proposal.candidate.scope),
    );
  if (proposal.candidate.sensitivity !== undefined)
    appendDefinition(
      metadata,
      "Candidate sensitivity",
      readableToken(proposal.candidate.sensitivity),
    );
  return metadata;
}

function renderProposalDetail(detail: BrowserOwnerProposalDetail): void {
  const proposal = detail.proposal;
  const fragment = document.createDocumentFragment();

  const candidate = document.createElement("section");
  candidate.className = "proposal-detail-section";
  candidate.append(
    textElement("h4", "proposal-section-title", "Candidate content"),
    proposalMetadata(proposal),
    textElement(
      "pre",
      "proposal-canonical-text",
      proposal.candidate.canonicalText,
    ),
  );
  const tags = renderStringList(
    "Candidate tags",
    proposal.candidate.tags ?? [],
  );
  if (tags !== undefined) candidate.append(tags);
  fragment.append(candidate);

  const rationale = document.createElement("section");
  rationale.className = "proposal-detail-section";
  rationale.append(
    textElement("h4", "proposal-section-title", "Proposal rationale"),
    textElement("p", "proposal-rationale", proposal.rationale),
  );
  fragment.append(rationale);

  const provenance = document.createElement("section");
  provenance.className = "proposal-detail-section";
  provenance.append(
    textElement("h4", "proposal-section-title", "Source record"),
  );
  const sourceMetadata = document.createElement("dl");
  sourceMetadata.className = "proposal-metadata";
  appendDefinition(sourceMetadata, "Assistant", proposal.source.assistantId);
  appendDefinition(sourceMetadata, "Created", proposal.source.createdAt);
  if (proposal.source.sessionId !== undefined)
    appendDefinition(sourceMetadata, "Session", proposal.source.sessionId);
  if (proposal.source.sourceHash !== undefined)
    appendDefinition(sourceMetadata, "Source hash", proposal.source.sourceHash);
  provenance.append(sourceMetadata);
  if (proposal.source.excerpt !== undefined)
    provenance.append(
      textElement("pre", "proposal-source-excerpt", proposal.source.excerpt),
    );
  fragment.append(provenance);

  const reviewSignals = document.createElement("section");
  reviewSignals.className = "proposal-detail-section";
  reviewSignals.append(
    textElement("h4", "proposal-section-title", "Review signals"),
  );
  for (const group of [
    renderStringList("Duplicate candidates", proposal.duplicateCandidateIds),
    renderStringList("Conflict candidates", proposal.conflictCandidateIds),
    renderStringList("Sensitivity flags", proposal.sensitivityFlags),
  ])
    if (group !== undefined) reviewSignals.append(group);
  if (
    proposal.duplicateCandidateIds.length === 0 &&
    proposal.conflictCandidateIds.length === 0 &&
    proposal.sensitivityFlags.length === 0
  )
    reviewSignals.append(
      textElement("p", "proposal-empty-note", "No review signals reported."),
    );
  fragment.append(reviewSignals);

  if (proposal.decidedAt !== undefined || proposal.decisionNote !== undefined) {
    const decisionRecord = document.createElement("section");
    decisionRecord.className = "proposal-detail-section";
    decisionRecord.append(
      textElement("h4", "proposal-section-title", "Recorded decision metadata"),
    );
    const decisionMetadata = document.createElement("dl");
    decisionMetadata.className = "proposal-metadata";
    if (proposal.decidedAt !== undefined)
      appendDefinition(decisionMetadata, "Decided", proposal.decidedAt);
    if (proposal.decisionNote !== undefined)
      appendDefinition(
        decisionMetadata,
        "Decision note",
        proposal.decisionNote,
      );
    decisionRecord.append(decisionMetadata);
    fragment.append(decisionRecord);
  }

  const related = document.createElement("section");
  related.className = "proposal-detail-section";
  related.append(
    textElement("h4", "proposal-section-title", "Related memory metadata"),
    textElement(
      "p",
      "proposal-section-note",
      detail.relatedMemoryTruncated
        ? `Showing ${String(detail.relatedMemorySummaries.length + detail.missingMemoryIds.length)} of ${String(detail.relatedMemoryTotal)} related references. Memory content is not included.`
        : `${String(detail.relatedMemoryTotal)} related reference${detail.relatedMemoryTotal === 1 ? "" : "s"}. Memory content is not included.`,
    ),
  );
  if (detail.relatedMemorySummaries.length > 0) {
    const relatedList = document.createElement("ul");
    relatedList.className = "related-memory-list";
    for (const summary of detail.relatedMemorySummaries)
      relatedList.append(renderRelatedMemory(summary));
    related.append(relatedList);
  }
  const missing = renderStringList(
    "Unavailable related memory IDs",
    detail.missingMemoryIds,
  );
  if (missing !== undefined) related.append(missing);
  if (detail.relatedMemoryTotal === 0)
    related.append(
      textElement("p", "proposal-empty-note", "No related memories reported."),
    );
  fragment.append(related);

  proposalDetailContent.replaceChildren(fragment);
  proposalDetailMeta.textContent = `Vault revision ${detail.vaultRevision} · full authenticated owner detail`;
  renderDecisionPanel(detail);
  reviewInbox.dataset.detailOpen = "true";
  proposalDetailPanel.dataset.detailState = "ready";
  proposalDetailPanel.setAttribute("aria-busy", "false");
  reviewDetailBack.hidden = false;
  reviewDetailRetry.hidden = true;
}

function reviewFailureFromError(
  code: BrowserOwnerErrorCode,
): ReviewFailureState {
  if (code === "authentication_rejected") return "authentication-rejected";
  if (code === "timeout") return "timeout";
  if (code === "aborted" || code === "session_closed") return "cancelled";
  if (code === "response_too_large") return "too-large";
  if (code === "malformed_response" || code === "invalid_options")
    return "malformed";
  if (code === "unreachable_or_origin_not_configured") return "unreachable";
  return "request-rejected";
}

function reviewStateCopy(state: ReviewInboxState): {
  title: string;
  detail: string;
} {
  switch (state) {
    case "vault-unavailable":
      return {
        title: "Review Inbox unavailable",
        detail:
          "The authenticated owner status says the vault is unavailable. No proposal request was sent.",
      };
    case "loading":
      return {
        title: "Loading proposal summaries",
        detail:
          "MEMORI is requesting one bounded, content-free list from the authenticated owner session.",
      };
    case "empty":
      return {
        title: "Review Inbox empty",
        detail:
          "The authenticated daemon returned a valid proposal list with no rows.",
      };
    case "ready":
      return {
        title: "Proposal summaries ready",
        detail:
          "Select one content-free row to request its full owner-only detail. No decision controls are available.",
      };
    case "authentication-rejected":
      return {
        title: "Owner authentication rejected",
        detail:
          "The owner session was locked and all proposal data was cleared. Unlock again to retry.",
      };
    case "request-rejected":
      return {
        title: "Proposal list rejected",
        detail:
          "The daemon rejected the read-only list request. No proposal data was retained; retry explicitly if appropriate.",
      };
    case "unreachable":
      return {
        title: "No proposal response",
        detail:
          "The daemon may be unreachable or this exact origin may not be configured. No proposal data was retained.",
      };
    case "timeout":
      return {
        title: "Proposal list timed out",
        detail:
          "The bounded read exceeded its time limit. No proposal data was retained; retry is explicit.",
      };
    case "too-large":
      return {
        title: "Proposal list refused",
        detail:
          "The response exceeded the safe size limit. No proposal data was retained.",
      };
    case "malformed":
      return {
        title: "Proposal list refused",
        detail:
          "The response did not match the exact content-free proposal-list contract. No proposal data was retained.",
      };
    case "cancelled":
      return {
        title: "Proposal read cancelled",
        detail:
          "The in-flight read was cancelled and its result was discarded.",
      };
    case "locked":
    default:
      return {
        title: "Owner session required",
        detail:
          "Unlock the private owner session above to load real proposal summaries. This interface does not persist proposal data.",
      };
  }
}

function renderReviewState(state: ReviewInboxState): void {
  const copy = reviewStateCopy(state);
  reviewInbox.dataset.reviewState = state;
  reviewStatus.dataset.reviewState = state;
  reviewStatusTitle.textContent = copy.title;
  reviewStatusDetail.textContent = copy.detail;
  reviewStatus.setAttribute("aria-busy", String(state === "loading"));
  reviewQueue.setAttribute("aria-busy", String(state === "loading"));
  reviewNav.textContent =
    state === "ready" || state === "empty"
      ? "Review Inbox · read-only"
      : state === "loading"
        ? "Review Inbox · loading"
        : state === "vault-unavailable"
          ? "Review Inbox · unavailable"
          : state === "locked" || state === "authentication-rejected"
            ? "Review Inbox · locked"
            : "Review Inbox · retry required";
  const retryable =
    state === "request-rejected" ||
    state === "unreachable" ||
    state === "timeout" ||
    state === "too-large" ||
    state === "malformed";
  reviewListRetry.hidden = !retryable;
  reviewListRetry.disabled = !retryable || ownerSession === undefined;
  if (state === "locked" || state === "vault-unavailable")
    reviewListMeta.textContent = "No owner data loaded";
  else if (state === "loading") reviewListMeta.textContent = "Loading…";
  else if (retryable || state === "cancelled")
    reviewListMeta.textContent = "No proposal data retained";
}

function detailStateCopy(state: ProposalDetailState): string {
  switch (state) {
    case "loading":
      return "Loading one selected proposal detail…";
    case "stale":
      return "The vault changed after the list loaded. Refresh the proposal list before opening detail.";
    case "authentication-rejected":
      return "Owner authentication was rejected. The session and proposal data were cleared.";
    case "request-rejected":
      return "The daemon rejected this read-only detail request. Retry is explicit.";
    case "unreachable":
      return "No detail response was available. Check the daemon or exact configured origin, then retry explicitly.";
    case "timeout":
      return "The bounded detail read exceeded its time limit. Retry is explicit.";
    case "too-large":
      return "The detail response exceeded the safe size limit and was refused.";
    case "malformed":
      return "The response did not match the exact owner proposal-detail contract and was refused.";
    case "cancelled":
      return "The detail read was cancelled and its result was discarded.";
    case "idle":
    default:
      return "Select a content-free proposal row after unlocking to inspect its full authenticated detail.";
  }
}

function renderProposalDetailState(state: ProposalDetailState): void {
  reviewInbox.dataset.detailOpen = String(state !== "idle");
  proposalDetailPanel.dataset.detailState = state;
  proposalDetailPanel.setAttribute("aria-busy", String(state === "loading"));
  if (state === "ready") {
    reviewDetailBack.hidden = false;
    reviewDetailRetry.hidden = true;
    return;
  }
  proposalDetailMeta.textContent =
    state === "loading" ? "Bounded owner read in progress" : "No detail loaded";
  proposalDetailContent.replaceChildren(
    textElement("p", "review-placeholder", detailStateCopy(state)),
  );
  const retryable =
    state === "request-rejected" ||
    state === "unreachable" ||
    state === "timeout" ||
    state === "too-large" ||
    state === "malformed";
  reviewDetailRetry.hidden =
    !retryable ||
    selectedProposalId === undefined ||
    ownerSession === undefined;
  reviewDetailRetry.disabled = reviewDetailRetry.hidden;
  reviewDetailBack.hidden = state === "idle";
}

function clearReviewInbox(state: ReviewInboxState = "locked"): void {
  reviewEpoch += 1;
  activeReviewListRequest?.abort();
  activeReviewDetailRequest?.abort();
  activeReviewListRequest = undefined;
  activeReviewDetailRequest = undefined;
  reviewListSnapshot = undefined;
  selectedProposalId = undefined;
  selectedProposalButton = undefined;
  proposalList.replaceChildren();
  reviewListMeta.textContent = "No owner data loaded";
  resetDecisionUi();
  renderProposalDetailState("idle");
  renderReviewState(state);
}

function discardProposalDetail(
  state: ProposalDetailState = "idle",
  restoreFocus = false,
): void {
  const previousButton = selectedProposalButton;
  reviewEpoch += 1;
  activeReviewDetailRequest?.abort();
  activeReviewDetailRequest = undefined;
  selectedProposalId = undefined;
  selectedProposalButton?.removeAttribute("aria-current");
  selectedProposalButton = undefined;
  resetDecisionUi();
  renderProposalDetailState(state);
  if (restoreFocus && previousButton?.isConnected)
    previousButton.focus({ preventScroll: true });
}

async function loadProposalList(): Promise<void> {
  const session = ownerSession;
  if (session === undefined || session.closed) {
    clearReviewInbox("locked");
    return;
  }

  const epoch = reviewEpoch + 1;
  reviewEpoch = epoch;
  activeReviewListRequest?.abort();
  activeReviewDetailRequest?.abort();
  resetDecisionUi();
  const request = new AbortController();
  activeReviewListRequest = request;
  activeReviewDetailRequest = undefined;
  reviewListSnapshot = undefined;
  selectedProposalId = undefined;
  selectedProposalButton = undefined;
  proposalList.replaceChildren();
  renderProposalDetailState("idle");
  renderReviewState("loading");

  const result = await session.proposalList({ signal: request.signal });
  if (
    !result.ok &&
    result.error.code === "authentication_rejected" &&
    settleOwnerAuthenticationRejection(session)
  )
    return;
  if (
    activeReviewListRequest !== request ||
    reviewEpoch !== epoch ||
    ownerSession !== session ||
    session.closed
  )
    return;
  activeReviewListRequest = undefined;

  if (!result.ok) {
    const failureState = reviewFailureFromError(result.error.code);
    proposalList.replaceChildren();
    reviewListSnapshot = undefined;
    renderProposalDetailState("idle");
    if (
      result.error.code === "authentication_rejected" ||
      result.error.code === "session_closed"
    ) {
      clearReviewInbox(
        result.error.code === "authentication_rejected"
          ? "authentication-rejected"
          : "locked",
      );
      return;
    }
    renderReviewState(failureState);
    return;
  }

  reviewListSnapshot = result.value;
  renderProposalSummaries(result.value.proposals);
  reviewListMeta.textContent = result.value.truncated
    ? `Showing ${String(result.value.proposals.length)} of ${String(result.value.total)} summaries · vault revision ${result.value.vaultRevision}`
    : `${String(result.value.total)} proposal summar${result.value.total === 1 ? "y" : "ies"} · vault revision ${result.value.vaultRevision}`;
  renderReviewState(result.value.total === 0 ? "empty" : "ready");
}

async function loadProposalDetail(proposalId: string): Promise<void> {
  const session = ownerSession;
  const snapshot = reviewListSnapshot;
  if (session === undefined || session.closed || snapshot === undefined) {
    discardProposalDetail("cancelled");
    return;
  }

  const epoch = reviewEpoch + 1;
  reviewEpoch = epoch;
  activeReviewDetailRequest?.abort();
  const request = new AbortController();
  activeReviewDetailRequest = request;
  renderProposalDetailState("loading");
  proposalDetailTitle.focus({ preventScroll: true });

  const result = await session.proposalDetail(proposalId, {
    signal: request.signal,
  });
  if (
    !result.ok &&
    result.error.code === "authentication_rejected" &&
    settleOwnerAuthenticationRejection(session)
  )
    return;
  if (
    activeReviewDetailRequest !== request ||
    reviewEpoch !== epoch ||
    ownerSession !== session ||
    session.closed ||
    selectedProposalId !== proposalId ||
    reviewListSnapshot !== snapshot
  )
    return;
  activeReviewDetailRequest = undefined;

  if (!result.ok) {
    const failureState = reviewFailureFromError(result.error.code);
    if (
      result.error.code === "authentication_rejected" ||
      result.error.code === "session_closed"
    ) {
      clearReviewInbox(
        result.error.code === "authentication_rejected"
          ? "authentication-rejected"
          : "locked",
      );
      return;
    }
    renderProposalDetailState(failureState);
    proposalDetailTitle.focus({ preventScroll: true });
    return;
  }

  if (
    result.value.vaultId !== snapshot.vaultId ||
    result.value.vaultRevision !== snapshot.vaultRevision
  ) {
    renderProposalDetailState("stale");
    reviewListRetry.hidden = false;
    reviewListRetry.disabled = false;
    proposalDetailTitle.focus({ preventScroll: true });
    return;
  }

  renderProposalDetail(result.value);
  proposalDetailTitle.focus({ preventScroll: true });
}

const DECISION_ARM_WINDOW_MS = 10_000;

function resetDecisionUi(): void {
  if (decisionArmTimer !== undefined) globalThis.clearTimeout(decisionArmTimer);
  decisionArmTimer = undefined;
  decisionArmed = undefined;
  activeDecisionRequest?.abort();
  activeDecisionRequest = undefined;
  decisionDetail = undefined;
  proposalDecisionPanel.hidden = true;
  decisionForm.hidden = true;
  decisionApprove.disabled = false;
  decisionEdit.disabled = false;
  decisionReject.disabled = false;
  decisionMerge.disabled = false;
  decisionApprove.textContent = "Approve";
  decisionReject.textContent = "Reject";
  decisionMerge.textContent = "Merge duplicates";
  decisionEditText.value = "";
  decisionEditTitle.value = "";
  decisionNote.value = "";
  proposalDecisionStatus.textContent = "";
}

function setDecisionBusy(busy: boolean): void {
  decisionApprove.disabled = busy;
  decisionEdit.disabled = busy;
  decisionReject.disabled = busy;
  decisionMerge.disabled = busy;
  decisionSubmit.disabled = busy;
  decisionCancel.disabled = busy;
}

function disarmDecision(): void {
  if (decisionArmTimer !== undefined) globalThis.clearTimeout(decisionArmTimer);
  decisionArmTimer = undefined;
  decisionArmed = undefined;
  decisionApprove.textContent = "Approve";
  decisionReject.textContent = "Reject";
  decisionMerge.textContent = "Merge duplicates";
}

function armDecision(
  kind: Exclude<BrowserOwnerDecisionKind, "edit_and_approve">,
): void {
  if (decisionArmed === kind) return;
  disarmDecision();
  decisionArmed = kind;
  if (kind === "approve")
    decisionApprove.textContent =
      decisionDetail?.proposal.operation === "delete_request"
        ? "Confirm deletion approval"
        : "Confirm approval";
  else if (kind === "reject") decisionReject.textContent = "Confirm rejection";
  else decisionMerge.textContent = "Confirm merge";
  decisionArmTimer = globalThis.setTimeout(
    () => disarmDecision(),
    DECISION_ARM_WINDOW_MS,
  );
  (decisionArmTimer as unknown as { unref?: () => void }).unref?.();
}

function renderDecisionPanel(detail: BrowserOwnerProposalDetail): void {
  decisionDetail = detail;
  const proposal = detail.proposal;
  if (proposal.status !== "pending") {
    resetDecisionUi();
    decisionDetail = detail;
    proposalDecisionPanel.hidden = false;
    proposalDecisionStatus.textContent = `Decision recorded: ${proposal.status} at ${proposal.decidedAt ?? "an unavailable time"}.`;
    for (const button of [
      decisionApprove,
      decisionEdit,
      decisionReject,
      decisionMerge,
    ])
      button.hidden = true;
    return;
  }
  for (const button of [
    decisionApprove,
    decisionEdit,
    decisionReject,
    decisionMerge,
  ])
    button.hidden = false;
  decisionApprove.textContent =
    proposal.operation === "delete_request" ? "Approve deletion" : "Approve";
  const mergeEligible =
    (proposal.operation === "create" || proposal.operation === "update") &&
    proposal.duplicateCandidateIds.length > 0 &&
    proposal.duplicateCandidateIds.length <= 16;
  decisionMerge.hidden = !mergeEligible;
  decisionMerge.textContent =
    proposal.duplicateCandidateIds.length > 16
      ? "Merge unavailable"
      : "Merge duplicates";
  decisionMerge.disabled = !mergeEligible;
  decisionForm.hidden = true;
  proposalDecisionPanel.hidden = false;
  proposalDecisionStatus.textContent =
    "Two-step confirmation: select a decision, then confirm it within ten seconds.";
}

function decisionOutcomeCopy(result: BrowserOwnerProposalDecision): string {
  const base = result.replay
    ? "This decision was already recorded; the recorded outcome was returned again."
    : "Decision recorded.";
  if (result.decision === "reject")
    return `${base} The proposal stays propose-only; no memory content changed.`;
  const applied = result.applied;
  if (applied.deleted === true)
    return `${base} The target memory was deleted through the audited deletion service.`;
  if (applied.memoryId !== undefined)
    return `${base} Memory ${applied.memoryId}${
      applied.version === undefined ? "" : ` version ${String(applied.version)}`
    } now carries the approved content.${
      applied.duplicateIds.length === 0
        ? ""
        : ` Duplicate links were written to ${String(applied.duplicateIds.length)} related memor${applied.duplicateIds.length === 1 ? "y" : "ies"}.`
    }`;
  return base;
}

async function submitDecision(
  kind: BrowserOwnerDecisionKind,
  editedCandidate?: BrowserOwnerDecisionEdit,
): Promise<void> {
  const session = ownerSession;
  const detail = decisionDetail;
  const proposalId = detail?.proposal.id;
  if (session === undefined || session.closed || proposalId === undefined) {
    resetDecisionUi();
    return;
  }
  disarmDecision();
  setDecisionBusy(true);
  proposalDecisionStatus.textContent = "Sending the owner decision…";
  const request = new AbortController();
  activeDecisionRequest = request;
  const note = decisionNote.value.length > 0 ? decisionNote.value : undefined;
  const result = await session.proposalDecision(
    proposalId,
    {
      decision: kind,
      ...(note === undefined ? {} : { decisionNote: note }),
      ...(editedCandidate === undefined ? {} : { editedCandidate }),
    },
    { signal: request.signal },
  );
  if (
    !result.ok &&
    result.error.code === "authentication_rejected" &&
    settleOwnerAuthenticationRejection(session)
  )
    return;
  if (activeDecisionRequest !== request || ownerSession !== session) {
    setDecisionBusy(false);
    return;
  }
  activeDecisionRequest = undefined;
  setDecisionBusy(false);
  if (!result.ok) {
    const code = result.error.code;
    if (code === "session_closed") {
      resetDecisionUi();
      return;
    }
    if (code === "outcome_unknown") {
      proposalDecisionStatus.textContent =
        "The decision was sent, but its outcome could not be confirmed. It was not retried. Use Refresh to check the recorded proposal status.";
      return;
    }
    if (code === "request_rejected") {
      proposalDecisionStatus.textContent =
        "The daemon refused the decision (for example, the proposal was already decided differently). Use Refresh to check the recorded proposal status.";
      return;
    }
    proposalDecisionStatus.textContent =
      code === "timeout"
        ? "The decision request timed out. It was not retried; use Refresh to check the recorded proposal status."
        : "The decision request failed. It was not retried; use Refresh to check the recorded proposal status.";
    return;
  }
  const outcomeText = decisionOutcomeCopy(result.value);
  decisionNote.value = "";
  decisionEditText.value = "";
  decisionEditTitle.value = "";
  decisionForm.hidden = true;
  await refreshDecisionDetail(proposalId, outcomeText);
}

/**
 * After a decision, re-read the same proposal detail directly and render the
 * recorded decision state. The queue row stays until the owner refreshes the
 * list; the Refresh button is surfaced explicitly.
 */
async function refreshDecisionDetail(
  proposalId: string,
  outcomeText: string,
): Promise<void> {
  const session = ownerSession;
  if (session === undefined || session.closed) {
    resetDecisionUi();
    return;
  }
  proposalDecisionStatus.textContent = outcomeText;
  reviewListRetry.hidden = false;
  reviewListRetry.disabled = false;
  const request = new AbortController();
  activeDecisionRequest = request;
  const result = await session.proposalDetail(proposalId, {
    signal: request.signal,
  });
  if (activeDecisionRequest !== request || ownerSession !== session) return;
  activeDecisionRequest = undefined;
  if (!result.ok || result.value.proposal.id !== proposalId) {
    proposalDecisionStatus.textContent = `${outcomeText} Refresh the queue to load the recorded status.`;
    return;
  }
  renderDecisionPanel(result.value);
  const recorded = proposalDecisionStatus.textContent ?? "";
  proposalDecisionStatus.textContent = `${recorded} ${outcomeText}`.trim();
  proposalDetailMeta.textContent = `Vault revision ${result.value.vaultRevision} · full authenticated owner detail`;
}

function wireDecisionControls(): void {
  decisionApprove.addEventListener("click", () => {
    if (decisionArmed === "approve") void submitDecision("approve");
    else armDecision("approve");
  });
  decisionReject.addEventListener("click", () => {
    if (decisionArmed === "reject") void submitDecision("reject");
    else armDecision("reject");
  });
  decisionMerge.addEventListener("click", () => {
    if (decisionArmed === "merge") void submitDecision("merge");
    else armDecision("merge");
  });
  decisionEdit.addEventListener("click", () => {
    disarmDecision();
    const proposal = decisionDetail?.proposal;
    if (proposal === undefined) return;
    decisionEditText.value = proposal.candidate.canonicalText;
    decisionEditTitle.value = proposal.candidate.title ?? "";
    decisionForm.hidden = false;
    decisionSubmit.textContent =
      proposal.operation === "delete_request"
        ? "Confirm edited deletion approval"
        : "Confirm edited approval";
    decisionEditText.focus();
  });
  decisionCancel.addEventListener("click", () => {
    decisionForm.hidden = true;
    decisionEditText.value = "";
    decisionEditTitle.value = "";
  });
  decisionForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const text = decisionEditText.value;
    if (text.length === 0) {
      proposalDecisionStatus.textContent =
        "Edited canonical text is required before confirming.";
      return;
    }
    const title = decisionEditTitle.value;
    const editedCandidate: BrowserOwnerDecisionEdit = {
      canonicalText: text,
      ...(title.length === 0 ? {} : { title }),
    };
    void submitDecision("edit_and_approve", editedCandidate);
  });
}

function clearOwnerCloseListener(): void {
  ownerSessionCloseUnsubscribe?.();
  ownerSessionCloseUnsubscribe = undefined;
}

function settleOwnerAuthenticationRejection(
  session: BrowserOwnerSession,
): boolean {
  if (
    !session.closed ||
    (ownerSession !== undefined && ownerSession !== session) ||
    lastVerifiedHealthBase !== session.baseUrl
  )
    return false;
  clearReviewInbox("authentication-rejected");
  ownerSession = undefined;
  clearOwnerCloseListener();
  renderOwnerState("authentication-rejected");
  ownerCredential.focus({ preventScroll: true });
  return true;
}

function lockOwnerSession(state: OwnerSessionState = "locked"): void {
  ownerCredential.value = "";
  activeOwnerRequest?.abort();
  activeOwnerRequest = undefined;
  const session = ownerSession;
  clearReviewInbox(
    state === "authentication-rejected" ? "authentication-rejected" : "locked",
  );
  ownerSession = undefined;
  clearOwnerCloseListener();
  session?.close();
  renderOwnerState(state);
}

function renderState(
  state: HealthViewState,
  health?: BrowserHealth,
  errorCode?: BrowserHealthErrorCode,
): void {
  document.body.dataset.healthState = state;
  retry.disabled = state === "loading";
  retry.setAttribute("aria-busy", String(state === "loading"));

  if (state === "loading") {
    bridge.dataset.route = "browser";
    daemonState.textContent = "Checking";
    vaultState.textContent = "Not verified";
    statusTitle.textContent = "Checking daemon health";
    statusDetail.textContent =
      "Waiting for a bounded response from the loopback health endpoint.";
    resetLedger();
    return;
  }

  if (state === "available" && health !== undefined) {
    bridge.dataset.route = "vault";
    daemonState.textContent = "Responded";
    vaultState.textContent = "Available";
    statusTitle.textContent = "Local route available";
    statusDetail.textContent =
      "The loopback daemon answered and reported the local vault available.";
    writeHealth(health);
    return;
  }

  if (state === "degraded" && health !== undefined) {
    bridge.dataset.route = "vault";
    daemonState.textContent = "Responded — degraded";
    vaultState.textContent = "Available";
    statusTitle.textContent = "Daemon reports degraded health";
    statusDetail.textContent =
      "The daemon returned a valid record and reported the vault available, but its overall health flag is false.";
    writeHealth(health);
    return;
  }

  if (state === "vault-unavailable" && health !== undefined) {
    bridge.dataset.route = "daemon";
    daemonState.textContent = health.ok ? "Responded" : "Not ready";
    vaultState.textContent = "Unavailable";
    statusTitle.textContent = "Vault unavailable";
    statusDetail.textContent =
      "The daemon returned a valid health response, but the local vault is unavailable.";
    writeHealth(health);
    return;
  }

  bridge.dataset.route = "browser";
  daemonState.textContent = "Not verified";
  vaultState.textContent = "Not verified";
  resetLedger();

  switch (state) {
    case "unreachable":
      statusTitle.textContent = "No health response";
      statusDetail.textContent =
        "The daemon may be unreachable, or this exact web origin may not be configured. Check both, then retry.";
      break;
    case "timeout":
      statusTitle.textContent = "Health check timed out";
      statusDetail.textContent =
        "The loopback health endpoint did not answer within the time limit. Check the daemon, then retry.";
      break;
    case "malformed":
      statusTitle.textContent = "Health response refused";
      statusDetail.textContent =
        "The endpoint did not return the exact health record this view requires.";
      break;
    case "http-error":
      statusTitle.textContent = "Health request rejected";
      statusDetail.textContent =
        "The loopback endpoint returned an unsuccessful HTTP response instead of a health record.";
      break;
    case "too-large":
      statusTitle.textContent = "Health response too large";
      statusDetail.textContent =
        "The endpoint exceeded the bounded response limit, so MEMORI refused the response.";
      break;
    case "invalid-address":
      statusTitle.textContent = "Loopback address required";
      statusDetail.textContent =
        "Use exact HTTP loopback with an explicit port. Match this page's hostname before owner entry.";
      break;
    case "cancelled":
      statusTitle.textContent = "Health check cancelled";
      statusDetail.textContent =
        "The previous health request was cancelled before completion.";
      break;
    default:
      break;
  }
}

async function checkHealth(): Promise<void> {
  activeRequest?.abort();
  if (ownerSession !== undefined || activeOwnerRequest !== undefined)
    lockOwnerSession("health-required");
  else clearReviewInbox("locked");
  const request = new AbortController();
  activeRequest = request;
  const submittedAddress = address.value;
  const submittedBase = normalizeBrowserLoopbackBaseUrl(submittedAddress);
  lastVerifiedHealthBase = undefined;
  renderState("loading");

  const result = await fetchBrowserHealth(submittedAddress, {
    signal: request.signal,
  });
  if (activeRequest !== request) return;
  activeRequest = undefined;

  if (result.ok) {
    lastVerifiedHealthBase = submittedBase;
    renderState(classifyHealthRecord(result.health), result.health);
    if (ownerSession === undefined && activeOwnerRequest === undefined)
      renderOwnerState("ready");
    return;
  }

  const code = result.error.code;
  if (code === "invalid_base_url" || code === "invalid_options") {
    renderState("invalid-address", undefined, code);
  } else if (code === "timeout") {
    renderState("timeout", undefined, code);
  } else if (code === "aborted") {
    renderState("cancelled", undefined, code);
  } else if (code === "unreachable_or_origin_not_configured") {
    renderState("unreachable", undefined, code);
  } else if (code === "redirect_rejected") {
    // With redirect:"error", native Fetch intentionally exposes a redirect as
    // the same opaque rejection as network/CORS failures. A test adapter may
    // still return a redirect-shaped Response, but the UI must not claim it can
    // distinguish that case in a real browser.
    renderState("unreachable", undefined, code);
  } else if (code === "http_error") {
    renderState("http-error", undefined, code);
  } else if (code === "response_too_large") {
    renderState("too-large", undefined, code);
  } else {
    renderState("malformed", undefined, code);
  }
  if (ownerSession === undefined && activeOwnerRequest === undefined)
    renderOwnerState("health-required");
}

async function openOwnerSession(): Promise<void> {
  const credential = ownerCredential.value;
  ownerCredential.value = "";

  const base = normalizeBrowserLoopbackBaseUrl(address.value);
  if (base === undefined) {
    renderOwnerState("invalid-address");
    address.focus();
    return;
  }
  if (lastVerifiedHealthBase !== base) {
    renderOwnerState("health-required");
    retry.focus();
    return;
  }

  activeOwnerRequest?.abort();
  clearReviewInbox("locked");
  ownerSession?.close();
  clearOwnerCloseListener();
  ownerSession = undefined;

  const request = new AbortController();
  activeOwnerRequest = request;
  renderOwnerState("opening");

  const result = await openBrowserOwnerSession(base, credential, {
    pageOrigin: window.location.origin,
    serviceWorkerControlled: serviceWorkerControlled(),
    signal: request.signal,
  });
  if (activeOwnerRequest !== request) {
    if (result.ok) result.value.session.close();
    return;
  }
  activeOwnerRequest = undefined;

  if (!result.ok) {
    renderOwnerState(ownerStateFromError(result.error.code));
    ownerCredential.focus();
    return;
  }

  const session = result.value.session;
  ownerSession = session;
  ownerSessionCloseUnsubscribe = session.onClose(() => {
    if (ownerSession !== session) return;
    const restoreOwnerFocus =
      ownerForm.contains(document.activeElement) ||
      reviewInbox.contains(document.activeElement);
    clearReviewInbox("locked");
    ownerSession = undefined;
    ownerSessionCloseUnsubscribe = undefined;
    renderOwnerState("locked");
    if (restoreOwnerFocus) ownerCredential.focus({ preventScroll: true });
  });
  renderOwnerState("unlocked", result.value.status);
  if (result.value.status.vault.available) void loadProposalList();
  else clearReviewInbox("vault-unavailable");
  ownerLock.focus({ preventScroll: true });
}

function validAppearance(value: unknown): value is AppearancePreferences {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return false;
  const candidate = value as Record<string, unknown>;
  return (
    (candidate.theme === "system" ||
      candidate.theme === "light" ||
      candidate.theme === "dark") &&
    typeof candidate.highContrast === "boolean" &&
    typeof candidate.reducedTransparency === "boolean" &&
    typeof candidate.reducedMotion === "boolean"
  );
}

function readAppearance(): AppearancePreferences {
  try {
    const stored = localStorage.getItem(APPEARANCE_KEY);
    if (stored === null) return DEFAULT_APPEARANCE;
    const decoded = JSON.parse(stored) as unknown;
    return validAppearance(decoded) ? decoded : DEFAULT_APPEARANCE;
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

function applyAppearance(preferences: AppearancePreferences): void {
  document.documentElement.dataset.theme = preferences.theme;
  document.documentElement.dataset.highContrast = String(
    preferences.highContrast,
  );
  document.documentElement.dataset.reducedTransparency = String(
    preferences.reducedTransparency,
  );
  document.documentElement.dataset.reducedMotion = String(
    preferences.reducedMotion,
  );
  theme.value = preferences.theme;
  highContrast.checked = preferences.highContrast;
  reducedTransparency.checked = preferences.reducedTransparency;
  reducedMotion.checked = preferences.reducedMotion;
}

function saveAppearance(): void {
  const preferences: AppearancePreferences = {
    theme:
      theme.value === "light" || theme.value === "dark"
        ? theme.value
        : "system",
    highContrast: highContrast.checked,
    reducedTransparency: reducedTransparency.checked,
    reducedMotion: reducedMotion.checked,
  };
  applyAppearance(preferences);
  try {
    localStorage.setItem(APPEARANCE_KEY, JSON.stringify(preferences));
  } catch {
    // Presentation remains functional when storage is disabled.
  }
}

document.title = `Vault status — ${BRAND.name}`;
form.addEventListener("submit", (event) => {
  event.preventDefault();
  void checkHealth();
});
ownerUnlock.addEventListener("click", () => {
  void openOwnerSession();
});
ownerCredential.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  void openOwnerSession();
});
ownerLock.addEventListener("click", () => {
  lockOwnerSession("locked");
  ownerCredential.focus();
});
reviewListRetry.addEventListener("click", () => {
  void loadProposalList();
});
reviewDetailRetry.addEventListener("click", () => {
  if (selectedProposalId !== undefined)
    void loadProposalDetail(selectedProposalId);
});
reviewDetailBack.addEventListener("click", () => {
  discardProposalDetail("idle", true);
});
wireDecisionControls();
proposalDetailPanel.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || selectedProposalId === undefined) return;
  event.preventDefault();
  discardProposalDetail("idle", true);
});
address.addEventListener("input", () => {
  activeRequest?.abort();
  activeRequest = undefined;
  lastVerifiedHealthBase = undefined;
  lockOwnerSession("health-required");
  renderState("cancelled");
});
window.addEventListener("pagehide", () => {
  lockOwnerSession("locked");
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) lockOwnerSession("locked");
});
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    lockOwnerSession("service-worker-controlled");
  });
}
for (const control of [
  theme,
  highContrast,
  reducedTransparency,
  reducedMotion,
]) {
  control.addEventListener("change", saveAppearance);
}

applyAppearance(readAppearance());
if (
  window.location.protocol === "http:" &&
  window.location.hostname === "localhost"
) {
  address.value = "http://localhost:8787";
}
renderOwnerState("locked");
void checkHealth();
