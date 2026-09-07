# MEMORI Web — Product Specification

## Overview

MEMORI Web is a local-first interface for managing personal agent memory,
reviewing proposed memories and operating local assistant profiles. Its Memory
Lens presentation combines a responsive Three.js memory world with real,
accessible working pages. The experience is one continuous dark environment:
the 3D world supplies depth and movement, while application content remains
sharp, stable and truthful.

The home route supports a reversible scroll journey, cursor parallax, a
floating astronaut, optical memory shells and native destinations. Dedicated
routes use their own persistent Memory Atlas scenes and three-step interaction
rails so Library, Review, Assistants, Activity, Handoffs, Recovery, Context
Passport, Settings and Connection do not collapse into generic rings or empty
decoration. On desktop, the scene occupies the left 44% of the viewport; on
mobile, it becomes a compact masthead above the working route.

## Routes and workflows

1. **Home (`#home` / `#workspace-home`)** — Memory Lens journey with native
   scroll, real WebGL geometry, pause control, pointer response, entry actions
   and destination links.
2. **Connection (`#signal-bridge`)** — Strict loopback health, explicit owner
   session entry and a credential-free Local brain model-discovery panel.
3. **Memory Library (`#memory-library`)** — Approved-memory search, selection,
   edit, history and supersession workflows after owner access.
4. **Review Inbox (`#review-inbox`)** — Protected proposal inspection and real
   owner approve, reject and amend actions.
5. **Assistant Profiles (`#assistant-profiles`)** — Assistant configuration,
   policy bindings and the Context Passport composer.
6. **Activity (`#activity-section`)** — Bounded retained activity history,
   filters and event detail.
7. **Handoffs (`#handoff-workspace`)** — Draft, approval, lifecycle and
   consumption workflows for bounded memory handoffs.
8. **Recovery (`#recovery`)** — Local snapshot, backup and restore workflows.
9. **Context Passport (`#context-passport`)** — Sources, constraints and
   delivery boundary guide that leads to the real composer.
10. **Settings (`#settings`)** — Browser-local theme, contrast, transparency
    and motion preferences.

Every protected route includes a content-free, interactive three-step rail that
explains its real sequence before an owner session is present. Its scene action
returns focus to the active route phase, and its phase controls work with
keyboard navigation. The Library's density atlas represents organizational
capacity rather than a record count. No guide or scene fabricates a memory,
proposal, event, handoff or model result.

## Local inference and privacy

The preview may publish one exact local loopback daemon endpoint through the
same-origin `/runtime-config.json` route. The browser validates that endpoint
and does not scan ports. The owner bearer stays out of local storage and
cookies; protected mutations use a daemon-issued HttpOnly CSRF cookie.

The local brain UI only recognises installed `gemma4:e4b-mlx` and
`gemma4:e2b-mlx` model tags. Its discovery check uses no prompt, bearer or
memory. The flow is health check, model chooser, then owner unlock; a failed or
degraded check clears the per-browser preference. Selecting a detected model
expresses a browser preference that is sent only with owner-authenticated
memory-ranking requests while selected; it does not grant memory access or
imply that any model has already seen a vault. The current web and daemon
implementation has no GLM or Gemini provider integration. Supporting either
requires separate implementation and validation.

## Accessibility and motion

The product uses semantic controls, visible focus, keyboard route/menu access,
meaningful labels, accessible status updates and native scrolling. Motion is
optional and bounded. Reduced motion, reduced transparency and high contrast
keep the product usable without depending on the 3D world. No broad performance
or conformance assertion belongs here without current measurement evidence.

## Reference

Root `DESIGN.md` defines the visual system and its implementation boundary.
Current build and browser-validation evidence belongs in the finish report.
