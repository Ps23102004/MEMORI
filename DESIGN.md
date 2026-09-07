---
name: "MEMORI Memory Lens"
description: "A living, local-first memory world: one continuous obsidian surface, a responsive 3D lens, and clear protected workflows."
colors:
  obsidian: "#050708"
  near-black: "#080a0b"
  ink: "#f5eee1"
  muted-ink: "rgba(245, 238, 225, 0.76)"
  champagne: "#e1be83"
  sea-glass: "#8fcfc1"
  glass-fill: "rgba(17, 20, 21, 0.74)"
  glass-border: "rgba(229, 211, 175, 0.22)"
typography:
  display:
    fontFamily: '"Iowan Old Style", "Apple Garamond", Baskerville, Georgia, serif'
    fontSize: "clamp(38px, 4.7vw, 68px)"
    fontWeight: 400
    lineHeight: 1.08
    letterSpacing: "-0.025em"
  body:
    fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
rounded:
  capsule: "9999px"
---

# Design System: MEMORI Memory Lens

## Direction

MEMORI is a private memory system, so the product uses a single continuous
obsidian world rather than a dashboard of detached cards. The home route is a
responsive Three.js memory lens: transparent optical shells, constellation
points, connecting strands and a floating astronaut create depth without
turning text or controls into decoration. Scroll moves through the world,
pointer movement adds bounded parallax, and the lens can lead into the working
routes.

The source of visual direction is the user's selected Memory Lens concept:
astronomical, tactile, dark, and precise. Generated images are reference
material only. The runtime uses native HTML and real GPU geometry rather than
a background screenshot.

## Material, color, and type

The page field remains `obsidian` on every route. Champagne and sea-glass are
small state accents: they identify an active phase, local model state, or a
successful connection. Interface glass is limited to the header, compact
controls and small status surfaces; the separate Three.js scenes may use
transparent glass geometry. Interface surfaces keep a solid-enough dark base
so content stays crisp; no operational copy depends on blur or a bright image
behind it.

Display headings use the system serif stack. Forms, status messages and record
content use the system sans stack. Type stays in the document plane: it never
rotates or blurs with the scene. Motion enters with opacity and short spatial
translation, never a fuzzy filter transition.

## Spatial system

Home has a native long scroll journey. On wide screens, reading space is held
at left while the lens carries the depth at right. On narrow screens, copy,
actions and lens stack without trapping scroll. The fixed scene responds
reversibly to scroll and cursor movement. The user can pause motion, and
reduced-motion, high-contrast and reduced-transparency preferences have their
own rendering paths.

Working routes remain in the same dark world. On wide screens, the physical
scene stays fixed in the left 44% of the viewport while the application surface
uses the right reading column. On narrow screens it becomes a 276px masthead.
This keeps the scene present without allowing a canvas, reflection, or blur to
sit beneath working copy.

Each route starts with a distinct content-free **Memory Atlas** scene and a
three-step interaction rail before the protected application surface:

| Route | Memory Atlas scene | What the rail makes clear |
| --- | --- | --- |
| Library | Archive atlas | Type strata, policy boundary, owner reader |
| Review | Decision prism | Capture, comparison, owner decision |
| Assistants | Assistant constellation | Assistant, policy, bounded context |
| Activity | Receipt ribbon | Observation, boundary, receipt |
| Handoffs | Relay capsule | Draft, review, relay |
| Recovery | Archive seal | Inspection, verification, restore |
| Context Passport | Context beam | Sources, constraints, delivery |
| Settings | Calibration lens | Appearance, motion, contrast |
| Connection | Local brain gateway | Loopback, Gemma check, owner session |

The route rail has real controls. Selecting a phase updates the active
explanation and the selected tab state; keyboard arrows, Home and End move
between the three phases. The scene action scrolls to that rail and restores
focus to its active phase. Route calls to action enter the local connection
flow or the relevant browser setting. This creates a useful interaction while a
vault is locked, without inventing memories, activity, or model results.

The Library scene is intentionally a content-free density atlas: six strata,
136 generic points, and 32 filaments show how a large vault can be organized
without claiming that those points are memory records. Personal memory nodes
only enter the scene when the owner-authorized application supplies them. That
owner view is bounded to 420 aggregate density particles and 24 interactive
detail points; when only a representative field is available, the interface
labels it as representative rather than passing it off as a complete vault.

## Local brain boundary

The Connection route can receive one exact local loopback daemon URL from the
same preview server at `/runtime-config.json`. The client accepts only a small,
same-origin JSON response containing a valid HTTP loopback address; it does not
scan ports or carry credentials. When the server does not provide that route,
the documented local address remains editable.

The Local brain flow is always health check, local chooser, then owner unlock.
The chooser sits directly after the health form and only recognises the two
approved local tags: `gemma4:e4b-mlx` (Gemma 4B) and `gemma4:e2b-mlx` (Gemma
2B). A selected installed tag is kept as a browser preference and is sent only
with owner-authenticated memory-ranking requests while that preference remains
selected. A failed or degraded local check clears that preference. Discovery
sends no prompt, bearer, or memory. It does not imply access to a vault or that
a model has processed any memory. Protected content still requires an explicit,
short-lived owner session. The current product does not present GLM or Gemini
as an integrated local provider; those need their own implementation and
validation before they can be surfaced.

## Interaction rules

- Every route control uses native buttons, links, fields and visible focus.
- Route changes, guides, phase controls, local-model selection and the home
  lens must remain usable with keyboard input.
- Page-specific objects should explain the route's real workflow. A ring or
  orb is never used as a substitute for route meaning.
- The home lens can be spectacular; working controls must remain legible and
  stable within the dark interface.
- Empty, loading, locked, error and success states show their real application
  state. Content-free guides never masquerade as personal data.
- Motion is bounded, reversible and interruptible. Disabling motion preserves
  a clear static composition.

## Current implementation boundary

The runtime lives primarily in `apps/web/src/memory-lens.ts`,
`orbital-astronaut.ts`, `observatory-details.ts`, `app-shell.ts`, `main.ts` and
`styles.css`. The preview server in `scripts/serve-web.mjs` supplies the
optional local runtime configuration. This document describes the intended and
implemented system; current test results belong in the finish report rather
than in an unqualified claim here.

## Avoid

- Pale reading panes, disconnected dashboard boards, or repeated generic cards.
- Decorative controls that pretend to save, search, connect, or reveal data.
- Blur on body text, labels, form values or status evidence.
- Model, privacy, or persistence claims that are not produced by the actual
  local runtime and owner workflow.
