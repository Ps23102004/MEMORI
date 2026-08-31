# MEMORI — Accessibility Status

## Implemented and verified

The shipped loopback web surface includes the Vault Status route, inline owner
session ceremony, and the read-only Review Inbox. It uses semantic landmarks,
logical headings, labelled native controls, a skip link, polite status regions,
visible focus, and approximately 44-pixel minimum action targets.

The Review Inbox presents content-free proposal summaries as native buttons and
reveals one authenticated detail only after explicit selection. Back and Escape
restore the originating row. At 820 pixels and below, the queue/detail surface
shows one active pane; focus moves to the detail heading before an asynchronous
read can hide the selected row. Lock, authentication rejection, and asynchronous
session close clear proposal DOM and restore focus to the owner entry when
authority UI held focus.

Light, dark, system, high-contrast, reduced-transparency, and reduced-motion
modes are implemented. Status and route meaning are always expressed with text
and shape rather than color alone.

`pnpm test:a11y` currently passes 25 static semantic, focus, state, privacy, and
responsive contracts. The built Playwright/axe gate runs against a real
disposable daemon and synthetic vault at 1440×900, 1280×800, 768×1024, 390×844,
and 360×800. It checks keyboard focus, responsive single-pane behavior,
hostile-text inertness, late-result suppression, Lock and authentication-reject
purges, exact read-only routes, and horizontal overflow. Its 15 axe scans report
zero violations.

Install the package-pinned Chromium revision once with `pnpm setup:browsers`.
`pnpm test:e2e:web-review` rebuilds the current daemon and web artifacts before
running the focused gate; `pnpm verify` builds once and uses the internal
built-artifact variant.

## Remaining accessibility work

This evidence applies only to the currently shipped Vault Status and read-only
Review Inbox surface. The remaining product routes, proposal decisions, modal or
focus-trap workflows, desktop packaging, and screen-reader testing with human
assistive-technology users are not implemented or claimed. Every future primary
route still requires the same keyboard, responsive, appearance-mode, and axe
matrix before the whole application can claim accessibility completion.
