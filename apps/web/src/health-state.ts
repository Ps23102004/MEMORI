import type { BrowserHealth } from "@memori/api-client/browser";

export type HealthSuccessViewState =
  "available" | "degraded" | "vault-unavailable";

/** Classify every record admitted by the exact browser health schema. */
export function classifyHealthRecord(
  health: BrowserHealth,
): HealthSuccessViewState {
  if (health.vaultState === "unavailable") return "vault-unavailable";
  return health.ok ? "available" : "degraded";
}
