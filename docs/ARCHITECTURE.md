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
web owner session ── bearer status + protected verify proof ─┘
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
- The **web F1** app is a static browser bundle and exact-loopback server. Health
  remains a credential-free `GET /health`. A separate browser-only owner client
  supports inline memory-only Unlock/Lock and bounded `/status`; its internal
  `/v1/verify` POST exists only to prove protected transport. No product workflow
  or owner mutation is exposed.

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

## Data and authorization

- Canonical Markdown records and JSON/JSONL metadata are authoritative. The current
  lexical index is a disposable in-process projection, not SQLite/FTS5.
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

`pnpm build` uses pinned esbuild to emit five ignored Node 22 ESM artifacts and
three ignored static browser artifacts:

- `apps/daemon/dist/index.js`
- `apps/daemon/dist/server.js`
- `apps/daemon/dist/handoff-loader-worker.js`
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
boundary so that the daemon resolves its sibling worker from the daemon `dist`
directory. All eight artifacts are built together by the root build and package-local
start scripts use their corresponding emitted entry.

The built daemon reports its OS-assigned port to its parent over a fixed IPC message.
The artifact E2E smoke starts the daemon with a path-containing-spaces vault, creates
real credentials/policy/handoff state, verifies substantive web artifacts, exercises the executable CLI and official MCP
SDK client including active-handoff worker delivery, then proves signal shutdown,
port release, and child/worker cleanup.

## Deliberate residual boundaries

- The lexical projection is not yet a durable SQLite/FTS implementation.
- The complete-record hash intentionally rejects records written under the older
  partial hash contract; no automatic legacy migration exists yet.
- Complete deletion propagation through cache/vector/durable FTS, a web backup
  and restore workflow, `.mem` archive conformance, Review Inbox lifecycle,
  owner read/review product UI, durable automated axe/Playwright coverage,
  Ollama integration, and packaging as a desktop application remain future work.
  Truthful browser health plus memory-only owner session admission, strict local
  `.mbak` publication, isolated absent-destination restore, and owner
  HTTP/API-client/CLI workflows exist.
- Plain HTTP provides no listener authenticity; a hostile local process can
  spoof a port or receive a bearer. Same-origin XSS, extensions, and DevTools can
  observe or use the bearer. Session close aborts and drops the JavaScript
  reference but does not rotate, scrub, or securely erase it.
- MEMORI is an application authorization boundary, not an operating-system sandbox.
