
# Build State

## Current phase
Phase 0 (inspected, decided, documented) **complete**; Phase 1/2/3/4/6/7 core
logic implemented and verified; UI (Phase 1 visual), MCP stdio server (Phase 5),
and Ollama intelligence (Phase 8) are next.

## Last verified revision
Local git; see `git log`. No external push.

## What works (implemented + verified)
- Deterministic default-deny policy firewall, per gate (disabled, policy-expired,
   record-inactive/expired, scope, type, sensitivity ceiling, purpose,
   per-record override, explicit denied scope). — tests: 13
- Identity cannot be spoofed via request input; denied (highly-sensitive) items
   never returned to the caller. — security tests
- Lexical + weighted scoring; stale/superseded penalty; user-confirmed > inferred.
- Token-budgeted Context Passport: hard cap, whole-item omission, inert-data
   guard preamble (prompt-injection does not escape).
- Deterministic content hashing (key-order independent); sensitivity monotonicity.
- Vault: atomic writes, manifest, path containment (macOS /var-symlink-safe),
   spaces/Unicode paths, deletion propagation with non-resurrection from stale
   copies.
- Portable-memory `.mem` L0/L1: deterministic round-trip, tamper rejection,
   oversized rejection, tombstone-first idempotent merge.
- Handoff capsule versioning, content hash, diff, deliverability gate.
- Retrieval benchmark: 200 memories × 50 queries.

## What is incomplete
- Visual UI (Liquid Glass), Fastify daemon + loopback auth/CSRF, MCP stdio bridge,
   Ollama provider, backup envelope, Playwright E2E, axe a11y, Tauri.
- `e2e` and `a11y` test layers: no fixtures yet (honest: report 0/run-0).

## Commands run and results
- `pnpm typecheck` → PASS (tsc -p tsconfig.check.json, 0 errors).
- `pnpm test` → 35/35 PASS (unit + integration).
- `pnpm test:security` → 3/3 PASS.
- `pnpm benchmark` → floors PASS (see docs/benchmark-results.json).

## Benchmark results (real, not invented)
- hit@5 = 0.64, precision@5 = 0.128 (honest; lexical scorer, not tuned).
- p50 = ~0.24ms, p95 = ~0.48ms (lexical, well under the 300ms target).
- Naive control surfaces 9 sensitive items in top-5 → the firewall blocks them.
- FLOORS (all must be 0): sensitive_leak=0, tombstoned_retrieval=0,
   token_budget_violations=0, import_path_traversal_accepted=0. **PASS.**

## Known blockers
- Official Portable Memory conformance fixtures not yet vendored → P1 conformance.

## Security / privacy caveats
- Policies govern access through MEMORI only; they are not an OS sandbox. An
   assistant with same-user shell/filesystem access can read unencrypted vault
   files. No secret values are stored. No outbound network in P0 flows.

## Files changed in latest slice
- packages/{brand,schema,core,policy,retrieval,context,vault,audit,
   portable-memory,inference,config,api-client,ui}/src
- tests/{policy,schema,retrieval,deletion,vault-paths,handoff,
   context-passport,portable-memory}.test.ts
- scripts/{run-tests,lint,format-check,benchmark}.mjs/ts
- docs/*, README, tsconfig.*

## Exact next action
Phase 5: implement `apps/mcp` stdio bridge wrapping `core` (search, preview,
propose_memory, create/read handoff) with the official MCP SDK; add
protocol-cleanliness + identity-spoof + permission integration tests.
