# MEMORI — Data Model

See `packages/schema/src/types.ts` for the authoritative TypeScript types.
All persistence DTOs use `schemaVersion: 1`. P0-1 makes the record hash contract
explicit: `contentHash` is SHA-256 over the canonical serialization of the
complete persisted `MemoryRecordV1` DTO except `contentHash` itself. This covers
authorization-relevant sharing, sensitivity reasons, relations, provenance,
schema/version, timestamps, and creator metadata. Object keys are sorted and
persisted array order is retained.

This is a deliberate compatibility break from the earlier partial-payload hash.
There is no silent legacy migration: records with the old hash are rejected from
recovery and the projection, and daemon recovery quarantines their canonical
files for owner repair. P0-1 passed two independent C2 reviews.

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

Each record carries a strictly validated provenance list: a known source type,
canonical observation timestamp, and bounded optional assistant/session,
conversation, path, excerpt, and lowercase SHA-256 fields. Corrections create a
new version or a superseding record. History preserves the prior version's
provenance; a new version may supply different, newly validated provenance.

## Versioning

Versions are finite positive safe integers. A durable record update increments
the record version and preserves the prior snapshot under `history/`. Handoff
capsules carry their separate canonical hash contract.

## Persistence validation

Recovered records must be exact version-1 DTOs with bounded safe opaque IDs,
known enums, canonical millisecond UTC timestamps, finite bounded numbers,
strict nested scope/provenance/validity/sharing/relations objects, bounded arrays
without duplicates, and a lowercase verified SHA-256. They must be plain data
objects/arrays without custom prototypes or accessors. Global record scope omits
`id`; every non-global record scope requires a bounded safe `id`. Imported or
inferred records remain at least `private`. Both the compact DTO and the rendered
canonical Markdown must fit the 512 KiB UTF-8 record ceiling before a durable
write mutates history or the canonical file. The canonical filename must equal
`<record.id>.md`, and `record.vaultId` must match the opened vault.

Recovered assistant policies are also exact version-1 DTOs with a deny default,
proposal-only write mode, known enum domains, bounded arrays and budgets,
canonical dates, and filename/assistant identity agreement. Invalid policies are
not loaded. The complete compact policy JSON must fit 256 KiB after escaping.
New policy writes additionally cap the exact pretty persisted JSON before any
policy, token, manifest, or audit mutation.

The owner HTTP record input may omit `contentHash` or supply a placeholder, but
that value is non-authoritative. The daemon validates the complete normalized DTO
and recomputes the canonical complete-record hash before persistence.

For assistant access, policy `allowedScopes` is an allow-list for every record,
including global records. A project-scoped record additionally requires the
effective request/default project to equal its scope ID. A nonempty record
`sharing.allowedProjectIds` independently requires that same effective project
to be present and listed. Explicit denials still win. Owner authority paths are
separate from these assistant gates.

## Deletion

The core deletion fixture writes a tombstone before removing the canonical file
and rebuilding its projection. Complete daemon, handoff, export, cache, and stale
import propagation is not yet proven, so deletion is not a completed Phase 0
claim. Audit receipts may retain non-content IDs unless the owner purges audit.

## Precedence

1. user-confirmed boundary. 2. user-confirmed correction. 3. current project
   decision. 4. preference. 5. imported explicit fact. 6. assistant proposal.
2. inference. A newer record does not auto-win if its source is weaker.
