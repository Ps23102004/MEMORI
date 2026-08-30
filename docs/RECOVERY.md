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
- A core fixture proves tombstone-first non-resurrection at the object/projection
  seam.

## Not implemented or not proven

- Deterministic backup creation and validated restore/rollback are not
  implemented.
- External-drive unavailable/reconnect behavior is not proven by a shipped UI or
  process workflow.
- Migration rollback is a design requirement, not current production behavior.
- Complete deletion across daemon retrieval, handoffs, exports, caches, and stale
  imports remains unproven.

Legacy records created with the earlier partial content-hash contract are
rejected by P0-1. They require explicit owner repair or a future bounded
migration; recovery does not silently reinterpret them.
