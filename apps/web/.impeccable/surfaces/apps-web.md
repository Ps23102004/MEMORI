---
version: 2
slug: "apps-web"
primary_target: "apps/web"
related_targets: []
---

# MEMORI Web Surface Brief: Orbital Observatory

## Direction & Visual Authority

- **Visual language**: The original astronomical Approach → Open → Explore → Read sequence and matching page concepts; later dashboard boards were rejected.
- **Composition**: Clear glass world, fine constellation, floating astronaut, black space, ivory serif headlines, translucent horizontal capsules and quiet working panes.
- **User mandate**: Distinct real pages, fewer cards, live 3D, native reversible scroll, pointer response and readable text. Generated concepts are visual references, not runtime page backgrounds.
- **Authority**: Root `DESIGN.md` describes the current system; `apps/web/src/styles.css` and the scene modules are the runtime source.

## Multipage Route Architecture

The web surface is structured into ten dedicated routed views:

1. **Home (`#home` / `#workspace-home`)**: Live Three.js Orbital Observatory with a 320vh native scroll journey (Approach → Open → Explore), glass petals, floating astronaut, raycast globe entry, native projected destinations, real record selection and motion controls.
2. **Connection (`#signal-bridge`)**: Loopback health ledger (`GET /health`), daemon connection status, loopback endpoint configuration, and explicit owner unlock/lock ceremony.
3. **Memory Library (`#memory-library`)**: Approved memory management workstation, full-text search, CRUD operations, revision history, and supersession.
4. **Review Inbox (`#review-inbox`)**: Proposed memory queue, content-free inspection, and active owner decision workflows (Approve, Reject, Amend).
5. **Assistant Profiles (`#assistant-profiles`)**: Assistant profile management, configuration, capabilities, policy bindings, and the real Context Passport composer modal.
6. **Activity (`#activity-section`)**: Immutable audit log, operational events, and chronological activity records.
7. **Handoffs (`#handoff-workspace`)**: Memory handoff approval flows across decisions, tasks, and files collections with lifecycle filtering (draft, approved, consumed, superseded, expired). Handoffs manage approval lifecycles, not archive export/import.
8. **Recovery (`#recovery`)**: Local file management owning portable snapshot preview, backup creation, and restore operations to local destinations.
9. **Context Passport (`#context-passport`)**: Standalone explanatory guide to the 3-step Bounded Context Protocol linking directly to the real composer modal in Assistant Profiles.
10. **Settings (`#settings`)**: Local client appearance preferences only (Color mode: system, light, dark; High contrast; Reduce transparency; Reduce motion). Daemon connection endpoints live on Connection.

## Truth Boundaries & Security Constraints

- **Owner Decisions**: Existing accepted owner decision workflows (Approve, Reject, Amend) are real; old F2B read-only statements are obsolete.
- **Local Loopback**: Primary communication limited strictly to local daemon loopback endpoint.
- **No Credential Persistence**: Bearer tokens are held only in active memory during the session and cleared immediately upon lock or navigation purge.
- **No Exaggerated Claims**: No encryption or OS sandbox claims are made.
- **No Invented Controls**: Telemetry, metrics, and controls strictly reflect real daemon capabilities.

## Accessibility & Presentation

- **Navigation**: Horizontal glass capsules on desktop and an accessible mobile workspace sheet using the same links.
- **World**: Three.js scene across all ten routes, local licensed astronaut, scroll entry and projected native buttons tied to actual record IDs. Locking removes private nodes.
- **Layout**: Desktop 44% scene / 56% reader; at 1000px and below, 220px scene masthead and full-width reading surface.
- **Preferences**: Explicit motion pause, reduced motion, reduced transparency, high contrast, hidden-page and context-loss fallback. Do not add canvas-only essential controls.
- **Focus and targets**: Visible keyboard focus, modal/menu focus return and mobile touch controls; use current browser evidence for compliance claims.

## Validation Status

The current visual system is documented in root `DESIGN.md`. The finish report, actual browser captures and command results are under the task deliverable `outputs/website-finish/`. Earlier Memory Lens validation is historical and does not approve later Orbital changes. Do not infer passing workflows or independent approval from this specification.
