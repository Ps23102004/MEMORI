---
name: MEMORI Signal Patchbay
description: A calm local-control surface where verified routes illuminate and unproven authority stays visibly locked.
colors:
  mineral-field-light: "#dfe3e4"
  mineral-raised-light: "#eef0f0"
  ink-light: "#111719"
  muted-light: "#4b575b"
  divider-light: "#a7afb1"
  graphite-light: "#1c2326"
  graphite-raised-light: "#283135"
  instrument-text-light: "#f4f7f7"
  cobalt-light: "#245ee7"
  cobalt-strong-light: "#1749c3"
  amber-light: "#b45a09"
  mineral-field-dark: "#12181a"
  mineral-raised-dark: "#20282b"
  ink-dark: "#f0f4f4"
  muted-dark: "#b8c1c3"
  divider-dark: "#4e5a5e"
  graphite-dark: "#090d0f"
  graphite-raised-dark: "#171e21"
  instrument-text-dark: "#f6f8f8"
  cobalt-dark: "#7ba1ff"
  cobalt-strong-dark: "#9bb7ff"
  amber-dark: "#ffb15d"
  high-contrast-canvas: "Canvas"
  high-contrast-text: "CanvasText"
  high-contrast-link: "LinkText"
  high-contrast-focus: "Highlight"
typography:
  display:
    fontFamily: '"Avenir Next", Avenir, "Segoe UI", sans-serif'
    fontSize: "clamp(2.7rem, 5.2vw, 4.6rem)"
    fontWeight: 650
    lineHeight: 0.98
    letterSpacing: "-0.035em"
  headline:
    fontFamily: '"Avenir Next", Avenir, "Segoe UI", sans-serif'
    fontSize: "clamp(1.25rem, 2.2vw, 1.75rem)"
    fontWeight: 700
    lineHeight: 1.15
    letterSpacing: "-0.02em"
  body:
    fontFamily: '"Avenir Next", Avenir, "Segoe UI", sans-serif'
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: '"Avenir Next", Avenir, "Segoe UI", sans-serif'
    fontSize: "0.76rem"
    fontWeight: 700
  technical:
    fontFamily: "ui-monospace, SFMono-Regular, Consolas, monospace"
    fontSize: "0.85rem"
    fontWeight: 400
rounded:
  square: "0"
  status-round: "50%"
spacing:
  xs: "8px"
  sm: "10px"
  md: "18px"
  lg: "24px"
  xl: "34px"
  section: "clamp(34px, 6vw, 72px)"
  shell: "clamp(30px, 4vw, 52px)"
components:
  button-signal:
    backgroundColor: "{colors.cobalt-light}"
    textColor: "#ffffff"
    typography: "{typography.label}"
    rounded: "{rounded.square}"
    padding: "0 18px"
    height: "44px"
  field-instrument:
    backgroundColor: "{colors.graphite-raised-light}"
    textColor: "{colors.instrument-text-light}"
    typography: "{typography.technical}"
    rounded: "{rounded.square}"
    padding: "0 13px"
    height: "44px"
  control-rail:
    backgroundColor: "{colors.mineral-raised-light}"
    textColor: "{colors.ink-light}"
    typography: "{typography.label}"
    rounded: "{rounded.square}"
    padding: "0 12px"
    height: "44px"
---

# Design System: MEMORI Signal Patchbay

## Current product scope and finish status — 2026-09-05

Signal Patchbay and the Meter Bridge Operate composition remain the design world. The accepted product now extends that world across owner proposal decisions, explicit selected comparison, Memory Library CRUD/history/supersession, Assistant Profiles and Policy Editor, Context Passport, Activity, Handoffs, and Recovery. These surfaces expose only accepted owner contracts and explicit user actions; no assistant auto-approval or browser-side authority is implied.

D2, E, Policy, Context, and Activity browser evidence are accepted in their stated scopes. C2 is accepted at the joint checkpoint with 25 cells + 36 synthetic cases, cleanup complete, and Axe 0. Final visual adjudication is PASS: the `--surface` correction is verified, keyboard/scroll focus ends at the recorded desktop and mobile endpoints, and no clipping defect remains. Durable final evidence is under `docs/release-evidence/ui-final/`. F/G security scenarios and final benchmark publication remain pending.

## Overview

**Creative North Star: "Signal Patchbay"**

MEMORI makes local trust inspectable as one physical-feeling route, not a generic dashboard. The shipped **Meter Bridge** composition puts the browser, loopback daemon, and vault on a single instrument whose cobalt signal stops exactly where proof stops. The world is calm, premium, and technical: mineral aluminum field, flat graphite instrument, disciplined dividers and ports, restrained amber warnings, and no cyberpunk theater.

P0-WEB-F1 established the inline, memory-only owner ceremony. Unlock establishes only a private owner session and reads bounded status; Lock removes the JavaScript bearer reference and aborts work. Later accepted owner contracts extend the same authority boundary to decisions, selected comparison, memory/history/supersession, assistant/policy/context, Activity, Handoffs, and Recovery. The internal verify POST remains proof for protected transport, not a visible product action.

**Key Characteristics:**

- One inspectable route, one dominant instrument, and divider-led ledgers instead of card grids.
- Cobalt means verified progress; amber means a named refusal or warning; text and geometry always carry the state too.
- Smoked material is restrained to the instrument surface, never spread as decorative glass.
- Owner authority is explicit, inline, memory-only, and visually subordinate to truthful health.
- Finish discipline: unreviewed and undocumented is unfinished.

Authority lives in `apps/web/src/styles.css` and `apps/web/src/main.ts`; intent lives in `apps/web/.impeccable/surfaces/apps-web.md`. The approved north-star comp is `.impeccable/mocks/meter-bridge.png` with `.impeccable/mocks/meter-bridge.json`; final F1 evidence is under `docs/screenshots/web-f1/`.

## Colors

Light mode uses a mineral field and dark graphite bridge. Dark mode deepens both without turning the interface neon. High contrast replaces authored paint with `Canvas`, `CanvasText`, `LinkText`, and `Highlight`, and removes shadows; system mode follows the operating-system color preference.

### Primary

- **Verified cobalt:** route segments, active ports, Retry/Unlock emphasis, and successful status only after corresponding proof exists.
- **Strong cobalt:** hover and visible-focus support, small badge text on the mineral field (badge glyphs use the strong pair because light cobalt on field measures 4.24:1), and any small-type signal text; dark mode uses the lighter cobalt pair to preserve contrast.

### Secondary

- **Restrained amber:** warnings, refused responses, and unavailable/unknown conditions. Never use it as ambient decoration.

### Neutral

- **Mineral field:** the application shell and raised rail layers.
- **Graphite instrument:** the Meter Bridge and the only smoked-instrument region.
- **Ink, muted ink, and divider:** readable hierarchy, metadata, seams, and ledger rules.

**The Evidence Light Rule.** Cobalt may illuminate only a segment, port, label, or action whose state the current bounded response proves.

**The Contrast Is a Mode Rule.** High contrast uses system colors and geometry; do not approximate it by merely increasing saturation.

## Typography

**Display Font:** Avenir Next (with Avenir, Segoe UI, sans-serif fallbacks)

**Body Font:** Avenir Next (with Avenir, Segoe UI, sans-serif fallbacks)
**Label/Mono Font:** UI monospace only for exact addresses, endpoints, versions, and protocol values

**Character:** The voice is compact, candid, and instrument-like. Large headings are bold and tightly tracked; operational copy remains neutral and readable.

### Hierarchy

- **Display:** one page title, never a wall of oversized headings.
- **Headline:** bridge, ledger, and owner-session section titles.
- **Body:** explanations and refusal copy, generally capped near 50–72 characters.
- **Label:** compact control and station labels; uppercase is not required.
- **Technical:** exact loopback addresses and protocol values only.

**The Exact Values Rule.** Monospace signals literal machine-facing text; never use it as a generic futuristic accent.

## Layout

Desktop uses a low three-part rail and a centered shell (`min(1240px, 92vw)`). The intro leads directly into one dominant horizontal bridge, followed by a two-column health ledger and the owner boundary. Section rhythm uses fluid spacing rather than stacks of padded cards.

**The First-Viewport Ledger Rule.** At 1440×900 and 1280×800, the dominant bridge remains intact and the beginning of the real ledger is visible below it. Owner ceremony or decorative material must never displace that proof. On narrow screens the bridge becomes a vertical route and the owner controls stack; order and state semantics do not change even when the ledger moves below the fold.

At 820px, paired columns collapse. At 560px, the SVG trace yields to vertical connectors, action groups become full-width, the rail simplifies, and controls retain at least 44px targets. Use `desktop-ready.png`, `desktop-unlocked.png`, and `mobile-ready.png` in `docs/screenshots/web-f1/` as the final F1 evidence set.

## Elevation & Depth

The system is flat by default. Depth comes from tonal layering, seams, and one ambient shadow on the Meter Bridge or open appearance popover. The graphite bridge may suggest smoked studio glass, but it remains a semantic CSS surface; the approved raster comp never ships as interface chrome.

- **Bridge shadow:** `0 14px 34px rgb(19 28 31 / 14%)` in light mode and `0 18px 44px rgb(0 0 0 / 34%)` in dark mode.

**The Smoked Instrument Rule.** Smoked treatment belongs only to the instrument. Reduced transparency removes its shadow entirely without weakening hierarchy.

## Shapes

The form language is orthogonal: square controls and fields, one-pixel structural seams, two-pixel ledger caps, compact square station marks, and circular route ports. The loading indicator is a ring, success is a cobalt square, and warning/refusal is an amber square rotated into a diamond. State is never color alone.

**The No Card Wall Rule.** Add rows, dividers, rails, ports, and bounded instruments before inventing rounded containers.

## Components

### Signal Bridge

The bridge is the signature component. Its route mapping is exact:

| Evidence state                                               | Illuminated route        |
| ------------------------------------------------------------ | ------------------------ |
| Loading or any transport/schema/address/cancellation failure | Browser port only        |
| Valid health response; vault unavailable                     | Browser → daemon         |
| Valid health response; vault available                       | Browser → daemon → vault |

Ledger values reset to “Not verified” unless a valid health response supplies them. Unreachable includes the honest combined case “daemon unreachable or this exact Origin not configured.”

### Buttons and Fields

Retry and Unlock are square, high-contrast native buttons; Lock is explicit and never hidden while a session exists. The daemon address and owner bearer are native fields. Owner bearer input accepts only 32–1024 visible printable ASCII characters, uses `type="password"` and `autocomplete="off"`, and is cleared immediately on submit.

### Owner Session Ceremony

Unlock is enabled only after valid health for the unchanged normalized daemon base. Admission requires the page origin and daemon base to use the same textual HTTP loopback hostname, refuses an active service worker, performs one credentialed bounded no-store/no-referrer status GET, and retains the bearer only inside the returned private session. Address edits, explicit Lock, `pagehide`, BFCache restoration, service-worker controller change, idle timeout, or authentication rejection lock and abort the session. Close drops the JavaScript reference; it does not rotate or securely erase the credential.

The internal verify transport serializes protected work, fetches a fresh CSRF value immediately before each POST, uses the daemon-managed cookie plus header token, and never retries an ambiguous dispatched mutation. It is proof for the transport boundary, not a product workflow.

### Assistant Profiles and Policy Editor

The Assistant Profiles surface extends Signal Patchbay with a divider-led
operational column: a summary list of row buttons whose badges state truth
(`enabled`, `disabled`, `policy vN`, `expired`) as text and shape, a detail
panel with structured policy facts in `dl` pairs, and labelled modal dialogs
for deny-all creation, the structured Policy Editor, configuration (the only
token-file-path disclosure, with copyable descriptor JSON), connection tests
(text headlines such as "Connection test passed" plus `yes`/`no` rows — never
fake status lights or animations), the content-free simulator, two-step
enable/disable confirmations, expiry, and token-only rotation. Mobile uses
the same single-pane pattern as the Memory Library. Proof: eleven durable
screenshots in `docs/screenshots/web-policy/` across light, dark,
high-contrast, and mobile, with the built axe gate reporting zero
serious/critical violations.

### Navigation, Appearance, and Access

Use semantic `header`, `nav`, `main`, `section`, `footer`, forms, and `dl`; keep the skip link, polite atomic live status, and visible 3px focus outline with 3px offset. Appearance is presentation-only local state: system/light/dark, high contrast, reduced transparency, and reduced motion. Reduced motion collapses animations and transitions to effectively immediate state changes.

For shipped IPv6, the web socket binds `::1` while the browser uses `localhost`; Chromium rejects bracketed IPv6 CSP sources. Direct bracketed-literal owner transport remains lower-layer evidence, not the shipped browser origin.

## Do's and Don'ts

### Do:

- **Do** extend Signal Patchbay with divider-led operational surfaces and exact visible proof.
- **Do** keep `GET /health` credential-free and populate only `ok`, `provider`, `vaultState`, `version`, and `loopback` evidence.
- **Do** keep every expanded owner workflow explicit, bounded, session-bound, and backed by its accepted contract; never grant assistant auto-approval or browser-side policy authority.
- **Do** preserve same-textual-host checks, fresh CSRF-before-POST, hard authentication lock, lifecycle locks, bounded bodies, and one-shot ambiguous mutation semantics.
- **Do** finish each surface with bounded desktop/mobile inspection, a cloud review verdict, updated evidence, and refreshed durable documentation.

### Don't:

- **Don't** persist, render, log, copy, or place owner credentials in URLs, build inputs, storage, service workers, telemetry, or page state.
- **Don't** invent counts, charts, memories, model names, connection claims, or controls unsupported by the active contract.
- **Don't** treat plain loopback HTTP as listener authenticity: a hostile local process can spoof a port or receive a bearer; same-origin XSS, extensions, and DevTools can see or use it.
- **Don't** claim secure erasure, OS-level containment, or defense against a hostile same-user/OS process. MEMORI is not an OS sandbox.
- **Don't** use bento grids, rounded card walls, gradients, decorative glass, cyberpunk chrome, cream editorial styling, or the approved comp as a raster background.

The inherited F0 visual world and earlier F1 review evidence remain historical. The current C2 finish is adjudicated PASS at the joint checkpoint; preserve the finish principle: **unreviewed and undocumented is unfinished**. Historical pending visual claims remain in the checkpoint history below.
