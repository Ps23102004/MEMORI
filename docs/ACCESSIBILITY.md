# MEMORI — Accessibility Status

## Implemented and verified

The shipped loopback web surface includes the Vault Status route, inline owner
session ceremony, the Review Inbox (read-only and decision lifecycle), and the
Memory Library (FTS search, multi-facet filtering, content-free queue, explicit-selection
detail disclosure, metadata-only version history timeline, Quick Capture, and owner CRUD
action modals: Edit, Supersede, Expire, Delete). It uses semantic landmarks, logical
headings, labelled native controls, a skip link, polite status regions, visible focus,
and approximately 44-pixel minimum action targets.

The Review Inbox presents content-free proposal summaries as native buttons and
reveals one authenticated detail only after explicit selection. Back and Escape
restore the originating row. At 820 pixels and below, the queue/detail surface
shows one active pane; focus moves to the detail heading before an asynchronous
read can hide the selected row. Lock, authentication rejection, and asynchronous
session close clear proposal and memory DOM and restore focus to the owner entry
when authority UI held focus.

The Memory Library follows the same strict security and accessibility principles:

- The Memory Library queue renders content-free rows as native buttons displaying
  title, type, status, sensitivity badges, and formatted timestamp. Full canonical text
  is never projected in list rows.
- Full canonical text and complete metadata render only upon explicit selection into
  a `<pre class="memory-canonical-text">` and metadata grid using strictly safe text DOM APIs
  (`textContent`), completely avoiding `innerHTML`, `outerHTML`, or `document.write`.
- Version History timeline is metadata-only, displaying historical version numbers, timestamps,
  and change summaries without revealing body content.
- Quick Capture and Owner CRUD actions (Edit, Supersede, Expire, Delete) use semantic
  modal dialogs marked with `role="dialog"`, `aria-modal="true"`, and `aria-labelledby`.
  To ensure compatibility across all assistive technology environments without browser-native
  `<dialog>` modal quirks, custom accessible containers with backdrop dismiss, Escape key handling,
  and visible close buttons are employed.
- Form inputs are fully labelled with associated native `<label>` elements and require explicit
  keyboard submission. Edit operations validate required fields and provide visible 409 conflict
  warnings. Expire and Delete actions require explicit confirmation.
- Lock, authentication rejection, and asynchronous session close synchronously purge all
  in-memory memory records and clear the DOM, restoring the locked state.

Light, dark, system, high-contrast, reduced-transparency, and reduced-motion
modes are implemented. Status and route meaning are always expressed with text
and shape rather than color alone.

`pnpm test:a11y` currently passes 26 static semantic, focus, state, privacy, and
responsive contracts. The built Playwright/axe gate runs against a real
disposable daemon and synthetic vault at 1440×900, 1280×800, 1024×768, 390×844,
and 360×800. It checks keyboard focus, responsive single-pane behavior,
hostile-text inertness, late-result suppression, Lock and authentication-reject
purges, exact routes, decision lifecycle, the Memory Library CRUD journey, and
horizontal overflow. Its axe scans report zero serious, critical, or minor
violations (`axeSeriousCritical=0 axeAll=0`), including corrected WCAG AA
contrast for Memory Library badges on the mineral field background.

The Assistant Profiles/Policy Editor surface (P0-POLICY-UI-B) ships under the
same contracts: the assistant navigation link is a semantic nav anchor with
locked/unlocked text; the summary list is an owned list of row buttons with
`aria-current` selection, focus restored to the selected row on Back; every
assistant dialog (create, Policy Editor, configuration, connection test,
simulator, enable/disable confirmation, expiry, rotation) is a labelled
`role="dialog"` modal with Escape, backdrop dismiss, focus trap, and opener
focus restore; connection outcomes are text headlines plus `yes`/`no` check
labels, never invented status lights or animations; mobile layouts collapse
to a single pane exactly like the Memory Library; and the built gate
(`scripts/web-policy-e2e.mjs`) axe-scans all five viewports plus dark and
high-contrast appearances with zero serious or critical violations.

Install the package-pinned Chromium revision once with `pnpm setup:browsers`.
`pnpm test:e2e:web-review` rebuilds the current daemon and web artifacts before
running the focused gate; `pnpm verify` builds once and uses the internal
built-artifact variant.

## Remaining accessibility work

This evidence applies to the currently shipped Vault Status, Review Inbox, and Memory Library
surfaces. The remaining product routes (Assistant Policy UI, Context Passport UI, Activity UI,
Handoff authoring UI, Recovery UI), desktop packaging, and screen-reader testing with human
assistive-technology users are not yet implemented. Every future primary
route still requires the same keyboard, responsive, appearance-mode, and axe
matrix before the whole application can claim accessibility completion.
