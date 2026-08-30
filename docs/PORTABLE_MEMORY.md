# MEMORI — Portable Memory `.mem` Status

## Implemented object seam

`packages/portable-memory` has a basic in-memory object-bundle seam with checksum
round-trip/tamper tests, active-record filtering, a same-bundle count check, and
an oversized ASCII fixture. This is not evidence of deterministic export,
tombstone-correct merge, or a UTF-8 byte-safe limit, and it is not a complete
`.mem` file adapter.

## Not implemented or not proven

- No file/archive container, JSONL streaming workflow, safe extraction boundary,
  or end-to-end CLI/daemon import/export path is shipped.
- Archive traversal, absolute paths, links, special files, compression/entry/byte
  limits, unknown resource kinds/fields, duplicate entries, and transactional
  rollback do not have a complete production security matrix.
- Complete deletion propagation through export/import is not proven.
- The current merge leaves an existing record in place when a matching incoming
  or existing tombstone should remove it, so resurrection prevention is not
  established.
- The current record-size check uses JavaScript string length rather than UTF-8
  bytes and can accept an oversized multibyte record.
- Official Portable Memory schemas and conformance fixtures are not vendored, so
  official conformance is not claimed.

Plain future bundles would not be encrypted unless an explicit encrypted envelope
is implemented. P0-1 validates canonical memory records at daemon recovery and
projection boundaries; it does not repair the portable object/file gaps above.
