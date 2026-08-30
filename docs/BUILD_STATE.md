# Build State

## Current phase

Phase 5A recovery is checkpointed at `80331ce`. The renewed Phase 0 audit found
that malformed persisted records and policies could cross the canonical boundary,
record hashing omitted authorization-relevant fields, and the policy engine did
not fail closed for every malformed value or missing purpose. `P0-1` implements
that first dependency and has **DUAL INDEPENDENT C2 REVIEW PASS**. It does not
complete deletion, portable file workflows,
backup/restore, durable indexing, Review Inbox, or web work.

## Current revision and working tree

- Branch: `main`
- P0-1 base checkpoint: `80331ce`
- This document is part of the reviewed P0-1 checkpoint. Generated `dist`
  artifacts remain ignored.

## P0-1 implemented / dual independent C2 review PASS

- `MemoryRecordV1.contentHash` is now the canonical SHA-256 of every persisted
  DTO field except the hash itself; array order is significant.
- Strict exact record and assistant-policy validators enforce bounded safe IDs,
  plain accessor-free data structures, nested shapes, arrays, numbers, enum
  domains, canonical timestamps, policy literals, the imported/inferred
  sensitivity floor, and the complete record DTO byte ceiling. Global records
  omit a scope ID; every non-global record scope requires one.
- Assistant policies enforce the aggregate compact JSON byte ceiling after all
  field checks. Policy creation also caps the exact pretty persisted form before
  policy, credential, manifest, or audit mutation and writes that checked string.
- Daemon recovery uses bounded fatal-UTF-8 no-follow regular-file reads and admits
  only hash-, filename-, and vault-bound records. Invalid record candidates are
  quarantined with fixed metadata and collision-safe, non-overwriting names when
  the candidate is a regular file or symbolic link; invalid or
  filename-mismatched policies are skipped fail-closed.
- Durable writes are validated before mutation, rehashed over the complete DTO,
  and rejected before canonical/history mutation if either compact DTO or
  rendered Markdown exceeds the byte ceiling. The rebuildable lexical
  projection requires a bounded no-follow strict manifest/trusted vault identity and excludes
  schema-, hash-, filename-, and vault-invalid records.
- The policy engine validates both inputs defensively, denies invalid values and
  undeclared purpose, treats `allowedScopes` as an allow-list for global records,
  binds project records to the effective request/default project, and enforces
  record `allowedProjectIds`. Owner authority paths remain separate.
- The owner HTTP record route treats optional `contentHash` input as
  non-authoritative: it validates through a known-valid placeholder and always
  persists the daemon-recomputed complete-record hash.
- Compatibility is explicit: legacy partial-hash records are rejected and need
  owner repair or a future migration; P0-1 performs no silent migration.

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
- Pinned Prettier checks an explicit deterministic maintained scope and fails on drift; P0-1 expands it to 120 files by adding one focused test file.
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

## Current P0-1 command evidence

- `pnpm typecheck` — **PASS**.
- `pnpm lint` — exit 0; the narrow custom source-pattern scan remains **PARTIAL** rather than a general lint claim.
- `pnpm format:check` — **PASS** over 120 explicitly selected files.
- Test discovery — exactly 15 sorted test files under `tests/`.
- `pnpm test:unit` — **PASS**, 63/63.
- `pnpm test:integration` — **PASS**, 57/57.
- `pnpm test:security` — **PASS**, 77/77; an isolated run left its exact temporary root empty.
- `pnpm test` — **PASS**, 113/113.
- `pnpm verify` — **PASS**, including build plus the nonempty built-artifact E2E.

The built E2E was rerun for P0-1 and passed for the daemon, CLI, official MCP,
and handoff worker. The final P0-1 build emitted:

- five sorted executable artifacts:
  - CLI `32,352` bytes — `c60a269966444661c6bb423ac65e3e5fe31049343a5135c3e675dcec883ca749`
  - handoff worker `19,461` bytes — `2b5088c5dfe13c1e49a7b024d7edaa3dde286897784a76f58fed97f8bcbdc0ff`
  - daemon library `809,972` bytes — `11a8056488438014706e360651a802297312b7fe7e87777b583ceb101e2a3d17`
  - daemon server `809,073` bytes — `e70922882b796a38d9f2e6dcba3356a43fb9fb6426783a4ec1f5c078ef9a9059`
  - MCP `1,282,937` bytes — `a6c4e7063872cc66987d593955008b59b60109839a943eb6225a766daf3500ea`
- The web accessibility gate remains truthfully empty/nonzero at 0/0.

## Security and privacy caveats

- Policies govern only access through MEMORI; this is not an operating-system sandbox.
- Authorized handoff delivery and active-handoff preview, denied-existence noninterference, proposal isolation, and official MCP lifecycle are proven for the current daemon/MCP paths. Complete deletion propagation remains unproven.
- Persisted handoff rejection deliberately leaves invalid entries in place because Node exposes no safe descriptor-relative rename/unlink primitive; every later load re-rejects them. Directory/aggregate/worker limits reject the complete handoff set, and unsupported no-follow platforms fail closed.
- Current filtered security cleanup is proven under an isolated temporary root; remaining negative-path coverage is concentrated in incomplete import, backup/restore, and deletion propagation.
- No P0 claim of encrypted backup, physical flash erasure, third-party log deletion, or official Portable Memory conformance is supported.

## Files changed in the current P0-1 tree

P0-1 is limited to canonical schema/hash validation, policy defense in depth,
daemon record/policy recovery and record writes, lexical projection validation,
focused tests/fixture alignment, and the directly relevant truth-state documents.

## Exact next implementation action

Implement P0-2: repair the audited tombstone-first daemon deletion transaction
and prove non-resurrection across the currently implemented retrieval, projection,
handoff, and audit paths. Do not treat portable-memory object/file workflows,
backup/restore, durable FTS, Review Inbox, or web/accessibility as complete.
