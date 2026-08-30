# MEMORI — Portable Memory `.mem` Adapter

## Implemented

- **L0.** Deterministic export + validation of active records + tombstones with
  SHA-256 checksums (`packages/portable-memory`).
- **L1.** Idempotent import/merge by (id, version); tombstones applied before
  additions so deleted content is not resurrected.
- **Internal deletion-propagation.** Tested across the projection.
- **Security.** Tampered checksums, oversized records, and schema mismatch are
  rejected. Path-traversal/symlink/oversized acceptance = 0 (enforced at the
  vault containment layer, `isInsideRoot`).

## Honest conformance status

This is an **internal** `.mem`-style seam (schema version
`memori-portable/0.1`). It is **NOT** claimed conformant with an official
Portable Memory conformance suite, because the official schemas are not yet
vendored to the repository. The adapter seam is implemented and isolated in
`packages/portable-memory`; official conformance is claimed only after the pinned
spec version's official fixtures/probes pass.

## Mapping

| Internal     | `.mem` intent                          |
| ------------ | -------------------------------------- |
| `records`    | JSONL records                          |
| `tombstones` | deletion audit, first-applied          |
| `checksums`  | SHA-256 per resource                   |
| `ext`        | lossless passthrough of unknown fields |

## Encryption warning

Plain `.mem` bundles are **not** encrypted. Encrypted envelopes are P1.
