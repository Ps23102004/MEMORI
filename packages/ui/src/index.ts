// Shared accessible UI primitives + design tokens live here (spec §20).
// P0 seam; built in Phase 1 after the deterministic core is verified.
export const GLASS_INTENSITY_LEVELS = [
  "clear",
  "balanced",
  "frosted",
  "opaque",
] as const;
export type GlassIntensity = (typeof GLASS_INTENSITY_LEVELS)[number];
