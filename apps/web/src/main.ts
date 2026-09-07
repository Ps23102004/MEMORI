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
  type BrowserOwnerMemorySummary,
  type BrowserOwnerMemoryListResult,
  type BrowserOwnerMemoryDetailResult,
  type BrowserOwnerMemoryDetailRecord,
  type BrowserOwnerMemoryHistoryResult,
  type BrowserOwnerMemoryType,
  type BrowserOwnerSensitivity,
  type BrowserOwnerScopeKind,
  type BrowserOwnerAssistantProfileSummary,
  type BrowserOwnerAssistantProfileListResult,
  type BrowserOwnerAssistantProfileDetailResult,
  type BrowserOwnerAssistantPolicy,
  type BrowserOwnerAssistantScope,
  type BrowserOwnerAssistantConfigResult,
  type BrowserOwnerAssistantConnectionTestResult,
  type BrowserOwnerAssistantSimulationResult,
  type BrowserOwnerAssistantContextPreviewResult,
  type BrowserOwnerActivityFilters,
  type BrowserOwnerOperationalActivityList,
  type BrowserOwnerOperationalActivityDetail,
} from "@memori/api-client/browser-owner";

import { classifyHealthRecord } from "./health-state.js";
import { initHandoffUi } from "./handoff-ui.js";
import { initRecoveryUi } from "./recovery-ui.js";
import {
  renderMemoryReviewMetadata,
  createSelectedMemoryComparison,
} from "./review-enhancements.js";
import { initMemoryLens } from "./memory-lens.js";
import { initAppShell } from "./app-shell.js";
import { initObservatoryDetails } from "./observatory-details.js";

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

type LocalBrainPreference = "gemma4:e4b-mlx" | "gemma4:e2b-mlx";
type BrowserOwnerMemoryStatus = BrowserOwnerMemorySummary["status"];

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
const activityNav = required<HTMLAnchorElement>("#activity-nav");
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

const memoryNav = required<HTMLAnchorElement>("#memory-nav");
const quickCaptureNavBtn = required<HTMLButtonElement>("#quick-capture-open");
const memoryLibrary = required<HTMLElement>("#memory-library");
const libraryQuickCaptureBtn = required<HTMLButtonElement>(
  "#library-quick-capture-btn",
);
const libraryStatus = required<HTMLElement>("#library-status");
const libraryStatusTitle = required<HTMLElement>("#library-status-title");
const libraryStatusDetail = required<HTMLElement>("#library-status-detail");
const libraryUnlockSearch = required<HTMLButtonElement>(
  "#library-unlock-search",
);
const ownerLibrarySession = required<HTMLElement>("#owner-library-session");
const memorySearchInput = required<HTMLInputElement>("#memory-search-input");
const memorySearchClear = required<HTMLButtonElement>("#memory-search-clear");
const memoryTypeFilter = required<HTMLSelectElement>("#memory-type-filter");
const memoryStatusFilter = required<HTMLSelectElement>("#memory-status-filter");
const memorySensitivityFilter = required<HTMLSelectElement>(
  "#memory-sensitivity-filter",
);
const libraryRefreshBtn = required<HTMLButtonElement>("#library-refresh-btn");
const libraryQueue = required<HTMLElement>(".library-queue");
const libraryListMeta = required<HTMLElement>("#library-list-meta");
const libraryListRetry = required<HTMLButtonElement>("#library-list-retry");
const memoryList = required<HTMLUListElement>("#memory-list");
const memoryPagination = required<HTMLElement>("#memory-pagination");
const memoryPrevPage = required<HTMLButtonElement>("#memory-prev-page");
const memoryPageInfo = required<HTMLElement>("#memory-page-info");
const memoryNextPage = required<HTMLButtonElement>("#memory-next-page");
const memoryDetailPanel = required<HTMLElement>("#memory-detail-panel");
const memoryDetailTitle = required<HTMLElement>("#memory-detail-title");
const memoryDetailMeta = required<HTMLElement>("#memory-detail-meta");
const memoryDetailBack = required<HTMLButtonElement>("#memory-detail-back");
const memoryDetailRetry = required<HTMLButtonElement>("#memory-detail-retry");
const memoryActionsBar = required<HTMLElement>("#memory-actions-bar");
const memoryEditBtn = required<HTMLButtonElement>("#memory-edit-btn");
const memorySupersedeBtn = required<HTMLButtonElement>("#memory-supersede-btn");
const memoryExpireBtn = required<HTMLButtonElement>("#memory-expire-btn");
const memoryDeleteBtn = required<HTMLButtonElement>("#memory-delete-btn");
const memoryHistoryToggle = required<HTMLButtonElement>(
  "#memory-history-toggle",
);
const memoryDetailContent = required<HTMLElement>("#memory-detail-content");
const memoryDetailPlaceholder = required<HTMLElement>(
  "#memory-detail-placeholder",
);
const memoryHistoryPanel = required<HTMLElement>("#memory-history-panel");
const memoryHistoryTitle = required<HTMLElement>("#memory-history-title");
const memoryHistoryMeta = required<HTMLElement>("#memory-history-meta");
const memoryHistoryList = required<HTMLOListElement>("#memory-history-list");

const quickCaptureModal = required<HTMLElement>("#quick-capture-modal");
const quickCaptureBackdrop = required<HTMLElement>("#quick-capture-backdrop");
const quickCaptureClose = required<HTMLButtonElement>("#quick-capture-close");
const quickCaptureForm = required<HTMLFormElement>("#quick-capture-form");
const quickCaptureStatus = required<HTMLElement>("#quick-capture-status");
const qcTitle = required<HTMLInputElement>("#qc-title");
const qcCanonical = required<HTMLTextAreaElement>("#qc-canonical");
const qcType = required<HTMLSelectElement>("#qc-type");
const qcScope = required<HTMLSelectElement>("#qc-scope");
const qcScopeIdField = required<HTMLElement>("#qc-scope-id-field");
const qcScopeId = required<HTMLInputElement>("#qc-scope-id");

const assistantProfiles = required<HTMLElement>("#assistant-profiles");
const assistantNav = required<HTMLAnchorElement>("#assistant-nav");
const contextPassportNav = required<HTMLAnchorElement>("#context-passport-nav");
const assistantStatus = required<HTMLElement>("#assistant-status");
const assistantStatusTitle = required<HTMLElement>("#assistant-status-title");
const assistantStatusDetail = required<HTMLElement>("#assistant-status-detail");
const assistantListMeta = required<HTMLElement>("#assistant-list-meta");
const assistantQueueTitle = required<HTMLElement>("#assistant-queue-title");
const assistantListRetry = required<HTMLButtonElement>("#assistant-list-retry");
const assistantList = required<HTMLUListElement>("#assistant-list");
const assistantRefreshBtn = required<HTMLButtonElement>(
  "#assistant-refresh-btn",
);
const assistantSection = required<HTMLElement>("#assistant-profiles");
const assistantCreateBtn = required<HTMLButtonElement>("#assistant-create-btn");
const assistantDetailPanel = required<HTMLElement>("#assistant-detail-panel");
const assistantDetailTitle = required<HTMLElement>("#assistant-detail-title");
const assistantDetailMeta = required<HTMLElement>("#assistant-detail-meta");
const assistantDetailBack = required<HTMLButtonElement>(
  "#assistant-detail-back",
);
const assistantDetailRetry = required<HTMLButtonElement>(
  "#assistant-detail-retry",
);
const assistantActionsBar = required<HTMLElement>("#assistant-actions-bar");
const assistantPolicyBtn = required<HTMLButtonElement>("#assistant-policy-btn");
const assistantConfigBtn = required<HTMLButtonElement>("#assistant-config-btn");
const assistantTestBtn = required<HTMLButtonElement>("#assistant-test-btn");
const assistantSimulateBtn = required<HTMLButtonElement>(
  "#assistant-simulate-btn",
);
const assistantContextPreviewBtn = required<HTMLButtonElement>(
  "#assistant-context-preview-btn",
);
const assistantEnableDisableBtn = required<HTMLButtonElement>(
  "#assistant-enable-disable-btn",
);
const assistantExpiryBtn = required<HTMLButtonElement>("#assistant-expiry-btn");
const assistantRotateBtn = required<HTMLButtonElement>("#assistant-rotate-btn");
const assistantDetailContent = required<HTMLElement>(
  "#assistant-detail-content",
);
const assistantDetailPlaceholder = required<HTMLElement>(
  "#assistant-detail-placeholder",
);
const assistantPolicyPanel = required<HTMLElement>("#assistant-policy-panel");
const assistantPolicyMeta = required<HTMLElement>("#assistant-policy-meta");
const assistantPolicyView = required<HTMLElement>("#assistant-policy-view");
const ownerAssistantSession = required<HTMLElement>("#owner-assistant-session");
const assistantCreateModal = required<HTMLElement>("#assistant-create-modal");
const assistantCreateClose = required<HTMLButtonElement>(
  "#assistant-create-close",
);
const assistantCreateBackdrop = required<HTMLElement>(
  "#assistant-create-backdrop",
);
const assistantCreateForm = required<HTMLFormElement>("#assistant-create-form");
const assistantCreateStatus = required<HTMLElement>("#assistant-create-status");
const asCreateId = required<HTMLInputElement>("#as-create-id");
const asCreateName = required<HTMLInputElement>("#as-create-name");
const asCreateSubmit = required<HTMLButtonElement>("#as-create-submit");
const asCreateCancel = required<HTMLButtonElement>("#as-create-cancel");
const assistantPolicyModal = required<HTMLElement>("#assistant-policy-modal");
const assistantPolicyClose = required<HTMLButtonElement>(
  "#assistant-policy-close",
);
const assistantPolicyBackdrop = required<HTMLElement>(
  "#assistant-policy-backdrop",
);
const assistantPolicyForm = required<HTMLFormElement>("#assistant-policy-form");
const assistantPolicyStatus = required<HTMLElement>("#assistant-policy-status");
const assistantPolicyNote = required<HTMLElement>(
  "#assistant-policy-version-line",
);
const asPolicyName = required<HTMLInputElement>("#as-policy-name");
const asPolicyCeiling = required<HTMLSelectElement>("#as-policy-ceiling");
const asPolicyScopes = required<HTMLFieldSetElement>("#as-policy-scopes");
const asPolicyTypes = required<HTMLFieldSetElement>("#as-policy-types");
const asPolicyPurposes = required<HTMLInputElement>("#as-policy-purposes");
const asPolicyProject = required<HTMLInputElement>("#as-policy-project");
const asPolicyPreview = required<HTMLInputElement>("#as-policy-preview");
const asPolicyBudget = required<HTMLInputElement>("#as-policy-budget");
const asPolicyMaxItems = required<HTMLInputElement>("#as-policy-maxitems");
const asPolicySubmit = required<HTMLButtonElement>("#as-policy-submit");
const asPolicyCancel = required<HTMLButtonElement>("#as-policy-cancel");
const assistantConfigModal = required<HTMLElement>("#assistant-config-modal");
const assistantConfigClose = required<HTMLButtonElement>(
  "#assistant-config-close",
);
const assistantConfigBackdrop = required<HTMLElement>(
  "#assistant-config-backdrop",
);
const assistantConfigStatus = required<HTMLElement>("#assistant-config-status");
const assistantConfigView = required<HTMLElement>("#assistant-config-view");
const assistantConfigDone = required<HTMLButtonElement>(
  "#assistant-config-done",
);
const assistantTestModal = required<HTMLElement>("#assistant-test-modal");
const assistantTestClose = required<HTMLButtonElement>("#assistant-test-close");
const assistantTestBackdrop = required<HTMLElement>("#assistant-test-backdrop");
const assistantTestStatus = required<HTMLElement>("#assistant-test-status");
const assistantTestView = required<HTMLElement>("#assistant-test-view");
const assistantTestRun = required<HTMLButtonElement>("#assistant-test-run");
const assistantTestDone = required<HTMLButtonElement>("#assistant-test-done");
const assistantSimulateModal = required<HTMLElement>(
  "#assistant-simulate-modal",
);
const assistantSimulateClose = required<HTMLButtonElement>(
  "#assistant-simulate-close",
);
const assistantSimulateBackdrop = required<HTMLElement>(
  "#assistant-simulate-backdrop",
);
const assistantSimulateForm = required<HTMLFormElement>(
  "#assistant-simulate-form",
);
const assistantSimulateStatus = required<HTMLElement>(
  "#assistant-simulate-status",
);
const assistantSimulateView = required<HTMLElement>("#assistant-simulate-view");
const asSimQuery = required<HTMLInputElement>("#as-sim-query");
const asSimPurpose = required<HTMLInputElement>("#as-sim-purpose");
const asSimProject = required<HTMLInputElement>("#as-sim-project");
const asSimBudget = required<HTMLInputElement>("#as-sim-budget");
const asSimHandoff = required<HTMLInputElement>("#as-sim-handoff");
const asSimSubmit = required<HTMLButtonElement>("#as-sim-submit");
const asSimCancel = required<HTMLButtonElement>("#as-sim-cancel");
const assistantContextPreviewModal = required<HTMLElement>(
  "#assistant-context-preview-modal",
);
const assistantContextPreviewClose = required<HTMLButtonElement>(
  "#assistant-context-preview-close",
);
const assistantContextPreviewBackdrop = required<HTMLElement>(
  "#assistant-context-preview-backdrop",
);
const assistantContextPreviewForm = required<HTMLFormElement>(
  "#assistant-context-preview-form",
);
const assistantContextPreviewStatus = required<HTMLElement>(
  "#assistant-context-preview-status",
);
const assistantContextPreviewProfile = required<HTMLElement>(
  "#assistant-context-preview-profile",
);
const assistantContextPreviewView = required<HTMLElement>(
  "#assistant-context-preview-view",
);
const assistantContextPreviewCopy = required<HTMLButtonElement>(
  "#assistant-context-preview-copy",
);
const asContextQuery = required<HTMLInputElement>("#as-context-query");
const asContextPurpose = required<HTMLInputElement>("#as-context-purpose");
const asContextProject = required<HTMLInputElement>("#as-context-project");
const asContextBudget = required<HTMLInputElement>("#as-context-budget");
const asContextHandoff = required<HTMLInputElement>("#as-context-handoff");
const asContextSubmit = required<HTMLButtonElement>("#as-context-submit");
const asContextCancel = required<HTMLButtonElement>("#as-context-cancel");
const assistantStateModal = required<HTMLElement>("#assistant-state-modal");
const assistantStateClose = required<HTMLButtonElement>(
  "#assistant-state-close",
);
const assistantStateBackdrop = required<HTMLElement>(
  "#assistant-state-backdrop",
);
const assistantStateForm = required<HTMLFormElement>("#assistant-state-form");
const assistantStateTitle = required<HTMLElement>("#assistant-state-title");
const assistantStateConsequence = required<HTMLElement>(
  "#assistant-state-consequence",
);
const assistantStateStatus = required<HTMLElement>("#assistant-state-status");
const asStateSubmit = required<HTMLButtonElement>("#as-state-submit");
const asStateCancel = required<HTMLButtonElement>("#as-state-cancel");
const assistantExpiryModal = required<HTMLElement>("#assistant-expiry-modal");
const assistantExpiryClose = required<HTMLButtonElement>(
  "#assistant-expiry-close",
);
const assistantExpiryBackdrop = required<HTMLElement>(
  "#assistant-expiry-backdrop",
);
const assistantExpiryForm = required<HTMLFormElement>("#assistant-expiry-form");
const assistantExpiryStatus = required<HTMLElement>("#assistant-expiry-status");
const asExpiryInput = required<HTMLInputElement>("#as-expiry-input");
const asExpiryClear = required<HTMLInputElement>("#as-expiry-clear");
const asExpirySubmit = required<HTMLButtonElement>("#as-expiry-submit");
const asExpiryCancel = required<HTMLButtonElement>("#as-expiry-cancel");
const assistantRotateModal = required<HTMLElement>("#assistant-rotate-modal");
const assistantRotateClose = required<HTMLButtonElement>(
  "#assistant-rotate-close",
);
const assistantRotateBackdrop = required<HTMLElement>(
  "#assistant-rotate-backdrop",
);
const assistantRotateForm = required<HTMLFormElement>("#assistant-rotate-form");
const assistantRotateStatus = required<HTMLElement>("#assistant-rotate-status");
const asRotateSubmit = required<HTMLButtonElement>("#as-rotate-submit");
const asRotateCancel = required<HTMLButtonElement>("#as-rotate-cancel");

type AssistantLibraryState =
  | "locked"
  | "authentication-rejected"
  | "vault-unavailable"
  | "loading"
  | "ready"
  | "empty"
  | "unreachable"
  | "timeout"
  | "too-large"
  | "malformed";

let assistantEpoch = 0;
let assistantListSnapshot: BrowserOwnerAssistantProfileListResult | undefined;
let loadedAssistantProfiles: BrowserOwnerAssistantProfileSummary[] = [];
let selectedAssistantId: string | undefined;
let selectedAssistantDetail:
  BrowserOwnerAssistantProfileDetailResult["policy"] | undefined;
let selectedAssistantButton: HTMLButtonElement | undefined;
let activeAssistantListRequest: AbortController | undefined;
let activeAssistantDetailRequest: AbortController | undefined;
let activeAssistantActionRequest: AbortController | undefined;
let activeAssistantContextRequest: AbortController | undefined;
let assistantContextEpoch = 0;
let assistantContextMarkdown: string | undefined;
let assistantContextAssistantId: string | undefined;
let assistantContextSession: BrowserOwnerSession | undefined;
let pendingAssistantStateAction: "enable" | "disable" | undefined;
const ASSISTANT_SCOPE_KINDS: BrowserOwnerAssistantScope["kind"][] = [
  "global",
  "workspace",
  "project",
  "person",
  "organization",
  "topic",
];
const ASSISTANT_CONNECTION_LABELS: Record<string, string> = {
  success: "Connection test passed",
  daemon_unreachable: "Connection test did not pass: daemon unreachable",
  credential_invalid: "Connection test did not pass: credential invalid",
  identity_mismatch: "Connection test did not pass: identity mismatch",
  disabled: "Connection test did not pass: profile disabled",
  expired: "Connection test did not pass: profile expired",
  mcp_start_failed: "Connection test did not pass: MCP child failed to start",
  protocol_failed: "Connection test did not pass: MCP protocol failure",
  timeout: "Connection test did not pass: the child timed out",
};
const qcSensitivity = required<HTMLSelectElement>("#qc-sensitivity");
const qcTags = required<HTMLInputElement>("#qc-tags");
const qcSubmit = required<HTMLButtonElement>("#qc-submit");
const qcCancel = required<HTMLButtonElement>("#qc-cancel");

const memoryEditModal = required<HTMLElement>("#memory-edit-modal");
const memoryEditBackdrop = required<HTMLElement>("#memory-edit-backdrop");
const memoryEditClose = required<HTMLButtonElement>("#memory-edit-close");
const memoryEditForm = required<HTMLFormElement>("#memory-edit-form");
const memoryEditStatus = required<HTMLElement>("#memory-edit-status");
const editTitle = required<HTMLInputElement>("#edit-title");
const editCanonical = required<HTMLTextAreaElement>("#edit-canonical");
const editType = required<HTMLSelectElement>("#edit-type");
const editSensitivity = required<HTMLSelectElement>("#edit-sensitivity");
const editTags = required<HTMLInputElement>("#edit-tags");
const editSubmit = required<HTMLButtonElement>("#edit-submit");
const editCancel = required<HTMLButtonElement>("#edit-cancel");

const memorySupersedeModal = required<HTMLElement>("#memory-supersede-modal");
const memorySupersedeBackdrop = required<HTMLElement>(
  "#memory-supersede-backdrop",
);
const memorySupersedeClose = required<HTMLButtonElement>(
  "#memory-supersede-close",
);
const memorySupersedeForm = required<HTMLFormElement>("#memory-supersede-form");
const memorySupersedeStatus = required<HTMLElement>("#memory-supersede-status");
const supersedeTitle = required<HTMLInputElement>("#supersede-title");
const supersedeCanonical = required<HTMLTextAreaElement>(
  "#supersede-canonical",
);
const supersedeSubmit = required<HTMLButtonElement>("#supersede-submit");
const supersedeCancel = required<HTMLButtonElement>("#supersede-cancel");

const memoryExpireModal = required<HTMLElement>("#memory-expire-modal");
const memoryExpireBackdrop = required<HTMLElement>("#memory-expire-backdrop");
const memoryExpireClose = required<HTMLButtonElement>("#memory-expire-close");
const memoryExpireForm = required<HTMLFormElement>("#memory-expire-form");
const memoryExpireStatus = required<HTMLElement>("#memory-expire-status");
const expireSubmit = required<HTMLButtonElement>("#expire-submit");
const expireCancel = required<HTMLButtonElement>("#expire-cancel");

const memoryDeleteModal = required<HTMLElement>("#memory-delete-modal");
const memoryDeleteBackdrop = required<HTMLElement>("#memory-delete-backdrop");
const memoryDeleteClose = required<HTMLButtonElement>("#memory-delete-close");
const memoryDeleteForm = required<HTMLFormElement>("#memory-delete-form");
const memoryDeleteStatus = required<HTMLElement>("#memory-delete-status");
const deleteReason = required<HTMLInputElement>("#delete-reason");
const deleteSubmit = required<HTMLButtonElement>("#delete-submit");
const deleteCancel = required<HTMLButtonElement>("#delete-cancel");

let libraryEpoch = 0;
const MEMORY_LIBRARY_PAGE_SIZE = 100;
let activeLibraryListRequest: AbortController | undefined;
let activeLibraryDetailRequest: AbortController | undefined;
let activeLibraryHistoryRequest: AbortController | undefined;
let activeMutationRequest: AbortController | undefined;
let libraryListSnapshot:
  | {
      vaultId: string;
      vaultRevision: string;
      total: number;
      truncated: boolean;
      query?: string;
    }
  | undefined;
let loadedMemories: BrowserOwnerMemorySummary[] = [];
let selectedMemoryId: string | undefined;
let selectedMemoryRecord: BrowserOwnerMemoryDetailRecord | undefined;
let selectedMemoryButton: HTMLButtonElement | undefined;
let currentSearchQuery = "";
let libraryPageIndex = 0;
let libraryPageCursors: Array<string | undefined> = [undefined];
let libraryHasNextPage = false;
let libraryControlsReady = false;
let searchDebounceTimer: ReturnType<typeof globalThis.setTimeout> | undefined;
let restoreSearchFocusAfterList = false;
let activeLibraryRerankRequest: AbortController | undefined;
let librarySemanticStatus: "idle" | "ranking" | "applied" | "deterministic" =
  "idle";
let activeModal: HTMLElement | undefined;
let modalReturnFocus: HTMLElement | undefined;

const MEMORY_FILTER_TYPES: readonly BrowserOwnerMemoryType[] = [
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
];
const MEMORY_FILTER_STATUSES: readonly BrowserOwnerMemoryStatus[] = [
  "proposed",
  "active",
  "disputed",
  "superseded",
  "expired",
  "deleted",
];
const MEMORY_FILTER_SENSITIVITIES: readonly BrowserOwnerSensitivity[] = [
  "normal",
  "personal",
  "private",
  "highly_sensitive",
];

/**
 * The Lens receives aggregate-only memory field information. Keeping this
 * adapter local to the web app means the 3D scene never needs record ids,
 * titles, or canonical text for its density pass.
 */
interface MemoryLensFieldDetail {
  mode: "owner-map" | "representative-page";
  total: number;
  loaded: number;
  knownTotal: number;
  truncated: boolean;
  clusters: Array<{ clusterId: string; label: string; count: number }>;
  byType: Record<string, number>;
}

function publishMemoryLensField(detail: MemoryLensFieldDetail | null): void {
  window.dispatchEvent(
    new CustomEvent<MemoryLensFieldDetail | null>("memori-memory-map", {
      detail,
    }),
  );
}

function representativeMemoryLensField(
  list: BrowserOwnerMemoryListResult,
): MemoryLensFieldDetail {
  const byType: Record<string, number> = {};
  for (const memory of list.memories) {
    byType[memory.type] = (byType[memory.type] ?? 0) + 1;
  }
  return {
    mode: "representative-page",
    total: list.memories.length,
    loaded: list.memories.length,
    knownTotal: list.total,
    truncated: list.truncated,
    clusters: Object.entries(byType).map(([label, count]) => ({
      clusterId: `type:${label}`,
      label,
      count,
    })),
    byType,
  };
}

function normalizeMemoryLensMap(
  value: unknown,
  loaded: number,
): MemoryLensFieldDetail | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return undefined;
  const candidate = value as Record<string, unknown>;
  if (
    candidate.kind !== "owner_memory_map" ||
    typeof candidate.total !== "number" ||
    !Number.isSafeInteger(candidate.total) ||
    candidate.total < 0 ||
    candidate.total > 10_000_000 ||
    typeof candidate.clusters !== "object" ||
    candidate.clusters === null ||
    Array.isArray(candidate.clusters)
  )
    return undefined;
  const clusterRecord = candidate.clusters as Record<string, unknown>;
  const clusters: MemoryLensFieldDetail["clusters"] = [];
  for (const [clusterId, raw] of Object.entries(clusterRecord).slice(0, 128)) {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) continue;
    const cluster = raw as Record<string, unknown>;
    if (
      typeof cluster.label !== "string" ||
      typeof cluster.count !== "number" ||
      !Number.isSafeInteger(cluster.count) ||
      cluster.count < 0
    )
      continue;
    clusters.push({
      clusterId,
      label: cluster.label.slice(0, 96),
      count: cluster.count,
    });
  }
  const counts = candidate.counts;
  const byType =
    counts !== null &&
    typeof counts === "object" &&
    !Array.isArray(counts) &&
    (counts as Record<string, unknown>).byType !== null &&
    typeof (counts as Record<string, unknown>).byType === "object" &&
    !Array.isArray((counts as Record<string, unknown>).byType)
      ? ((counts as Record<string, unknown>).byType as Record<string, number>)
      : {};
  return {
    mode: "owner-map",
    total: candidate.total,
    loaded,
    knownTotal: candidate.total,
    truncated: false,
    clusters,
    byType,
  };
}

async function loadMemoryLensMap(
  session: BrowserOwnerSession,
  fallback: BrowserOwnerMemoryListResult,
): Promise<void> {
  const fallbackDetail = representativeMemoryLensField(fallback);
  publishMemoryLensField(fallbackDetail);
  try {
    const result = await session.ownerMemoryMap();
    if (ownerSession !== session || session.closed || !result.ok) return;
    const normalized = normalizeMemoryLensMap(
      result.value,
      fallback.memories.length,
    );
    if (normalized) publishMemoryLensField(normalized);
  } catch {
    // The representative page remains visible and truthfully labeled.
  }
}

const theme = required<HTMLSelectElement>("#theme");
const highContrast = required<HTMLInputElement>("#high-contrast");
const reducedTransparency = required<HTMLInputElement>("#reduced-transparency");
const reducedMotion = required<HTMLInputElement>("#reduced-motion");

let activeRequest: AbortController | undefined;
let activeOwnerRequest: AbortController | undefined;
let ownerSession: BrowserOwnerSession | undefined;
let preferredLocalBrainModel: LocalBrainPreference | undefined;
let ownerSessionCloseUnsubscribe: (() => void) | undefined;
let lastVerifiedHealthBase: string | undefined;
let healthIntentEpoch = 0;
let activeReviewListRequest: AbortController | undefined;
let activeReviewDetailRequest: AbortController | undefined;
let reviewListSnapshot: BrowserOwnerProposalList | undefined;

window.addEventListener("memori-local-brain-preference", (event) => {
  const detail = (event as CustomEvent<{ model?: unknown }>).detail;
  if (detail?.model === "gemma4:e4b-mlx" || detail?.model === "gemma4:e2b-mlx")
    preferredLocalBrainModel = detail.model;
  else if (detail?.model === undefined) preferredLocalBrainModel = undefined;
});
let selectedProposalId: string | undefined;
let selectedProposalButton: HTMLButtonElement | undefined;
let reviewEpoch = 0;
let activeDecisionRequest: AbortController | undefined;
let decisionArmed:
  "approve" | "edit_and_approve" | "reject" | "merge" | undefined;
let decisionArmTimer: ReturnType<typeof globalThis.setTimeout> | undefined;
let decisionDetail: BrowserOwnerProposalDetail | undefined;
let proposalComparisonController:
  ReturnType<typeof createSelectedMemoryComparison> | undefined;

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
  document.body.dataset.ownerState = state;
  ownerForm.dataset.sessionState = state;
  ownerSessionSummary.textContent = copy.title;
  ownerSessionStatus.textContent = copy.detail;
  ownerWorkflowSession.textContent = copy.workflow;
  ownerLibrarySession.textContent = copy.workflow;
  window.dispatchEvent(new CustomEvent("memori-owner-state", { detail: { state } }));

 const opening = state === "opening";
  const unlocked = state === "unlocked";
  for (const action of document.querySelectorAll<HTMLAnchorElement>(
    "[data-locked-label][data-unlocked-label]",
  )) {
    action.setAttribute(
      "href",
      unlocked ? "#assistant-profiles" : "#signal-bridge",
    );
    action.textContent = unlocked
      ? (action.dataset.unlockedLabel ?? action.textContent)
      : (action.dataset.lockedLabel ?? action.textContent);
  }
  ownerCredential.disabled = opening || unlocked;
  ownerUnlock.disabled = opening || unlocked;
  ownerUnlock.setAttribute("aria-busy", String(opening));
  ownerLock.disabled =
    ownerSession === undefined && activeOwnerRequest === undefined;

  quickCaptureNavBtn.disabled = !unlocked;
  libraryQuickCaptureBtn.disabled = !unlocked;
  setLibraryControlsEnabled(unlocked && libraryControlsReady);
  libraryRefreshBtn.disabled = !unlocked;
  assistantCreateBtn.disabled = !unlocked;
  assistantRefreshBtn.disabled = !unlocked;
  assistantContextPreviewBtn.disabled = !unlocked;

  if (unlocked) {
    memoryNav.classList.remove("nav-locked");
    memoryNav.textContent = "Library";
    memoryNav.removeAttribute("aria-label");
  } else {
    memoryNav.classList.add("nav-locked");
    memoryNav.textContent = "Library";
    memoryNav.setAttribute("aria-label", "Library, owner session required");
  }
  if (unlocked) {
    contextPassportNav.classList.remove("nav-locked");
    contextPassportNav.textContent = "Context Passport";
    contextPassportNav.removeAttribute("aria-label");
  } else {
    contextPassportNav.classList.add("nav-locked");
    contextPassportNav.textContent = "Context Passport";
    contextPassportNav.setAttribute(
      "aria-label",
      "Context Passport, owner session required",
    );
  }
  if (unlocked) {
    assistantNav.classList.remove("nav-locked");
    assistantNav.textContent = "Assistants";
    assistantNav.removeAttribute("aria-label");
  } else {
    assistantNav.classList.add("nav-locked");
    assistantNav.textContent = "Assistants";
    assistantNav.setAttribute(
      "aria-label",
      "Assistants, owner session required",
    );
  }
  ownerAssistantSession.textContent = copy.workflow;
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
  renderAction?: (value: string) => HTMLElement | undefined,
): HTMLElement | undefined {
  if (values.length === 0) return;
  const group = document.createElement("div");
  group.className = "proposal-list-group";
  group.append(textElement("h5", "proposal-subheading", heading));
  const list = document.createElement("ul");
  for (const value of values) {
    const item = document.createElement("li");
    item.textContent = value;
    const action = renderAction?.(value);
    if (action !== undefined) item.append(action);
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

  proposalComparisonController?.dispose();
  proposalComparisonController = undefined;

  const comparisonHost = document.createElement("div");
  comparisonHost.className = "proposal-comparison-host";
  comparisonHost.hidden = true;

  const comparisonController = createSelectedMemoryComparison({
    host: comparisonHost,
    getSession: () => ownerSession,
    getContext: () => {
      const session = ownerSession;
      const snapshot = reviewListSnapshot;
      if (
        session === undefined ||
        session.closed ||
        snapshot === undefined ||
        selectedProposalId !== detail.proposal.id ||
        snapshot.vaultId !== detail.vaultId ||
        snapshot.vaultRevision !== detail.vaultRevision
      ) {
        return undefined;
      }
      return {
        proposalId: detail.proposal.id,
        vaultId: detail.vaultId,
        vaultRevision: detail.vaultRevision,
        referenceIds: [
          ...detail.proposal.duplicateCandidateIds,
          ...detail.proposal.conflictCandidateIds,
        ],
      };
    },
  });
  proposalComparisonController = comparisonController;

  function renderCompareButton(id: string): HTMLElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "proposal-compare-btn";
    btn.textContent = `Compare memory ${id}`;
    btn.addEventListener("click", () => {
      void comparisonController.show(id, btn);
    });
    return btn;
  }

  const reviewSignals = document.createElement("section");
  reviewSignals.className = "proposal-detail-section";
  reviewSignals.append(
    textElement("h4", "proposal-section-title", "Review signals"),
  );
  for (const group of [
    renderStringList(
      "Duplicate candidates",
      proposal.duplicateCandidateIds,
      renderCompareButton,
    ),
    renderStringList(
      "Conflict candidates",
      proposal.conflictCandidateIds,
      renderCompareButton,
    ),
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
  fragment.append(comparisonHost);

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
          "Open Connection to unlock your owner session. This interface does not persist proposal data.",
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
  reviewNav.textContent = "Review";
  if (state === "ready" || state === "empty") {
    reviewNav.removeAttribute("aria-label");
  } else if (state === "loading") {
    reviewNav.setAttribute("aria-label", "Review, loading");
  } else if (state === "vault-unavailable") {
    reviewNav.setAttribute("aria-label", "Review, unavailable");
  } else if (state === "locked" || state === "authentication-rejected") {
    reviewNav.setAttribute("aria-label", "Review, owner session required");
  } else {
    reviewNav.setAttribute("aria-label", "Review, retry required");
  }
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
  proposalComparisonController?.dispose();
  proposalComparisonController = undefined;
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
  proposalComparisonController?.dispose();
  proposalComparisonController = undefined;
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
  renderProposalDetail(result.value);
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

// ============================================================================
// MEMORY LIBRARY & QUICK CAPTURE CONTROLLER
// ============================================================================

type LibraryState =
  | "locked"
  | "vault-unavailable"
  | "loading"
  | "empty"
  | "ready"
  | "no-results"
  | ReviewFailureState;

type MemoryDetailViewState =
  "idle" | "loading" | "ready" | "stale" | ReviewFailureState;

interface MemoryListPageRequest {
  index: number;
  cursor?: string;
}

function libraryStateCopy(state: LibraryState): {
  title: string;
  detail: string;
} {
  switch (state) {
    case "locked":
      return {
        title: "Owner session required",
        detail: "Open Connection to unlock your owner session.",
      };
    case "vault-unavailable":
      return {
        title: "Vault storage unavailable",
        detail: "The daemon reported vault storage is not available.",
      };
    case "loading":
      return {
        title: "Loading memory records",
        detail:
          "Fetching memory records and index summaries from the local vault.",
      };
    case "empty":
      return {
        title: "Memory Library empty",
        detail:
          "No memory records exist in this vault. Use Quick Capture to create one.",
      };
    case "no-results":
      return {
        title: "No matching memories",
        detail: "No records matched your search query or filter criteria.",
      };
    case "ready":
      return {
        title: "Memory Library active",
        detail:
          "Memory records loaded. Select any row to inspect authenticated detail and history.",
      };
    case "authentication-rejected":
      return {
        title: "Owner authentication rejected",
        detail:
          "The owner session was locked because the daemon rejected the credential.",
      };
    case "request-rejected":
      return {
        title: "Memory list rejected",
        detail:
          "The daemon rejected the memory request as invalid or unauthorized.",
      };
    case "unreachable":
      return {
        title: "No memory response",
        detail:
          "The daemon could not be reached at the configured loopback address.",
      };
    case "timeout":
      return {
        title: "Memory list timed out",
        detail: "The request exceeded its bounded response window.",
      };
    case "too-large":
      return {
        title: "Memory payload too large",
        detail: "The response exceeded the safe memory list size limit.",
      };
    case "malformed":
      return {
        title: "Memory response malformed",
        detail:
          "The response did not conform to the strict memory list wire schema.",
      };
    case "cancelled":
      return {
        title: "Memory request cancelled",
        detail: "The in-flight memory list request was cancelled.",
      };
  }
}

function renderLibraryState(state: LibraryState): void {
  const copy = libraryStateCopy(state);
  memoryLibrary.dataset.libraryState = state;
  libraryStatus.dataset.libraryState = state;
  libraryStatusTitle.textContent = copy.title;
  libraryStatusDetail.textContent = copy.detail;
  libraryStatus.setAttribute("aria-busy", String(state === "loading"));
  libraryQueue.setAttribute("aria-busy", String(state === "loading"));

  const retryable =
    state === "request-rejected" ||
    state === "unreachable" ||
    state === "timeout" ||
    state === "too-large" ||
    state === "malformed";
  libraryListRetry.hidden = !retryable;
  libraryListRetry.disabled = !retryable || ownerSession === undefined;
  const requiresOwnerSession = state === "locked";
  libraryUnlockSearch.hidden = !requiresOwnerSession;
  libraryUnlockSearch.disabled = !requiresOwnerSession;

  if (state === "locked" || state === "vault-unavailable") {
    libraryListMeta.textContent = "No owner data loaded";
  } else if (state === "loading") {
    libraryListMeta.textContent = "Loading…";
  } else if (state === "empty") {
    libraryListMeta.textContent = "0 memory records";
  } else if (retryable || state === "cancelled") {
    libraryListMeta.textContent = "No memory data retained";
  }
  renderMemoryPagination();
}

function renderMemoryDetailState(state: MemoryDetailViewState): void {
  memoryDetailPanel.dataset.detailState = state;
  memoryDetailPanel.setAttribute("aria-busy", String(state === "loading"));

  if (state === "idle") {
    memoryDetailTitle.textContent = "Memory detail";
    memoryDetailMeta.textContent = "No memory selected";
    memoryActionsBar.hidden = true;
    memoryHistoryPanel.hidden = true;
    memoryDetailContent.replaceChildren(memoryDetailPlaceholder);
    memoryLibrary.dataset.detailOpen = "false";
  } else if (state === "loading") {
    memoryDetailTitle.textContent = "Loading memory detail…";
    memoryDetailMeta.textContent =
      "Fetching full canonical text and record verification";
    memoryActionsBar.hidden = true;
    memoryHistoryPanel.hidden = true;
    const p = document.createElement("p");
    p.className = "review-placeholder";
    p.textContent = "Loading authenticated memory record…";
    memoryDetailContent.replaceChildren(p);
    memoryLibrary.dataset.detailOpen = "true";
  } else if (state === "stale") {
    memoryDetailTitle.textContent = "Memory detail stale";
    memoryDetailMeta.textContent = "Vault index changed";
    memoryActionsBar.hidden = true;
    const p = document.createElement("p");
    p.className = "review-placeholder";
    p.textContent =
      "The vault changed after loading the list. Please refresh the memory list.";
    memoryDetailContent.replaceChildren(p);
  } else if (state !== "ready") {
    memoryDetailTitle.textContent = "Detail unavailable";
    memoryDetailMeta.textContent = "Failed to load memory detail";
    memoryActionsBar.hidden = true;
    const p = document.createElement("p");
    p.className = "review-placeholder";
    p.textContent = `Could not load detail: ${state}`;
    memoryDetailContent.replaceChildren(p);
  }

  const retryable =
    state === "request-rejected" ||
    state === "unreachable" ||
    state === "timeout" ||
    state === "too-large" ||
    state === "malformed";
  memoryDetailRetry.hidden =
    !retryable || selectedMemoryId === undefined || ownerSession === undefined;
  memoryDetailRetry.disabled = memoryDetailRetry.hidden;
  memoryDetailBack.hidden = state === "idle";
}

function resetMemoryPagination(): void {
  libraryPageIndex = 0;
  libraryPageCursors = [undefined];
  libraryHasNextPage = false;
  memoryPagination.hidden = true;
  memoryPrevPage.disabled = true;
  memoryNextPage.disabled = true;
  memoryPageInfo.textContent = "Page 1";
}

function renderMemoryPagination(): void {
  const total = libraryListSnapshot?.total;
  const hasMoreThanOnePage = libraryPageIndex > 0 || libraryHasNextPage;
  const visible = total !== undefined && hasMoreThanOnePage;
  memoryPagination.hidden = !visible;

  if (!visible || total === undefined) {
    memoryPrevPage.disabled = true;
    memoryNextPage.disabled = true;
    memoryPageInfo.textContent = "Page 1";
    return;
  }

  const pageNumber = libraryPageIndex + 1;
  const first = libraryPageIndex * MEMORY_LIBRARY_PAGE_SIZE + 1;
  const last = Math.min(first + loadedMemories.length - 1, total);
  memoryPageInfo.textContent =
    loadedMemories.length > 0
      ? `Page ${pageNumber} · ${first}–${last} of ${total}`
      : `Page ${pageNumber} of ${total}`;

  const loading = activeLibraryListRequest !== undefined;
  memoryPrevPage.disabled = loading || libraryPageIndex === 0;
  memoryNextPage.disabled = loading || !libraryHasNextPage;
}

function setLibraryControlsEnabled(enabled: boolean): void {
  memorySearchInput.disabled = !enabled;
  memorySearchClear.disabled = !enabled;
  memoryTypeFilter.disabled = !enabled;
  memoryStatusFilter.disabled = !enabled;
  memorySensitivityFilter.disabled = !enabled;
}

function clearMemoryLibrary(state: LibraryState = "locked"): void {
  libraryEpoch += 1;
  activeLibraryListRequest?.abort();
  activeLibraryRerankRequest?.abort();
  activeLibraryDetailRequest?.abort();
  activeLibraryHistoryRequest?.abort();
  activeMutationRequest?.abort();
  activeLibraryListRequest = undefined;
  activeLibraryRerankRequest = undefined;
  activeLibraryDetailRequest = undefined;
  activeLibraryHistoryRequest = undefined;
  activeMutationRequest = undefined;
  libraryListSnapshot = undefined;
  loadedMemories = [];
  libraryControlsReady = false;
  setLibraryControlsEnabled(false);
  publishMemoryLensField(null);
  selectedMemoryId = undefined;
  selectedMemoryRecord = undefined;
  selectedMemoryButton = undefined;
  currentSearchQuery = "";
  librarySemanticStatus = "idle";
  restoreSearchFocusAfterList = false;
  if (searchDebounceTimer !== undefined) {
    globalThis.clearTimeout(searchDebounceTimer);
    searchDebounceTimer = undefined;
  }
  memorySearchInput.value = "";
  memorySearchClear.hidden = true;
  memoryTypeFilter.value = "";
  memoryStatusFilter.value = "";
  memorySensitivityFilter.value = "";
  quickCaptureForm.reset();
  qcScopeIdField.hidden = true;
  qcScopeId.value = "";
  quickCaptureStatus.textContent = "";
  quickCaptureStatus.removeAttribute("data-type");
  memoryEditForm.reset();
  memoryEditStatus.textContent = "";
  memoryEditStatus.removeAttribute("data-type");
  memoryList.replaceChildren();
  memoryHistoryList.replaceChildren();
  memoryHistoryPanel.hidden = true;
  memoryHistoryToggle.textContent = "Version History";
  resetMemoryPagination();
  closeActiveModal();
  renderMemoryDetailState("idle");
  renderLibraryState(state);
}

function discardMemoryDetail(
  state: MemoryDetailViewState = "idle",
  restoreFocus = false,
): void {
  const previousButton = selectedMemoryButton;
  libraryEpoch += 1;
  activeLibraryDetailRequest?.abort();
  activeLibraryDetailRequest = undefined;
  selectedMemoryId = undefined;
  selectedMemoryRecord = undefined;
  selectedMemoryButton?.removeAttribute("aria-current");
  selectedMemoryButton = undefined;
  renderMemoryDetailState(state);
  if (restoreFocus && previousButton?.isConnected) {
    previousButton.focus({ preventScroll: true });
  }
}

function selectedMemoryListFilters(): {
  type?: BrowserOwnerMemoryType;
  status?: BrowserOwnerMemoryStatus;
  sensitivity?: BrowserOwnerSensitivity;
} {
  const typeValue = memoryTypeFilter.value;
  const statusValue = memoryStatusFilter.value;
  const sensitivityValue = memorySensitivityFilter.value;
  return {
    ...(MEMORY_FILTER_TYPES.includes(typeValue as BrowserOwnerMemoryType)
      ? { type: typeValue as BrowserOwnerMemoryType }
      : {}),
    ...(MEMORY_FILTER_STATUSES.includes(statusValue as BrowserOwnerMemoryStatus)
      ? { status: statusValue as BrowserOwnerMemoryStatus }
      : {}),
    ...(MEMORY_FILTER_SENSITIVITIES.includes(
      sensitivityValue as BrowserOwnerSensitivity,
    )
      ? { sensitivity: sensitivityValue as BrowserOwnerSensitivity }
      : {}),
  };
}

function memoryListFiltersActive(): boolean {
  return Object.keys(selectedMemoryListFilters()).length > 0;
}

async function loadMemoryList(
  query?: string,
  selectMemoryId?: string,
  page?: MemoryListPageRequest,
): Promise<void> {
  const session = ownerSession;
  if (session === undefined || session.closed) {
    clearMemoryLibrary("locked");
    return;
  }

  const requestedPageIndex = page?.index ?? 0;
  const requestedCursor = page?.cursor;
  if (page === undefined) resetMemoryPagination();
  libraryControlsReady = false;
  setLibraryControlsEnabled(false);

  const epoch = libraryEpoch + 1;
  libraryEpoch = epoch;
  activeLibraryListRequest?.abort();
  activeLibraryRerankRequest?.abort();
  activeLibraryDetailRequest?.abort();
  const request = new AbortController();
  activeLibraryListRequest = request;
  activeLibraryDetailRequest = undefined;
  activeLibraryRerankRequest = undefined;
  selectedMemoryId = selectMemoryId;
  selectedMemoryButton = undefined;
  selectedMemoryRecord = undefined;
  memoryList.replaceChildren();
  renderMemoryDetailState(selectMemoryId === undefined ? "idle" : "loading");
  renderLibraryState("loading");

  const trimmedQuery = query?.trim();
  currentSearchQuery = trimmedQuery || "";
  librarySemanticStatus = trimmedQuery ? "ranking" : "idle";
  memorySearchClear.hidden = !trimmedQuery;

  const searchReq = {
    limit: MEMORY_LIBRARY_PAGE_SIZE,
    ...selectedMemoryListFilters(),
    ...(trimmedQuery ? { query: trimmedQuery } : {}),
    ...(requestedCursor ? { cursor: requestedCursor } : {}),
  };

  const result = await session.memoryList(searchReq, {
    signal: request.signal,
  });

  if (
    activeLibraryListRequest !== request ||
    libraryEpoch !== epoch ||
    ownerSession !== session ||
    session.closed
  ) {
    return;
  }
  activeLibraryListRequest = undefined;

  if (!result.ok) {
    if (result.error.code === "authentication_rejected") {
      lockOwnerSession("authentication-rejected");
      return;
    }
    const failState = reviewFailureFromError(result.error.code);
    libraryListSnapshot = undefined;
    loadedMemories = [];
    publishMemoryLensField(null);
    setLibraryControlsEnabled(false);
    resetMemoryPagination();
    renderLibraryState(failState);
    return;
  }

  const list = result.value;
  libraryPageIndex = requestedPageIndex;
  libraryPageCursors = libraryPageCursors.slice(0, requestedPageIndex + 1);
  libraryPageCursors[requestedPageIndex] = requestedCursor;
  if (list.nextCursor !== undefined) {
    libraryPageCursors[requestedPageIndex + 1] = list.nextCursor;
  } else {
    libraryPageCursors.length = requestedPageIndex + 1;
  }
  libraryHasNextPage = list.nextCursor !== undefined;
  libraryControlsReady = true;
  setLibraryControlsEnabled(true);
  libraryListSnapshot = {
    vaultId: list.vaultId,
    vaultRevision: list.vaultRevision,
    total: list.total,
    truncated: list.truncated,
    query: trimmedQuery,
  };
  loadedMemories = list.memories;

  renderFilteredMemoryList();
  renderMemoryPagination();
  if (restoreSearchFocusAfterList) {
    restoreSearchFocusAfterList = false;
    memorySearchInput.focus({ preventScroll: true });
  }
  void loadMemoryLensMap(session, list);
  if (trimmedQuery !== undefined && trimmedQuery.length > 0) {
    void refineMemoryListWithLocalBrain(session, trimmedQuery, epoch);
  }
}

async function refineMemoryListWithLocalBrain(
  session: BrowserOwnerSession,
  query: string,
  epoch: number,
): Promise<void> {
  const request = new AbortController();
  activeLibraryRerankRequest?.abort();
  activeLibraryRerankRequest = request;
  const candidateIds = visibleMemorySummaries()
    .slice(0, 32)
    .map((memory) => memory.id);
  if (candidateIds.length === 0) {
    activeLibraryRerankRequest = undefined;
    librarySemanticStatus = "deterministic";
    return;
  }
  let result:
    Awaited<ReturnType<BrowserOwnerSession["ownerMemoryRerank"]>> | undefined;
  try {
    result = await session.ownerMemoryRerank(
      {
        query,
        candidateIds,
        ...(preferredLocalBrainModel === undefined
          ? {}
          : { model: preferredLocalBrainModel }),
      },
      { signal: request.signal },
    );
  } catch {
    result = undefined;
  }
  if (
    activeLibraryRerankRequest !== request ||
    libraryEpoch !== epoch ||
    ownerSession !== session ||
    session.closed ||
    request.signal.aborted
  )
    return;
  activeLibraryRerankRequest = undefined;
  if (result === undefined || !result.ok || !result.value.diagnostic.applied) {
    librarySemanticStatus = "deterministic";
    renderFilteredMemoryList();
    return;
  }
  const order = new Map(
    result.value.items.map((item, index) => [item.id, index]),
  );
  loadedMemories = [...loadedMemories].sort((left, right) => {
    const leftRank = order.get(left.id) ?? Number.MAX_SAFE_INTEGER;
    const rightRank = order.get(right.id) ?? Number.MAX_SAFE_INTEGER;
    return leftRank - rightRank;
  });
  librarySemanticStatus = "applied";
  renderFilteredMemoryList();
}

function visibleMemorySummaries(): BrowserOwnerMemorySummary[] {
  // Filters travel with the authenticated list request, so the page and total
  // describe matching records across the vault rather than just this page.
  return loadedMemories;
}

function renderFilteredMemoryList(): void {
  const filtered = visibleMemorySummaries();
  const filtersActive = memoryListFiltersActive();

  memoryList.replaceChildren();

  if (loadedMemories.length === 0) {
    if (currentSearchQuery || filtersActive) {
      renderLibraryState("no-results");
      libraryListMeta.textContent = currentSearchQuery
        ? `0 results for "${currentSearchQuery}" with the selected filters`
        : "0 records match the selected filters";
    } else {
      renderLibraryState("empty");
      libraryListMeta.textContent = "0 memory records in vault";
    }
    return;
  }

  renderLibraryState("ready");
  const totalCount = libraryListSnapshot?.total ?? loadedMemories.length;
  const pageSuffix =
    libraryPageIndex > 0 || libraryHasNextPage
      ? ` · page ${libraryPageIndex + 1} (${loadedMemories.length} loaded)`
      : "";
  const semanticStatus =
    currentSearchQuery.length === 0
      ? ""
      : librarySemanticStatus === "ranking"
        ? " · local brain refining"
        : librarySemanticStatus === "applied"
          ? " · local semantic ranking"
          : " · deterministic ranking · local brain unavailable";
  if (currentSearchQuery) {
    libraryListMeta.textContent = `${totalCount} matching "${currentSearchQuery}"${filtersActive ? " with filters" : ""}${pageSuffix}${semanticStatus}`;
  } else if (filtersActive) {
    libraryListMeta.textContent = `${totalCount} memory record${totalCount === 1 ? "" : "s"} matching filters${pageSuffix}`;
  } else {
    libraryListMeta.textContent = `${totalCount} memory record${totalCount === 1 ? "" : "s"}${pageSuffix}`;
  }

  const fragment = document.createDocumentFragment();
  for (const summary of filtered) {
    const li = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "memory-row";
    button.dataset.memoryId = summary.id;
    if (summary.id === selectedMemoryId) {
      button.setAttribute("aria-current", "true");
      selectedMemoryButton = button;
    }

    const header = document.createElement("div");
    header.className = "memory-row-header";

    const title = document.createElement("span");
    title.className = "memory-row-title";
    title.textContent = summary.title;

    const ver = document.createElement("span");
    ver.className = "memory-row-version";
    ver.textContent = `v${summary.version}`;

    header.appendChild(title);
    header.appendChild(ver);
    button.appendChild(header);

    const badges = document.createElement("div");
    badges.className = "memory-row-badges";

    const typeBadge = document.createElement("span");
    typeBadge.className = "badge badge-type";
    typeBadge.textContent = summary.type;
    badges.appendChild(typeBadge);

    const statusBadge = document.createElement("span");
    statusBadge.className = `badge badge-status-${summary.status}`;
    statusBadge.textContent = summary.status;
    badges.appendChild(statusBadge);

    if (summary.sensitivity !== "normal") {
      const sensBadge = document.createElement("span");
      sensBadge.className = `badge badge-sens-${summary.sensitivity}`;
      sensBadge.textContent = summary.sensitivity;
      badges.appendChild(sensBadge);
    }

    button.appendChild(badges);

    const meta = document.createElement("div");
    meta.className = "memory-row-meta";

    const scopeSpan = document.createElement("span");
    scopeSpan.textContent = `scope: ${summary.scope.kind}${summary.scope.id ? ` (${summary.scope.id})` : ""}`;

    const dateSpan = document.createElement("span");
    dateSpan.textContent = summary.updatedAt.slice(0, 10);

    meta.appendChild(scopeSpan);
    meta.appendChild(dateSpan);
    button.appendChild(meta);

    button.addEventListener("click", () => {
      selectMemory(summary, button);
    });

    li.appendChild(button);
    fragment.appendChild(li);
  }
  memoryList.appendChild(fragment);
}

function selectMemory(
  summary: BrowserOwnerMemorySummary,
  button: HTMLButtonElement,
): void {
  if (selectedMemoryButton !== undefined) {
    selectedMemoryButton.removeAttribute("aria-current");
  }
  selectedMemoryButton = button;
  button.setAttribute("aria-current", "true");
  selectedMemoryId = summary.id;
  selectedMemoryRecord = undefined;

  memoryDetailTitle.focus({ preventScroll: true });
  void loadMemoryDetail(summary.id);
}

async function loadMemoryDetail(memoryId: string): Promise<void> {
  const session = ownerSession;
  if (session === undefined || session.closed) {
    clearMemoryLibrary("locked");
    return;
  }

  const epoch = libraryEpoch;
  const snapshot = libraryListSnapshot;
  activeLibraryDetailRequest?.abort();
  const request = new AbortController();
  activeLibraryDetailRequest = request;
  renderMemoryDetailState("loading");

  const result = await session.memoryDetail(memoryId, {
    signal: request.signal,
  });

  if (
    activeLibraryDetailRequest !== request ||
    libraryEpoch !== epoch ||
    ownerSession !== session ||
    session.closed
  ) {
    return;
  }
  activeLibraryDetailRequest = undefined;

  if (selectedMemoryId !== memoryId) return;

  if (!result.ok) {
    if (result.error.code === "authentication_rejected") {
      lockOwnerSession("authentication-rejected");
      return;
    }
    const failState = reviewFailureFromError(result.error.code);
    renderMemoryDetailState(failState);
    return;
  }

  const detail = result.value;
  if (
    snapshot !== undefined &&
    (detail.vaultId !== snapshot.vaultId ||
      detail.vaultRevision !== snapshot.vaultRevision)
  ) {
    renderMemoryDetailState("stale");
    return;
  }

  selectedMemoryRecord = detail.memory;
  renderMemoryDetail(detail.memory);
}

function renderMemoryDetail(record: BrowserOwnerMemoryDetailRecord): void {
  renderMemoryDetailState("ready");
  memoryDetailTitle.textContent = record.title;
  memoryDetailMeta.textContent = `${record.type} · ${record.status} · v${record.version}`;
  memoryActionsBar.hidden = false;
  memoryHistoryPanel.hidden = true;
  memoryHistoryToggle.textContent = "Version History";

  const fragment = document.createDocumentFragment();

  // Canonical text card (rendered safely via textContent)
  const card = document.createElement("div");
  card.className = "memory-canonical-card";
  const label = document.createElement("div");
  label.className = "memory-canonical-label";
  label.style.fontSize = "0.75rem";
  label.style.fontWeight = "600";
  label.style.textTransform = "uppercase";
  label.style.letterSpacing = "0.04em";
  label.style.color = "var(--muted)";
  label.style.marginBottom = "8px";
  label.textContent = "Canonical Content";
  card.appendChild(label);

  const pre = document.createElement("pre");
  pre.className = "memory-canonical-text";
  pre.textContent = record.canonicalText;
  card.appendChild(pre);
  fragment.appendChild(card);

  // Metadata Grid
  const dl = document.createElement("dl");
  dl.className = "memory-meta-grid";

  function addMeta(term: string, val: string, isMono = false): void {
    const div = document.createElement("div");
    div.className = "meta-item";
    const dt = document.createElement("dt");
    dt.textContent = term;
    const dd = document.createElement("dd");
    if (isMono) dd.className = "hash-string";
    dd.textContent = val;
    div.appendChild(dt);
    div.appendChild(dd);
    dl.appendChild(div);
  }

  addMeta("Record ID", record.id, true);
  addMeta("Type", record.type);
  addMeta("Status", record.status);
  addMeta(
    "Scope",
    `${record.scope.kind}${record.scope.id ? ` : ${record.scope.id}` : ""}`,
  );
  addMeta("Sensitivity", record.sensitivity);
  addMeta("Verification", record.verification);
  addMeta("Version", String(record.version));
  addMeta("Created", record.createdAt);
  addMeta("Updated", record.updatedAt);
  addMeta("Content Hash", record.contentHash, true);

  if (record.tags && record.tags.length > 0) {
    addMeta("Tags", record.tags.join(", "));
  }
  if (record.importance !== undefined) {
    addMeta("Importance", String(record.importance));
  }
  if (record.confidence !== undefined) {
    addMeta("Confidence", String(record.confidence));
  }
  if (record.provenance && record.provenance.length > 0) {
    const rawProv = record.provenance[0] as unknown;
    let sourceStr = "Not recorded";
    let agentStr: string | undefined;
    if (typeof rawProv === "object" && rawProv !== null) {
      const p = rawProv as Record<string, unknown>;
      const cand =
        (typeof p.source === "string" &&
          p.source.trim().length > 0 &&
          p.source.trim()) ||
        (typeof p.sourceType === "string" &&
          p.sourceType.trim().length > 0 &&
          p.sourceType.trim()) ||
        (typeof p.kind === "string" &&
          p.kind.trim().length > 0 &&
          p.kind.trim()) ||
        (typeof p.type === "string" &&
          p.type.trim().length > 0 &&
          p.type.trim()) ||
        undefined;
      if (cand) sourceStr = cand;
      const agent =
        (typeof p.agentId === "string" &&
          p.agentId.trim().length > 0 &&
          p.agentId.trim()) ||
        (typeof p.assistantId === "string" &&
          p.assistantId.trim().length > 0 &&
          p.assistantId.trim()) ||
        undefined;
      if (agent) agentStr = agent;
    } else if (typeof rawProv === "string" && rawProv.trim().length > 0) {
      sourceStr = rawProv.trim();
    }
    addMeta("Provenance", agentStr ? `${sourceStr} (${agentStr})` : sourceStr);
  }

  fragment.appendChild(dl);
  fragment.appendChild(renderMemoryReviewMetadata(record));
  memoryDetailContent.replaceChildren(fragment);
}

async function loadMemoryHistory(memoryId: string): Promise<void> {
  const session = ownerSession;
  if (session === undefined || session.closed) {
    clearMemoryLibrary("locked");
    return;
  }

  memoryHistoryPanel.hidden = false;
  memoryHistoryToggle.textContent = "Hide History";
  memoryHistoryMeta.textContent = "Loading version history…";
  memoryHistoryList.replaceChildren();

  activeLibraryHistoryRequest?.abort();
  const request = new AbortController();
  activeLibraryHistoryRequest = request;

  const result = await session.memoryHistory(memoryId, undefined, {
    signal: request.signal,
  });

  if (
    activeLibraryHistoryRequest !== request ||
    ownerSession !== session ||
    session.closed
  ) {
    return;
  }
  activeLibraryHistoryRequest = undefined;

  if (!result.ok) {
    memoryHistoryMeta.textContent = "Could not load version history";
    return;
  }

  const hist = result.value;
  memoryHistoryMeta.textContent = `${hist.total} version snapshot${hist.total === 1 ? "" : "s"} · Content-free audit`;

  const sorted = [...hist.versions].sort((a, b) => b.version - a.version);
  const fragment = document.createDocumentFragment();

  for (const v of sorted) {
    const li = document.createElement("li");
    li.className = "history-entry";
    if (v.isCurrent) {
      li.classList.add("current-version");
    }

    const header = document.createElement("div");
    header.className = "history-entry-header";

    const ver = document.createElement("span");
    ver.className = "history-version-num";
    ver.textContent = `v${v.version} (${v.isCurrent ? "Current version" : "Earlier version"})`;

    const date = document.createElement("span");
    date.textContent = v.updatedAt.slice(0, 10);

    header.appendChild(ver);
    header.appendChild(date);
    li.appendChild(header);

    const meta = document.createElement("div");
    meta.className = "history-entry-meta";
    const metaParts = [
      `status: ${v.status}`,
      `scope: ${v.scope.kind}`,
      `sensitivity: ${v.sensitivity}`,
    ];
    if (v.supersedes.length > 0)
      metaParts.push(`supersedes: ${v.supersedes.join(", ")}`);
    if (v.supersededBy.length > 0)
      metaParts.push(`superseded by: ${v.supersededBy.join(", ")}`);
    meta.textContent = metaParts.join(" · ");
    li.appendChild(meta);

    fragment.appendChild(li);
  }

  memoryHistoryList.appendChild(fragment);
}

function generateMutationId(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return (
    "mut_" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
  );
}

function openModal(modal: HTMLElement, focusTarget?: HTMLElement): void {
  closeActiveModal();
  modalReturnFocus = (document.activeElement as HTMLElement) || undefined;
  activeModal = modal;
  modal.hidden = false;
  const firstInput =
    focusTarget ||
    modal.querySelector<HTMLElement>("input, textarea, select, button");
  firstInput?.focus({ preventScroll: true });
}

function closeActiveModal(): void {
  if (activeModal === undefined) return;
  if (activeModal === assistantContextPreviewModal) {
    purgeAssistantContextPreview();
  }
  activeModal.hidden = true;
  const returnTo = modalReturnFocus;
  activeModal = undefined;
  modalReturnFocus = undefined;
  if (returnTo && returnTo.isConnected) {
    returnTo.focus({ preventScroll: true });
  }
}

function wireModal(
  modal: HTMLElement,
  closeBtn: HTMLElement,
  backdrop: HTMLElement,
): void {
  closeBtn.addEventListener("click", closeActiveModal);
  backdrop.addEventListener("click", closeActiveModal);
  modal.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeActiveModal();
      return;
    }
    if (event.key === "Tab") {
      const focusables = Array.from(
        modal.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex="0"]',
        ),
      ).filter((el) => el.offsetParent !== null);
      if (focusables.length === 0) return;
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });
}

async function submitQuickCapture(event: Event): Promise<void> {
  event.preventDefault();
  const session = ownerSession;
  if (session === undefined || session.closed) {
    quickCaptureStatus.textContent =
      "Owner session locked. Unlock session first.";
    quickCaptureStatus.dataset.type = "error";
    return;
  }

  const title = qcTitle.value.trim();
  const canonicalText = qcCanonical.value.trim();
  const type = qcType.value as BrowserOwnerMemoryType;
  const scopeKind = qcScope.value as BrowserOwnerScopeKind;
  const scopeId = qcScopeId.value.trim();
  if (scopeKind !== "global" && !scopeId) {
    quickCaptureStatus.textContent =
      "A non-global scope requires a scope identifier.";
    quickCaptureStatus.dataset.type = "error";
    qcScopeId.focus();
    return;
  }
  const scope =
    scopeKind === "global"
      ? { kind: scopeKind }
      : { kind: scopeKind, id: scopeId };
  const sensitivity = qcSensitivity.value as BrowserOwnerSensitivity;
  const tagsStr = qcTags.value.trim();
  const tags = tagsStr
    ? tagsStr
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean)
    : [];

  if (!title) {
    quickCaptureStatus.textContent = "Title is required.";
    quickCaptureStatus.dataset.type = "error";
    qcTitle.focus();
    return;
  }
  if (!canonicalText) {
    quickCaptureStatus.textContent = "Canonical text is required.";
    quickCaptureStatus.dataset.type = "error";
    qcCanonical.focus();
    return;
  }

  const mutationId = generateMutationId();
  qcSubmit.disabled = true;
  quickCaptureStatus.textContent = "Creating memory record in vault…";
  quickCaptureStatus.removeAttribute("data-type");

  const result = await session.createMemory({
    mutationId,
    title,
    canonicalText,
    type,
    scope,
    sensitivity,
    tags,
  });

  qcSubmit.disabled = false;

  if (!result.ok) {
    if (result.error.code === "outcome_unknown") {
      quickCaptureStatus.textContent =
        "Request status uncertain. Checking outcome…";
      const statusRes = await session.memoryMutationStatus(mutationId);
      if (
        statusRes.ok &&
        statusRes.value.status === "committed" &&
        statusRes.value.memoryId
      ) {
        const newId = statusRes.value.memoryId;
        closeActiveModal();
        quickCaptureForm.reset();
        memorySearchInput.value = "";
        memorySearchClear.hidden = true;
        await loadMemoryList(undefined, newId);
        await loadMemoryDetail(newId);
        return;
      }
    }
    quickCaptureStatus.textContent = `Creation failed: ${result.error.message || result.error.code}`;
    quickCaptureStatus.dataset.type = "error";
    return;
  }

  const createdId = result.value.memoryId;
  closeActiveModal();
  quickCaptureForm.reset();
  memorySearchInput.value = "";
  memorySearchClear.hidden = true;
  await loadMemoryList(undefined, createdId);
  if (createdId) {
    await loadMemoryDetail(createdId);
  }
}

async function submitMemoryEdit(event: Event): Promise<void> {
  event.preventDefault();
  const session = ownerSession;
  const record = selectedMemoryRecord;
  if (session === undefined || session.closed || record === undefined) {
    memoryEditStatus.textContent = "Session or selected record unavailable.";
    memoryEditStatus.dataset.type = "error";
    return;
  }

  const title = editTitle.value.trim();
  const canonicalText = editCanonical.value.trim();
  const type = editType.value as BrowserOwnerMemoryType;
  const sensitivity = editSensitivity.value as BrowserOwnerSensitivity;
  const tagsStr = editTags.value.trim();
  const tags = tagsStr
    ? tagsStr
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean)
    : [];

  if (!title || !canonicalText) {
    memoryEditStatus.textContent = "Title and canonical text are required.";
    memoryEditStatus.dataset.type = "error";
    return;
  }

  const mutationId = generateMutationId();
  editSubmit.disabled = true;
  memoryEditStatus.textContent = "Saving changes…";
  memoryEditStatus.removeAttribute("data-type");

  const result = await session.mutateMemory(record.id, {
    operation: "update",
    mutationId,
    expectedVersion: record.version,
    patch: {
      title,
      canonicalText,
      type,
      sensitivity,
      tags,
    },
  });

  editSubmit.disabled = false;

  if (!result.ok) {
    if (result.error.code === "request_rejected") {
      memoryEditStatus.textContent =
        "Conflict: Memory was updated concurrently. Current version changed.";
      memoryEditStatus.dataset.type = "conflict";
      return;
    }
    memoryEditStatus.textContent = `Update failed: ${result.error.message || result.error.code}`;
    memoryEditStatus.dataset.type = "error";
    return;
  }

  closeActiveModal();
  await loadMemoryList(currentSearchQuery, record.id);
  await loadMemoryDetail(record.id);
  memoryEditBtn.focus();
}

async function submitMemorySupersede(event: Event): Promise<void> {
  event.preventDefault();
  const session = ownerSession;
  const record = selectedMemoryRecord;
  if (session === undefined || session.closed || record === undefined) {
    memorySupersedeStatus.textContent =
      "Session or selected record unavailable.";
    memorySupersedeStatus.dataset.type = "error";
    return;
  }

  const title = supersedeTitle.value.trim();
  const canonicalText = supersedeCanonical.value.trim();
  if (!title || !canonicalText) {
    memorySupersedeStatus.textContent =
      "Replacement title and content are required.";
    memorySupersedeStatus.dataset.type = "error";
    return;
  }

  const mutationId = generateMutationId();
  supersedeSubmit.disabled = true;
  memorySupersedeStatus.textContent = "Superseding record…";
  memorySupersedeStatus.removeAttribute("data-type");

  const result = await session.mutateMemory(record.id, {
    operation: "supersede",
    mutationId,
    expectedVersion: record.version,
    replacement: {
      title,
      canonicalText,
      type: record.type,
      sensitivity: record.sensitivity,
    },
  });

  supersedeSubmit.disabled = false;

  if (!result.ok) {
    memorySupersedeStatus.textContent = `Supersede failed: ${result.error.message || result.error.code}`;
    memorySupersedeStatus.dataset.type = "error";
    return;
  }

  closeActiveModal();
  const newId = result.value.memoryId;
  await loadMemoryList(currentSearchQuery, newId ?? record.id);
  if (newId) {
    await loadMemoryDetail(newId);
  } else {
    await loadMemoryDetail(record.id);
  }
}

async function submitMemoryExpire(event: Event): Promise<void> {
  event.preventDefault();
  const session = ownerSession;
  const record = selectedMemoryRecord;
  if (session === undefined || session.closed || record === undefined) {
    memoryExpireStatus.textContent = "Session or selected record unavailable.";
    memoryExpireStatus.dataset.type = "error";
    return;
  }

  const mutationId = generateMutationId();
  expireSubmit.disabled = true;
  memoryExpireStatus.textContent = "Expiring record…";
  memoryExpireStatus.removeAttribute("data-type");

  const result = await session.mutateMemory(record.id, {
    operation: "expire",
    mutationId,
    expectedVersion: record.version,
  });

  expireSubmit.disabled = false;

  if (!result.ok) {
    memoryExpireStatus.textContent = `Expire failed: ${result.error.message || result.error.code}`;
    memoryExpireStatus.dataset.type = "error";
    return;
  }

  closeActiveModal();
  await loadMemoryList(currentSearchQuery, record.id);
  await loadMemoryDetail(record.id);
  memoryExpireBtn.focus();
}

async function submitMemoryDelete(event: Event): Promise<void> {
  event.preventDefault();
  const session = ownerSession;
  const record = selectedMemoryRecord;
  if (session === undefined || session.closed || record === undefined) {
    memoryDeleteStatus.textContent = "Session or selected record unavailable.";
    memoryDeleteStatus.dataset.type = "error";
    return;
  }

  const reason =
    deleteReason.value.trim() || "Owner deleted memory via Memory Library";
  const mutationId = generateMutationId();
  deleteSubmit.disabled = true;
  memoryDeleteStatus.textContent = "Permanently deleting from vault…";
  memoryDeleteStatus.removeAttribute("data-type");

  const result = await session.mutateMemory(record.id, {
    operation: "delete",
    mutationId,
    expectedVersion: record.version,
    reason,
  });

  deleteSubmit.disabled = false;

  if (!result.ok) {
    memoryDeleteStatus.textContent = `Delete failed: ${result.error.message || result.error.code}`;
    memoryDeleteStatus.dataset.type = "error";
    return;
  }

  closeActiveModal();
  discardMemoryDetail("idle", true);
  await loadMemoryList(currentSearchQuery);
}

function wireMemoryLibraryControls(): void {
  libraryUnlockSearch.addEventListener("click", () => {
    if (window.location.hash !== "#signal-bridge")
      window.location.hash = "#signal-bridge";
    globalThis.requestAnimationFrame(() => {
      globalThis.requestAnimationFrame(() => {
        if (document.body.dataset.page !== "signal-bridge") return;
        const verifiedBase = normalizeBrowserLoopbackBaseUrl(address.value);
        const target =
          verifiedBase !== undefined && lastVerifiedHealthBase === verifiedBase
            ? ownerCredential
            : !retry.disabled
              ? retry
              : address;
        target.focus({ preventScroll: true });
      });
    });
  });

  memorySearchInput.addEventListener("input", () => {
    restoreSearchFocusAfterList = false;
    if (searchDebounceTimer !== undefined) {
      globalThis.clearTimeout(searchDebounceTimer);
    }
    const val = memorySearchInput.value.trim();
    memorySearchClear.hidden = val.length === 0;
    searchDebounceTimer = globalThis.setTimeout(() => {
      searchDebounceTimer = undefined;
      void loadMemoryList(val);
    }, 250);
  });

  memorySearchInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      if (searchDebounceTimer !== undefined) {
        globalThis.clearTimeout(searchDebounceTimer);
        searchDebounceTimer = undefined;
      }
      void loadMemoryList(memorySearchInput.value.trim());
    }
  });

  memorySearchClear.addEventListener("click", () => {
    memorySearchInput.value = "";
    memorySearchClear.hidden = true;
    if (searchDebounceTimer !== undefined) {
      globalThis.clearTimeout(searchDebounceTimer);
      searchDebounceTimer = undefined;
    }
    restoreSearchFocusAfterList = true;
    void loadMemoryList();
  });

  const reloadMemoryListForFilters = () => {
    restoreSearchFocusAfterList = false;
    if (searchDebounceTimer !== undefined) {
      globalThis.clearTimeout(searchDebounceTimer);
      searchDebounceTimer = undefined;
    }
    void loadMemoryList(memorySearchInput.value.trim());
  };
  memoryTypeFilter.addEventListener("change", reloadMemoryListForFilters);
  memoryStatusFilter.addEventListener("change", reloadMemoryListForFilters);
  memorySensitivityFilter.addEventListener(
    "change",
    reloadMemoryListForFilters,
  );

  libraryRefreshBtn.addEventListener("click", () => {
    void loadMemoryList(memorySearchInput.value.trim());
  });
  libraryListRetry.addEventListener("click", () => {
    void loadMemoryList(memorySearchInput.value.trim());
  });
  memoryPrevPage.addEventListener("click", () => {
    const index = libraryPageIndex - 1;
    if (index < 0) return;
    void loadMemoryList(currentSearchQuery, undefined, {
      index,
      cursor: libraryPageCursors[index],
    });
  });
  memoryNextPage.addEventListener("click", () => {
    const index = libraryPageIndex + 1;
    const cursor = libraryPageCursors[index];
    if (cursor === undefined) return;
    void loadMemoryList(currentSearchQuery, undefined, { index, cursor });
  });
  memoryDetailRetry.addEventListener("click", () => {
    if (selectedMemoryId !== undefined) {
      void loadMemoryDetail(selectedMemoryId);
    }
  });
  memoryDetailBack.addEventListener("click", () => {
    discardMemoryDetail("idle", true);
  });

  memoryDetailPanel.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || selectedMemoryId === undefined) return;
    event.preventDefault();
    discardMemoryDetail("idle", true);
  });

  memoryHistoryToggle.addEventListener("click", () => {
    if (!memoryHistoryPanel.hidden) {
      memoryHistoryPanel.hidden = true;
      memoryHistoryToggle.textContent = "Version History";
    } else if (selectedMemoryId) {
      void loadMemoryHistory(selectedMemoryId);
    }
  });

  quickCaptureNavBtn.addEventListener("click", () => {
    quickCaptureStatus.textContent = "";
    quickCaptureStatus.removeAttribute("data-type");
    openModal(quickCaptureModal, qcTitle);
  });
  libraryQuickCaptureBtn.addEventListener("click", () => {
    quickCaptureStatus.textContent = "";
    quickCaptureStatus.removeAttribute("data-type");
    openModal(quickCaptureModal, qcTitle);
  });
  qcScope.addEventListener("change", () => {
    qcScopeIdField.hidden = qcScope.value === "global";
    if (qcScopeIdField.hidden) qcScopeId.value = "";
  });
  qcCancel.addEventListener("click", closeActiveModal);
  quickCaptureForm.addEventListener("submit", (event) => {
    void submitQuickCapture(event);
  });
  wireModal(quickCaptureModal, quickCaptureClose, quickCaptureBackdrop);

  memoryEditBtn.addEventListener("click", () => {
    if (!selectedMemoryRecord) return;
    editTitle.value = selectedMemoryRecord.title;
    editCanonical.value = selectedMemoryRecord.canonicalText;
    editType.value = selectedMemoryRecord.type;
    editSensitivity.value = selectedMemoryRecord.sensitivity;
    editTags.value = (selectedMemoryRecord.tags || []).join(", ");
    memoryEditStatus.textContent = "";
    memoryEditStatus.removeAttribute("data-type");
    openModal(memoryEditModal, editTitle);
  });
  editCancel.addEventListener("click", closeActiveModal);
  memoryEditForm.addEventListener("submit", (event) => {
    void submitMemoryEdit(event);
  });
  wireModal(memoryEditModal, memoryEditClose, memoryEditBackdrop);

  memorySupersedeBtn.addEventListener("click", () => {
    if (!selectedMemoryRecord) return;
    supersedeTitle.value = `[Supersedes v${selectedMemoryRecord.version}] ${selectedMemoryRecord.title}`;
    supersedeCanonical.value = selectedMemoryRecord.canonicalText;
    memorySupersedeStatus.textContent = "";
    memorySupersedeStatus.removeAttribute("data-type");
    openModal(memorySupersedeModal, supersedeTitle);
  });
  supersedeCancel.addEventListener("click", closeActiveModal);
  memorySupersedeForm.addEventListener("submit", (event) => {
    void submitMemorySupersede(event);
  });
  wireModal(
    memorySupersedeModal,
    memorySupersedeClose,
    memorySupersedeBackdrop,
  );

  memoryExpireBtn.addEventListener("click", () => {
    if (!selectedMemoryRecord) return;
    memoryExpireStatus.textContent = "";
    memoryExpireStatus.removeAttribute("data-type");
    openModal(memoryExpireModal, expireSubmit);
  });
  expireCancel.addEventListener("click", closeActiveModal);
  memoryExpireForm.addEventListener("submit", (event) => {
    void submitMemoryExpire(event);
  });
  wireModal(memoryExpireModal, memoryExpireClose, memoryExpireBackdrop);

  memoryDeleteBtn.addEventListener("click", () => {
    if (!selectedMemoryRecord) return;
    deleteReason.value = "";
    memoryDeleteStatus.textContent = "";
    memoryDeleteStatus.removeAttribute("data-type");
    openModal(memoryDeleteModal, deleteSubmit);
  });
  deleteCancel.addEventListener("click", closeActiveModal);
  memoryDeleteForm.addEventListener("submit", (event) => {
    void submitMemoryDelete(event);
  });
  wireModal(memoryDeleteModal, memoryDeleteClose, memoryDeleteBackdrop);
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
  clearMemoryLibrary("authentication-rejected");
  clearAssistantProfiles("authentication-rejected");
  clearActivity("authentication-rejected");
  ownerSession = undefined;
  clearOwnerCloseListener();
  window.dispatchEvent(new Event("memori-owner-session-cleared"));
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
  clearMemoryLibrary(
    state === "authentication-rejected" ? "authentication-rejected" : "locked",
  );
  clearAssistantProfiles(
    state === "authentication-rejected" ? "authentication-rejected" : "locked",
  );
  clearActivity(
    state === "authentication-rejected" ? "authentication-rejected" : "locked",
  );
  ownerSession = undefined;
  clearOwnerCloseListener();
  session?.close();
  window.dispatchEvent(new Event("memori-owner-session-cleared"));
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
  healthIntentEpoch += 1;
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
    if (submittedBase !== undefined)
      window.dispatchEvent(
        new CustomEvent("memori-health-ready", { detail: { base: submittedBase } }),
      );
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
  // Owner entry is an explicit user intent. A delayed optional runtime-config
  // probe must not begin another health cycle and tear this session down.
  healthIntentEpoch += 1;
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
  clearActivity("locked");
  ownerSession?.close();
  clearOwnerCloseListener();
  ownerSession = undefined;
  window.dispatchEvent(new Event("memori-owner-session-cleared"));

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
  activityVaultAvailable = result.value.status.vault.available;
  ownerSessionCloseUnsubscribe = session.onClose(() => {
    if (ownerSession !== session) return;
    const restoreOwnerFocus =
      ownerForm.contains(document.activeElement) ||
      reviewInbox.contains(document.activeElement) ||
      memoryLibrary.contains(document.activeElement) ||
      assistantProfiles.contains(document.activeElement);
    clearReviewInbox("locked");
    clearMemoryLibrary("locked");
    clearAssistantProfiles("locked");
    clearActivity("locked");
    ownerSession = undefined;
    ownerSessionCloseUnsubscribe = undefined;
    window.dispatchEvent(new Event("memori-owner-session-cleared"));
    renderOwnerState("locked");
    if (restoreOwnerFocus) ownerCredential.focus({ preventScroll: true });
  });
  renderOwnerState("unlocked", result.value.status);
  window.dispatchEvent(new Event("memori-owner-session-opened"));
  if (result.value.status.vault.available) {
    void loadProposalList();
    void loadMemoryList();
    void loadAssistantList();
  } else {
    clearReviewInbox("vault-unavailable");
    clearMemoryLibrary("vault-unavailable");
    clearAssistantProfiles("vault-unavailable");
    clearActivity("vault-unavailable");
  }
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

/**
 * A local preview may publish one explicit loopback daemon address from the
 * same static server. This never probes ports, carries no credential, and
 * falls back to the documented input value when the server does not opt in.
 */
async function loadRuntimeDaemonUrl(): Promise<void> {
  const addressAtStart = address.value;
  const intentAtStart = healthIntentEpoch;
  const controller = new AbortController();
  // The first Three.js frame can take longer than a tight network-only budget
  // on a cold device. Keep this bounded, but leave enough time for the
  // same-origin response to settle before falling back to the editable default.
  const timeout = window.setTimeout(() => controller.abort(), 6_000);
  try {
    const response = await fetch("/runtime-config.json", {
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      signal: controller.signal,
    });
    if (!response.ok) return;
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.startsWith("application/json")) return;
    const text = await response.text();
    if (text.length > 512) return;
    const decoded = JSON.parse(text) as unknown;
    if (
      decoded === null ||
      typeof decoded !== "object" ||
      Array.isArray(decoded) ||
      Object.keys(decoded).length !== 1
    )
      return;
    const candidate = decoded as Record<string, unknown>;
    if (typeof candidate.daemonUrl !== "string") return;
    const configured = normalizeBrowserLoopbackBaseUrl(candidate.daemonUrl);
    if (
      configured !== undefined &&
      healthIntentEpoch === intentAtStart &&
      address.value === addressAtStart
    )
      address.value = configured;
  } catch {
    // The static page remains usable with its documented loopback default.
  } finally {
    window.clearTimeout(timeout);
  }
}

async function startInitialHealthCheck(): Promise<void> {
  const intentAtStart = healthIntentEpoch;
  await loadRuntimeDaemonUrl();
  if (
    healthIntentEpoch !== intentAtStart ||
    ownerSession !== undefined ||
    activeOwnerRequest !== undefined ||
    lastVerifiedHealthBase !== undefined
  )
    return;
  void checkHealth();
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
wireMemoryLibraryControls();
contextPassportNav.addEventListener("click", () => {
  if (ownerSession === undefined || ownerSession.closed) return;
  globalThis.setTimeout(() => {
    assistantQueueTitle.focus({ preventScroll: true });
  }, 0);
});
proposalDetailPanel.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || selectedProposalId === undefined) return;
  event.preventDefault();
  discardProposalDetail("idle", true);
});
address.addEventListener("input", () => {
  healthIntentEpoch += 1;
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
void startInitialHealthCheck();

// ---- Assistant Profiles (P0-POLICY-UI-B) --------------------------------

function assistantStateCopy(state: AssistantLibraryState): {
  title: string;
  detail: string;
} {
  switch (state) {
    case "vault-unavailable":
      return {
        title: "Vault unavailable",
        detail: "The vault is not available for assistant administration.",
      };
    case "authentication-rejected":
      return {
        title: "Assistant profiles locked",
        detail: "The owner credential was not accepted. Profiles are purged.",
      };
    case "locked":
      return {
        title: "Owner session required",
        detail: "Open Connection to unlock your owner session.",
      };
    case "loading":
      return {
        title: "Loading assistant profiles",
        detail: "Fetching content-free profile summaries.",
      };
    case "empty":
      return {
        title: "No assistant profiles",
        detail: "Create the first assistant profile to begin.",
      };
    case "unreachable":
      return {
        title: "No assistant response",
        detail:
          "The daemon may be unreachable or this origin may not be configured.",
      };
    case "timeout":
      return {
        title: "Assistant profiles timed out",
        detail: "The request exceeded its bounded deadline.",
      };
    case "too-large":
      return {
        title: "Assistant response too large",
        detail: "The response exceeded the safe size limit.",
      };
    case "malformed":
      return {
        title: "Assistant response malformed",
        detail: "The response did not conform to the strict profile schema.",
      };
    case "ready":
      return {
        title: "Assistant Profiles active",
        detail:
          "Select a profile to inspect its policy state and administration controls.",
      };
  }
}

function assistantFailureState(
  code: BrowserOwnerErrorCode,
): AssistantLibraryState {
  if (code === "timeout") return "timeout";
  if (code === "aborted" || code === "session_closed") return "loading";
  if (code === "response_too_large") return "too-large";
  if (code === "malformed_response") return "malformed";
  if (code === "unreachable_or_origin_not_configured") return "unreachable";
  return "malformed";
}

function renderAssistantState(state: AssistantLibraryState): void {
  const copy = assistantStateCopy(state);
  assistantProfiles.dataset.assistantState = state;
  assistantStatus.dataset.libraryState = state;
  assistantStatusTitle.textContent = copy.title;
  assistantStatusDetail.textContent = copy.detail;
  assistantStatus.setAttribute("aria-busy", String(state === "loading"));
  assistantListRetry.hidden = !(
    state === "unreachable" ||
    state === "timeout" ||
    state === "too-large" ||
    state === "malformed"
  );
  if (
    state === "locked" ||
    state === "vault-unavailable" ||
    state === "authentication-rejected"
  ) {
    assistantListMeta.textContent = "No owner data loaded";
  } else if (state === "loading") {
    assistantListMeta.textContent = "Loading…";
  } else if (state === "empty") {
    assistantListMeta.textContent = "0 assistant profiles";
  }
}

function renderAssistantDetailState(state: AssistantDetailState): void {
  assistantDetailPanel.dataset.detailState = state;
  assistantSection.dataset.detailOpen = String(state !== "idle");
  assistantDetailPanel.setAttribute("aria-busy", String(state === "loading"));
  if (state === "idle") {
    assistantDetailTitle.textContent = "Assistant detail";
    assistantDetailMeta.textContent = "No assistant selected";
    assistantActionsBar.hidden = true;
    assistantPolicyPanel.hidden = true;
    assistantDetailContent.replaceChildren(assistantDetailPlaceholder);
  } else if (state === "loading") {
    assistantDetailTitle.textContent = "Loading assistant detail…";
    assistantDetailMeta.textContent =
      "Fetching the current policy version and profile state";
    assistantActionsBar.hidden = true;
    assistantPolicyPanel.hidden = true;
    const p = document.createElement("p");
    p.className = "review-placeholder";
    p.textContent = "Loading authenticated assistant profile…";
    assistantDetailContent.replaceChildren(p);
  } else if (state !== "ready") {
    assistantDetailTitle.textContent = "Detail unavailable";
    assistantDetailMeta.textContent = "Failed to load assistant detail";
    assistantActionsBar.hidden = true;
    assistantPolicyPanel.hidden = true;
    const p = document.createElement("p");
    p.className = "review-placeholder";
    p.textContent = `Could not load assistant detail: ${state}`;
    assistantDetailContent.replaceChildren(p);
  }
  const retryable =
    state === "request-rejected" ||
    state === "unreachable" ||
    state === "timeout" ||
    state === "too-large" ||
    state === "malformed";
  assistantDetailRetry.hidden =
    !retryable ||
    selectedAssistantId === undefined ||
    ownerSession === undefined;
  assistantDetailBack.hidden = state === "idle";
}

type AssistantDetailState =
  | "idle"
  | "loading"
  | "ready"
  | "request-rejected"
  | "unreachable"
  | "timeout"
  | "too-large"
  | "malformed";

function clearAssistantProfiles(state: AssistantLibraryState = "locked"): void {
  assistantEpoch += 1;
  activeAssistantListRequest?.abort();
  activeAssistantDetailRequest?.abort();
  activeAssistantActionRequest?.abort();
  activeAssistantListRequest = undefined;
  activeAssistantDetailRequest = undefined;
  activeAssistantActionRequest = undefined;
  purgeAssistantContextPreview();
  assistantListSnapshot = undefined;
  loadedAssistantProfiles = [];
  selectedAssistantId = undefined;
  selectedAssistantDetail = undefined;
  selectedAssistantButton = undefined;
  pendingAssistantStateAction = undefined;
  assistantList.replaceChildren();
  assistantCreateForm.reset();
  assistantCreateStatus.textContent = "";
  assistantCreateStatus.removeAttribute("data-type");
  assistantPolicyForm.reset();
  assistantPolicyStatus.textContent = "";
  assistantPolicyStatus.removeAttribute("data-type");
  assistantExpiryForm.reset();
  assistantExpiryStatus.textContent = "";
  assistantExpiryStatus.removeAttribute("data-type");
  assistantRotateForm.reset();
  assistantRotateStatus.textContent = "";
  assistantRotateStatus.removeAttribute("data-type");
  assistantStateForm.reset();
  assistantStateStatus.textContent = "";
  assistantStateStatus.removeAttribute("data-type");
  renderAssistantDetailState("idle");
  renderAssistantState(state);
}

function renderAssistantRow(
  summary: BrowserOwnerAssistantProfileSummary,
): HTMLLIElement {
  const li = document.createElement("li");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "memory-row assistant-row";
  button.dataset.assistantId = summary.assistantId;
  if (summary.assistantId === selectedAssistantId) {
    button.setAttribute("aria-current", "true");
    selectedAssistantButton = button;
  }

  const header = document.createElement("div");
  header.className = "memory-row-header";
  const title = document.createElement("span");
  title.className = "memory-row-title";
  title.textContent = summary.displayName;
  header.appendChild(title);

  const badges = document.createElement("span");
  badges.className = "memory-row-badges";
  const enabledBadge = document.createElement("span");
  enabledBadge.className = summary.enabled
    ? "badge badge-assistant-enabled"
    : "badge badge-assistant-disabled";
  enabledBadge.textContent = summary.enabled ? "enabled" : "disabled";
  badges.appendChild(enabledBadge);
  if (summary.expired) {
    const expiredBadge = document.createElement("span");
    expiredBadge.className = "badge badge-status-expired";
    expiredBadge.textContent = "expired";
    badges.appendChild(expiredBadge);
  }
  header.appendChild(badges);
  button.appendChild(header);

  const meta = document.createElement("div");
  meta.className = "memory-row-meta";
  const policySpan = document.createElement("span");
  policySpan.textContent = `policy v${summary.policyVersion}`;
  meta.appendChild(policySpan);
  const idSpan = document.createElement("span");
  idSpan.className = "memory-row-version";
  idSpan.textContent = summary.assistantId;
  meta.appendChild(idSpan);
  button.appendChild(meta);

  const detail = document.createElement("div");
  detail.className = "assistant-row-detail";
  detail.textContent =
    `ceiling: ${summary.sensitivityCeiling} · scopes: ${summary.allowedScopeCount} · ` +
    `types: ${summary.allowedMemoryTypeCount} · purposes: ${summary.allowedPurposeCount} · ` +
    `budget: ${summary.tokenBudget} tokens · max ${summary.maxItems} items` +
    (summary.requirePreview ? " · preview required" : "");
  button.appendChild(detail);

  button.addEventListener("click", () => {
    selectAssistant(summary, button);
  });
  li.appendChild(button);
  return li;
}

function renderAssistantList(): void {
  const filtered = loadedAssistantProfiles;
  if (loadedAssistantProfiles.length === 0) {
    renderAssistantState("empty");
    assistantListMeta.textContent = "0 assistant profiles";
    return;
  }
  renderAssistantState("ready");
  assistantListMeta.textContent =
    `${filtered.length} assistant profile${filtered.length === 1 ? "" : "s"}` +
    (assistantListSnapshot?.truncated ? " (truncated)" : "");
  const fragment = document.createDocumentFragment();
  for (const summary of filtered) {
    fragment.appendChild(renderAssistantRow(summary));
  }
  assistantList.appendChild(fragment);
}

async function loadAssistantList(keepAssistantId?: string): Promise<void> {
  purgeAssistantContextPreview();
  const session = ownerSession;
  if (session === undefined || session.closed) {
    clearAssistantProfiles("locked");
    return;
  }
  const epoch = assistantEpoch + 1;
  assistantEpoch = epoch;
  activeAssistantListRequest?.abort();
  activeAssistantDetailRequest?.abort();
  activeAssistantDetailRequest = undefined;
  const request = new AbortController();
  activeAssistantListRequest = request;
  if (keepAssistantId !== undefined) {
    // Preserve an explicit selection across the refresh so the follow-up
    // detail read is not discarded as stale.
    selectedAssistantId = keepAssistantId;
    selectedAssistantButton = undefined;
    selectedAssistantDetail = undefined;
  } else {
    selectedAssistantId = undefined;
    selectedAssistantButton = undefined;
    selectedAssistantDetail = undefined;
  }
  assistantList.replaceChildren();
  renderAssistantDetailState("idle");
  renderAssistantState("loading");

  const result = await session.assistantProfiles({
    signal: request.signal,
  });
  if (
    activeAssistantListRequest !== request ||
    assistantEpoch !== epoch ||
    ownerSession !== session ||
    session.closed
  ) {
    return;
  }
  activeAssistantListRequest = undefined;
  if (!result.ok) {
    if (result.error.code === "authentication_rejected") {
      lockOwnerSession("authentication-rejected");
      return;
    }
    renderAssistantState(assistantFailureState(result.error.code));
    return;
  }
  assistantListSnapshot = result.value;
  loadedAssistantProfiles = [...result.value.profiles];
  renderAssistantList();
}

function selectAssistant(
  summary: BrowserOwnerAssistantProfileSummary,
  button: HTMLButtonElement,
): void {
  invalidateAssistantContextPreview();
  if (selectedAssistantButton !== undefined) {
    selectedAssistantButton.removeAttribute("aria-current");
  }
  selectedAssistantButton = button;
  button.setAttribute("aria-current", "true");
  selectedAssistantId = summary.assistantId;
  selectedAssistantDetail = undefined;
  assistantDetailTitle.focus({ preventScroll: true });
  void loadAssistantDetail(summary.assistantId);
}

async function loadAssistantDetail(assistantId: string): Promise<void> {
  const session = ownerSession;
  if (session === undefined || session.closed) {
    clearAssistantProfiles("locked");
    return;
  }
  const epoch = assistantEpoch;
  const snapshot = assistantListSnapshot;
  activeAssistantDetailRequest?.abort();
  const request = new AbortController();
  activeAssistantDetailRequest = request;
  renderAssistantDetailState("loading");

  const result = await session.assistantProfile(assistantId, {
    signal: request.signal,
  });
  if (
    activeAssistantDetailRequest !== request ||
    assistantEpoch !== epoch ||
    ownerSession !== session ||
    session.closed
  ) {
    return;
  }
  activeAssistantDetailRequest = undefined;
  if (selectedAssistantId !== assistantId) return;
  if (!result.ok) {
    if (result.error.code === "authentication_rejected") {
      lockOwnerSession("authentication-rejected");
      return;
    }
    if (assistantFailureState(result.error.code) === "malformed") {
      renderAssistantDetailState("request-rejected");
      return;
    }
    renderAssistantDetailState(
      assistantFailureState(result.error.code) as AssistantDetailState,
    );
    return;
  }
  const detail = result.value;
  if (
    snapshot !== undefined &&
    (detail.vaultId !== snapshot.vaultId ||
      detail.vaultRevision !== snapshot.vaultRevision)
  ) {
    renderAssistantDetailState("request-rejected");
    assistantDetailMeta.textContent =
      "Vault changed after the list loaded. Refresh the profile list.";
    return;
  }
  selectedAssistantDetail = detail.policy;
  renderAssistantDetail(detail);
}

function policyListText(values: string[]): string {
  return values.length === 0 ? "none" : values.join(", ");
}

function renderAssistantPolicyView(policy: BrowserOwnerAssistantPolicy): void {
  assistantPolicyMeta.textContent = `Policy ${policy.policyId} · v${policy.version} · propose-only writes`;
  assistantPolicyView.replaceChildren();

  const rows: Array<[string, string]> = [
    ["Display name", policy.displayName],
    ["Enabled", policy.enabled ? "yes" : "no"],
    ["Default decision", policy.defaultDecision],
    ["Write mode", policy.writeMode],
    ["Sensitivity ceiling", policy.sensitivityCeiling],
    [
      "Allowed scopes",
      policy.allowedScopes.length === 0
        ? "none (deny all)"
        : policy.allowedScopes
            .map((scope) =>
              scope.id === undefined ? scope.kind : `${scope.kind}:${scope.id}`,
            )
            .join(", "),
    ],
    [
      "Denied scopes",
      policyListText(
        policy.deniedScopes.map((scope) =>
          scope.id === undefined ? scope.kind : `${scope.kind}:${scope.id}`,
        ),
      ),
    ],
    ["Allowed memory types", policyListText(policy.allowedMemoryTypes)],
    ["Denied memory types", policyListText(policy.deniedMemoryTypes)],
    ["Allowed purposes", policyListText(policy.allowedPurposes)],
    ["Denied purposes", policyListText(policy.deniedPurposes)],
    ["Default project", policy.defaultProjectId ?? "none"],
    ["Max items", String(policy.maxItems)],
    ["Token budget", String(policy.tokenBudget)],
    ["Preview required", policy.requirePreview ? "yes" : "no"],
    ["Expires at", policy.expiresAt ?? "never"],
  ];
  const grid = document.createElement("div");
  grid.className = "assistant-policy-grid";
  for (const [label, value] of rows) {
    const dt = document.createElement("div");
    dt.className = "assistant-policy-label";
    dt.textContent = label;
    const dd = document.createElement("div");
    dd.className = "assistant-policy-value";
    dd.textContent = value;
    grid.appendChild(dt);
    grid.appendChild(dd);
  }
  assistantPolicyView.appendChild(grid);
}

function renderAssistantDetail(
  detail: BrowserOwnerAssistantProfileDetailResult,
): void {
  renderAssistantDetailState("ready");
  assistantDetailContent.replaceChildren();
  const policy = detail.policy;
  assistantDetailTitle.textContent = policy.displayName;
  assistantDetailMeta.textContent =
    `${detail.assistantId} · ${policy.enabled ? "enabled" : "disabled"}` +
    (detail.expired ? " · expired" : "") +
    ` · policy v${policy.version}`;
  assistantActionsBar.hidden = false;
  assistantEnableDisableBtn.textContent = policy.enabled
    ? "Disable assistant"
    : "Enable assistant";
  assistantConfigBtn.disabled = !detail.configurationAvailable;
  renderAssistantPolicyView(policy);
  assistantPolicyPanel.hidden = false;
}

function positiveSafeInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function splitList(value: string): string[] {
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function checkedValues(container: HTMLFieldSetElement): string[] {
  return Array.from(
    container.querySelectorAll<HTMLInputElement>(
      "input[type=checkbox]:checked",
    ),
  ).map((input) => input.value);
}

function setCheckedValues(
  container: HTMLFieldSetElement,
  values: readonly string[],
): void {
  for (const input of container.querySelectorAll<HTMLInputElement>(
    "input[type=checkbox]",
  )) {
    input.checked = values.includes(input.value);
  }
}

async function resolveAssistantOutcome(
  mutationId: string,
): Promise<"committed" | "pending" | "failed"> {
  const session = ownerSession;
  if (session === undefined || session.closed) return "failed";
  const result = await session.assistantMutationStatus(mutationId);
  if (!result.ok) return "failed";
  if (result.value.status === "committed") return "committed";
  if (result.value.status === "pending") return "pending";
  return "failed";
}

function setModalBusy(
  submit: HTMLButtonElement,
  status: HTMLElement,
  busy: boolean,
): void {
  submit.disabled = busy;
  if (busy) {
    status.textContent = "Working…";
    status.removeAttribute("data-type");
  }
}

function reportModalError(
  status: HTMLElement,
  error: BrowserOwnerErrorCode | undefined,
  message: string,
): void {
  status.dataset.type = "error";
  status.textContent =
    error === "outcome_unknown"
      ? "The mutation outcome could not be confirmed; resolving through the durable mutation status."
      : message;
}

async function submitAssistantCreate(event: Event): Promise<void> {
  event.preventDefault();
  const session = ownerSession;
  if (session === undefined || session.closed) {
    clearAssistantProfiles("locked");
    return;
  }
  const assistantId = asCreateId.value.trim();
  const displayName = asCreateName.value.trim();
  if (!assistantId || !displayName) {
    assistantCreateStatus.textContent =
      "An assistant identifier and display name are required.";
    assistantCreateStatus.dataset.type = "error";
    return;
  }
  const mutationId = generateMutationId();
  setModalBusy(asCreateSubmit, assistantCreateStatus, true);
  // Conservative deny-all defaults, sent explicitly: disabled, no scopes,
  // no memory types, no purposes, normal ceiling, small budgets, preview on.
  const result = await session.createAssistantProfile({
    mutationId,
    assistantId,
    displayName,
    enabled: false,
    sensitivityCeiling: "normal",
    allowedScopes: [],
    allowedMemoryTypes: [],
    allowedPurposes: [],
    tokenBudget: 800,
    maxItems: 8,
    requirePreview: true,
  });
  asCreateSubmit.disabled = false;
  if (!result.ok) {
    if (result.error.code === "authentication_rejected") {
      lockOwnerSession("authentication-rejected");
      return;
    }
    if (result.error.code === "outcome_unknown") {
      const outcome = await resolveAssistantOutcome(mutationId);
      if (outcome === "committed") {
        closeActiveModal();
        await loadAssistantList();
        return;
      }
    }
    reportModalError(
      assistantCreateStatus,
      result.error.code,
      `Creation failed: ${result.error.message || result.error.code}`,
    );
    return;
  }
  if (result.value.status === "committed") {
    closeActiveModal();
    await loadAssistantList(assistantId);
    if (selectedAssistantId === assistantId) {
      await loadAssistantDetail(assistantId);
    }
    return;
  }
  assistantCreateStatus.dataset.type = "error";
  assistantCreateStatus.textContent = `Creation did not commit: ${result.value.status}`;
}

function openAssistantPolicyEditor(): void {
  const policy = selectedAssistantDetail;
  if (policy === undefined) return;
  assistantPolicyStatus.textContent = "";
  assistantPolicyStatus.removeAttribute("data-type");
  assistantPolicyNote.textContent = `Editing policy v${policy.version}; saving submits against this version.`;
  asPolicyName.value = policy.displayName;
  asPolicyCeiling.value = policy.sensitivityCeiling;
  setCheckedValues(
    asPolicyScopes,
    policy.allowedScopes.map((scope) => scope.kind),
  );
  setCheckedValues(asPolicyTypes, policy.allowedMemoryTypes);
  asPolicyPurposes.value = policy.allowedPurposes.join(", ");
  asPolicyProject.value = policy.defaultProjectId ?? "";
  asPolicyPreview.checked = policy.requirePreview;
  asPolicyBudget.value = String(policy.tokenBudget);
  asPolicyMaxItems.value = String(policy.maxItems);
  openModal(assistantPolicyModal, asPolicyName);
}

async function submitAssistantPolicy(event: Event): Promise<void> {
  event.preventDefault();
  const session = ownerSession;
  const policy = selectedAssistantDetail;
  const assistantId = selectedAssistantId;
  if (
    session === undefined ||
    session.closed ||
    policy === undefined ||
    assistantId === undefined
  ) {
    clearAssistantProfiles("locked");
    return;
  }
  const displayName = asPolicyName.value.trim();
  const tokenBudget = Number(asPolicyBudget.value);
  const maxItems = Number(asPolicyMaxItems.value);
  if (
    !displayName ||
    !positiveSafeInteger(tokenBudget) ||
    !positiveSafeInteger(maxItems)
  ) {
    assistantPolicyStatus.textContent =
      "A display name, a positive token budget, and a positive item cap are required.";
    assistantPolicyStatus.dataset.type = "error";
    return;
  }
  const scopes: BrowserOwnerAssistantScope[] = checkedValues(
    asPolicyScopes,
  ).map((kind) => ({
    kind: kind as BrowserOwnerAssistantScope["kind"],
  }));
  const projectInput = asPolicyProject.value.trim();
  purgeAssistantContextPreview();
  const mutationId = generateMutationId();
  setModalBusy(asPolicySubmit, assistantPolicyStatus, true);
  const result = await session.mutateAssistantProfile(assistantId, {
    operation: "update",
    mutationId,
    expectedPolicyVersion: policy.version,
    patch: {
      displayName,
      sensitivityCeiling:
        asPolicyCeiling.value as BrowserOwnerAssistantProfileDetailResult["policy"]["sensitivityCeiling"],
      allowedScopes: scopes,
      allowedMemoryTypes: checkedValues(
        asPolicyTypes,
      ) as BrowserOwnerMemoryType[],
      allowedPurposes: splitList(asPolicyPurposes.value),
      defaultProjectId: projectInput.length > 0 ? projectInput : null,
      requirePreview: asPolicyPreview.checked,
      tokenBudget,
      maxItems,
    },
  });
  asPolicySubmit.disabled = false;
  if (!result.ok) {
    if (result.error.code === "authentication_rejected") {
      lockOwnerSession("authentication-rejected");
      return;
    }
    if (result.error.code === "outcome_unknown") {
      const outcome = await resolveAssistantOutcome(mutationId);
      if (outcome === "committed") {
        closeActiveModal();
        await loadAssistantList(assistantId);
        await loadAssistantDetail(assistantId);
        return;
      }
      assistantPolicyStatus.dataset.type = "error";
      assistantPolicyStatus.textContent =
        "The mutation is still pending; reopen the editor and retry once the daemon confirms.";
      return;
    }
    if (result.error.code === "request_rejected") {
      assistantPolicyStatus.dataset.type = "conflict";
      assistantPolicyStatus.textContent =
        "Conflict: The policy changed concurrently. Your edits are preserved; reload the profile and reapply.";
      return;
    }
    assistantPolicyStatus.dataset.type = "error";
    assistantPolicyStatus.textContent = `Update failed: ${result.error.message || result.error.code}`;
    return;
  }
  if (result.value.status === "committed") {
    closeActiveModal();
    await loadAssistantList(assistantId);
    await loadAssistantDetail(assistantId);
    return;
  }
  assistantPolicyStatus.dataset.type = "error";
  assistantPolicyStatus.textContent = `Update did not commit: ${result.value.status}`;
}

function openAssistantStateModal(action: "enable" | "disable"): void {
  const policy = selectedAssistantDetail;
  if (policy === undefined) return;
  pendingAssistantStateAction = action;
  assistantStateTitle.textContent =
    action === "enable" ? "Enable Assistant" : "Disable Assistant";
  assistantStateConsequence.textContent =
    action === "enable"
      ? "An enabled assistant can use the four read/propose MCP operations inside its policy. Propose writes stay propose-only."
      : "A disabled assistant fails closed across all four MCP operations immediately. The policy is retained.";
  assistantStateStatus.textContent = "";
  assistantStateStatus.removeAttribute("data-type");
  asStateSubmit.textContent =
    action === "enable" ? "Confirm enable" : "Confirm disable";
  openModal(assistantStateModal, asStateSubmit);
}

async function submitAssistantState(event: Event): Promise<void> {
  event.preventDefault();
  const session = ownerSession;
  const policy = selectedAssistantDetail;
  const assistantId = selectedAssistantId;
  const action = pendingAssistantStateAction;
  if (
    session === undefined ||
    session.closed ||
    policy === undefined ||
    assistantId === undefined ||
    action === undefined
  ) {
    clearAssistantProfiles("locked");
    return;
  }
  purgeAssistantContextPreview();
  const mutationId = generateMutationId();
  setModalBusy(asStateSubmit, assistantStateStatus, true);
  const result = await session.mutateAssistantProfile(assistantId, {
    operation: action,
    mutationId,
    expectedPolicyVersion: policy.version,
  });
  asStateSubmit.disabled = false;
  if (!result.ok) {
    if (result.error.code === "authentication_rejected") {
      lockOwnerSession("authentication-rejected");
      return;
    }
    if (result.error.code === "outcome_unknown") {
      const outcome = await resolveAssistantOutcome(mutationId);
      if (outcome === "committed") {
        closeActiveModal();
        await loadAssistantList(assistantId);
        await loadAssistantDetail(assistantId);
        return;
      }
      assistantStateStatus.dataset.type = "error";
      assistantStateStatus.textContent =
        "The mutation is still pending; retry once the daemon confirms.";
      return;
    }
    if (result.error.code === "request_rejected") {
      assistantStateStatus.dataset.type = "conflict";
      assistantStateStatus.textContent =
        "Conflict: The policy changed concurrently. Close this dialog, reopen it, and retry.";
      return;
    }
    assistantStateStatus.dataset.type = "error";
    assistantStateStatus.textContent = `The ${action} mutation failed: ${result.error.message || result.error.code}`;
    return;
  }
  if (result.value.status === "committed") {
    closeActiveModal();
    await loadAssistantList(assistantId);
    await loadAssistantDetail(assistantId);
    return;
  }
  assistantStateStatus.dataset.type = "error";
  assistantStateStatus.textContent = `The mutation did not commit: ${result.value.status}`;
}

function openAssistantExpiryModal(): void {
  const policy = selectedAssistantDetail;
  if (policy === undefined) return;
  assistantExpiryStatus.textContent = "";
  assistantExpiryStatus.removeAttribute("data-type");
  asExpiryClear.checked = false;
  asExpiryInput.value = policy.expiresAt
    ? toLocalInputValue(policy.expiresAt)
    : "";
  openModal(assistantExpiryModal, asExpiryInput);
}

function toLocalInputValue(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "";
  const pad = (value: number): string => String(value).padStart(2, "0");
  return (
    `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}` +
    `T${pad(parsed.getHours())}:${pad(parsed.getMinutes())}`
  );
}

async function submitAssistantExpiry(event: Event): Promise<void> {
  event.preventDefault();
  const session = ownerSession;
  const policy = selectedAssistantDetail;
  const assistantId = selectedAssistantId;
  if (
    session === undefined ||
    session.closed ||
    policy === undefined ||
    assistantId === undefined
  ) {
    clearAssistantProfiles("locked");
    return;
  }
  const clear = asExpiryClear.checked;
  let expiresAt: string | null = null;
  if (!clear) {
    const raw = asExpiryInput.value;
    if (!raw) {
      assistantExpiryStatus.textContent =
        "Pick a time or choose to clear the expiry.";
      assistantExpiryStatus.dataset.type = "error";
      return;
    }
    expiresAt = new Date(raw).toISOString();
  }
  purgeAssistantContextPreview();
  const mutationId = generateMutationId();
  setModalBusy(asExpirySubmit, assistantExpiryStatus, true);
  const result = await session.mutateAssistantProfile(assistantId, {
    operation: "set_expiry",
    mutationId,
    expectedPolicyVersion: policy.version,
    expiresAt,
  });
  asExpirySubmit.disabled = false;
  if (!result.ok) {
    if (result.error.code === "authentication_rejected") {
      lockOwnerSession("authentication-rejected");
      return;
    }
    if (result.error.code === "outcome_unknown") {
      const outcome = await resolveAssistantOutcome(mutationId);
      if (outcome === "committed") {
        closeActiveModal();
        await loadAssistantList(assistantId);
        await loadAssistantDetail(assistantId);
        return;
      }
      assistantExpiryStatus.dataset.type = "error";
      assistantExpiryStatus.textContent =
        "The mutation is still pending; retry once the daemon confirms.";
      return;
    }
    if (result.error.code === "request_rejected") {
      assistantExpiryStatus.dataset.type = "conflict";
      assistantExpiryStatus.textContent =
        "Conflict: The policy changed concurrently. Close this dialog and retry.";
      return;
    }
    assistantExpiryStatus.dataset.type = "error";
    assistantExpiryStatus.textContent = `Expiry update failed: ${result.error.message || result.error.code}`;
    return;
  }
  if (result.value.status === "committed") {
    closeActiveModal();
    await loadAssistantList(assistantId);
    await loadAssistantDetail(assistantId);
    return;
  }
  assistantExpiryStatus.dataset.type = "error";
  assistantExpiryStatus.textContent = `Expiry update did not commit: ${result.value.status}`;
}

function openAssistantRotateModal(): void {
  assistantRotateStatus.textContent = "";
  assistantRotateStatus.removeAttribute("data-type");
  openModal(assistantRotateModal, asRotateSubmit);
}

async function submitAssistantRotate(event: Event): Promise<void> {
  event.preventDefault();
  const session = ownerSession;
  const policy = selectedAssistantDetail;
  const assistantId = selectedAssistantId;
  if (
    session === undefined ||
    session.closed ||
    policy === undefined ||
    assistantId === undefined
  ) {
    clearAssistantProfiles("locked");
    return;
  }
  purgeAssistantContextPreview();
  const mutationId = generateMutationId();
  setModalBusy(asRotateSubmit, assistantRotateStatus, true);
  const result = await session.mutateAssistantProfile(assistantId, {
    operation: "rotate_credential",
    mutationId,
    expectedPolicyVersion: policy.version,
  });
  asRotateSubmit.disabled = false;
  if (!result.ok) {
    if (result.error.code === "authentication_rejected") {
      lockOwnerSession("authentication-rejected");
      return;
    }
    if (result.error.code === "outcome_unknown") {
      const outcome = await resolveAssistantOutcome(mutationId);
      if (outcome === "committed") {
        assistantRotateStatus.dataset.type = "ok";
        assistantRotateStatus.textContent =
          "Credential rotated after recovery. The policy version is unchanged; copy the configuration again.";
        await loadAssistantList(assistantId);
        await loadAssistantDetail(assistantId);
        return;
      }
      assistantRotateStatus.dataset.type = "error";
      assistantRotateStatus.textContent =
        "The rotation is still pending; retry once the daemon confirms.";
      return;
    }
    if (result.error.code === "request_rejected") {
      assistantRotateStatus.dataset.type = "conflict";
      assistantRotateStatus.textContent =
        "Conflict: The policy changed concurrently. Close this dialog and retry.";
      return;
    }
    assistantRotateStatus.dataset.type = "error";
    assistantRotateStatus.textContent = `Rotation failed: ${result.error.message || result.error.code}`;
    return;
  }
  if (result.value.status === "committed") {
    assistantRotateStatus.dataset.type = "ok";
    assistantRotateStatus.textContent =
      result.value.credentialRotated === true
        ? "Credential rotated. The policy version is unchanged; copy the configuration again."
        : "Rotation acknowledged.";
    await loadAssistantList(assistantId);
    await loadAssistantDetail(assistantId);
    return;
  }
  assistantRotateStatus.dataset.type = "error";
  assistantRotateStatus.textContent = `Rotation did not commit: ${result.value.status}`;
}

async function openAssistantConfig(): Promise<void> {
  const assistantId = selectedAssistantId;
  const session = ownerSession;
  if (session === undefined || session.closed || assistantId === undefined) {
    clearAssistantProfiles("locked");
    return;
  }
  assistantConfigStatus.textContent = "";
  assistantConfigStatus.removeAttribute("data-type");
  assistantConfigView.replaceChildren();
  const loading = document.createElement("p");
  loading.className = "review-placeholder";
  loading.textContent = "Loading daemon configuration…";
  assistantConfigView.appendChild(loading);
  openModal(assistantConfigModal);

  const result = await session.assistantConfig(assistantId);
  if (ownerSession !== session || session.closed) return;
  if (!result.ok) {
    if (result.error.code === "authentication_rejected") {
      lockOwnerSession("authentication-rejected");
      return;
    }
    assistantConfigView.replaceChildren();
    const p = document.createElement("p");
    p.className = "review-placeholder";
    p.textContent = `Could not load configuration: ${result.error.message || result.error.code}`;
    assistantConfigView.appendChild(p);
    return;
  }
  renderAssistantConfig(result.value);
}

function descriptorBlock(
  heading: string,
  descriptor: {
    command: string;
    args: string[];
    env: Record<string, string>;
  },
  copyText: string,
  statusTarget: HTMLElement,
): HTMLElement {
  const section = document.createElement("section");
  section.className = "assistant-config-block";
  const h = document.createElement("h4");
  h.textContent = heading;
  section.appendChild(h);

  const rows = document.createElement("div");
  rows.className = "assistant-config-rows";
  const command = document.createElement("div");
  command.className = "assistant-config-line";
  command.textContent = `${descriptor.command} ${descriptor.args.join(" ")}`;
  rows.appendChild(command);
  for (const [key, value] of Object.entries(descriptor.env)) {
    const line = document.createElement("div");
    line.className = "assistant-config-line assistant-config-env";
    line.textContent = `${key}=${value}`;
    rows.appendChild(line);
  }
  section.appendChild(rows);

  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = "assistant-copy-btn";
  copy.textContent = `Copy ${heading} JSON`;
  copy.addEventListener("click", () => {
    void navigator.clipboard.writeText(copyText).then(
      () => {
        statusTarget.dataset.type = "ok";
        statusTarget.textContent = `${heading} configuration copied to the clipboard.`;
      },
      () => {
        statusTarget.dataset.type = "error";
        statusTarget.textContent = "The clipboard refused the copy.";
      },
    );
  });
  section.appendChild(copy);
  return section;
}

function renderAssistantConfig(
  config: BrowserOwnerAssistantConfigResult,
): void {
  assistantConfigView.replaceChildren();
  const tokenLine = document.createElement("p");
  tokenLine.className = "assistant-config-tokenfile";
  const tokenLabel = document.createElement("span");
  tokenLabel.textContent = "Credential file path: ";
  tokenLine.appendChild(tokenLabel);
  const tokenPath = document.createElement("code");
  tokenPath.textContent = config.tokenFile;
  tokenLine.appendChild(tokenPath);
  assistantConfigView.appendChild(tokenLine);

  const genericNote = document.createElement("p");
  genericNote.className = "form-hint";
  genericNote.textContent =
    "The token file path is the only credential surface here; the raw token is never returned or displayed.";
  assistantConfigView.appendChild(genericNote);

  assistantConfigView.appendChild(
    descriptorBlock(
      "Generic",
      config.generic,
      JSON.stringify(config.generic, null, 2),
      assistantConfigStatus,
    ),
  );
  assistantConfigView.appendChild(
    descriptorBlock(
      "Qwen",
      config.qwen.mcpServers.memori,
      JSON.stringify(config.qwen, null, 2),
      assistantConfigStatus,
    ),
  );
}

async function runAssistantConnectionTest(): Promise<void> {
  const assistantId = selectedAssistantId;
  const session = ownerSession;
  if (session === undefined || session.closed || assistantId === undefined) {
    clearAssistantProfiles("locked");
    return;
  }
  assistantTestStatus.textContent = "";
  assistantTestStatus.removeAttribute("data-type");
  assistantTestView.replaceChildren();
  const loading = document.createElement("p");
  loading.className = "review-placeholder";
  loading.textContent = "Running connection test…";
  assistantTestView.appendChild(loading);
  assistantTestRun.disabled = true;

  const result = await session.testAssistantConnection(assistantId);
  assistantTestRun.disabled = false;
  if (ownerSession !== session || session.closed) return;
  if (!result.ok) {
    if (result.error.code === "authentication_rejected") {
      lockOwnerSession("authentication-rejected");
      return;
    }
    assistantTestView.replaceChildren();
    const p = document.createElement("p");
    p.className = "review-placeholder";
    p.textContent = `Connection test could not run: ${result.error.message || result.error.code}`;
    assistantTestView.appendChild(p);
    return;
  }
  renderAssistantConnectionTest(result.value);
}

const CONNECTION_CHECK_LABELS: Array<
  [keyof BrowserOwnerAssistantConnectionTestResult["checks"], string]
> = [
  ["daemonReachable", "Daemon reachable"],
  ["profilePresent", "Profile present"],
  ["profileEnabled", "Profile enabled"],
  ["profileUnexpired", "Profile unexpired"],
  ["credentialReadable", "Credential readable"],
  ["credentialAccepted", "Credential accepted"],
  ["identityMatched", "Identity matched"],
  ["mcpStarted", "MCP child started"],
  ["initializeOk", "Initialize handshake"],
  ["toolSurfaceOk", "Tool surface"],
  ["cleanShutdown", "Clean shutdown"],
];

function renderAssistantConnectionTest(
  result: BrowserOwnerAssistantConnectionTestResult,
): void {
  assistantTestView.replaceChildren();
  const headline = document.createElement("p");
  headline.className = "assistant-test-headline";
  headline.dataset.classification = result.classification;
  headline.textContent =
    ASSISTANT_CONNECTION_LABELS[result.classification] ?? result.classification;
  assistantTestView.appendChild(headline);

  const grid = document.createElement("div");
  grid.className = "assistant-test-checks";
  for (const [key, label] of CONNECTION_CHECK_LABELS) {
    const item = document.createElement("span");
    item.className = result.checks[key]
      ? "assistant-test-check pass"
      : "assistant-test-check fail";
    item.textContent = `${result.checks[key] ? "yes" : "no"} — ${label}`;
    grid.appendChild(item);
  }
  assistantTestView.appendChild(grid);

  const meta = document.createElement("p");
  meta.className = "assistant-test-meta";
  meta.textContent =
    `classification: ${result.classification} · duration: ${result.durationMs} ms` +
    (result.observedToolCount === undefined
      ? ""
      : ` · tools observed: ${result.observedToolCount}`);
  assistantTestView.appendChild(meta);
}

async function submitAssistantSimulation(event: Event): Promise<void> {
  event.preventDefault();
  const assistantId = selectedAssistantId;
  const session = ownerSession;
  if (session === undefined || session.closed || assistantId === undefined) {
    clearAssistantProfiles("locked");
    return;
  }
  const budgetRaw = asSimBudget.value.trim();
  const budget = budgetRaw.length > 0 ? Number(budgetRaw) : undefined;
  if (budget !== undefined && !positiveSafeInteger(budget)) {
    assistantSimulateStatus.textContent =
      "The token budget override must be a positive whole number.";
    assistantSimulateStatus.dataset.type = "error";
    return;
  }
  const mutationlessRequest = {
    query: asSimQuery.value.trim() || undefined,
    purpose: asSimPurpose.value.trim() || undefined,
    projectId: asSimProject.value.trim() || undefined,
    tokenBudget: budget,
    includeActiveHandoff: asSimHandoff.checked || undefined,
  };
  asSimSubmit.disabled = true;
  assistantSimulateStatus.textContent = "Running simulation…";
  assistantSimulateStatus.removeAttribute("data-type");
  const result = await session.simulateAssistantKnowledge(
    assistantId,
    mutationlessRequest,
  );
  asSimSubmit.disabled = false;
  if (ownerSession !== session || session.closed) return;
  if (!result.ok) {
    if (result.error.code === "authentication_rejected") {
      lockOwnerSession("authentication-rejected");
      return;
    }
    assistantSimulateStatus.dataset.type = "error";
    assistantSimulateStatus.textContent = `Simulation failed: ${result.error.message || result.error.code}`;
    return;
  }
  renderAssistantSimulation(result.value);
  assistantSimulateStatus.dataset.type = "ok";
  assistantSimulateStatus.textContent = "Simulation complete.";
}

function renderAssistantSimulation(
  result: BrowserOwnerAssistantSimulationResult,
): void {
  assistantSimulateView.replaceChildren();
  const summary = document.createElement("div");
  summary.className = "assistant-sim-summary";
  const rows: Array<[string, string]> = [
    ["Selected", `${result.selectedCount} of max ${result.maxItems}`],
    [
      "Estimated tokens",
      `${result.estimatedTokens} of ${result.effectiveTokenBudget}`,
    ],
    ["Truncated", result.truncated ? "yes" : "no"],
    [
      "Omitted reasons",
      Object.entries(result.omittedReasonCounts)
        .map(([reason, count]) => `${reason}=${count}`)
        .join(", ") || "none",
    ],
    ["Effective query", result.effectiveQuery ?? "(none)"],
    ["Effective purpose", result.effectivePurpose ?? "(none)"],
    ["Effective project", result.effectiveProjectId ?? "(none)"],
    ["Payload hash", result.payloadHash],
  ];
  for (const [label, value] of rows) {
    const line = document.createElement("div");
    line.className = "assistant-sim-line";
    const strong = document.createElement("span");
    strong.className = "assistant-policy-label";
    strong.textContent = label;
    line.appendChild(strong);
    const valueNode = document.createElement("span");
    valueNode.textContent = value;
    line.appendChild(valueNode);
    summary.appendChild(line);
  }
  assistantSimulateView.appendChild(summary);

  const list = document.createElement("ul");
  list.className = "assistant-sim-list";
  list.setAttribute("aria-label", "Content-free simulation selections");
  for (const item of result.selected) {
    const li = document.createElement("li");
    li.className = "assistant-sim-item";
    li.textContent = `${item.title} · ${item.type} · ${item.sensitivity} · v${item.version}`;
    list.appendChild(li);
  }
  if (result.selected.length === 0) {
    const li = document.createElement("li");
    li.className = "assistant-sim-item";
    li.textContent = "No memories selected by the effective policy.";
    list.appendChild(li);
  }
  assistantSimulateView.appendChild(list);
}

function purgeAssistantContextPreview(resetForm = true): void {
  assistantContextEpoch += 1;
  activeAssistantContextRequest?.abort();
  activeAssistantContextRequest = undefined;
  assistantContextMarkdown = undefined;
  assistantContextAssistantId = undefined;
  assistantContextSession = undefined;
  assistantContextPreviewCopy.disabled = true;
  asContextSubmit.disabled = false;
  if (resetForm) {
    assistantContextPreviewForm.reset();
    assistantContextPreviewProfile.textContent = "";
  }
  assistantContextPreviewStatus.textContent = "";
  assistantContextPreviewStatus.removeAttribute("data-type");
  assistantContextPreviewView.replaceChildren();
}

function invalidateAssistantContextPreview(): void {
  purgeAssistantContextPreview(false);
  assistantContextPreviewStatus.textContent =
    "Preview inputs changed. Compose a new exact passport.";
  assistantContextPreviewStatus.removeAttribute("data-type");
  const p = document.createElement("p");
  p.className = "review-placeholder";
  p.textContent =
    "The previous preview was cleared because its inputs changed.";
  assistantContextPreviewView.appendChild(p);
}

function isCurrentAssistantContextPreview(
  epoch: number,
  session: BrowserOwnerSession,
  assistantId: string,
  markdown: string,
): boolean {
  return (
    assistantContextEpoch === epoch &&
    assistantContextSession === session &&
    ownerSession === session &&
    !session.closed &&
    assistantContextAssistantId === assistantId &&
    selectedAssistantId === assistantId &&
    assistantContextMarkdown === markdown
  );
}

function selectedAssistantCannotCompose(): boolean {
  const summary = loadedAssistantProfiles.find(
    (profile) => profile.assistantId === selectedAssistantId,
  );
  return selectedAssistantDetail?.enabled !== true || summary?.expired === true;
}

function appendContextRow(
  parent: HTMLElement,
  label: string,
  value: string,
): void {
  const line = document.createElement("div");
  line.className = "assistant-sim-line";
  const name = document.createElement("span");
  name.className = "assistant-policy-label";
  name.textContent = label;
  const content = document.createElement("span");
  content.textContent = value;
  line.append(name, content);
  parent.appendChild(line);
}

interface ContextPassportItemExplanation {
  section: string;
  rationale: string;
  score: number;
  sensitivity: string;
  verification: string;
  stale: boolean;
  conflict: boolean;
}

function contextPassportRecord(
  value: unknown,
): Record<string, unknown> | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return;
  return value as Record<string, unknown>;
}

function contextPassportExplanations(
  structure: unknown,
): Map<string, ContextPassportItemExplanation> {
  const root = contextPassportRecord(structure);
  const items = root === undefined ? undefined : root.items;
  if (!Array.isArray(items)) return new Map();
  const explanations = new Map<string, ContextPassportItemExplanation>();
  for (const item of items) {
    const entry = contextPassportRecord(item);
    const explanation =
      entry === undefined
        ? undefined
        : contextPassportRecord(entry.explanation);
    if (
      entry === undefined ||
      explanation === undefined ||
      typeof entry.ref !== "string" ||
      typeof entry.section !== "string" ||
      typeof explanation.section !== "string" ||
      explanation.section !== entry.section ||
      typeof explanation.rationale !== "string" ||
      typeof explanation.score !== "number" ||
      !Number.isFinite(explanation.score) ||
      typeof explanation.sensitivity !== "string" ||
      typeof explanation.verification !== "string" ||
      typeof explanation.stale !== "boolean" ||
      typeof explanation.conflict !== "boolean"
    )
      continue;
    explanations.set(entry.ref, {
      section: explanation.section,
      rationale: explanation.rationale,
      score: explanation.score,
      sensitivity: explanation.sensitivity,
      verification: explanation.verification,
      stale: explanation.stale,
      conflict: explanation.conflict,
    });
  }
  return explanations;
}

function renderAssistantContextPreview(
  result: BrowserOwnerAssistantContextPreviewResult,
): void {
  assistantContextPreviewView.replaceChildren();
  const summary = document.createElement("div");
  summary.className = "assistant-sim-summary";
  appendContextRow(
    summary,
    "Policy",
    `${result.policyId} · v${result.policyVersion}`,
  );
  appendContextRow(
    summary,
    "Effective query",
    result.effectiveQuery ?? "(none)",
  );
  appendContextRow(
    summary,
    "Effective purpose",
    result.effectivePurpose ?? "(none)",
  );
  appendContextRow(
    summary,
    "Effective project",
    result.effectiveProjectId ?? "(none)",
  );
  appendContextRow(
    summary,
    "Requested budget",
    String(result.requestedTokenBudget ?? "policy default"),
  );
  appendContextRow(summary, "Policy budget", String(result.policyTokenBudget));
  appendContextRow(
    summary,
    "Effective budget",
    String(result.effectiveTokenBudget),
  );
  appendContextRow(
    summary,
    "Estimated tokens",
    String(result.passport.estimatedTokens),
  );
  appendContextRow(summary, "Max items", String(result.maxItems));
  appendContextRow(summary, "UTF-8 bytes", String(result.utf8Bytes));
  appendContextRow(summary, "Truncated", result.truncated ? "yes" : "no");
  appendContextRow(
    summary,
    "Budget exceeded",
    result.passport.budgetExceeded ? "yes" : "no",
  );
  appendContextRow(summary, "Payload hash", result.passport.payloadHash);
  appendContextRow(summary, "Active handoff", result.activeHandoffId ?? "none");
  assistantContextPreviewView.appendChild(summary);

  const markdownHeading = document.createElement("h5");
  markdownHeading.textContent = "Canonical Markdown";
  const markdown = document.createElement("pre");
  markdown.className = "assistant-context-markdown";
  markdown.tabIndex = 0;
  markdown.setAttribute("aria-label", "Exact Context Passport Markdown");
  markdown.textContent = result.passport.markdown;
  assistantContextPreviewView.append(markdownHeading, markdown);

  const itemsHeading = document.createElement("h5");
  itemsHeading.textContent = `Included items (${result.passport.items.length})`;
  const items = document.createElement("ul");
  items.className = "assistant-sim-list";
  const explanations = contextPassportExplanations(result.passport.structure);
  for (const item of result.passport.items) {
    const row = document.createElement("li");
    row.className = "assistant-sim-item";
    const placement = document.createElement("p");
    placement.className = "assistant-context-inclusion-placement";
    placement.textContent = `Included as ${item.ref} in the ${item.section} section: ${item.text}`;
    row.appendChild(placement);
    const explanation = explanations.get(item.ref);
    if (explanation !== undefined && explanation.section === item.section) {
      const rationale = document.createElement("p");
      rationale.className = "assistant-context-inclusion-rationale";
      rationale.textContent = `Rationale: ${explanation.rationale}`;
      const metadata = document.createElement("p");
      metadata.className = "assistant-context-inclusion-meta";
      metadata.textContent =
        `score: ${explanation.score} · sensitivity: ${explanation.sensitivity} · ` +
        `verification: ${explanation.verification} · stale: ${explanation.stale ? "yes" : "no"} · ` +
        `conflict: ${explanation.conflict ? "yes" : "no"}`;
      row.append(rationale, metadata);
    } else {
      const unavailable = document.createElement("p");
      unavailable.className = "assistant-context-inclusion-meta";
      unavailable.textContent =
        "Inclusion explanation was not available in the structured preview.";
      row.appendChild(unavailable);
    }
    items.appendChild(row);
  }
  if (result.passport.items.length === 0) {
    const row = document.createElement("li");
    row.className = "assistant-sim-item";
    row.textContent = "No items were included by the effective policy.";
    items.appendChild(row);
  }
  assistantContextPreviewView.append(itemsHeading, items);

  const omissions = document.createElement("p");
  omissions.className = "assistant-context-omissions";
  const reasons = Object.entries(result.omittedReasonCounts)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([reason, count]) => `${reason}=${count}`)
    .join(", ");
  omissions.textContent = `Omissions: ${reasons || "none"}. Omitted memory IDs: ${result.passport.omittedMemoryIds.join(", ") || "none"}.`;
  assistantContextPreviewView.appendChild(omissions);

  const structureHeading = document.createElement("h5");
  structureHeading.textContent = "Structured passport JSON";
  const structure = document.createElement("pre");
  structure.className = "assistant-context-markdown";
  structure.tabIndex = 0;
  structure.setAttribute(
    "aria-label",
    "Exact Context Passport structured JSON",
  );
  structure.textContent = JSON.stringify(result.passport.structure, null, 2);
  assistantContextPreviewView.append(structureHeading, structure);
}

async function submitAssistantContextPreview(event: Event): Promise<void> {
  event.preventDefault();
  const assistantId = selectedAssistantId;
  const session = ownerSession;
  if (session === undefined || session.closed || assistantId === undefined) {
    clearAssistantProfiles("locked");
    return;
  }
  if (selectedAssistantCannotCompose()) {
    assistantContextPreviewStatus.dataset.type = "error";
    assistantContextPreviewStatus.textContent =
      "This profile is disabled or expired, so no Context Passport can be composed.";
    return;
  }
  const budgetRaw = asContextBudget.value.trim();
  const budget = budgetRaw.length > 0 ? Number(budgetRaw) : undefined;
  if (budget !== undefined && !positiveSafeInteger(budget)) {
    assistantContextPreviewStatus.dataset.type = "error";
    assistantContextPreviewStatus.textContent =
      "The requested token budget must be a positive whole number.";
    return;
  }
  const epoch = assistantContextEpoch + 1;
  assistantContextEpoch = epoch;
  activeAssistantContextRequest?.abort();
  const request = new AbortController();
  activeAssistantContextRequest = request;
  assistantContextMarkdown = undefined;
  assistantContextPreviewCopy.disabled = true;
  asContextSubmit.disabled = true;
  assistantContextPreviewStatus.removeAttribute("data-type");
  assistantContextPreviewStatus.textContent =
    "Composing exact server-assembled passport…";
  const result = await session.contextPreviewAssistant(
    assistantId,
    {
      query: asContextQuery.value.trim() || undefined,
      purpose: asContextPurpose.value.trim() || undefined,
      projectId: asContextProject.value.trim() || undefined,
      tokenBudget: budget,
      includeActiveHandoff: asContextHandoff.checked || undefined,
    },
    { signal: request.signal },
  );
  if (
    activeAssistantContextRequest !== request ||
    assistantContextEpoch !== epoch ||
    ownerSession !== session ||
    session.closed ||
    selectedAssistantId !== assistantId
  )
    return;
  activeAssistantContextRequest = undefined;
  asContextSubmit.disabled = false;
  if (!result.ok) {
    if (result.error.code === "authentication_rejected") {
      lockOwnerSession("authentication-rejected");
      return;
    }
    assistantContextPreviewStatus.dataset.type = "error";
    assistantContextPreviewStatus.textContent = `Passport preview failed: ${result.error.message || result.error.code}`;
    return;
  }
  assistantContextMarkdown = result.value.passport.markdown;
  assistantContextAssistantId = assistantId;
  assistantContextSession = session;
  renderAssistantContextPreview(result.value);
  assistantContextPreviewCopy.disabled = false;
  assistantContextPreviewStatus.dataset.type = "ok";
  assistantContextPreviewStatus.textContent =
    "Exact Context Passport composed. It has not been delivered to an assistant.";
}

async function copyAssistantContextPreview(): Promise<void> {
  const markdown = assistantContextMarkdown;
  const epoch = assistantContextEpoch;
  const session = assistantContextSession;
  const assistantId = assistantContextAssistantId;
  if (
    markdown === undefined ||
    session === undefined ||
    assistantId === undefined ||
    !isCurrentAssistantContextPreview(epoch, session, assistantId, markdown)
  ) {
    assistantContextPreviewCopy.disabled = true;
    assistantContextPreviewStatus.dataset.type = "error";
    assistantContextPreviewStatus.textContent =
      "No current passport is available to copy.";
    return;
  }
  try {
    await navigator.clipboard.writeText(markdown);
    if (
      !isCurrentAssistantContextPreview(epoch, session, assistantId, markdown)
    )
      return;
    assistantContextPreviewStatus.dataset.type = "ok";
    assistantContextPreviewStatus.textContent =
      "Exact canonical Markdown copied.";
  } catch {
    if (
      !isCurrentAssistantContextPreview(epoch, session, assistantId, markdown)
    )
      return;
    assistantContextPreviewStatus.dataset.type = "error";
    assistantContextPreviewStatus.textContent =
      "Clipboard copy failed. The exact Markdown remains visible for manual copy.";
  }
}

function wireAssistantControls(): void {
  wireModal(
    assistantCreateModal,
    assistantCreateClose,
    assistantCreateBackdrop,
  );
  wireModal(
    assistantPolicyModal,
    assistantPolicyClose,
    assistantPolicyBackdrop,
  );
  wireModal(
    assistantConfigModal,
    assistantConfigClose,
    assistantConfigBackdrop,
  );
  wireModal(assistantTestModal, assistantTestClose, assistantTestBackdrop);
  wireModal(
    assistantSimulateModal,
    assistantSimulateClose,
    assistantSimulateBackdrop,
  );
  wireModal(
    assistantContextPreviewModal,
    assistantContextPreviewClose,
    assistantContextPreviewBackdrop,
  );
  wireModal(assistantStateModal, assistantStateClose, assistantStateBackdrop);
  wireModal(
    assistantExpiryModal,
    assistantExpiryClose,
    assistantExpiryBackdrop,
  );
  wireModal(
    assistantRotateModal,
    assistantRotateClose,
    assistantRotateBackdrop,
  );
  assistantCreateBtn.addEventListener("click", () => {
    assistantCreateStatus.textContent = "";
    assistantCreateStatus.removeAttribute("data-type");
    openModal(assistantCreateModal, asCreateId);
  });
  asCreateCancel.addEventListener("click", closeActiveModal);
  assistantCreateForm.addEventListener("submit", (event) => {
    void submitAssistantCreate(event);
  });
  assistantListRetry.addEventListener("click", () => {
    void loadAssistantList();
  });
  assistantRefreshBtn.addEventListener("click", () => {
    void loadAssistantList();
  });
  assistantPolicyBtn.addEventListener("click", openAssistantPolicyEditor);
  assistantPolicyForm.addEventListener("submit", (event) => {
    void submitAssistantPolicy(event);
  });
  asPolicyCancel.addEventListener("click", closeActiveModal);
  assistantConfigBtn.addEventListener("click", () => {
    void openAssistantConfig();
  });
  assistantConfigDone.addEventListener("click", closeActiveModal);
  assistantTestBtn.addEventListener("click", () => {
    openModal(assistantTestModal);
    void runAssistantConnectionTest();
  });
  assistantTestRun.addEventListener("click", () => {
    void runAssistantConnectionTest();
  });
  assistantTestDone.addEventListener("click", closeActiveModal);
  assistantSimulateBtn.addEventListener("click", () => {
    assistantSimulateStatus.textContent = "";
    assistantSimulateStatus.removeAttribute("data-type");
    openModal(assistantSimulateModal, asSimQuery);
  });
  assistantSimulateForm.addEventListener("submit", (event) => {
    void submitAssistantSimulation(event);
  });
  asSimCancel.addEventListener("click", closeActiveModal);
  assistantContextPreviewBtn.addEventListener("click", () => {
    const policy = selectedAssistantDetail;
    if (policy === undefined) return;
    assistantContextPreviewProfile.textContent = `Selected profile: ${policy.displayName} (${policy.assistantId})`;
    assistantContextPreviewStatus.textContent = "";
    assistantContextPreviewStatus.removeAttribute("data-type");
    if (selectedAssistantCannotCompose()) {
      assistantContextPreviewStatus.dataset.type = "error";
      assistantContextPreviewStatus.textContent =
        "This profile is disabled or expired. Context Passport composition is unavailable until its profile state is restored.";
    }
    openModal(assistantContextPreviewModal, asContextQuery);
  });
  assistantContextPreviewForm.addEventListener("submit", (event) => {
    void submitAssistantContextPreview(event);
  });
  for (const input of [
    asContextQuery,
    asContextPurpose,
    asContextProject,
    asContextBudget,
    asContextHandoff,
  ]) {
    input.addEventListener("input", invalidateAssistantContextPreview);
    input.addEventListener("change", invalidateAssistantContextPreview);
  }
  assistantContextPreviewCopy.addEventListener("click", () => {
    void copyAssistantContextPreview();
  });
  asContextCancel.addEventListener("click", closeActiveModal);
  assistantEnableDisableBtn.addEventListener("click", () => {
    const policy = selectedAssistantDetail;
    if (policy === undefined) return;
    openAssistantStateModal(policy.enabled ? "disable" : "enable");
  });
  asStateCancel.addEventListener("click", closeActiveModal);
  assistantStateForm.addEventListener("submit", (event) => {
    void submitAssistantState(event);
  });
  assistantExpiryBtn.addEventListener("click", openAssistantExpiryModal);
  assistantExpiryForm.addEventListener("submit", (event) => {
    void submitAssistantExpiry(event);
  });
  asExpiryCancel.addEventListener("click", closeActiveModal);
  assistantRotateBtn.addEventListener("click", openAssistantRotateModal);
  assistantRotateForm.addEventListener("submit", (event) => {
    void submitAssistantRotate(event);
  });
  asRotateCancel.addEventListener("click", closeActiveModal);
  assistantDetailBack.addEventListener("click", () => {
    discardAssistantDetail();
  });
  assistantDetailRetry.addEventListener("click", () => {
    if (selectedAssistantId !== undefined) {
      void loadAssistantDetail(selectedAssistantId);
    }
  });
}

function discardAssistantDetail(): void {
  purgeAssistantContextPreview();
  const row = selectedAssistantButton;
  if (row !== undefined) {
    row.removeAttribute("aria-current");
  }
  selectedAssistantId = undefined;
  selectedAssistantDetail = undefined;
  selectedAssistantButton = undefined;
  renderAssistantDetailState("idle");
  if (row !== undefined) {
    row.focus({ preventScroll: true });
  } else {
    assistantDetailTitle.focus({ preventScroll: true });
  }
}

wireAssistantControls();

type ActivityRow = BrowserOwnerOperationalActivityList["activities"][number];
type ActivityPage = {
  filters: BrowserOwnerActivityFilters;
  result: BrowserOwnerOperationalActivityList;
};
type ActivitySelection = {
  kind: ActivityRow["kind"];
  id: string;
  pageChainId: symbol;
  page: ActivityPage;
  row: ActivityRow;
  button: HTMLButtonElement;
};

const ACTIVITY_PAGE_LIMIT = 25;
const activitySection = required<HTMLElement>("#activity-section");
const activityStatus = required<HTMLElement>("#activity-status");
const activityFilters = required<HTMLFormElement>("#activity-filters");
const activityKind = required<HTMLSelectElement>("#activity-kind");
const activityAssistant = required<HTMLInputElement>("#activity-assistant");
const activityOperation = required<HTMLSelectElement>("#activity-operation");
const activityProject = required<HTMLInputElement>("#activity-project");
const activityPolicyVersion = required<HTMLInputElement>(
  "#activity-policy-version",
);
const activityFrom = required<HTMLInputElement>("#activity-from");
const activityTo = required<HTMLInputElement>("#activity-to");
const activityMutationOperation = required<HTMLSelectElement>(
  "#activity-mutation-operation",
);
const activityEventType = required<HTMLInputElement>("#activity-event-type");
const activityFilterNote = required<HTMLElement>("#activity-filter-note");
const activityRefresh = required<HTMLButtonElement>("#activity-refresh");
const activityClear = required<HTMLButtonElement>("#activity-clear");
const activityListRegion = required<HTMLElement>("#activity-list-region");
const activityList = required<HTMLUListElement>("#activity-list");
const activityListMeta = required<HTMLElement>("#activity-list-meta");
const activityPageBack = required<HTMLButtonElement>("#activity-page-back");
const activityPageNext = required<HTMLButtonElement>("#activity-page-next");
const activityDetail = required<HTMLElement>("#activity-detail");
const activityDetailTitle = required<HTMLElement>("#activity-detail-title");
const activityDetailMeta = required<HTMLElement>("#activity-detail-meta");
const activityDetailContent = required<HTMLElement>("#activity-detail-content");
const activityDetailBack = required<HTMLButtonElement>("#activity-detail-back");
const activityCoverage = required<HTMLElement>("#activity-coverage");

let activityEpoch = 0;
let activityListEpoch = 0;
let activityChainId: symbol | undefined;
let activityContinuationRefreshRequired = false;
let activityPages: ActivityPage[] = [];
let activityPageIndex = 0;
let activitySelection: ActivitySelection | undefined;
let activeActivityListRequest: AbortController | undefined;
let activeActivityDetailRequest: AbortController | undefined;
let activityLoaded = false;
let activityVaultAvailable = false;

function activityFailureCopy(code?: string): string {
  if (code === "authentication_rejected")
    return "Owner authentication was rejected. The session has been locked.";
  if (code === "timeout")
    return "The bounded Activity read timed out. Refresh explicitly to try again.";
  if (code === "unreachable_or_origin_not_configured")
    return "Activity could not reach the local daemon or configured origin.";
  if (code === "response_too_large")
    return "The Activity response exceeded its safe size limit and was refused.";
  if (code === "malformed_response")
    return "The Activity response could not be verified and was refused.";
  if (code === "request_rejected" || code === "http_error")
    return "The daemon rejected this Activity read.";
  if (code === "invalid_options")
    return "Check the Activity filters and refresh again.";
  return "Activity is unavailable until the owner session is ready.";
}

function setActivityStatus(state: string, title: string, detail: string): void {
  activitySection.dataset.activityState = state;
  activityStatus.dataset.reviewState = state;
  const heading = activityStatus.querySelector("h3");
  const paragraph = activityStatus.querySelector("p");
  if (heading) heading.textContent = title;
  if (paragraph) paragraph.textContent = detail;
  activityStatus.setAttribute("aria-busy", String(state === "loading"));
  activityNav.classList.toggle(
    "nav-locked",
    state === "locked" || state === "vault-unavailable",
  );
  activityNav.textContent =
    state === "ready" || state === "empty"
      ? "Activity"
      : state === "loading"
        ? "Activity · loading"
        : state === "locked"
          ? "Activity"
          : "Activity · refresh";
  if (state === "locked")
    activityNav.setAttribute("aria-label", "Activity, owner session required");
  else activityNav.removeAttribute("aria-label");
}

function clearActivityDetail(restoreFocus = false): void {
  const previous = activitySelection?.button;
  activityEpoch += 1;
  activeActivityDetailRequest?.abort();
  activeActivityDetailRequest = undefined;
  activitySelection?.button.removeAttribute("aria-current");
  activitySelection = undefined;
  activityDetail.dataset.detailState = "idle";
  activityDetail.setAttribute("aria-busy", "false");
  activityDetailTitle.textContent = "Activity detail";
  activityDetailMeta.textContent = "No activity selected";
  activityDetailContent.replaceChildren(
    textElement(
      "p",
      "review-placeholder",
      "Select a retained row to inspect its current detail.",
    ),
  );
  activityDetailBack.hidden = true;
  if (restoreFocus && previous?.isConnected)
    previous.focus({ preventScroll: true });
}

function setActivityListBusy(busy: boolean): void {
  activityListRegion.setAttribute("aria-busy", String(busy));
}

function updateActivityPageControls(nextDisabled = false): void {
  const page = activityPages[activityPageIndex];
  const busy = activeActivityListRequest !== undefined;
  activityPageBack.disabled = busy || activityPageIndex === 0;
  activityPageNext.disabled =
    busy ||
    nextDisabled ||
    activityContinuationRefreshRequired ||
    !page?.result.nextCursor;
  for (const row of activityList.querySelectorAll<HTMLButtonElement>("button"))
    row.disabled = busy;
}

/**
 * Make every existing Activity result non-authoritative without changing the
 * current filter inputs. This is deliberately separate from clearActivity(),
 * which is a lifecycle purge and resets the form.
 */
function invalidateActivityResults(): void {
  activityEpoch += 1;
  activityListEpoch += 1;
  activeActivityListRequest?.abort();
  activeActivityDetailRequest?.abort();
  activeActivityListRequest = undefined;
  activeActivityDetailRequest = undefined;
  activityChainId = undefined;
  activityContinuationRefreshRequired = false;
  activityPages = [];
  activityPageIndex = 0;
  activityLoaded = false;
  setActivityListBusy(false);
  activityList.replaceChildren();
  activityListMeta.textContent = "No activity loaded for these filters.";
  activityCoverage.textContent = "No retained-source coverage loaded.";
  clearActivityDetail();
  updateActivityPageControls();
}

function resetActivityFilters(): void {
  activityFilters.reset();
  updateActivityFilterAvailability();
}

function clearActivity(state = "locked"): void {
  activityVaultAvailable = false;
  invalidateActivityResults();
  resetActivityFilters();
  activityListMeta.textContent = "No owner data loaded";
  for (const control of activityFilters.querySelectorAll<
    HTMLInputElement | HTMLSelectElement | HTMLButtonElement
  >("input, select, button"))
    control.disabled = state === "locked" || state === "vault-unavailable";
  setActivityStatus(
    state,
    state === "vault-unavailable"
      ? "Vault unavailable"
      : "Owner session required",
    state === "vault-unavailable"
      ? "Activity was not requested because the owner status reports the vault unavailable."
      : "Unlock the private owner session, then open Activity to load retained sources.",
  );
  updateActivityPageControls();
}

function updateActivityFilterAvailability(): void {
  activityMutationOperation.disabled =
    ownerSession === undefined ||
    ownerSession.closed ||
    !activityVaultAvailable;
  activityFilterNote.textContent =
    "Dates are interpreted in your local timezone and sent as UTC.";
}

function localDateToUtc(value: string): string | undefined {
  if (!value) return undefined;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) return undefined;
  const date = new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
  );
  if (
    date.getFullYear() !== Number(match[1]) ||
    date.getMonth() !== Number(match[2]) - 1 ||
    date.getDate() !== Number(match[3]) ||
    date.getHours() !== Number(match[4]) ||
    date.getMinutes() !== Number(match[5])
  )
    return undefined;
  return date.toISOString();
}

function activityRequestFilters(): BrowserOwnerActivityFilters | undefined {
  const from = localDateToUtc(activityFrom.value);
  const to = localDateToUtc(activityTo.value);
  if (
    (activityFrom.value && !from) ||
    (activityTo.value && !to) ||
    (from && to && from > to)
  ) {
    const detail = "Enter valid local dates with From no later than To.";
    activityFilterNote.textContent = detail;
    setActivityStatus(
      "validation-error",
      "Activity filters need attention",
      detail,
    );
    return undefined;
  }
  const policy = activityPolicyVersion.value
    ? Number(activityPolicyVersion.value)
    : undefined;
  if (policy !== undefined && (!Number.isSafeInteger(policy) || policy < 1)) {
    const detail = "Policy version must be a positive whole number.";
    activityFilterNote.textContent = detail;
    setActivityStatus(
      "validation-error",
      "Activity filters need attention",
      detail,
    );
    return undefined;
  }
  const kind = activityKind.value || undefined;
  const mutationOperation = activityMutationOperation.value || undefined;
  const filters: BrowserOwnerActivityFilters = {
    includeOperational: true,
    limit: ACTIVITY_PAGE_LIMIT,
  };
  if (kind) filters.kind = kind as BrowserOwnerActivityFilters["kind"];
  if (activityAssistant.value.trim())
    filters.assistantId = activityAssistant.value.trim();
  if (activityOperation.value)
    filters.operation =
      activityOperation.value as BrowserOwnerActivityFilters["operation"];
  if (activityProject.value.trim())
    filters.projectId = activityProject.value.trim();
  if (policy !== undefined) filters.policyVersion = policy;
  if (from) filters.from = from;
  if (to) filters.to = to;
  if (mutationOperation)
    filters.mutationOperation =
      mutationOperation as BrowserOwnerActivityFilters["mutationOperation"];
  if (activityEventType.value.trim())
    filters.eventType = activityEventType.value.trim();
  return filters;
}

function sameActivityQuery(
  a: BrowserOwnerActivityFilters,
  b: BrowserOwnerActivityFilters,
): boolean {
  const withoutCursor = (value: BrowserOwnerActivityFilters) => {
    const { cursor: _cursor, ...query } = value;
    return query;
  };
  return exactDtoEqual(withoutCursor(a), withoutCursor(b));
}

function renderActivityCoverage(page: ActivityPage): void {
  const coverage = page.result.coverage;
  const restore =
    coverage.isolatedRestore.scope === "unavailable"
      ? "Restore: unavailable."
      : `Restore: current prepared registry ${coverage.isolatedRestore.registry}, up to ${String(coverage.isolatedRestore.planLimit)} current plans.`;
  activityCoverage.textContent = `Retained Activity history is limited, not complete. Receipts: ${String(coverage.receipts.capturedCount)} captured in a bounded log (up to ${String(coverage.receipts.entryLimit)} entries, ${String(coverage.receipts.byteLimit)} bytes). Audit events: ${String(coverage.auditEvents.capturedCount)} captured in a bounded log (up to ${String(coverage.auditEvents.entryLimit)} entries, ${String(coverage.auditEvents.byteLimit)} bytes). Exports: ${String(coverage.portableExport.limit)} recent recorded attempts. Imports: ${String(coverage.portableImport.recentLimit)} recent checkpoints plus ${String(coverage.portableImport.pendingLimit)} pending journal. Backups: current artifacts; storage ${coverage.backupArtifact.directory}; up to ${String(coverage.backupArtifact.artifactLimit)} artifacts and ${String(coverage.backupArtifact.aggregateByteLimit)} bytes total. ${restore} Memory mutations: ${String(coverage.ownerMemoryMutation.limit)} recent durable outcomes. Assistant mutations: ${String(coverage.ownerAssistantMutation.limit)} recent durable outcomes.`;
}

function activityTime(row: ActivityRow): string {
  if ("timestamp" in row) return `Recorded ${row.timestamp}`;
  if ("observedAt" in row) return `Observed ${row.observedAt}`;
  if ("appliedAt" in row) return `Applied ${row.appliedAt}`;
  if (row.kind === "portable_export")
    return `Recorded attempt ${row.preparedAt}`;
  if (row.kind === "portable_import")
    return "preparedAt" in row
      ? `Prepared ${row.preparedAt}`
      : "Time unavailable";
  return "Time unavailable";
}

function activityLabel(row: ActivityRow): string {
  if (row.kind === "receipt")
    return row.operation === "preview"
      ? "Assistant preview"
      : row.operation === "deliver"
        ? "Assistant delivery"
        : readableToken(row.operation);
  if (row.kind === "audit_event") return readableToken(row.eventType);
  if (row.kind === "operational_event")
    return `${readableToken(row.operationKind)} · ${readableToken(row.state)}`;
  if ("operation" in row)
    return `${readableToken(row.operation)} · ${readableToken(row.status)}`;
  if ("state" in row)
    return `${readableToken(row.kind)} · ${readableToken(row.state)}`;
  if ("status" in row)
    return `${readableToken(row.kind)} · ${readableToken(row.status)}`;
  return readableToken(row.kind);
}

function renderActivityPage(): void {
  const page = activityPages[activityPageIndex];
  activityList.replaceChildren();
  clearActivityDetail();
  if (!page) return;
  for (const row of page.result.activities) {
    const li = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "memory-row activity-row";
    button.dataset.activityKind = row.kind;
    button.dataset.activityId = row.id;
    const header = document.createElement("div");
    header.className = "memory-row-header";
    header.append(
      textElement("span", "memory-row-title", activityLabel(row)),
      textElement("span", "memory-row-badge", readableToken(row.kind)),
    );
    button.append(
      header,
      textElement("span", "memory-row-meta", activityTime(row)),
    );
    button.addEventListener("click", () => {
      void loadActivityDetail(row, page, button);
    });
    li.append(button);
    activityList.append(li);
  }
  activityListMeta.textContent = page.result.activities.length
    ? `Page ${String(activityPageIndex + 1)} · ${String(page.result.activities.length)} retained record${page.result.activities.length === 1 ? "" : "s"} · vault revision ${page.result.vaultRevision}`
    : "No matching activity in the retained sources.";
  updateActivityPageControls();
  renderActivityCoverage(page);
}

async function loadActivityPage(next = false): Promise<void> {
  const session = ownerSession;
  if (!session || session.closed || !activityVaultAvailable) {
    clearActivity(activityVaultAvailable ? "locked" : "vault-unavailable");
    return;
  }
  if (!next) invalidateActivityResults();
  const baseFilters = activityRequestFilters();
  if (!baseFilters) return;
  const current = activityPages[activityPageIndex];
  if (next && (!current?.result.nextCursor || !activityChainId)) return;
  if (next && activityContinuationRefreshRequired) return;
  const cached = next ? activityPages[activityPageIndex + 1] : undefined;
  if (
    next &&
    cached &&
    sameActivityQuery(current!.filters, baseFilters) &&
    cached.filters.cursor === current!.result.nextCursor
  ) {
    clearActivityDetail();
    activityPageIndex += 1;
    renderActivityPage();
    return;
  }
  const prior = current;
  const filters = next
    ? { ...baseFilters, cursor: prior!.result.nextCursor }
    : baseFilters;
  clearActivityDetail();
  const epoch = ++activityListEpoch;
  activeActivityListRequest?.abort();
  const request = new AbortController();
  activeActivityListRequest = request;
  if (!next) {
    activityChainId = Symbol("activity-page-chain");
  }
  setActivityListBusy(true);
  updateActivityPageControls();
  setActivityStatus(
    "loading",
    "Loading retained activity",
    "Reading a bounded retained-source snapshot.",
  );
  const result = await session.activityList(filters, {
    signal: request.signal,
  });
  if (
    !result.ok &&
    result.error.code === "authentication_rejected" &&
    settleOwnerAuthenticationRejection(session)
  )
    return;
  if (
    activeActivityListRequest !== request ||
    activityListEpoch !== epoch ||
    ownerSession !== session ||
    session.closed
  )
    return;
  activeActivityListRequest = undefined;
  setActivityListBusy(false);
  if (!result.ok) {
    if (next) {
      const needsRefresh =
        result.error.code === "malformed_response" ||
        result.error.code === "request_rejected" ||
        result.error.code === "http_error";
      if (needsRefresh) activityContinuationRefreshRequired = true;
      updateActivityPageControls(needsRefresh);
      setActivityStatus(
        "refresh-required",
        "Next page unavailable",
        needsRefresh
          ? `${activityFailureCopy(result.error.code)} Refresh activity to begin a new retained-source snapshot.`
          : `${activityFailureCopy(result.error.code)} Retry Next page or Refresh activity.`,
      );
    } else {
      activityPages = [];
      activityList.replaceChildren();
      activityCoverage.textContent = "No retained-source coverage loaded.";
      updateActivityPageControls();
      setActivityStatus(
        "error",
        "Activity not loaded",
        activityFailureCopy(result.error.code),
      );
    }
    return;
  }
  const value = result.value as BrowserOwnerOperationalActivityList;
  if (!next) {
    activityPages = [{ filters, result: value }];
    activityPageIndex = 0;
  } else {
    const first = activityPages[0];
    if (
      !first ||
      !sameActivityQuery(
        first.result.normalizedFilters,
        value.normalizedFilters,
      ) ||
      first.result.vaultId !== value.vaultId ||
      first.result.vaultRevision !== value.vaultRevision ||
      !exactDtoEqual(first.result.coverage, value.coverage) ||
      filters.cursor !== prior!.result.nextCursor
    ) {
      activityContinuationRefreshRequired = true;
      setActivityStatus(
        "refresh-required",
        "Activity changed; refresh the list",
        "This continuation no longer matches the captured retained-source snapshot.",
      );
      updateActivityPageControls(true);
      return;
    }
    activityPages.push({ filters, result: value });
    activityPageIndex = activityPages.length - 1;
  }
  activityLoaded = true;
  setActivityStatus(
    value.activities.length ? "ready" : "empty",
    value.activities.length
      ? "Retained activity loaded"
      : "No matching activity",
    value.activities.length
      ? "Select one row for a fresh current detail read."
      : "No matching activity in the retained sources.",
  );
  renderActivityPage();
}

function exactDtoEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (typeof left !== "object" || left === null) return false;
  if (typeof right !== "object" || right === null) return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (
      !Array.isArray(left) ||
      !Array.isArray(right) ||
      left.length !== right.length
    )
      return false;
    return left.every((value, index) => exactDtoEqual(value, right[index]));
  }
  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  const leftKeys = Object.keys(leftRecord).sort();
  const rightKeys = Object.keys(rightRecord).sort();
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every(
    (key, index) =>
      key === rightKeys[index] &&
      exactDtoEqual(leftRecord[key], rightRecord[key]),
  );
}

function rowMatchesDetail(selected: ActivityRow, detail: ActivityRow): boolean {
  if (selected.kind !== detail.kind || selected.id !== detail.id) return false;
  if (selected.kind !== "receipt") return exactDtoEqual(selected, detail);
  const selectedSummary = selected as unknown as Record<string, unknown>;
  const enrichedDetail = detail as unknown as Record<string, unknown>;
  return Object.keys(selectedSummary).every(
    (key) =>
      key in enrichedDetail &&
      exactDtoEqual(selectedSummary[key], enrichedDetail[key]),
  );
}

function renderActivityDetail(row: ActivityRow): void {
  const facts = document.createElement("dl");
  facts.className = "proposal-metadata activity-metadata";
  const add = (term: string, value: unknown) => {
    if (value !== undefined)
      appendDefinition(
        facts,
        term,
        typeof value === "string"
          ? value
          : typeof value === "number" || typeof value === "boolean"
            ? String(value)
            : JSON.stringify(value),
      );
  };
  add("Kind", readableToken(row.kind));
  add("Identifier", row.id);
  add("Time", activityTime(row));
  if (row.kind === "receipt") {
    add("Purpose", row.declaredPurpose);
    add("Payload hash", row.payloadHash);
    add("Returned references", row.returnedRefs?.length ?? row.returnedCount);
    add("Redacted", row.redactedCount);
    add("Omitted", row.omittedCount);
    add("Omission summary", row.omittedReasonCounts);
    add("Estimated tokens", row.estimatedTokens);
    add("Duration", `${String(row.durationMs)} ms`);
    add("Policy", `${row.policyId} · v${String(row.policyVersion)}`);
  } else if (row.kind === "audit_event") {
    add("Event", row.eventType);
    add("Actor", row.actor);
    add("Status", row.status);
    add(
      "Duration",
      row.durationMs === undefined ? undefined : `${String(row.durationMs)} ms`,
    );
    add("Counts", row.counts);
  } else {
    for (const [key, value] of Object.entries(row))
      if (!["kind", "id"].includes(key)) add(readableToken(key), value);
  }
  activityDetailTitle.textContent = activityLabel(row);
  activityDetailMeta.textContent =
    "Fresh current detail read; it may differ from the retained list snapshot.";
  activityDetailContent.replaceChildren(facts);
  activityDetail.dataset.detailState = "ready";
  activityDetail.setAttribute("aria-busy", "false");
  activityDetailBack.hidden = false;
}

async function loadActivityDetail(
  row: ActivityRow,
  page: ActivityPage,
  button: HTMLButtonElement,
): Promise<void> {
  const session = ownerSession;
  const chain = activityChainId;
  if (!session || session.closed || !chain) return;
  const epoch = ++activityEpoch;
  activeActivityDetailRequest?.abort();
  const request = new AbortController();
  activeActivityDetailRequest = request;
  activitySelection?.button.removeAttribute("aria-current");
  button.setAttribute("aria-current", "true");
  activitySelection = {
    kind: row.kind,
    id: row.id,
    pageChainId: chain,
    page,
    row,
    button,
  };
  activityDetail.dataset.detailState = "loading";
  activityDetail.setAttribute("aria-busy", "true");
  activityDetailTitle.textContent = "Loading activity detail…";
  activityDetailMeta.textContent = "Reading the selected current source";
  activityDetailContent.replaceChildren(
    textElement(
      "p",
      "review-placeholder",
      "Loading authenticated activity detail…",
    ),
  );
  activityDetailBack.hidden = false;
  const result = await session.activityDetail(row.kind, row.id, {
    signal: request.signal,
  });
  if (
    !result.ok &&
    result.error.code === "authentication_rejected" &&
    settleOwnerAuthenticationRejection(session)
  )
    return;
  if (
    activeActivityDetailRequest !== request ||
    activityEpoch !== epoch ||
    ownerSession !== session ||
    session.closed ||
    activityChainId !== chain ||
    activitySelection?.kind !== row.kind ||
    activitySelection?.id !== row.id ||
    activitySelection.page !== page
  )
    return;
  activeActivityDetailRequest = undefined;
  if (!result.ok) {
    activityDetail.dataset.detailState = "error";
    activityDetail.setAttribute("aria-busy", "false");
    activityDetailTitle.textContent = "Detail unavailable";
    activityDetailMeta.textContent = "No current detail loaded";
    activityDetailContent.replaceChildren(
      textElement(
        "p",
        "review-placeholder",
        activityFailureCopy(result.error.code),
      ),
    );
    return;
  }
  const detail = (result.value as BrowserOwnerOperationalActivityDetail)
    .activity as ActivityRow;
  if (
    result.value.vaultId !== page.result.vaultId ||
    result.value.vaultRevision !== page.result.vaultRevision ||
    !rowMatchesDetail(row, detail)
  ) {
    activityDetail.dataset.detailState = "stale";
    activityDetail.setAttribute("aria-busy", "false");
    activityDetailTitle.textContent = "Activity changed; refresh the list";
    activityDetailMeta.textContent =
      "The current source no longer matches this retained snapshot";
    const refresh = document.createElement("button");
    refresh.type = "button";
    refresh.className = "activity-detail-refresh";
    refresh.textContent = "Refresh activity";
    refresh.addEventListener("click", () => void loadActivityPage());
    activityDetailContent.replaceChildren(
      textElement(
        "p",
        "review-placeholder",
        "Refresh activity before selecting this row again.",
      ),
      refresh,
    );
    return;
  }
  renderActivityDetail(detail);
}

activityNav.addEventListener("click", () => {
  if (ownerSession && !ownerSession.closed && activityVaultAvailable) {
    for (const control of activityFilters.querySelectorAll<
      HTMLInputElement | HTMLSelectElement | HTMLButtonElement
    >("input, select, button"))
      control.disabled = false;
    updateActivityFilterAvailability();
    if (!activityLoaded) void loadActivityPage();
  }
});
activityFilters.addEventListener("submit", (event) => {
  event.preventDefault();
  void loadActivityPage();
});
activityClear.addEventListener("click", () => {
  resetActivityFilters();
  if (ownerSession && !ownerSession.closed && activityVaultAvailable)
    void loadActivityPage();
});
for (const control of [
  activityKind,
  activityAssistant,
  activityOperation,
  activityProject,
  activityPolicyVersion,
  activityFrom,
  activityTo,
  activityMutationOperation,
  activityEventType,
])
  control.addEventListener("change", () => {
    updateActivityFilterAvailability();
    if (ownerSession && !ownerSession.closed && activityVaultAvailable)
      void loadActivityPage();
  });
activityPageBack.addEventListener("click", () => {
  if (activityPageIndex > 0) {
    activityPageIndex -= 1;
    renderActivityPage();
  }
});
activityPageNext.addEventListener("click", () => {
  void loadActivityPage(true);
});
activityDetailBack.addEventListener("click", () => clearActivityDetail(true));
activityDetail.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && activitySelection) {
    event.preventDefault();
    clearActivityDetail(true);
  }
});
clearActivity();
initHandoffUi({ getSession: () => ownerSession });
initRecoveryUi({ getSession: () => ownerSession });
initMemoryLens();
initAppShell();
initObservatoryDetails();
