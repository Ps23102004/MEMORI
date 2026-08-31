# MEMORI — Portable Memory Status

## P0-3B-C2 implemented / dual independent review PASS

P0-3A-C1 remains the reviewed canonical in-memory object contract
`memori-portable/0.2`. P0-3B-C2 adds and integrity-hardens one deterministic internal regular-file
container; it is not an archive and is not official Portable Memory conformance.

### Object authority

- Version `0.1` is rejected without silent migration.
- Exact validation returns a fresh recursively key-normalized bundle and rejects
  non-plain/accessor/symbol/sparse/cyclic/non-JSON input, malformed Unicode,
  unknown fields, invalid records or memory tombstones, mismatched vaults,
  contradictions, and stale checksums.
- Records and tombstones use canonical recursive-key JSON and final-LF JSONL.
  The three object checksums remain `manifest.json`, `records.jsonl`, and
  `tombstones.jsonl`; the manifest checksum covers all non-row object metadata
  without self-reference.
- Frozen limits enforce 10,000 records/tombstones, 512 KiB records, 64 KiB
  tombstones, 256 KiB extension JSON, and 64 MiB aggregate UTF-8 component
  bytes. Memory tombstones always beat every record version during merge.

### Internal regular-file container

- Bytes 0–31 are one exact big-endian header: ASCII `MEMORI\r\n`, version 1,
  zero flags, header length 32, the three unsigned section lengths, and a zero
  reserved field.
- The header is followed immediately by exactly `manifest.json`,
  `records.jsonl`, and `tombstones.jsonl` payloads in that fixed order. There are
  no represented entry names, optional sections, comments, or trailing bytes.
- The physical manifest is canonical one-line JSON plus LF and contains only the
  validated object schema/export/vault/manifest/checksum/extension/encryption
  authority plus fixed `internal/non-official` conformance metadata. Record and
  tombstone payloads reuse the reviewed canonical final-LF JSONL/checksums.
- Parsing accepts only an exact plain `Uint8Array` or `Buffer`, takes a bounded
  private byte copy before parsing, checks all framing and byte/row/count limits
  before semantic use, decodes UTF-8 fatally, invokes `validateBundle`, then
  requires byte-for-byte deterministic reserialization. Serialization returns
  an isolated exact-size `Uint8Array`, not a view into pooled backing memory.
- `readMemFile(directory, filename)` and
  `writeMemFileExclusive(directory, filename, bundle)` accept one bounded safe
  `.mem` leaf. Absolute paths, separators, dot segments, controls, unpaired
  Unicode, Windows-invalid characters/device stems, and trailing dot/space
  stems reject.
- Reads require a no-follow regular file and stable parent/file descriptor,
  inode, size, and timestamp evidence. Exclusive writes validate and serialize
  before mutation, create a private same-directory 0600 file, write/fsync it
  completely, publish with an atomic no-replace hard link, remove the temp,
  fsync the directory, and verify full file identity and exact bytes. Read/write
  loops reject zero, fractional, and overreported counts. Cleanup authority is
  derived only from the verified temporary inode: post-link replacement is
  preserved, while failures roll back only the owned published inode and temp.
- Descriptor close is part of read/write success. A reported close failure
  triggers one bounded cleanup retry and a fixed failure; earlier errors remain
  primary. A final parent-close failure reopens only the same verified parent
  inode and attempts exact owned-target rollback.
- Errors use fixed codes/messages and do not include a path, OS error, content,
  token, or credential.

## Explicitly not implemented or claimed

- No ZIP/TAR/archive, extraction, compression, streaming parser, multiple-entry
  resource namespace, or unknown resource-kind preservation exists.
- Node lacks descriptor-relative `openat`/`linkat`; repeated directory identity
  checks do not claim containment of an active malicious same-user ancestor swap.
  Callers must supply a trusted, cooperatively controlled directory for this
  pathname-based API.
- Verification has a finite linearization point. A malicious same-user process
  can mutate or replace the target after the last verification or immediately
  after return. MEMORI is not an OS sandbox; every later read revalidates the
  container and rejects changed or invalid bytes.
- No transactional vault mutation/import, cross-vault identity rewrite/remap,
  daemon/CLI integration, rollback workflow, or backup/restore exists.
- Memory-record secret detection/review is not implemented. User-authored
  canonical memory text is not claimed secret-free; a later export review gate
  remains required.
- Authentication credentials, policies, token paths, logs, and audit journals
  are outside the file schema and are never container sections.
- Encryption/key management are not implemented; `plaintext` is the only object
  marker.
- Official schemas/fixtures are not vendored, so official Portable Memory
  conformance is not claimed.
