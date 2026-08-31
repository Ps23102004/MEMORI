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
PASS**. `P0-3C2` adds the bounded configured-root owner-only wire, loopback HTTP,
API-client, CLI, status, and recovery integration and has **DUAL INDEPENDENT
REVIEW PASS**. It does not add a portable assistant MCP tool or complete
cross-vault rewrite, restore, durable indexing, Review Inbox, or web work.
`P0-4A` implements the exact access-receipt/supported-event audit prerequisite
and deterministic bounded backup object/fixed-byte codec and has **DUAL
INDEPENDENT REVIEW PASS**. `P0-4B` implements strict live-vault loading,
descriptor-bound private backup-directory migration, an Authority-wide
in-process snapshot barrier, and exclusive `.mbak` publication and has **DUAL
INDEPENDENT REVIEW PASS**. `P0-4C` implements absent-destination isolated restore,
durable roll-forward recovery, strict byte-identical verification, and startup
fail-closed integration and has **DUAL INDEPENDENT REVIEW PASS**. Public owner
backup/restore routes and workflows are implemented by `P0-4D`, together with a
durable prepared-plan registry and a fresh built restored-daemon proof. The
independent review is **PASS** after correcting the macOS canonical-root test
fixture; no material production blocker remained.
`P0-WEB-F0` now supplies the first truthful browser surface: a credential-free
exact-loopback `GET /health` client, the responsive Signal Patchbay/Meter Bridge
Home/Vault Status UI, a real deterministic web build and exact-loopback server,
nonempty accessibility contracts, and inspected real-daemon browser evidence.
The impeccable finish review returned **PASS** after one correction round for
contrast, first-viewport ledger placement, distinct failures, and mobile route
illumination. Owner credentials, mutations, Review Inbox, and all later screens
remain deliberately locked.

## Current revision and working tree

- Branch: `main`
- P0-2 base checkpoint: `aef244b`
- P0-3A base checkpoint: `cea851b`
- P0-3B base checkpoint: `f2e64dc`
- P0-3C0 base checkpoint: `33c142d`
- P0-3C1 base checkpoint: `2a4830b`
- P0-3C2 checkpoint: `93aeb22`
- P0-4A checkpoint: `bf6144e`
- P0-4B checkpoint: `49c4f91`
- P0-4C checkpoint: `3af2aab`
- P0-4D checkpoint: `7be311d`
- This document records the independently reviewed P0-WEB-F0 implementation and
  current gates.
  Generated `dist` artifacts remain ignored.

## P0-4A backup contract implemented / dual independent review PASS

- Exact access receipts replace the prior unchecked audit cast for persisted
  receipt rows and reject duplicate IDs, invalid owner/policy bindings, and
  revisions newer than the source manifest. Backup audit events admit only the
  six current designed event variants, including mutually exclusive deletion
  states. Unknown fields, event kinds, identifiers, dates, hashes, counts, array
  relationships, and oversized rows fail closed.
- `memori-backup/1` normalizes a fresh deterministic authority bundle containing
  the exact source manifest, all valid non-tombstoned current records, policies,
  complete tombstone history, receipts, and supported events. Records and
  policies sort ordinally; repeated-target tombstones and audit append order are
  preserved. Counts and six component SHA-256 checksums are recomputed during
  every validation.
- Exact 48-byte `MEMBKUP\n` framing carries six contiguous canonical JSON/LF
  sections. Fixed version/flags/header/reserved bytes, section/row/file limits,
  fatal UTF-8, exact JSON data shapes, canonical reserialization, and trailing
  byte rejection are enforced. Per-component limits and the complete plaintext
  file, including its header and physical manifest, are capped incrementally;
  hostile oversized fields reject before canonical string allocation.
- JSON rows may reach their advertised schema/log cap exactly. Their final LF
  is charged separately to component and whole-file budgets; exact-limit
  serialize/parse and limit-plus-one rejection are regression-tested.
- A memory tombstone suppresses a residual canonical record only after the
  record validates; untrusted bundles containing both fail closed. Audit mode
  repair checks all permission and special bits with `07777`.
- P0-4A itself performs no filesystem mutation; P0-4B builds its strict local
  filesystem publication boundary on this object/codec contract.

## P0-4B local backup publication / dual independent review PASS

- A strict non-mutating loader admits only the required manifest, all canonical
  record and assistant-policy files, and the three exact optional designed audit
  logs. It rejects unknown included entries, malformed/partial/future/duplicate
  authority, symlinks, nonregular/hard-linked sources, source changes, and
  count/component/aggregate overflow without quarantine or repair.
- `Authority.createBackup()` is owner-only and foundation-local. It closes new
  admission, drains active reads through receipt append, queues behind prior
  mutations, and keeps source-root and backup-directory identities bound through
  verified publication. No HTTP, API-client, CLI, web, or MCP operation exists.
- Backup-directory creation and legacy migration bind the exact no-follow
  directory inode before `fchmod(0700)`. Pre-existing symlinks fail without
  touching external targets. Published leaves use a strict `.mbak` basename,
  exact `0600`, complete writes, fsync, checked closes, atomic no-replace hard
  links, exact byte/inode/link-count verification, and owned-inode rollback.
- Independent reviewers reproduced and drove corrections for misplaced audit
  metadata, backup-directory symlink traversal, source/destination root
  substitution, and swallowed guard-close failures. Both final reviews pass.

## P0-4C isolated restore / dual independent review PASS

- One exact canonical `.mbak` is accepted only from a bound owner-private
  directory. Restore refuses a mismatched vault, linked/insecure source,
  pre-existing destination, unsafe leaf, or changed filesystem identity.
- A deterministic sibling transaction stages the exact incoming backup and all
  rederived output bytes under `0700` directories and `0600` files. A canonical
  self-hashed intent binds parent/stage identities, destination, vault, backup,
  source revision, fixed directory plan, and every output hash and size. Every
  created directory hierarchy segment and modified parent is fsynced.
- Intent is the point of no return. Pre-intent cleanup requires the exact stage
  inode captured by the originating call; recovery preserves unjournaled or
  ambiguous slots. Post-intent recovery independently reloads and rederives the
  plan and rolls forward even after the external backup disappears.
- Destination publication is absent-only, no-replace, tombstone-first, and
  deterministic. It rebuilds rather than restores the lexical projection,
  preserves the source manifest and designed audit authority, shares the live
  canonical record renderer, and never creates credentials or token files.
- The full intent marker blocks normal vault reads/creation. Strict restored-
  vault loading and exact backup reserialization must reproduce the source bytes
  before durable COMMIT. Exact pending COMMIT publication resumes across both
  hard-link crash windows; partial/divergent pending state fails closed.
- Recovery inventories the complete staged and existing destination trees before
  mutation. Unknown entries reject unchanged; source-only and target-only files
  require one link, while a partial publication requires exact bytes and the same
  two-link inode. Pending/final normalization waits until the destination and
  strict byte round-trip are fully validated.
- Cleanup remains authenticated before and after final stage removal. Daemon
  Authority startup recovers before normal vault open. Unknown destination or
  transaction state is preserved rather than overwritten or inferred as owned.
- Tests prove backup→restore→backup byte identity, real Authority-writer byte
  identity, repeated tombstone history, tombstone-first publication, external-
  source loss, before/after COMMIT and final-rmdir recovery, partial pending
  rejection, exact rollback ownership, startup recovery, and fail-closed reads.
- The deliberate residual is a cooperatively controlled same-user destination
  parent: Node has no `mkdirat/openat`. Replacement after `mkdir` but before open
  fails before data is written and preserves the replacement, while an empty
  operation-named directory may remain under the displaced parent.

## P0-4D owner backup/restore workflow / independent review PASS

- Six owner-only loopback routes implement backup create/status and restore
  preview/commit/recover/status with strict leaf/hash bodies, the existing
  Host/bearer/Origin/CSRF boundary, a 4-KiB request cap, bounded content-free
  responses, and fixed sanitized errors. Create, commit, and recover are
  single-attempt outcome-sensitive mutations.
- `MEMORI_RESTORE_PARENT_DIR` is startup-bound to one canonical pre-existing
  current-UID private directory. It cannot alias or nest with the vault or
  portable roots and is device/inode-rechecked before every use. Public requests
  never carry a path, identity, credential, time, or memory content.
- Preview durably records exact canonical private content-free capabilities
  under `.transactions/backup-restore-plans`. The registry admits at most 32
  files of 8 KiB, validates every sibling/body/hash, and never evicts an earlier
  capability. Status and source-independent post-intent recovery survive
  restart.
- The strict API client and CLI expose the same workflow. Commit requires exact
  plan/backup/destination hashes and `--approve-plaintext-restore`; this is an
  owner attestation, not secret scanning. Existing destinations are never
  merged or overwritten.
- Real HTTP integration proves backup→restore and fresh credentials. Built E2E
  uses the executable CLI to create/status/preview/commit/status, stops the
  source daemon, starts the restored vault, rejects the old owner and assistant
  tokens, creates a fresh assistant, and retrieves restored memory through CLI,
  source API client, and official MCP. MCP remains exactly four tools; source
  handoff delivery is proven without claiming handoffs are backed up.
- Independent review initially returned CHANGES_REQUIRED only because a macOS
  temp fixture supplied `/var/...` instead of the canonical `/private/var/...`.
  Production correctly failed closed. After canonicalizing the fixture, the
  fresh review returned PASS with integration 164/164 and built E2E PASS.

## P0-3C2 implemented / dual independent review PASS

- The shared owner wire accepts only strict `.mem` leaves and bounded hashes,
  never a directory. Six owner-authenticated loopback POST routes implement
  export preview/commit, import preview/commit, recovery, and outcome status.
  They share the existing Host, bearer, Origin/CSRF, fatal-UTF8 JSON, response,
  and sanitized-error boundaries and reduce portable request bodies to 4 KiB.
- Public file routes exist only when paired inbox/outbox directories are
  configured. Both must pre-exist as canonical absolute real directories,
  cannot be symlinks, require exact POSIX 0700/current UID across all four mode
  bits, and cannot equal by path or device/inode,
  contain, or be contained by each other or the vault. Nonzero
  `O_NOFOLLOW | O_DIRECTORY` opens bind device/inode at startup and every use;
  configured startup fails closed when these flags are unavailable.
- Public preview returns only counts, hashes, dates, at most 512 content-free
  actions, at most 16 structured conflict samples, and explicit
  `reviewContentIncluded: false`, within 512 KiB. Review bundles, canonical
  text, extension data, location hashes, and filesystem paths stay in-process.
  Approval attests an independent out-of-band owner plaintext/secret review;
  MEMORI does not scan or prove the file secret-free.
- Export/import commit and recovery make one attempt. If the server request
  deadline wins after dispatch, HTTP returns fixed `outcome_unknown` while the
  admitted operation remains under shutdown accounting. The API client also
  maps post-dispatch timeout, abort, network, redirect, malformed/oversized, or
  invalid-success ambiguity to `outcome_unknown`; valid daemon rejections remain
  known `http_error`. Import checkpoints retain 32 recent plan/transaction
  bindings; a private bounded 0600 export journal retains 32 recent exact
  plan/output/location/leaf bindings. Status requires those bindings and the
  exact configured-root/file state, so forged plan hashes do not borrow an
  output and recent results resolve after restart.
- CLI commands expose the same leaf-only owner workflow, with exact preview
  hashes and `--approve-secret-review` required for commit. The official
  assistant MCP surface remains exactly search, context preview, propose, and
  handoff read; no portable/path/owner/status/recovery tool was added.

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
- Pinned esbuild emits five executable Node 22 ESM artifacts plus deterministic
  browser HTML, JavaScript, and CSS. Two consecutive eight-artifact builds
  produce the same sorted byte/hash manifest, reject repository paths, and do
  not ship the design-reference raster.
- Package `main`, `bin`, `build`, and `start` fields resolve the emitted entries; source tests use an explicit source-only export condition so test behavior does not depend on stale `dist` state.
- Pinned Prettier checks an explicit deterministic maintained scope and fails on drift; P0-2 expands it to 121 files by adding one focused test file.
- The nonempty built-artifact E2E starts an OS-port-assigned daemon with a path-containing-spaces vault, creates real owner/assistant/handoff state, runs the executable CLI, initializes the built official MCP through its SDK client, delivers an active handoff through the emitted worker, and proves clean signal shutdown, port release, and process cleanup.
- P0-WEB-F0 uses a browser-only API-client export with no Node import, Buffer,
  bearer, cookie, CSRF value, body, redirect following, or mutation. It accepts
  only exact explicit-port HTTP loopback roots, bounds headers and streamed
  bytes, fatally decodes UTF-8, validates the exact health record, and keeps
  timeout/caller cancellation active through the response body.
- The built Meter Bridge reports loading, available, degraded-health,
  vault-unavailable, unreachable-or-Origin, timeout, HTTP, oversized, malformed,
  invalid, and cancelled states without fake values. The ledger populates only
  from a valid response, including the independent `ok` and `vaultState` fields.
  Native Fetch redirect rejection stays in the honest combined no-response state
  because `redirect: "error"` does not disclose whether the opaque failure was a
  redirect, network failure, or Origin denial. Owner workflows are visibly locked.
- Browser inspection against a real isolated daemon proves that only the exact
  configured Origin succeeds, an unconfigured Origin exposes no health fields,
  all four target viewports have no horizontal overflow, supported appearance
  modes have the intended computed behavior, and screenshots are durable under
  `docs/screenshots/web-f0/`. The finish and correction-round adversarial
  reviewers returned PASS.

### PARTIAL

- Retrieval/index: deterministic in-memory lexical ranking exists. `packages/index` is a thin re-export, search does not use a real SQLite/FTS projection, and projection updates are disconnected from durable writes.
- Deletion: P0-2-C2 covers the current daemon, projection, handoff, and official
  MCP paths and passed two independent reviews. P0-3 covers current portable
  export/import, P0-4A suppresses tombstoned residual records in backup, and
  P0-4C publishes the complete deletion history before restored records. Cache,
  vector, durable FTS, and multi-daemon propagation do not exist and are not
  claimed.
- Portable memory: P0-3A-C1 through P0-3C1 provide the reviewed object, regular
  file, strict planning/export, and same-vault transactional import/recovery
  authority. P0-3C2 adds a configured-root owner-only HTTP/API-client/CLI seam
  with content-free preview, explicit out-of-band approval, unknown-outcome
  resolution, and no assistant MCP expansion. Archive extraction, streaming,
  automatic secret checks, encryption, backup, cross-vault rewrite, and official
  conformance do not exist.
- Benchmark: runs 200 records and 50 queries with four reported zero floors, but several metrics/floors are incomplete or hard-coded and the command rewrites a tracked artifact.
- Web P0 is still partial beyond F0: there is no reviewed browser owner-credential
  ceremony, authenticated CSRF mutation transport, owner read/review contract,
  Review Inbox, memory/policy/handoff screens, or automated axe/Playwright suite.

### FAIL

- No new P0-WEB-F0 gate fails. This is not a whole-product release claim; the
  remaining P0 items below still block release.

### UNKNOWN / not implemented

- Review Inbox decision lifecycle.
- Browser owner authentication/CSRF integration and owner product screens.
- Automated axe and Playwright browser gates; the current nonempty a11y suite is
  static/contract coverage plus inspected browser behavior, not axe.
- Optional Ollama integration.
- Tauri packaging (post-P0 only).

## Current P0-WEB-F0 command evidence

- `pnpm typecheck` — **PASS**.
- `pnpm lint` — exit 0; the narrow custom source-pattern scan remains **PARTIAL** rather than a general lint claim.
- Authoritative formatting and format-check pass for all 142 unique maintained
  files; formatter scope is deduplicated before checking;
  `git diff --check` passes. Unrelated untracked `apps/mcp/src/bridge.ts` was
  excluded and restored at unchanged SHA-256
  `46acc5993e7f28689b525a1f6f37b6818f8f9a5104dfad4e97817d3be46a9df8`.
- Test discovery — exactly 23 sorted test files under `tests/`.
- `pnpm test:unit` — **PASS**, 126/126.
- `pnpm test:integration` — **PASS**, 176/176.
- `pnpm test:security` — **PASS**, 239/239.
- `pnpm test` — **PASS**, 282/282 unique assertions.
- `pnpm test:a11y` — **PASS**, 9/9 nonempty static accessibility/truth
  contracts. Automated axe remains unimplemented and is not claimed.
- P0-WEB-F0 `pnpm verify` — **PASS**: typecheck, narrow lint, authoritative
  format check, eight-artifact build, full 282/282, nonempty 9/9 a11y, and
  built web/daemon/CLI/API-client/official-MCP/handoff-worker backup→restore
  E2E. Its two builds emitted identical hashes.

The P0-WEB-F0 built E2E passed for web, daemon, CLI, API client, official MCP,
backup, restore, and handoff worker.
Its two builds emitted the same deterministic artifacts:

- eight sorted artifacts:
  - CLI `61,661` bytes — `8a4fd3305e6bffa4996c39130fd83e5d50fdf5ecb0972a47545d0c1a3df49d60`
  - handoff worker `19,504` bytes — `77a9b908a547b37c543f5c09c0971f95189b4086856a7ca882d749b4fb237ef5`
  - daemon library `1,235,250` bytes — `395b5bf9007bea63ca19ebd9621104c2453e2c4f8e1d51241152486ef0d3defd`
  - daemon server `1,234,199` bytes — `e26dedebd8e2fd5bfd3a28de435b5eabf521619d2118f42ef5e256687ac497bc`
  - MCP `1,301,535` bytes — `d4d8b2881d8138d2fbe741cd472a4c4b425e7ffb7e05b7199fa841d735b977d3`
  - web CSS `16,730` bytes — `52f76b85a0e97b56f6e003b141fb3c32e594e1519877c0f50f89ebab424e1ef4`
  - web JavaScript `15,746` bytes — `cfa8e02d08d8765b42c43e43685a54eaf3363056bf8ee4742df3998ff6d50000`
  - web HTML `9,042` bytes — `3042da6668eecf7f93353da5ed8fedc535ac881e9367edf451103e6beb1d5531`

## Security and privacy caveats

- Policies govern only access through MEMORI; this is not an operating-system sandbox.
- Authorized handoff delivery and active-handoff preview, denied-existence noninterference, proposal isolation, and official MCP lifecycle are proven for the current daemon/MCP paths. P0-2-C2 adds dual-reviewed current-path tombstone propagation, strict bounded journal authority, safe serialized projection replacement, stale-rebuild prevention, and zombie-write rejection; nonexistent future storage/export paths remain unclaimed.
- Persisted handoff rejection deliberately leaves invalid entries in place because Node exposes no safe descriptor-relative rename/unlink primitive; every later load re-rejects them. Directory/aggregate/worker limits reject the complete handoff set, and unsupported no-follow platforms fail closed.
- Current filtered security cleanup is proven under isolated temporary roots;
  remaining backup boundaries are web UI, automatic secret review, registry
  retirement, archive handling, and multi-daemon coordination.
- Audit journals intentionally fail closed at fixed bounds and do not rotate.
  Memory mutations are serialized only within one Authority instance; separate
  daemon writers are not coordinated. Descriptor checks reduce but do not claim
  containment of a malicious same-user vault-ancestor swap; pathname-based
  portable file operations require a trusted, cooperatively controlled directory.
- No P0 claim of encrypted backup, physical flash erasure, third-party log deletion, or official Portable Memory conformance is supported.

## Files changed in the current P0-WEB-F0 tree

P0-WEB-F0 adds the browser health client, semantic Meter Bridge source, web
package/typecheck/build/server integration, focused health/a11y contracts,
browser screenshots, impeccable direction metadata, `DESIGN.md`, and directly
relevant truth-state documents. The unrelated untracked MCP bridge is explicitly
excluded.

## Exact next implementation action

Checkpoint the independently reviewed P0-WEB-F0 slice. Next, implement the
separately reviewed browser owner-credential ceremony and authenticated CSRF
transport without persistent credential storage, then add the missing bounded
owner read/review contracts before exposing owner screens. Keep automated
axe/Playwright coverage, benchmark correction, and release hardening visible.
