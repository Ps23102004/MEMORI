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
- P0-4A supplies the strict deterministic in-memory backup authority and
  fixed `MEMBKUP\n` regular-file byte codec prerequisite. It binds the validated
  source manifest, canonical non-tombstoned records, policies, authoritative
  tombstone history, exact authority-bound access receipts, and the supported
  designed audit-event union through counts, six component checksums, fixed
  framing, fatal UTF-8, allocation-bounded component/file caps, and byte-identical
  reserialization. P0-4B adds strict non-mutating loading of the complete
  included authority, an owner-only in-process read-drain/mutation barrier,
  descriptor-bound migration to a private `0700` backup directory, and
  exclusive verified `0600` `.mbak` publication with inode-authorized rollback.
- P0-4C adds absent-destination isolated restore under a canonical self-hashed
  intent. It stages the exact backup and independently rederived output plan,
  publishes tombstones first, rebuilds the disposable projection, and requires
  strict backup-byte identity before COMMIT. The full intent marker blocks normal
  reads until cleanup. Recovery resumes exact pending COMMIT hard-link state,
  survives loss of the external source and either side of final stage removal,
  and preserves every partial, forged, or divergent state fail-closed. Authority
  startup performs recovery before normal vault open.

## Not implemented or not proven

- The shipped web F1 surface diagnoses credential-free daemon/vault health and
  adds inline memory-only owner Unlock/Lock/status. Internal verify proves the
  fresh-CSRF protected transport only. It exposes no rebuild, backup, restore,
  review, or other recovery mutation; browser backup/restore controls remain
  unimplemented. Lock and lifecycle events abort and drop the JavaScript bearer
  reference but do not rotate, scrub, or securely erase it.

- P0-4D exposes owner-only backup create/status and isolated restore
  preview/commit/recover/status through bounded loopback HTTP, API-client, and
  CLI contracts. Prepared capabilities persist in a strict private 32-entry,
  no-eviction registry so outcome status and post-intent recovery survive
  restart. Built E2E proves fresh restored-daemon startup, rejection of source
  credentials, creation of fresh credentials, and restored retrieval through
  CLI, API client, and the unchanged four-tool official MCP surface.
- External-drive unavailable/reconnect behavior is not proven by a shipped UI or
  process workflow.
- Migration rollback is a design requirement, not current production behavior.
- Deletion propagation is proven through current portable export/import, strict
  local backup, and isolated restore, which publishes complete tombstone history
  before records. It is not yet proven through caches, vectors, or durable FTS
  because those production surfaces do not exist.
- Audit journals are deliberately bounded and do not yet rotate. Independent
  daemon processes are not coordinated by an inter-process mutation lock, and
  Node cannot contain a malicious same-user process that swaps a vault ancestor
  between pathname operations.

Legacy records created with the earlier partial content-hash contract are
rejected by P0-1. They require explicit owner repair or a future bounded
migration; recovery does not silently reinterpret them.
