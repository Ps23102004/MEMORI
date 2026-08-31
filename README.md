
# MEMORI

**Your context. Your rules. Every assistant.**

MEMORI is a local-first, user-owned memory control plane for AI assistants. It
maintains one inspectable local memory vault, lets assistants *propose* memory
(read-only by default), lets you preview the exact context and token cost before
sharing, move active project state through controlled handoff capsules, and audit
every access.

> The assistant does not own your memory. You do.

## Status

The local Phase 5A checkpoint provides runnable loopback daemon, official MCP,
CLI, policy-filtered retrieval/preview, and controlled handoff paths. A renewed
Phase 0 audit found that persistence validation, complete record hashing,
deletion propagation, portable file workflows, backup/restore, durable indexing,
the Review Inbox, and the web product were not all complete.

The first repair, P0-1, implements a strict canonical record/policy persistence
gate and has passed two independent C2 reviews. It does not make the remaining
Phase 0 areas complete; deletion propagation is the next audited dependency.

## Quick start

```sh
pnpm install
pnpm setup:browsers # installs the pinned Chromium used by mandatory verify
pnpm typecheck
pnpm test        # nonempty unit + security + integration suite
pnpm benchmark   # writes docs/benchmark-results.json
```

See `docs/` for the evidence-backed architecture, threat model, data model,
privacy, recovery, accessibility, and portable-memory status. Design documents
for unfinished features are not implementation evidence.
