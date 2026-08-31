import { BRAND } from "@memori/brand";
import {
  fetchBrowserHealth,
  type BrowserHealth,
  type BrowserHealthErrorCode,
} from "@memori/api-client/browser";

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

const theme = required<HTMLSelectElement>("#theme");
const highContrast = required<HTMLInputElement>("#high-contrast");
const reducedTransparency = required<HTMLInputElement>("#reduced-transparency");
const reducedMotion = required<HTMLInputElement>("#reduced-motion");

let activeRequest: AbortController | undefined;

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
        "Use exact HTTP loopback with an explicit port, such as 127.0.0.1, localhost, or [::1].";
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
  renderState("loading");

  const result = await fetchBrowserHealth(address.value, {
    signal: request.signal,
  });
  if (activeRequest !== request) return;
  activeRequest = undefined;

  if (result.ok) {
    renderState(classifyHealthRecord(result.health), result.health);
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
for (const control of [
  theme,
  highContrast,
  reducedTransparency,
  reducedMotion,
]) {
  control.addEventListener("change", saveAppearance);
}

applyAppearance(readAppearance());
void checkHealth();
