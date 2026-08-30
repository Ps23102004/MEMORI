# Build State

## Current phase

Phase 5A recovery is **COMPLETE**. `P5A-1` through `P5A-5D` restored and hardened the shared wire contract, test infrastructure, API client, daemon credential/HTTP boundary, official MCP adapter, CLI/configuration, handoff delivery/loader, and active-handoff preview. `P5A-8` emits deterministic runnable daemon/MCP/CLI/worker artifacts, enforces a real formatter gate, runs a nonempty built-process E2E smoke, and updates the architecture/security/privacy boundary documents. Two independent read-only reviews passed with no required corrections; the commit carrying this state is the local Phase 5A checkpoint.

## Current revision and working tree

- Branch: `main`
- Recovery baseline HEAD: `827801e`
- The authoritative recovery tree is preserved in the local Phase 5A checkpoint; generated `dist` artifacts remain ignored and reproducible from source.

## Verified product state

### PASS

- P5A-1 canonical operation-specific wire types and current API-client method names.
- Public wire requests contain no caller identity, credential, policy, or authorization-time controls.
- Assistant receipt summaries exclude denied IDs/counts/reasons; full owner receipts retain owner-only evidence and record purpose/project/query hash.
- Assistant token/item requests cannot widen authenticated policy limits.
- Proposal results use their own `kind: "propose"`, remain pending, expose no candidate IDs, and use event audit rather than fabricated access receipts.
- Deterministic policy-engine unit cases for disabled/expired assistants, record status, scope, type, sensitivity ceiling, purpose, record override, and denied scope.
- Lexical ranking unit cases and whole-item token-budget composition.
- Stable canonical hashing and sensitivity monotonicity unit cases.
- Core handoff version/hash/deliverability primitives (not daemon authorization).
- Core tombstone non-resurrection fixture and portable-memory object-bundle checksum/idempotence fixtures.
- Paths-with-spaces and basic traversal containment unit cases.
- Proposal persistence is separated from approved memory in the current daemon authority.
- Daemon strict request schemas reject public `nowIso` fail-closed.
- Production API-client construction uses credential files only; exact loopback URL validation includes bracketed IPv6 and refuses redirects before a second request or body resend.
- API-client timeout/cancellation classification, descriptor-checked token files, bounded streaming UTF-8 decoding, response caps, malformed-envelope rejection, sanitized errors, and no automatic mutation retry are independently verified.
- Daemon credentials use 32 random bytes, exact POSIX 0700/0600 storage, bounded nofollow reads, digest-only SHA-256 entries, all-entry `timingSafeEqual`, duplicate-secret denial, fresh caller copies, and reload-based rotation.
- Daemon HTTP binds only exact loopback hosts; validates Host and configured Origin exactly; issues bounded, expiring, owner-only, single-use CSRF state; reloads canonical credentials per request; applies one strict path-safe identifier contract before filesystem-backed dispatch; bounds and fatally decodes requests; caps responses; sanitizes errors; and shuts down idempotently with signal-listener, clean-marker, socket, and port-release evidence.
- Production MCP uses official SDK server/stdio lifecycle, exactly four strict assistant tools, bounded input/output, SDK cancellation propagation, protocol-only stdout, fixed stderr diagnostics, token-file-only configuration, and a fresh daemon-owned identity proof before dispatch. Separate daemon and MCP subprocesses pass the official SDK client flow and shut down cleanly.
- CLI help/version/status/diagnostics/verify/rebuild/assistant setup/config and safe daemon description are strict and process-tested. Generic and Qwen `mcpServers.memori` descriptors contain only command, arguments, assistant ID, loopback daemon URL, and token-file path; they launch the official MCP server without exposing token content.
- Controlled handoff reads enforce exact target, project, purpose, enabled/expiry policy, canonical approved-or-consumed deliverability, capsule expiry, canonical integrity, per-record policy, item count, and token budget gates. Authorized projections contain only delivered references and carry a recomputed hash; unavailable cases are assistant-indistinguishable while owner receipts retain hashed selectors and redaction evidence.
- Persisted handoff files are loaded through a bounded inode-anchored child process with no-follow regular-file reads, fatal UTF-8, canonical filename/ID and duplicate checks, aggregate directory/byte/output/time limits, strict ordered parent protocol validation, and complete-write handling. Ancestor swaps, floods, malformed files, links, aliases, duplicates, and worker failures all fail closed without changing external targets.
- Context preview can include the latest authorized requested/default-project handoff through the official MCP flag. Preview and explicit read share canonical selection; default-project record filtering/header/receipt metadata agree; consumed capsules retain canonical deliverability; unauthorized capsules do not influence the response; and the 40,000-byte UTF-8 passport ceiling omits whole memory/handoff items without Markdown/structure/hash drift.
- Pinned esbuild emits five executable Node 22 ESM artifacts for daemon library/server/worker, official MCP, and CLI. Two consecutive builds produce the same sorted byte/hash manifest and reject repository paths in artifacts.
- Package `main`, `bin`, `build`, and `start` fields resolve the emitted entries; source tests use an explicit source-only export condition so test behavior does not depend on stale `dist` state.
- Pinned Prettier checks an explicit 119-file production/test/script/doc/config scope and fails on drift.
- The nonempty built-artifact E2E starts an OS-port-assigned daemon with a path-containing-spaces vault, creates real owner/assistant/handoff state, runs the executable CLI, initializes the built official MCP through its SDK client, delivers an active handoff through the emitted worker, and proves clean signal shutdown, port release, and process cleanup.

### PARTIAL

- Retrieval/index: deterministic in-memory lexical ranking exists. `packages/index` is a thin re-export, search does not use a real SQLite/FTS projection, and projection updates are disconnected from durable writes.
- Deletion: tombstone-first primitives exist, but the daemon path can fail before canonical/index removal and does not prove every retrieval/export/handoff/cache path.
- Portable memory: deterministic in-memory object bundle seam exists; safe archive extraction, full manifest/JSONL handling, official conformance, and file-level `.mem` workflows do not.
- Benchmark: runs 200 records and 50 queries with four reported zero floors, but several metrics/floors are incomplete or hard-coded and the command rewrites a tracked artifact.

### FAIL

- Accessibility remains honestly unavailable: there is no web application or accessibility fixture, and `pnpm test:a11y` exits nonzero at 0 selected tests.

### UNKNOWN / not implemented

- Review Inbox decision lifecycle.
- Backup/restore workflow.
- Real web application and browser auth/CSRF integration.
- Accessibility fixtures, axe, keyboard, and responsive screenshots.
- Optional Ollama integration.
- Tauri packaging (post-P0 only).

## Current command evidence

- `pnpm typecheck` — **PASS** from the final P5A-8 formatted tree; `tsc --showConfig` proves 17 effective aliases and includes current package/app/test/script TypeScript, including the benchmark.
- `pnpm lint` — exit 0; narrow custom core source-pattern scan only, recorded **PARTIAL** rather than a general lint claim.
- `pnpm format:check` — **PASS** over the explicit 119-file Prettier scope.
- `pnpm test:unit` — **PASS**, 52/52.
- `pnpm test:integration` — **PASS**, 50/50 current assertions.
- `pnpm test:security` — **PASS**, 60/60 current assertions; an isolated run left its temporary root empty.
- `pnpm test` — **PASS**, 95/95 current assertions.
- `pnpm test:e2e` — **PASS**, one nonempty built daemon/CLI/official-MCP/handoff-worker process smoke.
- `pnpm test:a11y` — exit 1 at 0/0; **FAIL/EMPTY**, not PASS.
- `pnpm benchmark` — exit 0; 200 memories, 50 queries, Hit@5 0.64, Precision@5 0.128, p50 0.341 ms, p95 0.785 ms; four currently implemented floors reported zero. This is not yet a release benchmark PASS.
- `pnpm build` — **PASS**, five sorted executable artifacts; consecutive builds have identical byte counts and SHA-256 hashes.
  - CLI `32,352` bytes — `c60a269966444661c6bb423ac65e3e5fe31049343a5135c3e675dcec883ca749`
  - handoff worker `19,374` bytes — `4ab3b160eb0f8eb38480939458e4ed4b82c4f077e15fd9d98abbd09d76e42bc3`
  - daemon library `781,117` bytes — `7d29c8ae9c3bc61bd8ec8d7ebcdf2ff902121a69fdcc672dbc1a39c44c476ca2`
  - daemon server `780,218` bytes — `fc8273920e6d66790228f62d8b6e2fd958ffaf182ee241a56157576c6709d929`
  - MCP `1,282,937` bytes — `a6c4e7063872cc66987d593955008b59b60109839a943eb6225a766daf3500ea`
- `pnpm verify` — **PASS** for the current non-web product scope: typecheck, narrow lint, real format check, build, 95-test source suite, and nonempty built E2E. Accessibility remains a separate honest nonzero-empty gate until a web application exists.
- `pnpm exec tsc --showConfig -p tsconfig.check.json` — 17 aliases are effective and current package/app/test/script sources are included.

## Security and privacy caveats

- Policies govern only access through MEMORI; this is not an operating-system sandbox.
- Authorized handoff delivery and active-handoff preview, denied-existence noninterference, proposal isolation, and official MCP lifecycle are proven for the current daemon/MCP paths. Complete deletion propagation remains unproven.
- Persisted handoff rejection deliberately leaves invalid entries in place because Node exposes no safe descriptor-relative rename/unlink primitive; every later load re-rejects them. Directory/aggregate/worker limits reject the complete handoff set, and unsupported no-follow platforms fail closed.
- Current filtered security cleanup is proven under an isolated temporary root; remaining negative-path coverage is concentrated in incomplete import, backup/restore, and deletion propagation.
- No P0 claim of encrypted backup, physical flash erasure, third-party log deletion, or official Portable Memory conformance is supported.

## Files changed in the current recovery tree

See `git status --short`. The authoritative recovery work remains under `packages/api-client`, `apps/daemon`, `apps/mcp`, `apps/cli`, `packages/index`, `tests`, root TypeScript/test/build/format configuration, and the durable state documents. P5A-8 also applies the declared 119-file Prettier scope; that large mechanical formatting diff is intentional and is covered by the semantic gates above.

## Exact next implementation action

Audit every Phase 0 product, architecture, threat, data-model, deletion, recovery, accessibility, portable-memory, ADR, acceptance, and build-state requirement, then resume implementation from the earliest failing P0 dependency.
