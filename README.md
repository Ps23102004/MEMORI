
# MEMORI

**Your context. Your rules. Every assistant.**

MEMORI is a local-first, user-owned memory control plane for AI assistants. It
maintains one inspectable local memory vault, lets assistants *propose* memory
(read-only by default), lets you preview the exact context and token cost before
sharing, move active project state through controlled handoff capsules, and audit
every access.

> The assistant does not own your memory. You do.

## Status
Phase 0/1: a verified, offline-deterministic core (schemas, policy firewall,
lexical + weighted retrieval, token-budgeted Context Passport, vault + deletion
propagation, portable-memory export/import) with a passing type-check and 35 unit
and security tests, plus a real retrieval benchmark.

## Quick start
```sh
pnpm install
pnpm typecheck
pnpm test        # 35 unit + security + integration
pnpm benchmark   # writes docs/benchmark-results.json
```

See `docs/` for products, architecture, threat model, data model, privacy,
recovery, accessibility, and portable-memory status.
