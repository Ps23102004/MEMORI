---
version: 1
slug: "apps-web"
primary_target: "apps/web"
related_targets: []
---

# MEMORI Web F2B Surface Brief

## Scope and mode

- Surface: Home / Vault Status / Review Inbox
- Mode: Operate
- Audience: technical, privacy-conscious users operating a local MEMORI daemon
- Job: know whether the local daemon and vault are reachable, open or lock a private owner session, inspect a content-free proposal queue, and intentionally reveal one full proposal detail without receiving decision authority

## Truth boundary

- Primary action: retry the credential-free health request
- Secondary ceremony: enter an owner bearer inline, clear it immediately on submit, and open a memory-only browser owner session only after a valid health response for the unchanged exact daemon base
- Health proof source: only `GET /health`
- Health allowed facts: `ok`, `provider`, `vaultState`, `version`, and `loopback`
- Owner admission proof source: `openBrowserOwnerSession` status admission followed only by strict `proposalList` and explicitly selected `proposalDetail` reads
- Proposal list truth: content-free summaries, exact order, counts, truncation, and vault revision from the authenticated owner response
- Proposal detail truth: one full authenticated proposal plus content-free related-memory metadata; no related memory content and no detail prefetch
- No bearer token rendering, owner credential persistence, mutation, direct arbitrary fetch, chart, model name, or fabricated metric
- Verify, rebuild, proposal decisions, approved-memory management, assistant access, backup, and restore remain unavailable in this slice

## Direction

- Committed world: Signal Patchbay
- Approved composition: Meter Bridge
- Reference: `.impeccable/mocks/meter-bridge.png`
- Memorable moment: a single horizontal route lights only as far as the verified response permits
- Visual grammar: light mineral/aluminum field, graphite meter bridge, cobalt signal, amber warning, disciplined studio dividers and ports, smoked glass only over the instrument
- Refused defaults: generic card-grid dashboard, cyberpunk AI console, cream editorial journal, decorative glass, fake telemetry

## First viewport

- Low top navigation strip
- Dominant horizontal signal bridge from browser origin to loopback daemon to local vault
- Real health ledger beneath the bridge
- Retry control and inline owner session ceremony on the bridge
- Read-only Review Inbox follows the health ledger and does not displace the first viewport

## Native implementation inventory

- Navigation and shell: semantic HTML and CSS
- Signal bridge: semantic HTML plus authored inline SVG for the route geometry
- Instrument surface: flat graphite CSS surface; no rasterized comp
- Port and status shapes: authored SVG/CSS plus visible text, never color alone
- Health ledger: semantic `dl`
- Retry, Unlock session, and explicit Lock: native HTML `button`, at least 44px target
- Password owner entry: native `input type="password"`, autocomplete off, 32..1024 visible printable ASCII constraints and hint copy
- Status announcements: `aria-live`
- Proposal queue: semantic `ul` with native row buttons; content-free until explicit selection
- Proposal detail: semantic `article`, definition lists, inert pre-wrapped text, explicit Back and retry controls, and no decision buttons
- Appearance controls: native controls backed only by local presentation preferences
- Approved comp: visual reference only, never shipped as a UI background or screenshot

## Context Passport composer

- Operate mode: Context Passport is an owner-only preview action inside the selected assistant profile detail. The profile must be enabled and unexpired; the button remains unavailable for a disabled or expired profile.
- Authority context: the selected profile id, selected profile detail, current owner session, and current session epoch are the authority for a compose request. A profile change, owner lock, session close, mutation, refresh, or stale request invalidates the preview and aborts its in-flight request.
- Inputs: query, purpose, optional project id, optional requested token budget, and an `Include active handoff` checkbox. The budget is validated as a positive whole number before submission.
- Exact outputs: the server result renders policy id/version, effective query/purpose/project, requested/policy/effective budgets, estimated tokens, max items, UTF-8 bytes, truncation, budget-exceeded state, payload hash, active handoff id, canonical Markdown, included item text and section placement, structured inclusion rationale/score/sensitivity/verification/stale/conflict metadata when present, omission counts and omitted memory ids, and structured passport JSON.
- Text boundary: Markdown, item text, rationale, metadata, and JSON are inserted as text or inert preformatted content. The composer is a preview only; it does not deliver context to an assistant or create a receipt. Copy exposes only the current canonical Markdown after the same session/profile/epoch checks.
- Privacy purge: closing the modal, changing the selected profile or any compose input, losing owner authority, changing profile state, or clearing the owner session synchronously clears the rendered output, cached Markdown, selected profile association, session association, and copy state, and aborts the active request. Late results are ignored unless request, epoch, session, selected profile, and cached Markdown identity all still match.
- Responsive and focus behavior: the composer uses the existing modal focus return path; both long Markdown and structured JSON are focusable, pre-wrapped, scrollable text regions. At 640px and below the card uses the viewport-width layout and the copy action expands to the available width.
- Appearance: the composer inherits the incumbent Signal Patchbay/Meter Bridge surface, field, line, typography, focus, and button tokens. Existing light, dark, high-contrast, reduced-transparency, and reduced-motion behavior remains the source of truth; this extension introduces no new visual tokens.

## Required states

- Loading
- Available
- Vault unavailable
- Unreachable or exact Origin not configured
- Timeout
- Malformed response
- Owner locked
- Owner entry ready after unchanged valid health
- Owner opening
- Owner unlocked
- Review vault unavailable, loading, empty, ready, authentication rejected, request rejected, unreachable, timeout, too large, malformed, and cancelled
- Proposal detail idle, loading, ready, stale vault revision, authentication rejected, request rejected, unreachable, timeout, too large, malformed, and cancelled
- Owner health required
- Owner invalid address, unsafe page origin, origin mismatch, service-worker controlled, credential refused, authentication rejected, request rejected, unreachable, timeout, too large, malformed, cancelled, and unknown outcome

## Access and resilience constraints

- Semantic landmarks and skip link
- Visible keyboard focus
- Responsive desktop and mobile layouts
- Light, dark, high-contrast, reduced-transparency, and reduced-motion behavior
- Browser-only health transport with exact loopback URL validation, omitted credentials, rejected redirects, caller abort and timeout, bounded response size, fatal UTF-8 decoding, and exact response schema
- Owner session transport passes `window.location.origin` and the actual `navigator.serviceWorker.controller` state; it locks and aborts on explicit Lock, daemon address input changes, `pagehide`, BFCache `pageshow`, and service-worker `controllerchange`
- Owner bearer is held only inside the returned private session; it is never stored, rendered, copied into page state, or reused after close
- Proposal objects, DOM, selection, and in-flight list/detail reads are synchronously cleared before every owner-authority loss
- Late list/detail results are rejected against request identity, epoch, session identity, session closure, selected proposal, list snapshot, vault identity, and vault revision
- Hostile daemon strings enter the document only as text; no linkification, unsafe HTML sink, URL, storage, clipboard, log, or page-title surface is available
- Desktop uses a queue/detail split; at 820px and below the surface becomes one column and shows one active mobile pane with explicit Back/Escape focus restoration

## Deferred and unresolved

- Owner proposal decisions and every other owner mutation
- Approved-memory browsing/editing, assistant access, backup, restore, and other product screens
- Any product state not supported by the current daemon contracts

## Direction contract

- THESIS: one visible local route from browser to daemon to vault; refuse a generic card-grid dashboard.
- OWN-WORLD: light mineral/aluminum field, graphite meter bridge, cobalt signal, and amber warnings; use studio dividers and ports, with restrained smoked glass only for the instrument.
- STORY: the user verifies the local route, opens a private owner session, reviews content-free proposal summaries, and intentionally reveals one full proposal detail; decisions remain unavailable.
- FIRST VIEWPORT: low top navigation, dominant horizontal signal bridge, real health ledger beneath it, with Retry and owner session entry on the bridge.
- FORM: Meter Bridge, ordered option 2, seed `8566ec1a`.
- FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, and DESIGN.md
