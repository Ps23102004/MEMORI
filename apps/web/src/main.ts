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

const theme = required<HTMLSelectElement>("#theme");
const highContrast = required<HTMLInputElement>("#high-contrast");
const reducedTransparency = required<HTMLInputElement>("#reduced-transparency");
const reducedMotion = required<HTMLInputElement>("#reduced-motion");

let activeRequest: AbortController | undefined;
let activeOwnerRequest: AbortController | undefined;
let ownerSession: BrowserOwnerSession | undefined;
let ownerSessionCloseUnsubscribe: (() => void) | undefined;
let lastVerifiedHealthBase: string | undefined;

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
            ? "The daemon accepted the owner credential, but the owner status says the vault is unavailable. Product workflows stay unavailable here."
            : "The daemon accepted the owner credential for this route. Product workflows stay unavailable in this web slice.",
        workflow: "Unlocked; workflows unavailable",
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

function clearOwnerCloseListener(): void {
  ownerSessionCloseUnsubscribe?.();
  ownerSessionCloseUnsubscribe = undefined;
}

function lockOwnerSession(state: OwnerSessionState = "locked"): void {
  ownerCredential.value = "";
  activeOwnerRequest?.abort();
  activeOwnerRequest = undefined;
  const session = ownerSession;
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
    ownerSession = undefined;
    ownerSessionCloseUnsubscribe = undefined;
    renderOwnerState("locked");
  });
  renderOwnerState("unlocked", result.value.status);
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
