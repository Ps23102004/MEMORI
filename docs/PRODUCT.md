# MEMORI — Product

## Problem

AI assistants fragment a person's durable context across many siloed, opaque
memory stores the user cannot compare, correct, or revoke. There is no single
inspectable, user-owned place to see what each assistant knows, why, and from
where.

## Target users

- **Primary:** technical / AI-heavy individuals who run several assistants and
  want continuity without granting every assistant unrestricted recall.
- **Secondary:** privacy-conscious people who want an understandable place to
  review, correct, export, and revoke what AI tools remember.

## The defensible wedge (spec §2)

Not another "vector DB + automatic extraction" clone. MEMORI centers the layer
those products under-emphasize:

- Memory Firewall (default-deny, per-assistant, deterministic)
- Context Passport (preview the exact payload + cost before sharing)
- Auditable Handoffs (move project state, not the whole vault)

Six differentiators: read-only-by-default writes, least-privilege policies,
exact context preview, handoff capsules, access receipts, open portability.

## Principles (in order)

1. User control beats autonomous convenience.
2. Local usefulness beats cloud scale.
3. Clear provenance beats mysterious personalization.
4. Least privilege beats "share everything".
5. Approved durable memory beats indiscriminate chat hoarding.
6. Source text is authoritative; embeddings/indexes are disposable.
7. Corrections and boundaries outrank inferred preferences.
8. A small truthful feature beats a polished fake feature.
9. Deletion propagates through every derived retrieval path.
10. The UI is calm, premium, and obvious — not cyberpunk.
11. No LLM enforces authorization; deterministic code does.
12. No vendor owns the memory format permanently.

## Scope

**P0 (MVP):** local vault, manual capture, versioned memory records, FTS/lexical
search, proposal-only assistant writes + Review Inbox, default-deny policies,
Context Passport + token budget, MCP stdio server, assistant setup wizard,
Handoff Capsules, Access Receipts + Activity view, conflict/dupe/stale handling,
deletion propagation, deterministic backup/restore, `.mem` import/export,
responsive Liquid Glass-themed UI, full test layers, complete docs.

**P1:** optional Ollama intelligence, Obsidian import, official export adapters,
scheduled review, multi-vault, encrypted envelopes, Tauri desktop, global hotkey.

**P2:** browser extension, mobile, E2E sync, shared team vaults.

## Non-goals (P0)

No general chat app; no cloud/API-keys/telemetry; no silent memory mutation;
no password/key/seed/credential storage; no claim that revocation erases
another assistant's logs; no physical SSD secure-erase claims.

## Success metrics

All five MVP security floors = 0 (sensitive leak, tombstone retrieval,
token-budget violation, path-traversal acceptance). FTS p95 < 150ms at 10k
records; context preview p95 < 300ms (lexical). Measured, not asserted.
