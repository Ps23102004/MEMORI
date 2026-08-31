# MEMORI — Portable Memory Status

## P0-3C2 implemented / dual independent review PASS

P0-3A-C1 remains the reviewed canonical in-memory object contract
`memori-portable/0.2`. P0-3B-C2 adds and integrity-hardens one deterministic
internal regular-file container. P0-3C0-C2 adds and hardens the owner-only strict
vault-state, review-plan, and external export foundation plus import preview.
P0-3C1 adds owner-approved same-vault transactional import, deterministic
tombstone-first roll-forward, startup recovery, and read/mutation barriers.
P0-3C2 adds the bounded owner-only loopback HTTP, API-client, and CLI seam while
deliberately leaving the assistant MCP surface unchanged. The format is not an
archive and is not official Portable Memory conformance.

### Object authority

- Version `0.1` is rejected without silent migration.
- Exact validation returns a fresh recursively key-normalized bundle and rejects
  non-plain/accessor/symbol/sparse/cyclic/non-JSON input, malformed Unicode,
  unknown fields, invalid records or memory tombstones, mismatched vaults,
  contradictions, and stale checksums.
- Records and tombstones use canonical recursive-key JSON and final-LF JSONL.
  The three object checksums remain `manifest.json`, `records.jsonl`, and
  `tombstones.jsonl`; the manifest checksum covers all non-row object metadata
  without self-reference.
- Frozen limits enforce 10,000 records/tombstones, 512 KiB records, 64 KiB
  tombstones, 256 KiB extension JSON, and 64 MiB aggregate UTF-8 component
  bytes. Memory tombstones always beat every record version during merge.

### Internal regular-file container

- Bytes 0–31 are one exact big-endian header: ASCII `MEMORI\r\n`, version 1,
  zero flags, header length 32, the three unsigned section lengths, and a zero
  reserved field.
- The header is followed immediately by exactly `manifest.json`,
  `records.jsonl`, and `tombstones.jsonl` payloads in that fixed order. There are
  no represented entry names, optional sections, comments, or trailing bytes.
- The physical manifest is canonical one-line JSON plus LF and contains only the
  validated object schema/export/vault/manifest/checksum/extension/encryption
  authority plus fixed `internal/non-official` conformance metadata. Record and
  tombstone payloads reuse the reviewed canonical final-LF JSONL/checksums.
- Parsing accepts only an exact plain `Uint8Array` or `Buffer`, takes a bounded
  private byte copy before parsing, checks all framing and byte/row/count limits
  before semantic use, decodes UTF-8 fatally, invokes `validateBundle`, then
  requires byte-for-byte deterministic reserialization. Serialization returns
  an isolated exact-size `Uint8Array`, not a view into pooled backing memory.
- `readMemFile(directory, filename)` and
  `writeMemFileExclusive(directory, filename, bundle)` accept one bounded safe
  `.mem` leaf. Absolute paths, separators, dot segments, controls, unpaired
  Unicode, Windows-invalid characters/device stems, and trailing dot/space
  stems reject.
- Reads require a no-follow regular file and stable parent/file descriptor,
  inode, size, and timestamp evidence. Exclusive writes validate and serialize
  before mutation, create a private same-directory 0600 file, write/fsync it
  completely, publish with an atomic no-replace hard link, remove the temp,
  fsync the directory, and verify full file identity and exact bytes. Read/write
  loops reject zero, fractional, and overreported counts. Cleanup authority is
  derived only from the verified temporary inode: post-link replacement is
  preserved, while failures roll back only the owned published inode and temp.
- Descriptor close is part of read/write success. A reported close failure
  triggers one bounded cleanup retry and a fixed failure; earlier errors remain
  primary. A final parent-close failure reopens only the same verified parent
  inode and attempts exact owned-target rollback.
- Errors use fixed codes/messages and do not include a path, OS error, content,
  token, or credential.

### P0-3C0-C2 vault planning and export foundation

- A strict read-only daemon loader uses bounded no-follow descriptor reads,
  fatal UTF-8, stable root/directory/file identity, the exact manifest validator,
  every canonical record including non-active records, and the complete strict
  tombstone rows. Malformed, linked, nonregular, or changed state fails with a
  fixed error and is never quarantined or repaired by preview. Both canonical
  `memories/` and `audit/` directories are required; only the tombstone file may
  be absent. Optional tombstone-file absence is accepted only after the exact
  opened audit directory is revalidated around a repeated missing-leaf check;
  disappearance after a prior leaf observation fails closed. A running 64 MiB raw UTF-8 budget covers the manifest, record files,
  and tombstone log before later entries are considered.
- Owner-only Authority methods provide export preview, reviewed export commit,
  and import preview. They share the existing in-process memory-mutation queue;
  P0-3C2 exposes a separately bounded owner-only adapter around them.
- The three Authority inputs require exact enumerable own data fields before any
  property value is read. Inherited, accessor, symbol, non-enumerable, missing,
  and unknown fields fail with fixed errors without invoking getters.
- Plans are deterministic, fresh, deeply frozen copies. Their `planHash` covers
  every other returned plan field, including the review bundle. External
  location authority binds the real directory path, directory device/inode, and
  leaf name and is rechecked around use. Exact vault state includes raw
  tombstone-log order plus the sorted first-row authority set.
- The per-Authority issued-plan cache retains authority metadata and required
  normalized owner-supplied export extension data. That reviewed extension may
  contain arbitrary owner strings, including path-like strings. The cache does
  not internally add source/destination paths and does not retain a review or
  full memory bundle. It evicts oldest entries at either 16 plans or 2 MiB of
  canonical logical bytes.
- Export commit requires exact repeated plan/source/destination hashes and an
  explicit owner `secretReviewApproved: true`, revalidates the vault and absent
  destination under serialization, and consumes the issued plan only after the
  reviewed exclusive `.mem` publication succeeds. Export includes only active,
  non-tombstoned records and memory tombstones; it does not mutate the vault.
- Import preview is same-vault only and computes tombstone-first, stable
  record-version actions without modifying or staging anything. Conflicts cover
  equal-version hash ambiguity, sensitivity downgrade, local non-active ID
  collision, cross-key tombstone ID collision, and the 512-action ceiling.
- Secret review is an explicit owner confirmation of the returned review bundle.
  It is not automatic scanning and is not evidence that canonical text is
  secret-free.

### P0-3C1 transactional same-vault import

- The Authority-only import commit requires the exact owner-approved preview,
  freshly revalidates the source and canonical vault state, and independently
  rederives the complete action/conflict set before any durable intent. Omissions,
  substitutions, extra actions, forged post-state, stale state, sensitivity
  downgrades, non-increasing updates, and tombstone resurrection fail closed.
- Private `.transactions/` storage uses exact 0700 directories and 0600 regular
  files. The canonical fatal-UTF8 final-LF JSONL journal is limited to 128 rows,
  8 MiB total, and 256 KiB per row; plans are limited to 512 actions. Exact staged
  incoming bytes, prior affected records, the full prior inventory, and raw
  tombstone order supply recovery authority without rereading the external file.
- Import preflights the final strict vault state before intent: canonical output
  and projection are each bounded at 64 MiB, the final record set remains within
  10,000 records, and all generated bytes must pass the existing strict loaders.
- Publication is deterministic and resumable: tombstones, history, canonical
  record changes, projection, manifest, then the commit marker. Recovery accepts
  only an exact durable prefix, never duplicates tombstones, and can run repeatedly
  without changing an already recovered result.
- Startup detects transaction state before any create/repair path and requires a
  strict manifest whenever transaction artifacts exist. Reads drain during active
  import/recovery, already admitted mutations finish before the freshness recheck,
  and later mutations serialize behind the transaction barrier.
- Partial journal tails and ambiguous unrecorded stages or temporary artifacts are
  preserved and fail closed. Cleanup removes only exact inode-owned live artifacts
  or completed stages authorized by the journal. A completed cleanup failure
  reopens reads but blocks the next import until recovery clears it.
- Journal checkpointing retains bounded opaque continuity for the latest
  transaction and prior journal hash. It is recovery metadata, not a complete
  reconstructable semantic import audit.

### P0-3C2 configured-root owner integration

- The daemon accepts portable file operations only when both
  `MEMORI_PORTABLE_INBOX_DIR` and `MEMORI_PORTABLE_OUTBOX_DIR` are configured.
  Each directory must already exist as one canonical absolute real path, must
  not be a symlink, must be owned by the current UID when available, and must
  have exact POSIX mode 0700 across all four permission/special bits. The roots must be distinct by path and device/inode and neither equal to,
  inside, nor an ancestor of one another or the vault. Startup opens each with
  nonzero `O_NOFOLLOW | O_DIRECTORY`, binds its device/inode, and every public
  file operation repeats the descriptor, realpath, owner, mode, and inode check.
  Unsupported no-follow/directory platforms fail configured startup closed.
- Six strict owner POST routes provide export preview/commit, import
  preview/commit, recovery, and outcome status. Requests carry only a safe
  `.mem` leaf plus operation-specific hashes/approval; arbitrary filesystem
  paths never cross the wire. The routes use the existing bearer-owner and
  browser Origin/CSRF boundaries, accept at most 4 KiB of request JSON, reject
  unknown fields, and return only fixed sanitized error categories.
- Public previews are content-free metadata. They exclude the canonical review
  bundle, extension data, location hash, paths, and canonical memory text; set
  `reviewContentIncluded: false`; retain total counts; sample at most 512
  content-free actions and 16 structured conflicts; and are capped at 512 KiB.
  `secretReviewApproved: true` attests that the owner independently reviewed the
  plaintext and secret risk out of band. MEMORI does not display, scan, or prove
  that the file is secret-free.
- The API client exactly validates response keys, identifiers, digests, dates,
  structured conflicts, sampled-count relationships, bounds, and operation
  shapes. Preview and status failures keep ordinary sanitized classifications.
  Commit and recovery make one attempt: a valid daemon rejection is a known
  `http_error`, while any timeout, abort, network error, redirect, malformed or
  oversized response, or invalid success after dispatch becomes
  `outcome_unknown`. A pre-dispatch abort remains `aborted` and sends no request.
- Import status is reconstructed from the strict bounded journal/checkpoint as
  `unknown`, `pending`, `committed`, or `cleanup_pending`; it remains available
  when ordinary vault reads are closed for recovery. Checkpoint compaction
  retains the 32 most recent exact import plan/transaction outcome bindings.
  Before public export publication, a bounded private 0600 journal retains the
  32 most recent exact plan/output/location/leaf bindings; export status requires
  that binding plus the current configured-root inode and exact deterministic
  file hash. A forged plan cannot borrow a real output hash, and recent committed
  outcomes remain resolvable after daemon restart. This private status metadata
  does not alter canonical memories, policies, tombstones, or the `.mem` bytes.
  Recovery uses the existing staged journal authority and is also available
  while reads fail closed.
- The CLI exposes the same owner workflow with leaf-only commands and requires
  `--approve-secret-review` plus the preview hashes for every commit. It never
  accepts inbox/outbox paths. The production assistant MCP server remains
  exactly four tools: search, context preview, propose, and handoff read. No
  portable, owner, path, status, or recovery operation was added to MCP.

## Explicitly not implemented or claimed

- No ZIP/TAR/archive, extraction, compression, streaming parser, multiple-entry
  resource namespace, or unknown resource-kind preservation exists.
- Node lacks descriptor-relative `openat`/`linkat`; repeated directory identity
  checks do not claim containment of an active malicious same-user ancestor swap.
  Callers must supply a trusted, cooperatively controlled directory for this
  pathname-based API.
- Verification has a finite linearization point. A malicious same-user process
  can mutate or replace the target after the last verification or immediately
  after return. MEMORI is not an OS sandbox; every later read revalidates the
  container and rejects changed or invalid bytes.
- No cross-vault identity rewrite/remap exists.
- No assistant MCP or web portable route exists. The public seam is an
  owner-authenticated loopback HTTP/API-client/CLI workflow over configured
  private roots; it is not assistant-facing and accepts no directory path.
- Automatic memory-record secret detection is not implemented. User-authored
  canonical memory text is not claimed secret-free; the current export gate is
  explicit owner confirmation only.
- Authentication credentials, policies, token paths, logs, and audit journals
  are outside the file schema and are never container sections.
- Encryption/key management are not implemented; `plaintext` is the only object
  marker.
- Official schemas/fixtures are not vendored, so official Portable Memory
  conformance is not claimed.
- Separate daemon processes are not coordinated, and same-user malicious ancestor
  replacement remains outside the cooperative-storage threat boundary.
