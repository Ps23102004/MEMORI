# MEMORI — Architecture

## Runtime boundaries

```text
CLI ── credential-backed loopback HTTP ──┐
                                         │
MCP SDK server ── credential-backed HTTP ├──► daemon ──► canonical vault
  ▲                                      │                  │
  └── official SDK stdio client          │                  ├── records/audit/policy
                                         │                  └── bounded handoff loader
web health client ── credential-free GET /health ─┤
web owner session ── bearer status + proposal GETs + verify proof ─┘
```

- The **daemon** is the storage, policy, authorization-time, audit, and mutation
  authority. It binds exact IPv4 or IPv6 loopback addresses, validates Host and
  configured Origin values, and reloads canonical credential files for each request.
- The production **MCP** process uses `@modelcontextprotocol/sdk` over stdio and
  exposes exactly `memori_search`, `memori_context_preview`,
  `memori_propose_memory`, and `memori_read_handoff`. Its immutable environment is
  limited to `MEMORI_ASSISTANT_ID`, `MEMORI_DAEMON_URL`, and
  `MEMORI_TOKEN_FILE`. It proves the daemon-owned credential identity before each
  tool dispatch and writes protocol frames only to stdout.
- The **CLI** provides strict help, version, status, diagnostics, verify, rebuild,
  assistant setup/config, safe daemon startup, and the bounded assistant operations.
  Generated generic and Qwen Code descriptors point to the built MCP entry when the
  CLI itself is built and never embed token content.
- The **web** app is a static browser bundle and exact-loopback server. Health
  remains a credential-free `GET /health`. Its browser-only owner client supports
  inline memory-only Unlock/Lock, bounded `/status`, and strict owner proposal
  list/detail GETs. F2B renders those reads as a responsive, read-only Review
  Inbox: the queue contains content-free summaries, full proposal text appears
  only after explicit selection, and related records remain metadata-only. The
  internal `/v1/verify` POST exists only to prove protected transport. No proposal
  decision or other owner mutation is exposed.

## Browser health boundary

The browser client accepts only `http://127.0.0.1:<port>`,
`http://localhost:<port>`, or `http://[::1]:<port>` at the exact root. It rejects
credentials, paths, queries, fragments, redirects, alternate host spellings,
implicit ports, oversized bodies, malformed UTF-8/JSON, and non-exact health
records. Timeout and caller cancellation cover both headers and body streaming.
The daemon still requires the browser's exact configured Origin before returning
health. An opaque fetch failure is reported honestly as unreachable or Origin not
configured; the UI does not infer that the daemon is offline.

## Browser owner-session boundary

Owner admission requires valid health for the unchanged normalized daemon base,
an exact HTTP loopback page origin, the same textual hostname on page and daemon,
and no controlling service worker. The bearer field accepts 32–1024 visible
printable ASCII characters, clears on submit, and passes the value into one
private session object; it is never persisted, rendered, logged, or copied into
page state. Owner requests are bounded, no-store, no-referrer, redirect-error,
credentialed CORS calls. Authentication rejection hard-locks. Address edits,
explicit Lock, idle close, `pagehide`, BFCache restore, and service-worker
controller change abort work and drop the session's JavaScript bearer reference.

The daemon gives every instance a random CSRF cookie name and issues random
32-byte tokens. Cookies are `HttpOnly`, `SameSite=Strict`, `Path=/v1/`, and
TTL-bounded; server state binds token digest, exact Origin, credential digest,
and expiry in a bounded store. Cookie/header duplication, mismatch, replay,
expiry, and eviction reject. The browser serializes verify, gets fresh CSRF
immediately before each POST, and never retries an ambiguous dispatched request.
Proposal list/detail calls are exact bounded GETs with no request body or CSRF
header. Both the Node and browser owner clients validate the complete response
shape and byte ceilings and never retry a rejected or malformed read.

## Data and authorization

- Canonical Markdown records and JSON/JSONL metadata are authoritative. The
  lexical index is a disposable real SQLite FTS5 projection
  (`index/projection.sqlite`) rebuilt from canonical records and authoritative
  tombstones; it is never the source of truth and is validated against the
  exact strict schema, FTS5 tokenizer, `user_version`, vault identity, index
  revision, and full projected content before any read.
- P0-1 places one strict schema/hash boundary in front of recovered canonical
  records and assistant policies. A record reaches `activeRecords` or the
  rebuildable lexical projection only after bounded no-follow regular-file read,
  fatal UTF-8/JSON decode, exact schema validation, complete-record hash
  verification, vault binding, and filename/ID binding. Invalid record files are
  quarantined by fixed reason without logging content, using collision-safe
  non-overwriting destinations for regular files and links when safely possible;
  invalid policies are skipped fail-closed. Projection additionally requires a
  bounded no-follow strict manifest as its trusted vault identity. Durable writes
  cap both compact DTO and rendered Markdown bytes before canonical/history
  mutation. Policy creation separately caps compact and exact pretty persisted
  JSON before policy, credential, manifest, or audit mutation. Owner HTTP record
  hashes are optional input metadata only; the daemon always recomputes them.
  These P0-1 controls passed two independent C2 reviews.
- Caller identity comes only from SHA-256-digested bearer credential mappings. Public
  requests cannot set identity, policy, owner role, credentials, or authorization
  time.
- Assistants are proposal-only for durable memory writes. Search, preview, and
  handoff delivery are filtered by the authenticated policy before composition.
  Every record scope requires an explicit policy allow; project records and
  nonempty record project-sharing allow-lists also bind to the effective
  request/default project.
- P0-WEB-F2A places an exact 256-KiB schema boundary in front of persisted
  proposals and exposes only owner-authenticated `GET /v1/owner/proposals` and
  `GET /v1/owner/proposals/:proposalId`. Lists contain at most 128 deterministic
  content-free rows. Detail returns one full proposal plus at most 64 bounded
  related-memory metadata summaries; it never returns related canonical text or
  provenance. F2B consumes only those GETs and retains proposal data only in the
  current page session. It discards stale asynchronous results and synchronously
  clears proposal objects and rendered content on Lock, authentication rejection,
  address change, lifecycle close, service-worker control, or session close. All
  untrusted proposal fields are rendered as text. There is no decision route, CLI
  command, MCP expansion, or persistence of proposal data in this slice.
- Context Passports admit only complete items under both the token budget and the
  40,000-byte UTF-8 cap; Markdown, structured items, omission evidence, token counts,
  and hashes describe the same admitted set.
- Active-handoff preview and explicit handoff reads share canonical capsule
  validation, target/project/purpose/policy/status/expiry/integrity selection.
  Assistant-visible results never include denied identifiers or denial counts.

## Persisted handoff boundary

Node does not expose `openat`, so persisted handoffs are read by a short-lived,
bounded worker whose process cwd is kernel-bound to the originally opened handoff
directory. Parent and worker compare directory device/inode identity. The worker
uses streaming directory enumeration, entry/raw/aggregate/output/time limits,
no-follow regular-file opens, fatal UTF-8, strict canonical schema and hash checks,
canonical filename/ID matching, duplicate rejection, ordinal ordering, and a bounded
fixed protocol. Unsupported no-follow platforms fail closed. Invalid entries remain
in place for rejection on later loads because Node cannot safely quarantine them by
descriptor-relative rename.

## Persisted proposal and related-record boundary

Persisted owner proposals are loaded all-or-nothing by a short-lived worker whose
cwd is kernel-bound to the opened proposal directory. The parent binds and
rechecks both the vault root and proposal directory; the worker enforces no-follow
regular-file reads, fatal UTF-8, exact proposal validation, filename/ID binding,
ASCII ordinal uniqueness, and fixed count, per-file, 8-MiB aggregate, output, and
time limits. An absent proposal directory means an empty inbox; an unexpected,
malformed, linked, nonregular, duplicated, or changed entry makes the complete
inbox unavailable without quarantine or repair.

Proposal detail uses a separate short-lived worker bound to the opened memories
directory and rechecks the vault root and memories directory around execution.
At most 64 unique safe related IDs and the vault ID travel through a bounded stdin
envelope rather than process arguments. Each present leaf must be a stable
no-follow regular file with fatal UTF-8, exact record schema, valid complete hash,
and matching filename, record ID, and vault ID. Tombstoned or genuinely absent
records are reported as missing. Any malformed, linked, nonregular, changed, or
wrong-vault referenced record fails the detail read closed without invoking the
mutating record snapshot/quarantine path.

## Isolated restore boundary

P0-4C restores only into an absent leaf under an existing owner-private parent.
An exact canonical `.mbak` is copied into a deterministic sibling transaction;
a self-hashed intent binds the parent and stage inodes, destination, vault,
backup bytes, and the complete independently rederived output plan. Intent is
the roll-forward point of no return. Publication creates and fsyncs the complete
directory hierarchy, installs a full-intent destination marker, publishes
tombstones before records and remaining authority, and rebuilds the disposable
lexical projection. Strict live-vault loading must reproduce the original backup
bytes before a resumable COMMIT is accepted. Startup recovery runs before normal
Authority open, and normal reads fail closed while authenticated restore state is
pending. Unknown or divergent state is preserved.

P0-4D keeps filesystem authority out of the wire. The owner supplies only safe
leaf names and hashes; the daemon binds one canonical private restore parent at
startup and rechecks its device/inode on every request. Prepared restore
capabilities are content-free, durable, exact-canonical private files capped at
32 entries with no eviction. Six owner-only routes provide backup create/status
and restore preview/commit/recover/status. The API client and CLI mirror those
operations, while assistant MCP remains exactly four non-backup tools.

## Build and process artifacts

`pnpm build` uses pinned esbuild to emit seven ignored Node 22 ESM artifacts and
three ignored static browser artifacts:

- `apps/daemon/dist/index.js`
- `apps/daemon/dist/server.js`
- `apps/daemon/dist/handoff-loader-worker.js`
- `apps/daemon/dist/proposal-loader-worker.js`
- `apps/daemon/dist/related-record-loader-worker.js`
- `apps/mcp/dist/index.js`
- `apps/cli/dist/index.js`
- `apps/web/dist/index.html`
- `apps/web/dist/assets/index.js`
- `apps/web/dist/assets/index.css`

Each build compiles before replacing only the four known `dist` directories,
rejects repository paths in output, applies executable modes only to Node entry
artifacts, and prints a sorted byte count and SHA-256 list. The web server exposes
only the three fixed files, validates its exact Host, binds only loopback, and
sets a restrictive CSP and no-store/security headers. For an IPv6 listener, the
socket binds `::1` but the browser uses `localhost`: Chromium rejects bracketed
IPv6 CSP sources. Direct `http://[::1]` transport is lower-layer evidence only.

The CLI keeps its optional daemon-start import as an explicit workspace package
boundary so that the daemon resolves its sibling workers from the daemon `dist`
directory. All ten artifacts are built together by the root build and package-local
start scripts use their corresponding emitted entry.

The built daemon reports its OS-assigned port to its parent over a fixed IPC message.
The artifact E2E smoke starts the daemon with a path-containing-spaces vault, creates
real credentials/policy/handoff/proposal state, verifies substantive web artifacts,
exercises proposal list/detail and a related-memory summary, and runs the executable
CLI and official MCP SDK client including active-handoff worker delivery. It then
proves signal shutdown, port release, and cleanup of all three daemon workers.

The maintained Playwright/axe gate starts a disposable daemon and web server
with synthetic proposals and runs five viewports: 1440x900, 1280x800, 1024x768,
390x844, and 360x800. It proves query-free exact owner GET routes, no detail
prefetch, hostile proposal text remains inert, queue/detail responsive and
focus behavior, held late-result suppression, explicit Lock purge, real 401
session-close purge, no mutation controls, no horizontal overflow, zero axe
violations across 21 scans, the 23 exact review routes plus nine exact
owner-memory route counters, a full built Memory Library CRUD journey at
1024x768, and real browser cookie-attribute/storage/URL inspection with ten
durable screenshots under `docs/screenshots/web-f1c/`. The package-pinned
Chromium revision is provisioned explicitly with `pnpm setup:browsers`.

## Owner memory mutations and history boundary

P0-CRUD-F1B completes the versioned owner memory mutations and history surface
on top of the canonical owner memory read foundation established in P0-CRUD-F1A:

- **Strict Wire Contracts & Validation**: Wire types in `@memori/schema` define
  `OwnerMemoryCreateRequest`, `OwnerMemoryMutationRequest` (`update`, `supersede`,
  `expire`, `delete`), `OwnerMemoryMutationResult`, `OwnerMemoryMutationStatusResult`,
  `OwnerMemoryHistoryRequest`, and `OwnerMemoryHistoryResult`. Fail-closed validators
  enforce non-empty update patches, valid ISO timestamps, safe IDs, and bounded
  page sizes (1–128).
- **HTTP Route Family & CSRF Protection**: Dispatched under owner authorization only
  (`POST /v1/owner/memories/create`, `POST /v1/owner/memories/:id/mutation`,
  `GET /v1/owner/memories/:id/history`, `GET /v1/owner/memory-mutations/:mutationId`).
  Assistant credentials receive 403 `owner_required`. Browser-origin mutation
  POSTs require single-use 64-character hex CSRF tokens with no reuse. The
  query-string-free security policy is preserved daemon-wide except for strictly
  parsed pagination params (`limit`, `cursor`) on the history route.
- **Optimistic Concurrency & Security Rules**: Mutations validate `expectedVersion`;
  a mismatch throws `version_conflict` (HTTP 409). Attempted sensitivity
  downgrades (e.g. lowering from `highly_sensitive`) throw `sensitivity_downgrade`
  (HTTP 400).
- **Version Archiving & Atomic Persistence**: Prior versions are snapshotted to
  `history/memories/${id}.v${version}.json` before the active markdown file
  (`memories/${id}.md`) is updated. The active record version is monotonically
  incremented and the FTS5 projection is refreshed compare-and-swap.
- **Audited Tombstone-First Deletion**: Deleting a memory persists an audited
  tombstone to `records/tombstones/`, removes the canonical markdown file, purges
  the record from FTS5 index, and records `memory_deleted` in the audit log.
  Historical JSON snapshots are preserved for audit inspection.
- **Durable Mutation Registry & Outcome Recovery**: Mutation outcomes are recorded
  in an append-only JSONL log (`audit/mutations.jsonl`) and held in an in-memory
  registry reloaded at authority startup. If a client-side timeout occurs while a
  mutation is in-flight, the client can recover the outcome via
  `GET /v1/owner/memory-mutations/:mutationId` without re-executing.
- **Fail-Closed History Reader**: Memory history returns strictly descending
  version summaries with `contentIncluded: false`. Any corrupted or missing
  historical leaf throws `history_unavailable` (HTTP 503) fail-closed without
  quarantining or modifying files.
- **Client Transport Hardening**: Both `LoopbackDaemonClient` and `BrowserOwnerSession`
  expose typed read, mutation, history, and status methods with strict response
  validation, byte caps, CSRF lifecycle integration, and no blind retries.
- **Memory Library, Quick Capture, and Owner CRUD UI (P0-CRUD-F1C)**:
  The owner web interface provides a full Memory Library with 250ms debounced
  FTS-backed search, multi-facet filtering (type, status, sensitivity), content-free
  queue rows, explicit-selection detail disclosure, and a metadata-only Version
  History timeline. Manual Quick Capture creates records with locally generated
  safe random mutation IDs and status recovery. Owner CRUD controls (Edit with
  conflict detection, Supersede with replacement candidate, Expire with confirmation,
  and Delete with tombstone confirmation) operate behind the active owner session with
  no JS-readable browser persistence of bearer/CSRF/memory content (`localStorage`,
  `sessionStorage`, `indexedDB`, Cache API, `document.cookie` stay clean; the daemon's
  `HttpOnly`, `SameSite=Strict`, `Path=/v1/` CSRF cookie is unreadable to scripts),
  strict text DOM APIs (`textContent` only), request epoch stale guards, and synchronous
  purge upon session lock or credential rejection.

## Owner assistant profile policy boundary

P0-POLICY-UI-A completes the owner-only Assistant Profile policy backend and
every non-visual client for it:

- **Strict Wire Contracts & Validation**: Wire types in `@memori/schema` define
  `OwnerAssistantProfileSummary`, `OwnerAssistantProfileDetail`,
  `OwnerAssistantProfileCreateRequest`, `OwnerAssistantProfileMutationRequest`
  (`update`, `enable`, `disable`, `set_expiry`, `rotate_credential`),
  `OwnerAssistantProfileMutationResult`, `OwnerAssistantMutationStatusResult`,
  `OwnerAssistantConfigResult`, `OwnerAssistantConnectionTestResult`, and the
  `OwnerAssistantKnowledgeSimulation*` family under bounded
  `MAX_OWNER_ASSISTANT_*` caps. Fail-closed validators reject unknown keys,
  undefined optionals, unsafe IDs, traversal, caller/role fields, raw tokens,
  and client-supplied `nowIso` values.
- **Versioned Policy Mutations**: Every mutation carries a `mutationId` and
  `expectedPolicyVersion`; dispatch is serialized at the authority boundary,
  identical replays return the recorded outcome, definitive version conflicts
  refuse with 409, ambiguous dispatch reports `outcome_unknown`, and outcomes
  persist to append-only `audit/assistant-mutations.jsonl` reloaded at
  authority startup (the loader handles a fresh vault with no memory-mutation
  journal). Credential rotation replaces only the token file and never bumps
  the policy version. Disabled or expired assistants fail closed for propose
  and every other MCP operation.
- **HTTP Route Family**: Eight exact owner-authenticated routes —
  `GET /v1/owner/assistants`, `POST /v1/owner/assistants/create`,
  `POST /v1/owner/assistants/:id/mutation` (via `outcomeSensitiveDispatch`,
  504 `outcome_unknown` on deadline), `GET /v1/owner/assistants/:id`,
  `GET /v1/owner/assistant-mutations/:mutationId`,
  `GET /v1/owner/assistants/:id/config`,
  `POST /v1/owner/assistants/:id/connection-test`, and
  `POST /v1/owner/assistants/:id/simulate`. Assistant credentials receive 403
  `owner_required`; POST bodies are capped at 4 KiB. The config route is the
  only surface returning the token-file path, and it never returns token
  content.
- **Configuration Generation**: `assistant-config.ts` produces the generic and
  Qwen stdio descriptors (`mcpServers.memori` with command, arguments,
  assistant ID, loopback daemon URL, and token-file path) over a normalized
  exact-loopback daemon URL. Owner-browser creation defaults to a conservative
  deny-all policy; the CLI keeps its own explicit broad defaults.
- **Connection Probe**: `assistant-connection.ts` spawns a real
  official-MCP-SDK `StdioClientTransport` child, verifies exactly the four
  tools, and returns one of nine content-free classifications (`success`,
  `daemon_unreachable`, `credential_invalid`, `identity_mismatch`, `disabled`,
  `expired`, `mcp_start_failed`, `protocol_failed`, `timeout`). The route
  clamps the probe timeout inside the remaining HTTP request deadline and a
  timeout kills the child.
- **Knowledge Simulator**: The owner-only simulator runs the same canonical
  selection path as the assistant preview and returns `payloadHash` parity
  evidence with the `returnedMemoryIds` a policy-authorized assistant would
  receive; it writes no access receipts and exposes no denied identifiers.
- **Client Transports**: `LoopbackDaemonClient` and `BrowserOwnerSession` each
  expose the eight-method family with strict response revalidation,
  per-endpoint byte caps (512-KiB list/simulation, 256-KiB detail, 64-KiB
  mutation/status/config/connection-test), identity cross-checks, CSRF
  lifecycle in the browser transport, and no blind retries.
- **Build Boundary**: `scripts/build.mjs` keeps `@modelcontextprotocol/sdk`
  external to the daemon bundle entries so the built server can spawn real
  official-SDK MCP children; the built-artifact smoke proves the daemon, CLI,
  and MCP lifecycle.
- **Owner Assistant Profiles UI (P0-POLICY-UI-B)**: The web app renders the
  exact wire contracts as an Assistant Profiles surface beside the Memory
  Library: a content-free summary list (display name, enabled/disabled and
  expired badges, policy version, assistant id), a detail view whose policy
  snapshot is fully structured (scopes, memory types, purposes, sensitivity
  ceiling, budgets, preview requirement, expiry — no raw JSON editor), a
  conservative deny-all creation dialog, a structured Policy Editor that
  commits versioned `update` mutations, two-step enable/disable confirmation
  with explicit fail-closed consequence copy, credential expiry set/clear,
  token-only credential rotation, a configuration view that discloses only the
  token-file path plus copyable generic and Qwen descriptors (never token
  content), a connection test reporting only pass/fail classifications, and an
  owner-only content-free retrieval simulator. Mutations surface definitive
  version conflicts without destroying the operator draft and resolve
  `outcome_unknown` strictly through the durable mutation-status route with no
  retry. Locking purges every assistant object and dialog draft. A built
  Playwright/axe gate (`scripts/web-policy-e2e.mjs`, wired into
  `test:e2e:built` as `test:e2e:web-policy:built`) drives the full lifecycle at
  1024x768 across five viewports (1440x900, 1280x800, 1024x768, 390x844,
  360x800), asserts the exact assistant route counters per viewport
  (`assistantListReads`, `assistantDetailReads`, `assistantCreates`,
  `assistantMutations`, `assistantMutationStatusReads`, `assistantConfigReads`,
  `assistantConnectionTests`, `assistantSimulations`,
  `assistantCsrfCeremonies`, `unexpected`), verifies the cookie/storage
  boundary, and writes durable screenshots to `docs/screenshots/web-policy/`.

## Deliberate residual boundaries

- The complete-record hash intentionally rejects records written under the older
  partial hash contract; no automatic legacy migration exists yet.
- The Assistant Profile policy backend, clients, CLI, and the owner Assistant
  Profiles/Policy Editor UI exist (P0-POLICY-UI-A/B); assistant administration
  in the browser remains single-assistant scoped (no bulk operations), and the
  assistant MCP surface stays exactly four tools.
- Complete deletion propagation through cache/vector surfaces, a web backup
  and restore workflow, `.mem` archive conformance, remaining owner product screens
  (Context Passport UI, Activity UI, Handoff authoring UI, Recovery UI),
  Ollama integration, and packaging as a desktop application remain future work. Truthful
  browser health, memory-only owner session admission, strict proposal decision lifecycle,
  read-only Review Inbox with browser/axe gate, the Assistant Profiles/Policy
  Editor UI with its own built browser/axe gate, strict local `.mbak` publication,
  isolated absent-destination restore, owner memory reads (F1A), versioned owner memory
  mutations and history (F1B), and the complete Memory Library, Quick Capture, and Owner
  CRUD UI (F1C) exist.
- Plain HTTP provides no listener authenticity; a hostile local process can
  spoof a port or receive a bearer. Same-origin XSS, extensions, and DevTools can
  observe or use the bearer. Session close aborts and drops the JavaScript
  reference but does not rotate, scrub, or securely erase it.
- MEMORI is an application authorization boundary, not an operating-system sandbox.
