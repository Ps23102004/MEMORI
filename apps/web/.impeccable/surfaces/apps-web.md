---
version: 1
slug: "apps-web"
primary_target: "apps/web"
related_targets: []
---

# MEMORI Web F1 Surface Brief

## Scope and mode

- Surface: Home / Vault Status
- Mode: Operate
- Audience: technical, privacy-conscious users operating a local MEMORI daemon
- Job: know whether the local daemon and vault are reachable, understand the exact failure class, retry the health check, and open or lock a private owner session without exposing product workflows

## Truth boundary

- Primary action: retry the credential-free health request
- Secondary ceremony: enter an owner bearer inline, clear it immediately on submit, and open a memory-only browser owner session only after a valid health response for the unchanged exact daemon base
- Health proof source: only `GET /health`
- Health allowed facts: `ok`, `provider`, `vaultState`, `version`, and `loopback`
- Owner admission proof source: `openBrowserOwnerSession` status admission only; do not expose verify, rebuild, memory review, assistant access, backup, restore, or any product action button
- No bearer token rendering, owner credential persistence, mutation, memory data, count, chart, model name, or fabricated metric
- Owner workflows remain visibly unavailable after unlock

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

## Native implementation inventory

- Navigation and shell: semantic HTML and CSS
- Signal bridge: semantic HTML plus authored inline SVG for the route geometry
- Instrument surface: flat graphite CSS surface; no rasterized comp
- Port and status shapes: authored SVG/CSS plus visible text, never color alone
- Health ledger: semantic `dl`
- Retry, Unlock session, and explicit Lock: native HTML `button`, at least 44px target
- Password owner entry: native `input type="password"`, autocomplete off, 32..1024 visible printable ASCII constraints and hint copy
- Status announcements: `aria-live`
- Appearance controls: native controls backed only by local presentation preferences
- Approved comp: visual reference only, never shipped as a UI background or screenshot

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

## Deferred and unresolved

- Owner mutations and all memory/review/product screens
- Any product state not supported by the current daemon contracts

## Direction contract

- THESIS: one visible local route from browser to daemon to vault; refuse a generic card-grid dashboard.
- OWN-WORLD: light mineral/aluminum field, graphite meter bridge, cobalt signal, and amber warnings; use studio dividers and ports, with restrained smoked glass only for the instrument.
- STORY: the user sees whether the local daemon and vault are reachable, understands the exact failure class, retries, and may open a private owner session; owner workflows remain unavailable.
- FIRST VIEWPORT: low top navigation, dominant horizontal signal bridge, real health ledger beneath it, with Retry and owner session entry on the bridge.
- FORM: Meter Bridge, ordered option 2, seed `8566ec1a`.
- FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, and DESIGN.md
