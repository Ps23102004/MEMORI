# Build State

## Current phase

Phase 5A recovery is checkpointed at `80331ce`. The renewed Phase 0 audit found
that malformed persisted records and policies could cross the canonical boundary,
record hashing omitted authorization-relevant fields, and the policy engine did
not fail closed for every malformed value or missing purpose. `P0-1` implements
that first dependency and has **DUAL INDEPENDENT C2 REVIEW PASS**. `P0-2-C2`
implements the next bounded deletion-propagation correction and also has
**DUAL INDEPENDENT C2 REVIEW PASS**. `P0-3A-C1` now implements the bounded canonical
portable-memory `0.2` object contract and has **DUAL INDEPENDENT C1 REVIEW PASS**.
`P0-3B-C2` implements the bounded internal regular-file container corrections and
has **DUAL INDEPENDENT C2 REVIEW PASS**. `P0-3C0-C2` implements the strict owner-only
vault-state/export-plan/export-commit and import-preview foundation and has
**DUAL INDEPENDENT C2 REVIEW PASS**. `P0-3C1` implements bounded owner-approved
same-vault transactional import, deterministic roll-forward recovery, startup
recovery, and import/read/mutation barriers and has **DUAL INDEPENDENT REVIEW
PASS**. It does not complete public portable routes, cross-vault rewrite,
backup/restore, durable indexing, Review Inbox, or web work.

## Current revision and working tree

- Branch: `main`
- P0-2 base checkpoint: `aef244b`
- P0-3A base checkpoint: `cea851b`
- P0-3B base checkpoint: `f2e64dc`
- P0-3C0 base checkpoint: `33c142d`
- This document records P0-3C1 dual independent review PASS.
  Generated `dist` artifacts remain ignored.

## P0-3C1 implemented / dual independent review PASS

- Owner-only same-vault import commit requires exact approval of an issued preview,
  rechecks the external file and strict current vault state, and independently
  derives the complete action/conflict set before admitting a durable intent.
  Recovery reconstructs and rederives the same plan from private staged authority;
  forged omissions, substitutions, extra actions, post-state changes, zombie
  resurrection, invalid updates, and sensitivity downgrades fail closed.
- Exact 0700 transaction directories and 0600 files hold the staged incoming
  container, affected prior canonical bytes, full prior inventory, raw tombstone
  sequence, and a canonical bounded journal. The journal permits at most 128 rows
  and 8 MiB, each row at most 256 KiB, and a plan at most 512 actions.
- Exact preflight validates the final strict loader output, including the complete
  retained and rendered canonical record set, full prior and appended tombstone
  log, strict future manifest, 10,000-record ceiling, 64 MiB output ceiling, and
  64 MiB projection ceiling before the point of no return.
- Tombstone-first publication orders tombstones, history, canonical add/update/
  delete, projection, manifest, then the commit marker. Recovery recognizes only
  exact durable prefixes, resumes without duplicate tombstones, and is idempotent
  across repeated startup recovery.
- Authority opens transaction state before any create/repair path, synchronously
  recovers before server credentials/listen, drains active reads, and serializes
  all mutations. Already admitted work finishes before import freshness is tested.
  Cleanup-pending state permits committed reads but blocks a subsequent import.
- Partial journal tails and ambiguous unrecorded stages or temporary residues are
  preserved and rejected rather than pattern-deleted. Cleanup authority is limited
  to an exact captured inode or a journal-authorized completed transaction.
- Bounded checkpoints retain opaque latest-transaction recovery continuity and a
  prior journal hash; they are not a complete reconstructable semantic import audit.
- There is deliberately no public HTTP/wire/API-client/CLI/MCP/web portable route,
  cross-vault rewrite, automatic secret scanner, archive/extraction/streaming,
  encryption, backup/restore, multi-daemon coordination, or official-conformance
  claim in P0-3C1.

## P0-3C0-C2 implemented / dual independent review PASS

- The daemon has one strict read-only portable vault-state loader. It validates
  the manifest, every canonical record including non-active records, and the
  complete strict tombstone rows through bounded fatal-UTF8 no-follow reads with
  stable root/directory/file identities. Preview never quarantines or repairs.
  Canonical `memories/` and `audit/` directories are mandatory, the manifest,
  records, and tombstone log share a running 64 MiB raw-byte budget, and raw
  tombstone row order plus sorted first-row authority are integrity-bound.
  Missing tombstone-file authority is accepted only after repeated leaf absence
  and exact opened-audit-directory revalidation; leaf disappearance fails closed.
- Owner-only Authority methods implement export preview, approval-bound external
  export commit, and import preview under the existing in-process memory mutation
  queue. Exact own-data input validation rejects inherited/accessor/symbol/
  non-enumerable/unknown forms before property reads. Issued-plan authority binds
  exact source/destination/output, a realpath/device/inode/leaf location, and the
  complete returned review bundle hash; export plans are consumed only after success.
- The issued-plan cache retains bounded authority metadata and normalized
  owner-supplied export extension data. That reviewed extension can contain
  arbitrary owner strings, including path-like strings. The cache does not
  internally add source/destination paths or retain review/full memory bundles;
  it evicts oldest entries at 16 plans or 2 MiB canonical logical bytes.
- Export includes active non-tombstoned records and memory tombstones only,
  returns the exact review bundle, requires explicit owner secret-review
  confirmation, revalidates before publication, and leaves the vault byte-for-byte
  unchanged. Confirmation is not secret scanning or a secret-free claim.
- Same-vault import preview computes deterministic tombstone-first create/update/
  delete/tombstone actions, retains lower versions, deduplicates equal hash/version,
  and reports bounded conflicts for equal-version ambiguity, sensitivity downgrade,
  non-active local collisions, cross-key tombstone IDs, and more than 512 actions.
- There is deliberately no import commit, transaction staging/journal, recovery,
  or public HTTP/wire/API-client/CLI/MCP/web portable route in P0-3C0-C2.

## P0-3B-C2 implemented / dual independent review PASS

- One frozen 32-byte big-endian header identifies internal format version 1 and
  frames exactly the canonical manifest, record JSONL, and tombstone JSONL
  payloads. Exact total length and byte-for-byte reserialization reject missing,
  reordered, altered, noncanonical, and trailing data.
- The physical manifest contains only reviewed object authority plus fixed
  `internal/non-official` conformance metadata. Fatal UTF-8, JSON/JSONL,
  per-row/count/section/file limits, checksum validation, and all semantic rules
  route through `validateBundle`.
- The read/write API separates one existing directory from one strict `.mem`
  leaf, rejects path/separator/control/Windows-reserved forms, requires no-follow
  directory and regular-file descriptors, and checks stable identities.
- Exclusive output is serialized before mutation, written completely to a
  same-directory private 0600 file, fsynced, atomically published without
  replacement through a hard link, directory-fsynced, and full-identity/byte
  verified. Private input/output byte copies do not alias caller or pooled
  backing storage. Zero, fractional, and overreported I/O counts fail closed.
  Pre/post-link same-inode mutation and post-link target replacement have
  deterministic evidence; cleanup authority remains the original temp inode,
  so a replacement is preserved and only owned state is removed.
- Successful reads and writes require successful checked closure of every owned
  file and parent descriptor. A first close failure reports a fixed failure after
  one bounded retry; earlier errors remain primary. A write-parent close failure
  reopens only the same verified parent inode and rolls back only owned output.
- This remains an internal regular file, not ZIP/TAR or an official archive.
  It performs no extraction, streaming parse, vault mutation, transactional
  import, secret review, encryption, backup/restore, or daemon/CLI integration.
  The pathname-based API therefore requires a trusted, cooperatively controlled
  directory. Same-user ancestor swaps and mutation after the finite final
  verification point remain unclaimed because Node lacks `openat`/`linkat` and
  MEMORI is not an OS sandbox. A later read revalidates the complete file.

## P0-3A-C1 implemented / dual independent review PASS

- The in-memory portable object contract is now `memori-portable/0.2`; `0.1`
  inputs are rejected rather than silently migrated.
- Validation returns a fresh, ordinal-key-normalized bundle and rejects
  accessors, symbols, sparse arrays, custom prototypes, cycles, non-JSON values,
  unknown fields, noncanonical dates, mismatched vaults/counts/order, invalid
  records or tombstones, contradictions, and stale checksums.
- Canonical recursive-key JSON, final-LF JSONL rows, exact SHA-256 component
  checksums, UTF-8 per-component limits, and a running 64 MiB aggregate budget
  make output independent of caller object and array insertion order.
- Export charges memory tombstones, retained active/non-tombstoned records, and
  extension bytes incrementally, so an over-limit prefix rejects before a later
  invalid row. Omitted valid records remain validated but uncharged.
- Unpaired surrogate code units in field names reject before sorting/access;
  canonical key byte accounting remains exact, and the exported safety-limit
  object is frozen against runtime mutation.
- Two fresh reviewers independently reproduced the former aggregate-order and
  escaped-key attacks, verified that both now fail closed, and returned PASS.
- Export validates every source record before omitting valid inactive or
  memory-tombstoned records. Direct bundles contain active records and memory
  tombstones only.
- Merge is fresh and deterministic: cross-vault input is rejected, memory
  tombstones always win, handoff tombstones remain kind-isolated, local
  tombstone metadata wins a repeated authority key, and record version/hash
  conflicts fail closed.
- This slice is only the object seam. It does not implement a `.mem` archive,
  streaming parsing, extraction/link/path defense, transactional vault import,
  cross-vault rewrite, secrets detection, encryption, official conformance,
  backup/restore, or unknown resource-kind preservation.

## P0-2-C2 implemented / dual independent review PASS

- Owner deletion appends one fsynced memory tombstone before physical cleanup;
  retries do not duplicate it and complete canonical/projection cleanup after a
  partial failure.
- The owner HTTP result reports whether this attempt tombstoned, found an
  existing tombstone, removed canonical data, purged the projection, or still
  needs cleanup. A known valid canonical record contributes its content hash to
  the tombstone.
- Canonical Markdown cleanup parses the actual frontmatter-wrapped persisted
  form and rejects symlink/nonregular candidates without following their
  targets. The disposable projection rebuild receives the complete persisted
  tombstone set.
- Tombstoned records are absent immediately from active records. Persisted
  handoffs with top-level or decision references to a tombstoned memory are
  suppressed before explicit/latest/preview selection for assistants and owner;
  capsule files remain as evidence.
- Deterministic tests cover append-before-cleanup failure, canonical and
  projection cleanup failure/resume, stale hash-valid restoration, two
  independent tombstones, absent/already-deleted idempotence, owner HTTP output,
  direct reads, and the official SDK MCP process path.
- Tombstone authority is exact and bounded: safe identifiers, canonical dates,
  lowercase hashes, exact fields, duplicate-ID rejection, and first committed
  target rows. Tombstone, receipt, and event JSONL reads are size/row/count
  bounded and fatal-UTF-8; only an uncommitted final fragment is recoverable.
- Audit storage uses no-follow descriptor checks and controlled POSIX 0700/0600
  modes. Appends write completely, fsync, and roll back an in-process partial
  write before a retry.
- Record, handoff, and deletion mutations share one in-process serialization
  tail. Tombstoned IDs cannot be rewritten or newly referenced at the top level
  or within handoff decisions, before any durable mutation.
- Owner rebuild publication shares that serialization. A rebuild that captured
  pre-deletion state cannot overtake and overwrite the tombstone-aware projection
  published by a queued deletion; the deterministic race regression retains a
  valid canonical file through injected cleanup failure and proves the final
  projection still omits the deleted ID.
- Projection replacement uses an exclusive same-directory temporary file,
  complete write and fsync, directory/inode checks, and rename; a projection
  symlink is replaced as a link object and an index-directory symlink is rejected.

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
- Core tombstone non-resurrection fixture and the strict P0-3A-C1 portable-memory
  `0.2` object-contract regressions.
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
- Pinned Prettier checks an explicit deterministic maintained scope and fails on drift; P0-2 expands it to 121 files by adding one focused test file.
- The nonempty built-artifact E2E starts an OS-port-assigned daemon with a path-containing-spaces vault, creates real owner/assistant/handoff state, runs the executable CLI, initializes the built official MCP through its SDK client, delivers an active handoff through the emitted worker, and proves clean signal shutdown, port release, and process cleanup.

### PARTIAL

- Retrieval/index: deterministic in-memory lexical ranking exists. `packages/index` is a thin re-export, search does not use a real SQLite/FTS projection, and projection updates are disconnected from durable writes.
- Deletion: P0-2-C2 covers the current daemon, projection, handoff, and official MCP
  paths and passed two independent reviews. Production export/import,
  backup/restore, cache, vector, and durable FTS paths do not exist and are not
  claimed.
- Portable memory: P0-3A-C1 provides the reviewed object authority. P0-3B-C2 adds a
  deterministic bounded internal regular `.mem` file and descriptor-checked
  exclusive filesystem I/O with dual independent review PASS. Archive extraction, streaming
  parsing, transactional vault import, secrets checks, encryption, backup, and
  official conformance do not exist.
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

## Current P0-3C1 command evidence

- `pnpm typecheck` — **PASS**.
- `pnpm lint` — exit 0; the narrow custom source-pattern scan remains **PARTIAL** rather than a general lint claim.
- Authoritative scoped formatting and `git diff --check` — **PASS** for every
  tracked P0-3C1 file. The global format command is blocked only by unrelated,
  untracked `apps/mcp/src/bridge.ts`, which this slice does not modify or stage.
- Test discovery — exactly 18 sorted test files under `tests/`.
- `pnpm test:unit` — **PASS**, 102/102.
- `pnpm test:integration` — **PASS**, 108/108.
- `pnpm test:security` — **PASS**, 159/159; an isolated run left its exact
  temporary root empty.
- `pnpm test` — **PASS**, 193/193 unique assertions.
- P0-3C1 has two fresh independent PASS verdicts after adversarial corrections.
  `pnpm verify` and the built daemon/CLI/official-MCP/handoff-worker E2E pass,
  and the two builds within that gate emitted identical artifact hashes.
- `pnpm test:a11y` remains a truthful exit-1 failure at 0/0 because no web
  application or accessibility fixture exists.

The built E2E was rerun for P0-3C1 and passed for the daemon, CLI, official MCP,
and handoff worker. Its two builds emitted the same deterministic artifacts:

- five sorted executable artifacts:
  - CLI `32,352` bytes — `c60a269966444661c6bb423ac65e3e5fe31049343a5135c3e675dcec883ca749`
  - handoff worker `19,461` bytes — `2b5088c5dfe13c1e49a7b024d7edaa3dde286897784a76f58fed97f8bcbdc0ff`
  - daemon library `1,002,025` bytes — `337ded65976b343fd0db3fd31d3e44912a0a3e21cb720d29f821ce3e733f7b45`
  - daemon server `1,000,974` bytes — `d2d10075f53c6cda572e0bc716496c5803b3c46b67b1a78690da5aac9d3656da`
  - MCP `1,282,937` bytes — `a6c4e7063872cc66987d593955008b59b60109839a943eb6225a766daf3500ea`
- The web accessibility gate remains truthfully empty/nonzero at 0/0.

## Security and privacy caveats

- Policies govern only access through MEMORI; this is not an operating-system sandbox.
- Authorized handoff delivery and active-handoff preview, denied-existence noninterference, proposal isolation, and official MCP lifecycle are proven for the current daemon/MCP paths. P0-2-C2 adds dual-reviewed current-path tombstone propagation, strict bounded journal authority, safe serialized projection replacement, stale-rebuild prevention, and zombie-write rejection; nonexistent future storage/export paths remain unclaimed.
- Persisted handoff rejection deliberately leaves invalid entries in place because Node exposes no safe descriptor-relative rename/unlink primitive; every later load re-rejects them. Directory/aggregate/worker limits reject the complete handoff set, and unsupported no-follow platforms fail closed.
- Current filtered security cleanup is proven under an isolated temporary root; remaining negative-path coverage is concentrated in incomplete import and backup/restore plus storage surfaces not yet implemented.
- Audit journals intentionally fail closed at fixed bounds and do not rotate.
  Memory mutations are serialized only within one Authority instance; separate
  daemon writers are not coordinated. Descriptor checks reduce but do not claim
  containment of a malicious same-user vault-ancestor swap; pathname-based
  portable file operations require a trusted, cooperatively controlled directory.
- No P0 claim of encrypted backup, physical flash erasure, third-party log deletion, or official Portable Memory conformance is supported.

## Files changed in the current P0-3C1 tree

P0-3C1 is limited to daemon Authority/transaction/server integration, one focused
portable transaction test, and the directly relevant portable/truth-state
documents. The unrelated untracked MCP bridge is explicitly excluded.

## Exact next implementation action

Implement the next bounded public portable integration slice across the shared
wire contract, loopback HTTP, API client, CLI, and official MCP while preserving
owner-only commit authority. Do not expand it into archive extraction,
backup/restore, encryption, automatic secret detection, cross-vault rewrite,
official conformance, multi-daemon coordination, durable FTS, Review Inbox, or
web/accessibility work.
