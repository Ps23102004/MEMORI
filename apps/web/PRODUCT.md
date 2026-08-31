# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

MEMORI serves privacy-conscious people who operate a local memory vault and need
to inspect exactly what assistants may know. The owner reviews local authority;
assistants receive only policy-filtered context and may submit proposals rather
than directly changing approved memory.

## Product Purpose

MEMORI makes durable assistant memory local, inspectable, portable, and
owner-controlled. Success means the owner can understand vault state, review
proposed changes, make explicit decisions, and prove what each assistant can
retrieve without a required account, cloud service, API key, or language model.

## Positioning

The product's distinguishing mechanism is deterministic local authority: one
canonical vault, default-deny policy before retrieval, proposal-only assistant
writes, exact owner review, bounded Context Passports, and auditable receipts.

## Operating Context

The web app is served from exact HTTP loopback and connects to the local MEMORI
daemon on the same textual loopback host. The owner first verifies health, then
opens a memory-only authenticated browser session. The P0-WEB-F2B task adds a
read-only Review Inbox over already-verified list/detail contracts; proposal
decisions remain a separate later workflow.

## Capabilities and Constraints

- Canonical files remain authoritative; derived indexes are disposable.
- The current browser owner session never persists, renders, logs, or places the
  bearer in page state, URLs, storage, service workers, or telemetry.
- Review Inbox data is real daemon data only. List rows are content-free; detail
  intentionally reveals one full proposal to the authenticated owner and only
  content-free metadata for related memories.
- F2B is read-only. It must not add approve, edit, reject, merge, supersede,
  expire, delete, arbitrary-route, CLI, or MCP controls.
- The core product must work without an LLM and without outbound network access.
- Plain loopback HTTP is not listener authentication, and MEMORI is not an
  operating-system sandbox or secure-erasure boundary.

## Brand Commitments

The product name is MEMORI. Its voice is compact, candid, calm, and technical.
The incumbent Signal Patchbay system and Meter Bridge composition are binding
for this extension; no Apple branding, assets, proprietary fonts, fake metrics,
or fabricated memory content may be introduced.

## Evidence on Hand

The repository contains strict browser-owner list/detail clients, daemon tests,
the incumbent `DESIGN.md`, the web surface brief, and F1 desktop/mobile evidence.
No real user vault data or testimonials are available and none may be fabricated.

## Product Principles

- Illuminate only what current bounded evidence proves.
- Keep owner authority explicit, temporary, and least-privileged.
- Separate proposed content from approved memory until an audited decision.
- Fail closed on malformed, unavailable, or ambiguous local authority.
- State incomplete product boundaries plainly instead of simulating them.

## Accessibility & Inclusion

All primary actions require semantic controls, visible keyboard focus, at least
44-pixel targets, polite status announcements, responsive desktop/phone layouts,
and light, dark, high-contrast, reduced-transparency, and reduced-motion modes.
