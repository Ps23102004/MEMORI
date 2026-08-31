# MEMORI — Recovery Status

## Implemented and tested

- The owner rebuild command reconstructs the current disposable lexical
  projection from canonical records and tombstones.
- P0-1 admits records to recovery/projection only after bounded regular-file
  read, fatal UTF-8/JSON decode, exact schema and complete-hash validation, and
  filename/vault binding. Projection also requires a bounded, no-follow,
  regular-file strict manifest as the trusted vault identity and otherwise
  rebuilds empty. Invalid regular-file and
  symbolic-link record candidates are quarantined, when safely possible, under
  collision-safe non-overwriting names with fixed audit metadata; other special
  entries remain ignored and fail-closed. Broken-link targets are not followed
  or changed. These controls passed two independent C2 reviews.
- P0-2-C2 implements a tombstone-first, idempotent daemon deletion transaction.
  Once the durable memory tombstone is appended, direct search, preview, explicit
  and latest handoff selection, and official MCP access treat the memory as
  deleted even if canonical or projection cleanup is still pending. Retries
  finish cleanup without appending a duplicate tombstone, and rebuild consumes
  the complete persisted memory-tombstone set so independent older deletions do
  not resurrect. P0-2-C2 additionally validates every authoritative tombstone,
  bounds and fatally decodes the audit journals, recovers only an uncommitted
  final fragment, rejects duplicate tombstone identities, and serializes record,
  handoff, and deletion mutations so a tombstoned memory cannot be rewritten or
  newly referenced. Projection replacement uses a no-follow same-directory
  fsynced temporary file and replaces a projection symlink as a link object
  without changing its target. Authority rebuild publication shares the same
  in-process mutation serialization as record, handoff, and deletion writes, so
  a rebuild cannot publish a pre-deletion snapshot after a committed tombstone.
  This implementation passed two independent C2 reviews.
- P0-4A now supplies the strict deterministic in-memory backup authority and
  fixed `MEMBKUP\n` regular-file byte codec prerequisite. It binds the validated
  source manifest, canonical non-tombstoned records, policies, authoritative
  tombstone history, exact authority-bound access receipts, and the supported
  designed audit-event union through counts, six component checksums, fixed
  framing, fatal UTF-8, allocation-bounded component/file caps, and byte-identical
  reserialization. Two independent reviewers returned PASS; no live-vault
  backup publication or restore mutation is claimed.

## Not implemented or not proven

- Strict live-vault backup creation, exclusive file publication, isolated
  restore, durable recovery, rollback, and post-restore rebuild are not yet
  implemented. P0-4A is only their deterministic object/file-codec prerequisite.
- External-drive unavailable/reconnect behavior is not proven by a shipped UI or
  process workflow.
- Migration rollback is a design requirement, not current production behavior.
- Deletion propagation is proven through current portable export/import and the
  P0-4A backup object contract, which suppresses validated residual records when
  a memory tombstone exists. It is not yet proven through live backup/restore,
  caches, vectors, or durable FTS because those production surfaces do not exist.
- Audit journals are deliberately bounded and do not yet rotate. Independent
  daemon processes are not coordinated by an inter-process mutation lock, and
  Node cannot contain a malicious same-user process that swaps a vault ancestor
  between pathname operations.

Legacy records created with the earlier partial content-hash contract are
rejected by P0-1. They require explicit owner repair or a future bounded
migration; recovery does not silently reinterpret them.
