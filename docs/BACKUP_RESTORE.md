# MEMORI — Backup and Restore Status

## P0-4D owner workflow and restored-runtime proof / independent review PASS

P0-4A defines the bounded canonical authority object and fixed regular-file
bytes. P0-4B adds a strict non-mutating live-vault loader, descriptor-bound
private backup-directory creation and migration, an in-process Authority
snapshot barrier, and exclusive local `.mbak` publication. P0-4C adds isolated
restore only into an absent destination, durable roll-forward recovery, and a
strict byte-identical post-restore check. P0-4D exposes that authority through
bounded owner-only HTTP, API-client, and CLI workflows and proves a fresh built
daemon/API-client/CLI/official-MCP lifecycle against the restored destination.
The assistant MCP surface remains exactly four tools and has no backup or
restore operation.

### Included authority

- Exact `memori-backup/1` schema and the complete validated source
  `VaultManifest`.
- Every current hash-valid canonical memory record, including non-active
  statuses, sorted by record ID. A memory tombstone suppresses a residual valid
  record only after that record itself passes validation.
- Every exact assistant policy, sorted by assistant ID and policy ID.
- The complete memory and handoff tombstone history in append order. Row IDs
  must be unique; repeated target histories remain intact.
- Exact access receipts in append order with unique IDs, bounded source
  revisions, and exact owner/policy authority binding.
- Only the nine supported designed audit events: quarantine, proposal, durable
  upsert, memory deletion, policy creation, index rebuild, owner memory
  mutation, proposal decision, and owner assistant mutation.

The contract excludes tokens and credentials, portable transaction and outcome
metadata, proposals, handoff capsules, history, index/cache, quarantine contents,
locks, existing backups, process configuration, and every other log. The runtime
memory and assistant mutation replay/status registries are inspected as source
storage but are not serialized or restored. Their normal daemon-restart
persistence is unchanged, while restoring a backup does not preserve old
mutation replay or status results. Restored policies will be inert until an
owner creates new credentials.

### Deterministic object and bytes

- No backup-operation timestamp exists. Identical validated logical authority
  produces identical bytes and SHA-256.
- The manifest binds source vault identity, exact counts, and the six fixed
  components: manifest, records, policies, tombstones, receipts, and events.
- Lowercase SHA-256 checksums cover the canonical schema/manifest/plaintext
  authority and exact final-LF JSONL component bytes. Validation recomputes
  every count and checksum.
- Record and policy input order is normalized ordinally. Tombstone, receipt, and
  event append order remains authoritative.
- The physical format is plaintext, uncompressed, and not an archive. Its exact
  48-byte big-endian header contains `MEMBKUP\n`, version 1, zero flags, header
  length 48, six section lengths, and eight reserved zero bytes.
- Parsing requires bounded exact bytes, fixed framing, fatal UTF-8, strict JSON,
  canonical final-LF serialization, full semantic validation, and byte-for-byte
  deterministic reserialization.
- Frozen caps include 10,000 records, 1,024 policies, 10,000 tombstones,
  10,000 receipts, 10,000 events, per-row schema limits, explicit component
  limits, and a 64-MiB whole file. JSON-row and LF bytes are accounted exactly.

### Strict live-vault source boundary

- Required source directories and included files use no-follow descriptors and
  repeated device/inode checks. Source files additionally bind exact size,
  mtime, ctime, and single-link state.
- The loader reads only `manifest.json`, every `memories/*.md`, every
  `policies/assistants/*.policy.json`, and the first three optional audit leaves
  `tombstones.jsonl`, `receipts.jsonl`, and `events.jsonl`. It permits and
  boundary-inspects exactly two additional audit leaves, `mutations.jsonl` and
  `assistant-mutations.jsonl`, without reading or serializing their contents.
  Thus the audit directory has an exact five-name boundary; every other entry
  fails closed. Portable outcome metadata lives at the vault root and is
  excluded.
- Enumeration stops at the count limit before sorting. Stat sizes are charged
  to per-component and 64-MiB aggregate source limits before allocation. JSONL
  requires fatal UTF-8, nonblank rows, and a final LF for every nonempty log.
- Loading never quarantines, chmods, truncates, repairs, rebuilds, appends, or
  creates source authority. Malformed state produces a fixed sanitized failure.

### Coherent in-process Authority snapshot

`Authority.createBackup()` is owner-only and foundation-local. It closes new
read and mutation admission synchronously, drains admitted reads through their
receipt append, and queues behind earlier authority mutations for the complete
load/build/publication operation. The source root and private backup-directory
inodes remain bound across source loading and publication. Every long-held
guard descriptor close is part of success; a close fault rolls the output back.
Admission reopens on success or failure. Separate daemon processes are not
coordinated.

### Exclusive private publication

- Initialization and legacy `0755` migration use `lstat`,
  `O_NOFOLLOW | O_DIRECTORY`, descriptor identity checks, current-UID ownership,
  and `fchmod` on the exact inode. A pre-existing symlink is rejected without
  changing its external target. The resulting directory is exact POSIX `0700`.
- A bounded safe leaf must end in `.mbak`. Canonical bytes and SHA-256 are
  computed before filesystem mutation. Existing targets of every kind are
  refused.
- Publication creates an unpredictable same-directory `0600` exclusive temp,
  completes partial writes, fsyncs and checked-closes it, revalidates its inode,
  and hard-links it to the absent final target. Both names and exact bytes are
  verified, the exact owned temp inode is revalidated immediately before
  unlink, the final single-link target is verified again, and the parent is
  fsynced and checked-closed.
- Failure cleanup removes only names still bound to the operation-owned inode;
  replacements are preserved. The result contains only filename, vault ID,
  source revision, byte length, and file hash—never an absolute path or memory
  content.

### Isolated restore and durable recovery

- Restore accepts one exact single-link `0600` regular `.mbak` from an existing
  current-UID `0700` directory, reads at most 64 MiB without following links,
  binds device/inode/size/mtime/ctime through the read, and requires exact
  canonical reserialization. The caller supplies the expected vault ID.
- The destination must be an absent safe leaf under an existing private `0700`
  parent. A deterministic sibling transaction directory stages the exact backup,
  canonical output bytes, and a self-hashed intent bound to the parent, stage,
  destination, vault, backup hash/length, directory plan, and every output
  hash/length. Each newly created directory and its modified parent are fsynced.
- The durable intent is the point of no return. Before it, synchronous failure
  may remove only the exact stage inode created by that call; unjournaled or
  ambiguous deterministic slots are preserved. After it, recovery independently
  reloads the backup and rederives the complete plan, then rolls forward.
- Publication reserves the absent destination, installs the full authenticated
  intent as a pending marker, publishes the complete tombstone history before
  records, then policies, audit authority, source manifest, and the rebuilt
  disposable lexical projection. Each file is an exact no-replace hard-link
  publication that finishes with one name and exact `0600` mode.
- Strict live-vault loading followed by exact backup serialization must reproduce
  the incoming bytes and SHA-256 before COMMIT. COMMIT publication resumes exact
  durable pending state on restart, including the before-link and linked-but-not-
  unlinked windows; partial or divergent pending state is preserved and rejected.
- Cleanup is authorized by hard-linked canonical intent. It can finish after the
  staged backup is removed. The destination marker retains the full intent until
  the transaction directory is durably removed, so recovery authenticates both
  sides of that final removal before deleting the marker.
- `Authority.open()` attempts this exact recovery before normal vault opening.
  Normal vault reads and creation fail closed while a marker or transaction is
  pending. Unknown, forged, substituted, or extra destination/transaction state
  is never overwritten or inferred as operation-owned.
- Restore preserves the exact source manifest and included authority, writes no
  token or credential directory, and uses the same canonical record renderer as
  live Authority writes. Backup→restore→backup bytes are identical, including
  repeated tombstone history.

### Owner-only public workflow

- The daemon accepts only safe `.mbak` and destination leaf names. Backup files
  remain under the canonical live-vault `backups/` directory; restore targets
  remain under one startup-bound `MEMORI_RESTORE_PARENT_DIR`. The configured
  parent must be an exact canonical pre-existing current-UID `0700` directory,
  cannot alias or nest with the live vault or configured portable roots, and is
  rebound by device/inode before every request.
- Owner routes are `POST /v1/admin/backup/create`, `backup/status`,
  `restore/preview`, `restore/commit`, `restore/recover`, and `restore/status`.
  They reuse the loopback Host, bearer, Origin/CSRF, fatal-UTF-8, 4-KiB body,
  bounded-response, and sanitized-error boundary. Paths, identity, time,
  credentials, and memory content never cross the public wire.
- Restore preview records a deterministic content-free capability under the
  private `.transactions/backup-restore-plans` registry. Files are exact
  canonical `0600` JSON, the directories remain `0700`, there are at most 32
  plans of at most 8 KiB each, and capacity never evicts an earlier plan.
  Portable transaction cleanup recognizes only this exact validated sibling.
- Commit requires the exact plan, backup, and destination hashes plus explicit
  `plaintextReviewApproved: true`. Create, commit, and recover make one attempt;
  a post-dispatch timeout or malformed mutation response becomes
  `outcome_unknown`, and status/recover resolve durable state after restart.
  Restore never merges with or overwrites an existing destination.
- The CLI exposes `backup create|status` and
  `restore preview|commit|recover|status`. It accepts no directory path,
  credential, caller identity, or time override. Approval is explicit through
  `--approve-plaintext-restore`; it is not automatic secret scanning.
- Built E2E creates approved memory and a handoff, publishes and restores a
  backup through the executable CLI, stops the source daemon, starts a fresh
  daemon on the restored vault, proves old owner and assistant credentials are
  rejected, creates fresh credentials, and retrieves the restored memory
  through the CLI, API client, and official MCP. Handoffs are exercised in the
  source flow but are intentionally not claimed as backup content.

### Still required

- A web owner workflow and accessibility coverage after the web application
  exists.
- A future owner plan-registry retirement operation if more than 32 lifetime
  restore plans is required; P0-4D deliberately does not evict capabilities.

Plaintext backup may contain user-authored secrets. MEMORI does not yet scan for
secrets and does not claim encryption, archive safety, compression, incremental
backup, existing-vault merge/overwrite, cross-vault rewrite, credentials,
unknown-event preservation, or multi-daemon coordination.

Node exposes no descriptor-relative `openat`, `linkat`, or `unlinkat` API. The
implementation therefore requires cooperatively controlled vault ancestors and
the exact owner-private backup directory and uses repeated finite pathname and
inode checks. It does not claim containment of a malicious same-UID process in
the final pathname-syscall gap. If that actor replaces the private destination
parent after `mkdir` succeeds but before the new directory can be opened, restore
fails before writing data; the replacement is untouched, but an empty
operation-named directory can remain under the displaced parent.

Both independent P0-4C reviewers returned PASS after corrections to startup
recovery, terminal marker authentication, canonical record representation,
no-intent ownership, terminal cleanup, hierarchy durability, cooperative-parent
handling, resumable COMMIT publication, exact pending/final inode authority, and
read-only staged/destination preflight. The P0-4D independent review initially
found a noncanonical macOS temporary test root; production correctly failed
closed, the fixture was canonicalized, and the fresh review returned PASS with
integration 164/164 and built E2E PASS. Final gate evidence is recorded in
`BUILD_STATE.md` and `ORCHESTRATION_STATE.md` at the checkpoint.
