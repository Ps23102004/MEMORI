# MEMORI — Backup and Restore Status

## P0-4B strict local backup publication / dual independent review PASS

P0-4A defines the bounded canonical authority object and fixed regular-file
bytes. P0-4B adds a strict non-mutating live-vault loader, descriptor-bound
private backup-directory creation and migration, an in-process Authority
snapshot barrier, and exclusive local `.mbak` publication. It still does not
mutate a restore destination or expose an HTTP, CLI, web, or MCP operation.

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
- Only the six supported designed audit events: quarantine, proposal, durable
  upsert, memory deletion, policy creation, and index rebuild.

The contract excludes tokens and credentials, portable transaction and outcome
metadata, proposals, handoff capsules, history, index/cache, quarantine contents,
locks, existing backups, process configuration, and every other log. Restored
policies will be inert until an owner creates new credentials.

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
  `policies/assistants/*.policy.json`, and the optional exact audit leaves
  `tombstones.jsonl`, `receipts.jsonl`, and `events.jsonl`. Unknown entries in
  included directories fail closed. Portable outcome metadata lives at the
  vault root and is excluded.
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

### Still required

- Fully validated restore only into an absent isolated destination, preserving
  the vault ID, writing tombstones first, rebuilding but never restoring the
  disposable index, and proving a byte-identical backup→restore→backup cycle.
- Durable restore intent/recovery, conflict refusal, owned-artifact rollback,
  startup fail-closed behavior, and post-restore fresh daemon/search/MCP proof.
- Owner-only HTTP/API-client/CLI workflow only after restore foundations pass
  independent review. No assistant MCP backup or restore tool is planned.

Plaintext backup may contain user-authored secrets. MEMORI does not yet scan for
secrets and does not claim encryption, archive safety, compression, incremental
backup, existing-vault merge/overwrite, cross-vault rewrite, credentials,
unknown-event preservation, or multi-daemon coordination.

Node exposes no descriptor-relative `openat`, `linkat`, or `unlinkat` API. The
implementation therefore requires cooperatively controlled vault ancestors and
the exact owner-private backup directory and uses repeated finite pathname and
inode checks. It does not claim containment of a malicious same-UID process in
the final pathname-syscall gap.

Both independent P0-4B reviewers returned PASS after reproducing and correcting
backup-directory symlink traversal, source/destination root substitution, and
long-held descriptor close-integrity failures. Final gate evidence is recorded
in `BUILD_STATE.md` and `ORCHESTRATION_STATE.md` at the checkpoint.
