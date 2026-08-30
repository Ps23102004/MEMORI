# MEMORI — Threat Model & Mitigations

## Implemented controls

1. **Identity spoofing and credential confusion** — production adapters accept only
   descriptor-checked credential files. The daemon stores fixed SHA-256 digests,
   resolves all entries with timing-safe comparison, denies duplicate credentials,
   and supplies immutable caller identity. MCP proves the daemon-owned identity before
   every dispatch. Public inputs cannot override identity, role, token, policy, or
   authorization time.
2. **Assistant scope expansion** — deterministic policy gates cap purpose, project,
   sensitivity, record type, item count, and token budget. Assistant writes create
   pending proposals only. Assistant receipt summaries omit denied identifiers,
   counts, and reasons; owner receipts retain bounded audit evidence.
3. **Handoff confusion or tampering** — target, project, policy, purpose, status,
   expiry, canonical schema, filename, content hash, and every referenced record are
   validated before delivery. Hidden, wrong-target, draft, expired, malformed, and
   missing capsules are assistant-noninterfering.
4. **Persisted-file races, links, and resource exhaustion** — the handoff loader is a
   bounded inode-anchored child process with no-follow regular-file reads, fatal UTF-8,
   raw/aggregate/output/entry/time caps, canonical ordering, duplicate rejection, and
   a strict parent protocol. A directory identity mismatch or worker failure rejects
   the complete set.
5. **Path traversal** — filesystem-facing identity/resource names use bounded safe
   ASCII grammars. Credential storage uses exact private POSIX modes, exclusive
   creation, no-follow descriptor checks, inode/device consistency, and exact-path
   cleanup.
6. **Loopback exposure, DNS rebinding, and CSRF** — the client and daemon accept only
   exact loopback authorities. The daemon validates Host and listener port before all
   routes. Browser Origin is denied unless exactly configured; browser owner mutations
   additionally require an owner-only, expiring, single-use CSRF token. No web client
   is currently shipped.
7. **Request/response ambiguity and leakage** — request bodies have Content-Length and
   streaming caps, fatal UTF-8/JSON decoding, strict operation schemas, and an input
   deadline before mutation dispatch. Responses are serialized and capped before
   headers. Fixed errors do not echo tokens, URLs, paths, memory text, selectors,
   server bodies, stacks, or arbitrary network failures.
8. **Redirect and retry exfiltration** — the API client refuses redirects at fetch,
   never follows hostile `Location` values, and never retries a proposal/mutation.
9. **MCP protocol corruption** — production uses the official SDK stdio lifecycle,
   bounds input and serialized tool output, propagates cancellation, keeps stdout
   protocol-only, and emits only fixed diagnostics to stderr.
10. **Prompt injection through recalled text** — Context Passport content is rendered
    as inert quoted data beneath a fixed guard. Whole-item byte and token admission
    prevents Markdown/structured/hash disagreement.
11. **Deletion resurrection** — tombstone-first core fixtures reject stale re-import.
    Complete daemon/export/handoff/cache deletion propagation is not yet proven and is
    therefore not claimed.
12. **Supply-chain/build ambiguity** — pnpm uses a pinned lockfile with strict peer
    dependencies; esbuild, Prettier, and MCP SDK versions are exact. The build emits a
    deterministic sorted artifact manifest and rejects local repository paths in
    bundles. This does not establish cross-platform reproducible-build equivalence or
    third-party package provenance.
13. **Malformed canonical records or policies** — P0-1 requires bounded no-follow
    regular-file reads, fatal UTF-8, exact nested DTO validation, canonical
    timestamps and enums, complete-record SHA-256 verification, and record
    filename/vault or policy filename/assistant binding before the data can affect
    delivery. Compact DTO and rendered canonical files are capped before durable
    mutation; compact and exact persisted policy forms are also capped before
    policy/token/manifest/audit mutation. Owner-supplied record hashes are ignored
    and recomputed. Projection requires a bounded no-follow strict manifest-bound vault identity. The
    policy engine repeats record/hash/policy validation, treats scope as an
    explicit allow-list, binds project records and sharing allow-lists to the
    effective project, and denies missing purposes or unknown runtime values.
    Invalid regular-file/link records are quarantined under collision-safe names
    with a fixed reason when safely possible; invalid policies are skipped. This
    control passed two independent C2 reviews.

## Residual risk and honest limitations

- Policies govern access through MEMORI. A process with unrestricted filesystem
  access as the same OS user can read the unencrypted vault and credential files;
  MEMORI is not an OS sandbox or encryption boundary.
- Revocation prevents later MEMORI retrieval but cannot erase content already copied
  into assistant logs, terminal output, user-managed copies, or storage remnants.
- Invalid persisted handoff entries remain on disk and are re-rejected because Node
  lacks a descriptor-relative safe rename/unlink primitive. Directory or aggregate
  limit failure rejects all persisted handoffs until the owner repairs the directory.
- The record quarantine operation is fail-closed, recreates a symbolic link only
  from its stored link text, and never overwrites an existing quarantine entry,
  but Node still lacks a descriptor-relative rename/unlink primitive. Special
  non-file entries remain ignored, and P0-1 does not claim a hostile same-user
  filesystem process is contained. Legacy partial-hash records require explicit
  owner repair or migration.
- The current lexical projection is in-memory. Crash-safe durable indexing and full
  delete propagation are incomplete.
- Backup/restore, archive extraction, official portable-memory conformance, the Review
  Inbox, web UI/browser integration, accessibility, and optional model integration are
  not implemented. Documentation about their intended behavior is not evidence.
- The built-artifact smoke uses only loopback listeners and proves local process
  behavior; it is not a general network sandbox or installer/package-signing test.
- SSD secure erase and deletion from third-party systems are out of scope and are not
  claimed.
