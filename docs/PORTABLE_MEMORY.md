# MEMORI — Portable Memory Object Status

## P0-3A-C1 implemented / dual independent review PASS

`packages/portable-memory` now defines the internal object schema
`memori-portable/0.2`. Version `0.1` is rejected without compatibility
interpretation or migration.

The object boundary:

- accepts `unknown`, rejects non-plain, accessor, symbol, sparse, cyclic,
  non-finite, non-JSON, over-deep, and unknown-field input, and returns a fresh
  recursively key-normalized bundle;
- binds canonical `exportedAt`, outer/manifest/record vault identity, manifest
  version/count/tombstone row-ID order, and plaintext metadata;
- validates every source and direct record with the strict canonical record/hash
  validators and every tombstone with the strict persisted tombstone validator;
- exports only active, non-tombstoned records, accepts memory tombstones only in
  bundles, and rejects direct record/tombstone contradictions;
- sorts records ordinally by ID and tombstones by target then row ID, hashes
  recursively key-canonical JSONL incrementally with a final LF for nonempty
  components, and uses the SHA-256 of empty bytes for an empty JSONL component;
- exposes exactly `manifest.json`, `records.jsonl`, and `tombstones.jsonl`
  checksums. The manifest checksum covers schema, exported time, vault identity,
  manifest, extension data, and encryption metadata while excluding only the
  checksum map and separately checksummed row components;
- enforces 10,000 record/tombstone count limits, 512 KiB canonical records,
  64 KiB tombstones, 256 KiB extension JSON, and 64 MiB aggregate canonical
  component bytes using UTF-8 accounting and early running budgets. Export
  charges memory tombstones, retained records, and extension data as output is
  accumulated, before later rows are inspected;
- rejects malformed surrogate code units in both JSON values and field names
  before key sorting or canonical byte accounting, and freezes its exported
  safety-limit view against runtime weakening;
- merges without mutating input. Memory tombstones beat every record version;
  valid local handoff tombstones remain isolated by `kind + targetId`; local
  tombstone metadata wins a repeated authority key; higher record versions win;
  exact equal versions deduplicate; ambiguous equal versions and tombstone IDs
  reject. Reimport returns fresh but deeply identical stable arrays.

P0-3A-C1 has two fresh independent PASS verdicts. Portable-memory remains
**PARTIAL** for the product requirement until the later file workflow slices
complete.

## Explicitly not implemented or claimed

- No file/archive `.mem` container or streaming parser exists.
- No archive extraction, traversal, absolute-path, symlink, special-file,
  compression, or entry-boundary defense is claimed.
- No transactional vault import, cross-vault identity rewrite/remap, daemon/CLI
  import/export, or rollback workflow exists.
- Memory-record secret detection or rejection is not implemented.
- Encryption and key management are not implemented; `plaintext` is the only
  accepted object marker.
- Official Portable Memory schemas/fixtures are not vendored, so official
  conformance is not claimed.
- Backup/restore is separate and not implemented by this object contract.
- Unknown future resource kinds are not preserved. `ext` preserves only bounded
  canonical JSON metadata, not unknown resource entries.
