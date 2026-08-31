---
version: 1
slug: "apps-web"
primary_target: "apps/web"
related_targets: []
---

# MEMORI Web F0 Surface Brief

## Scope and mode

- Surface: Home / Vault Status
- Mode: Operate
- Audience: technical, privacy-conscious users operating a local MEMORI daemon
- Job: know whether the local daemon and vault are reachable, understand the exact failure class, and retry the health check

## Truth boundary

- Primary action: retry the health request
- Proof source: only `GET /health`
- Allowed facts: `ok`, `provider`, `vaultState`, `version`, and `loopback`
- No bearer token, owner credential, CSRF value, mutation, memory data, count, chart, model name, or fabricated metric
- Owner workflows are visibly unavailable in this read-only slice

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
- Retry control on the bridge

## Native implementation inventory

- Navigation and shell: semantic HTML and CSS
- Signal bridge: semantic HTML plus authored inline SVG for the route geometry
- Instrument surface: flat graphite CSS surface; no rasterized comp
- Port and status shapes: authored SVG/CSS plus visible text, never color alone
- Health ledger: semantic `dl`
- Retry: native HTML `button`, at least 44px target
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

## Access and resilience constraints

- Semantic landmarks and skip link
- Visible keyboard focus
- Responsive desktop and mobile layouts
- Light, dark, high-contrast, reduced-transparency, and reduced-motion behavior
- Browser-only transport with exact loopback URL validation, omitted credentials, rejected redirects, caller abort and timeout, bounded response size, fatal UTF-8 decoding, and exact response schema

## Deferred and unresolved

- Browser owner credential ceremony
- Owner mutations and all memory/review screens
- Any product state not supported by the current daemon contracts

## Direction contract

- THESIS: one visible local route from browser to daemon to vault; refuse a generic card-grid dashboard.
- OWN-WORLD: light mineral/aluminum field, graphite meter bridge, cobalt signal, and amber warnings; use studio dividers and ports, with restrained smoked glass only for the instrument.
- STORY: the user sees whether the local daemon and vault are reachable, understands the exact failure class, and retries; owner workflows remain locked.
- FIRST VIEWPORT: low top navigation, dominant horizontal signal bridge, real health ledger beneath it, and Retry on the bridge.
- FORM: Meter Bridge, ordered option 2, seed `8566ec1a`.
- FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, and DESIGN.md
