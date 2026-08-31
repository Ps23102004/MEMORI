# MEMORI — Backup and Restore Status

## P0-4A deterministic backup contract / dual independent review PASS

P0-4A defines the bounded canonical authority object and fixed regular-file
bytes needed before a live vault may create or restore a backup. It does not yet
read a vault, publish a file, mutate a restore destination, or expose an HTTP,
CLI, web, or MCP operation.

### Included authority

- Exact `memori-backup/1` schema and the complete validated source
  `VaultManifest`.
- Every current hash-valid canonical memory record, including non-active
  statuses, sorted by record ID. A memory tombstone suppresses a residual valid
  record only after that record itself passes validation.
- Every exact assistant policy, sorted by assistant ID and policy ID.
- The complete memory and handoff tombstone history in append order. Row IDs
  must be unique; repeated target histories remain intact.
- Access receipts admitted only through the new exact `AccessReceiptV1`
  validator, in append order, with unique IDs, bounded source revisions, and
  exact owner/policy authority binding.
- Audit events admitted only through an exact supported union: quarantine,
  proposal, durable upsert, memory deletion, policy creation, and index rebuild.
  Unknown event kinds fail closed.

The contract excludes tokens and credentials, portable transaction and outcome
metadata, proposals, handoff capsules, history, index/cache, quarantine contents,
locks, existing backups, process configuration, and logs outside the two
designed audit sections. Restored policies will be inert until an owner creates
new credentials.

### Deterministic object and bytes

- No backup-operation timestamp exists. Identical validated logical authority
  produces identical bytes and SHA-256.
- The manifest binds source vault identity, exact counts, and the six fixed
  components: manifest, records, policies, tombstones, receipts, and events.
- Lowercase SHA-256 checksums cover the canonical schema/manifest/plaintext
  authority and exact final-LF JSONL component bytes. Validation recomputes
  every count and checksum; the physical manifest also carries those checksums.
- Record and policy input order is normalized ordinally. Tombstone, receipt, and
  event append order remains authoritative.
- The physical format is plaintext, uncompressed, and not an archive. Its exact
  48-byte big-endian header contains `MEMBKUP\n`, version 1, zero flags, header
  length 48, six section lengths, and eight reserved zero bytes. The six
  contiguous sections follow with no paths, offsets, gaps, extraction, or
  trailing bytes.
- Parsing requires bounded exact bytes, fixed framing, fatal UTF-8, strict JSON,
  canonical final-LF serialization, full semantic validation, and byte-for-byte
  deterministic reserialization.
- Frozen caps include 10,000 records, 1,024 policies, 10,000 tombstones,
  10,000 receipts, 10,000 events, existing per-row schema limits, a 1-MiB
  physical manifest, explicit per-component limits, and a 64-MiB whole file.
  Valid rows are charged through a short-circuit canonical byte counter; the
  fixed header and physical manifest are reserved before later audit rows.
  Row caps apply to JSON bytes exactly; the final LF is charged separately to
  its component and the whole file.

### Audit prerequisite

Persisted access receipts now use an exact schema and duplicate-ID rejection
rather than an unchecked cast.
Backup event authority is a separate exact supported union; the existing generic
event-log adapter remains for current runtime compatibility, but a future strict
vault backup loader must validate every source event through the backup union.
Audit mode repair verifies all POSIX permission and special bits with `07777`.

### Still required before backup/restore is usable

- A strict, descriptor-bound, non-mutating live-vault loader. It must reject
  malformed or unknown included files rather than quarantine or skip them.
- Exclusive no-follow `.mbak` file publication in a pre-existing private backup
  directory, with checked close, fsync, inode revalidation, and exact rollback.
- Fully validated restore only into an absent isolated destination, preserving
  the vault ID, writing tombstones first, rebuilding but never restoring the
  disposable index, and proving a byte-identical backup→restore→backup cycle.
- Durable restore intent/recovery, conflict refusal, owned-artifact rollback,
  startup fail-closed behavior, and post-restore fresh daemon/search/MCP proof.
- Owner-only HTTP/API-client/CLI workflow only after those foundations pass
  independent review. No assistant MCP backup or restore tool is planned.

Plaintext backup may contain user-authored secrets. MEMORI does not yet scan for
secrets and does not claim encryption, archive safety, compression, incremental
backup, existing-vault merge/overwrite, cross-vault rewrite, credentials,
unknown-event preservation, or multi-daemon coordination.

Two independent reviewers returned PASS after reproducing the aggregate,
allocation, receipt-authority, tombstone-history, framing, checksum, and exact
row-boundary cases. Current gates pass at unit 114/114, integration 117/117,
security 180/180, and full 214/214.
