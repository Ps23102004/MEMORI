# MEMORI — Accessibility

## Modes

- Light, dark, high-contrast, reduced-transparency, reduced-motion.
- Glass intensity: Clear / Balanced / Frosted / Opaque (tunes blur, tint,
  saturation, border contrast, surface opacity together). Persisted locally.
- Accessibility settings override decorative glass preferences.

## Contrast & legibility

- All text and essential icons meet WCAG AA in every mode.
- Reduced transparency replaces blur with a high-legibility opaque surface.
- High-contrast strengthens borders and foreground separation.
- No important text over uncontrolled noisy content.

## Keyboard

- `⌘K` command palette; full keyboard navigation; visible focus rings;
  semantic HTML; ARIA only where native semantics are insufficient.
  A keyboard-shortcuts help sheet is provided.

## Motion

- 160–280ms transitions; spring/elastic removed under reduced-motion.
  No perpetual glow, parallax, or cursor-follow effects.

## Required states (every page)

empty, loading/skeleton, success, validation error, daemon offline, vault missing,
external-drive disconnected, index rebuilding, no local model, local-model
timeout, permission denied, plus the three accessibility modes.

## Test procedure

- axe-core automated checks on every main screen.
- Manual screen-reader pass.
- Viewport screenshots at 1440×900, 1280×800, 1024×768, 390×844, 360×800 with
  the dark, reduced-transparency, high-contrast, and reduced-motion modes.
