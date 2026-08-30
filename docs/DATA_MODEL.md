# MEMORI — Data Model

See `packages/schema/src/types.ts` for the authoritative TypeScript types.
All persistence DTOs use `schemaVersion: 1`; canonical records carry a
`contentHash` (SHA-256 over canonical serialization).

## Memory types

`identity, preference, boundary, project, decision, procedure, commitment,
relationship, correction, temporary, handoff, reference`.

## Status

`proposed, active, disputed, superseded, expired, deleted`. Only `active` is
recallable through the firewall.

## Sensitivity (monotone)

`normal < personal < private < highly_sensitive`. Automated logic may **raise**
sensitivity but never lower it. Imported/inferred records default to at least
`private` until reviewed.

## Verification

`user_confirmed, assistant_proposed, imported, inferred` — drives scoring weight.

## Provenance

Each record carries a provenance list (source type, optional assistant/session id,
source path, size-limited excerpt + excerpt hash, observedAt). Corrections create a
new version or a superseding record; provenance is never rewritten.

## Versioning

Every approved content/policy change increments `version` and preserves the prior
snapshot under `history/`. Handoff capsules carry `contentHash` per version and a
stable `id`; version diffs are computed against stored snapshots.

## Deletion

Deletion writes a tombstone **first**, then removes the canonical file and rebuilds
the index from the tombstone set so a stale copy (e.g. a backup) cannot resurrect
the record. Audit receipts may retain non-content IDs unless the owner purges audit.

## Precedence

1. user-confirmed boundary. 2. user-confirmed correction. 3. current project
   decision. 4. preference. 5. imported explicit fact. 6. assistant proposal.
2. inference. A newer record does not auto-win if its source is weaker.
