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
6. **Loopback exposure, DNS rebinding, and CSRF** — the client and daemon accept
   only exact loopback authorities. The daemon validates Host and listener port
   before all routes. Browser Origin is denied unless exactly configured. Each
   daemon uses a random CSRF cookie name and random 32-byte tokens; cookies are
   `HttpOnly`, `SameSite=Strict`, `Path=/v1/`, and TTL-bounded. Bounded server
   state binds token digest, exact Origin, credential digest, and expiry;
   duplicate cookie/header forms, mismatch, replay, expiry, and eviction reject.
   Web F1 exposes no product mutation; internal verify proves the boundary. F2A
   adds exact GET-only owner proposal reads, and F2B consumes only those reads in
   a read-only Review Inbox, with no CSRF-bearing proposal decision action.
7. **Request/response ambiguity and leakage** — request bodies have Content-Length and
   streaming caps, fatal UTF-8/JSON decoding, strict operation schemas, and an input
   deadline before mutation dispatch. Responses are serialized and capped before
   headers. Fixed errors do not echo tokens, URLs, paths, memory text, selectors,
   server bodies, stacks, or arbitrary network failures.
8. **Redirect, retry, and browser-session exfiltration** — clients refuse
   redirects and never retry an ambiguous mutation. Owner browser calls are
   bounded, no-store, no-referrer, redirect-error, credentialed CORS fetches to
   the same textual HTTP loopback host as the page. Verify is serialized and
   obtains fresh CSRF immediately before POST. Authentication rejection, address
   change, explicit Lock, idle close, `pagehide`, BFCache restore, and service-
   worker controller change hard-lock or abort. Native Fetch still collapses
   redirect/network/Origin rejection into one honest opaque failure class.
   F2B also aborts list/detail requests and synchronously clears retained
   proposal objects and DOM on every authority-loss path. Epoch, session,
   selection, snapshot, and vault-revision guards reject late results before
   rendering.
9. **MCP protocol corruption** — production uses the official SDK stdio lifecycle,
   bounds input and serialized tool output, propagates cancellation, keeps stdout
   protocol-only, and emits only fixed diagnostics to stderr.
10. **Prompt injection through recalled text** — Context Passport content is rendered
    as inert quoted data beneath a fixed guard. Whole-item byte and token admission
    prevents Markdown/structured/hash disagreement.
11. **Deletion resurrection** — dual-reviewed P0-2-C2 appends one
    durable memory tombstone before cleanup, makes the complete tombstone set
    authoritative for active records and handoff selection, and resumes failed
    canonical/projection cleanup without duplicate tombstones. Current direct,
    HTTP, and official MCP search/preview/handoff paths have negative-content
    coverage. C1 makes persisted tombstones an exact bounded authority, rejects
    malformed/duplicate committed rows, recovers a bounded uncommitted tail,
    serializes in-process record/handoff/delete/rebuild publication, and replaces the
    projection with a no-follow same-directory fsynced atomic write. Current
    portable export/import and strict local backup suppress tombstoned records.
    Isolated restore authenticates the exact plan and publishes complete
    tombstone history before records; the runtime SQLite FTS5 projection is
    rebuilt from the same authority; cache and vector surfaces remain outside
    this claim.
12. **Supply-chain/build ambiguity** — pnpm uses a pinned lockfile with strict peer
    dependencies; esbuild, Prettier, MCP SDK, Playwright, and axe versions are
    exact. The browser binary is provisioned explicitly with
    `pnpm setup:browsers`. The build emits a deterministic sorted artifact
    manifest and rejects local repository paths in bundles. This does not
    establish cross-platform reproducible-build equivalence or third-party
    package provenance.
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
14. **Malformed or racy owner proposal reads** — F2A validates persisted proposals
    exactly and loads the proposal set all-or-nothing through a root/proposal
    inode-bound worker with no-follow regular-file reads, fatal UTF-8,
    filename/ID binding, deterministic ordering, and count/aggregate/output/time
    caps. Detail uses a separate root/memories-bound worker; owner-only vault and
    related IDs travel in bounded stdin rather than argv, and present records
    must pass exact schema, filename/vault/ID, and complete-hash checks. Related
    summaries omit canonical text and provenance. Tombstones become missing
    references, strict reads never invoke quarantine, and exact owner routes plus
    Node/browser parsers repeat endpoint, shape, identifier, and aggregate caps.
15. **Hostile proposal content and browser lifetime** — F2B renders proposal and
    related-record fields through text-only sinks, never constructs links or images
    from proposal data, and fetches detail only after explicit selection. Its
    maintained Playwright/axe gate proves exact query-free GETs, no prefetch,
    hostile-text inertness, held-response suppression, explicit Lock and real 401
    purges, safe focus restoration, responsive layout, and zero axe violations at
    five viewports.
16. **Assistant policy tampering and privilege escalation** — P0-POLICY-UI-A
    makes every assistant-profile surface owner-only (assistant tokens receive
    403 `owner_required` before existence or body parsing) with strict 4-KiB
    body validation rejecting caller/role fields, raw tokens, unsafe IDs, and
    client-supplied timestamps. Versioned mutations require `mutationId` +
    `expectedPolicyVersion`, are serialized at the authority boundary, return
    recorded outcomes for identical replays, refuse conflicts, report
    `outcome_unknown` on ambiguous dispatch, and recover durable status after
    restart through `audit/assistant-mutations.jsonl`. Credential rotation
    replaces only the token file; disabled or expired assistants fail closed
    across search, preview, propose, and handoff read. The config route is the
    only surface returning the token-file path and never returns token
    content; connection tests spawn a real official-SDK child whose probe
    timeout is clamped inside the request deadline, kill the child on timeout,
    and return content-free classifications without child stdout/stderr echo;
    the knowledge simulator is owner-only, mirrors preview parity by
    `payloadHash`, and writes no access receipts.
17. **Assistant profile tampering or disclosure through the browser UI** —
    P0-POLICY-UI-B renders the same owner-only contract with no new routes.
    The Policy Editor commits only versioned `update` mutations carrying the
    snapshot's `expectedPolicyVersion`; definitive conflicts surface without
    retrying and without destroying the operator draft; enable/disable and
    rotation require explicit two-step confirmation stating the fail-closed
    consequence; `outcome_unknown` is resolved only through the durable
    mutation-status route with one status read and never retried or
    duplicated. The configuration dialog is the single token-file-path
    disclosure (copy copies descriptor JSON, never token content), connection
    tests render classifications only, and the simulator renders titles and
    counts with `payloadHash` — never memory body text. Assistant objects,
    dialog drafts, and status text are purged on Lock, authentication
    rejection, and asynchronous session close. The built gate
    (`scripts/web-policy-e2e.mjs`) proves the full lifecycle with exact
    per-viewport route counters, cookie/storage cleanliness, and zero token
    or content leakage.

## Residual risk and honest limitations

- Policies govern access through MEMORI. A process with unrestricted filesystem
  access as the same OS user can read the unencrypted vault and credential files;
  MEMORI is not an OS sandbox or encryption boundary.
- Revocation prevents later MEMORI retrieval but cannot erase content already copied
  into assistant logs, terminal output, user-managed copies, or storage remnants.
- Invalid persisted handoff entries remain on disk and are re-rejected because Node
  lacks a descriptor-relative safe rename/unlink primitive. Directory or aggregate
  limit failure rejects all persisted handoffs until the owner repairs the directory.
- Unexpected or malformed proposal-directory entries make the complete owner
  inbox unavailable until repaired. A malformed, linked, nonregular, changed, or
  wrong-vault referenced record closes the affected detail without quarantine.
  These workers fail closed but do not claim containment of a hostile same-user
  filesystem process.
- The record quarantine operation is fail-closed, recreates a symbolic link only
  from its stored link text, and never overwrites an existing quarantine entry,
  but Node still lacks a descriptor-relative rename/unlink primitive. Special
  non-file entries remain ignored, and P0-1 does not claim a hostile same-user
  filesystem process is contained. Legacy partial-hash records require explicit
  owner repair or migration.
- The lexical projection is a real disposable SQLite FTS5 database with private
  `0600` mode inside a `0700` index directory. Reads bind the root and index
  directories by descriptor/inode, reject symlinks and non-owner files, verify
  the rollback-journal header (rejecting persistent-WAL databases without
  creating `-wal`/`-shm` sidecars), and revalidate the complete strict schema,
  tokenizer, `user_version`, vault identity, index revision, and projected
  content before any query. Weakened ordinary tables, alternate tokenizers,
  plain-table FTS replacements, unexpected triggers, and missing metadata rows
  are rejected and rebuilt from canonical authority rather than trusted.
  Publication is compare-and-swap against the captured index-revision baseline:
  a lost same-revision race may only adopt a byte-identical winner, a
  concurrent newer revision forces a fixed `stale` failure and reader rebuild,
  and no stale rebuild can replace the current projection. All SQL is
  parameter-bound; oversized, malformed-Unicode, or too-many-token queries are
  deterministic validation failures before SQLite execution and never narrow to
  a shorter query or match-all scan. Deletion purge and rebuild use the same
  authority; future vector/cache propagation remains unimplemented.
- Tombstone, receipt, and event journals have fixed per-row, entry-count, and
  total-file limits and do not yet rotate. Their private POSIX modes are tightened
  during controlled access. In-process mutations and rebuild publication are
  serialized together, but separate daemon processes have no shared writer
  lock. Node pathname APIs also cannot
  fully contain a malicious same-user process swapping a vault ancestor; the
  implementation performs no-follow and descriptor/inode checks and fails closed
  where those checks detect a change.
- Owner-only loopback backup/restore workflows are implemented with leaf-only
  input, configured private roots, explicit plaintext approval, exact hashes,
  durable status/recovery, and no assistant MCP expansion. Web workflows,
  archive extraction, official portable-memory conformance, automatic secret
  scanning, the Review Inbox decision lifecycle, remaining product screens, and
  optional model integration are not implemented. The read-only Review Inbox and
  its maintained browser/axe regression gate are implemented. Strict local `.mbak`
  publication and isolated restore are
  plaintext and require cooperatively
  controlled same-user paths because Node lacks descriptor-relative pathname
  syscalls. A destination-parent replacement after `mkdir` but before open fails
  before data is written yet can leave an empty transaction directory under the
  displaced parent.
- The web F1 browser boundary proves credential-free health plus inline
  memory-only owner Unlock/Lock/status and internal protected verify transport.
  F2A adds strict read-only owner proposal routes and clients. F2B adds the
  responsive read-only Review Inbox and a maintained five-viewport
  Playwright/axe suite. P0-WEB-F3 adds the complete proposal decision lifecycle
  with two-step confirmation, inert hostile-text editing, no blind retry, and
  synchronous purge on lock.
- P0-CRUD-F1A and P0-CRUD-F1B establish the owner memory read, mutation, and
  history security boundary. All memory endpoints require owner authorization;
  assistant callers receive 403 `owner_required` without leaking resource
  existence. Browser-origin mutation POSTs require single-use 64-character hex
  CSRF tokens. Mutations enforce optimistic concurrency via `expectedVersion`
  (returning 409 `version_conflict`) and prohibit sensitivity downgrades from
  `highly_sensitive` (returning 400 `sensitivity_downgrade`). Historical version
  summaries are strictly descending and content-free; any corrupt or missing
  historical leaf causes fail-closed 503 `history_unavailable` without
  quarantining or modifying files. Deletion is audited and tombstone-first,
  unlinking the canonical markdown file while preserving historical JSON
  snapshots. Mutation outcomes are persisted in `audit/mutations.jsonl` and
  reloaded on authority startup, enabling reliable client outcome recovery via
  `/v1/owner/memory-mutations/:mutationId` on network timeout without hazardous
  blind retries.
- In-browser Memory Library, Quick Capture, and Owner CRUD UI operations (P0-CRUD-F1C)
  maintain strict client isolation: no JS-readable use of `localStorage`,
  `sessionStorage`, `indexedDB`, Cache API, or `document.cookie` for tokens, CSRF
  values, or memory text (the daemon's `HttpOnly`, `SameSite=Strict`, `Path=/v1/`
  CSRF-binding cookie is inaccessible to scripts and only ever binds the CSRF
  ceremony). User memory strings and canonical text are rendered strictly
  via safe DOM text APIs (`textContent`), completely eliminating script injection or HTML
  interpretation sinks. Every asynchronous operation is bounded by `libraryEpoch`
  stale-result guards to prevent post-lock repopulation. Locking, credential rejection,
  or session close synchronously purges all in-memory arrays and DOM elements, restoring
  the locked state.
- The Assistant Profile policy backend has no visual UI yet (P0-POLICY-UI-B is
  unimplemented); administration happens through the API clients and CLI. The
  CLI `assistant setup` intentionally applies explicit broad defaults, while a
  future owner-browser create flow will default conservative deny-all.
  Assistant-mutation journals, like other audit journals, have fixed bounds and
  do not rotate. The connection probe runs a short-lived official-SDK child
  process with a bounded lifetime and content-free results; it does not claim
  to contain a hostile child beyond killing it at timeout.
- Plain HTTP cannot authenticate the listener: a hostile local process may spoof
  a port or receive a bearer. Same-origin XSS, extensions, and DevTools can see
  or use the in-memory bearer. Close aborts in-flight work and drops the
  JavaScript reference but does not rotate, scrub, or securely erase it. A
  hostile same-user/OS process is out of scope; MEMORI is not an OS sandbox.
- Shipped IPv6 intentionally uses a `localhost` browser origin while the socket
  binds `::1`, because Chromium rejects bracketed IPv6 CSP sources. Direct
  bracketed-literal transport is lower-layer evidence only.
- The built-artifact smoke uses only loopback listeners and proves local process
  behavior; it is not a general network sandbox or installer/package-signing test.
- SSD secure erase and deletion from third-party systems are out of scope and are not
  claimed.
