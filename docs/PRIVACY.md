# MEMORI — Privacy

## Stored locally

The daemon uses a user-selected local vault. Canonical records, policy, handoffs,
proposals, audit events/receipts, tombstones, credential files, and a disposable
SQLite FTS5 lexical projection are stored there. Memory records currently accept arbitrary
owner-approved text; a secret-value detector/rejection gate is not implemented.
Treat all vault content as sensitive. Authentication bearer credentials are stored
in private token files and must be protected as secrets.

Proposals may contain canonical text, rationale, source excerpts or hashes, and
decision metadata. They are sensitive vault content even while pending and are
not approved memory.

The current vault is not encrypted by MEMORI. A process running as the same OS user
with unrestricted filesystem access can bypass MEMORI policy and read its files.

## Network boundary

The shipped daemon, API client, CLI, and MCP adapter use exact loopback HTTP only.
Normal operation and the built-artifact E2E smoke make no external request. The MCP
process communicates with its host over stdio and with the daemon over loopback.
There is no telemetry, hosted account, remote database, or required model in the
current implementation.

Optional Ollama support and a browser Privacy Center are design intentions, not
implemented Phase 5A features. No claim is made about data handling by future model,
browser, plugin, or third-party integrations.

P0-WEB-F1 keeps health credential-free and adds inline owner Unlock/Lock plus
bounded owner status. F2A adds exact bounded owner-only proposal list/detail
GETs to the browser client. F2B renders them as a read-only Review Inbox; no
decision mutation is exposed. List responses and rows contain bounded metadata
and `contentIncluded:false`; detail intentionally returns and renders the full
proposal only after explicit authenticated owner selection. Related memory
summaries include bounded title/type/scope/status metadata while omitting
canonical text and provenance. Proposal data is retained only in JavaScript
objects and the current DOM. Lock, authentication rejection, address change,
lifecycle close, service-worker control, and asynchronous session close abort
requests and synchronously purge those objects and rendered nodes; late results
are discarded. The bearer field clears on submit and the bearer is held only by
one private in-memory session; it is not placed in a URL, build input, storage,
service worker, log, telemetry, rendered status, or page state. Presentation
preferences alone may use local storage. The daemon address is not persisted as
a connection claim. Other product workflows and the Privacy Center remain
unimplemented.

Owner browser calls require the same textual HTTP loopback host as the page,
use no-store/no-referrer/redirect-error bounded fetches, and send cookies only
through browser credential mode. Every protected verify POST obtains fresh
single-use CSRF state immediately before dispatch. Explicit Lock,
authentication rejection, address change, idle close, `pagehide`, BFCache
restoration, and service-worker controller change abort and drop the JavaScript
bearer reference. This is not secure erasure or rotation. Shipped IPv6 uses a
`localhost` browser origin over an `::1` listener because Chromium rejects
bracketed IPv6 CSP sources.

Proposal reads are bodyless GETs and carry no CSRF token. Owner authentication
rejection still hard-locks the memory-only browser session, and neither client
retries a rejected or malformed proposal read. Proposal fields use text-only DOM
sinks; HTML-like content cannot create links, images, or executable markup.

P0-POLICY-UI-A keeps every assistant-profile surface owner-only. The
configuration endpoint is the only route that returns the local token-file
path, and no surface ever returns token content; generated generic and Qwen
descriptors carry the path, assistant ID, loopback URL, and command only.
Mutation responses and the durable `audit/assistant-mutations.jsonl` outcome
registry are content-free (status, versions, timestamps, and identifiers).
Connection-test results are content-free classifications; the probe never
echoes child-process output, token material, or headers. The knowledge
simulator is owner-only, returns policy-parity evidence (`payloadHash` and the
memory identifiers an authorized assistant would receive), and writes no
access receipts.

The Assistant Profiles/Policy Editor UI (P0-POLICY-UI-B) keeps these
properties in the browser: the configuration dialog is the only UI surface
that discloses the token-file path and it never displays token content
(copy actions copy only the generated generic or Qwen descriptor JSON);
connection-test results render pass/fail classifications and counts only;
the retrieval simulator is owner-only and renders content-free titles and
counts with the payload-hash line, never memory body text; profile lists and
detail views expose policy state (identifiers, versions, budgets, scope and
type allow-lists) but never memory content; and Lock, authentication
rejection, and asynchronous session close purge every assistant object,
dialog draft, and status message.

The maintained browser regression gate creates only disposable synthetic vault
content and private temporary credentials, redacts process diagnostics, and
removes its temporary root during cleanup. It makes no external request and
persists no proposal data in browser storage.

## Logs and errors

MCP stdout is reserved for official protocol frames. MCP and daemon lifecycle
diagnostics use stderr and are fixed/sanitized. Client, HTTP, auth, loader, CLI, and
MCP errors are designed not to include raw memory text, tokens, authorization headers,
attacker URLs, absolute vault/token paths, raw selectors, stacks, or server error
bodies. Owner-only receipts may retain bounded denied identifiers and hashed query or
selector evidence; assistant summaries do not.

The related-record worker receives owner-only vault and record identifiers in a
bounded stdin envelope rather than process arguments. Proposal and related-record
loader failures return fixed errors without echoing proposal or record content.

Audit JSONL is bounded by row, entry count, and total bytes, uses fatal UTF-8 and
strict tombstone validation, and tightens controlled POSIX storage to private
directory/file modes. Rotation is not implemented, so reaching a bound is a
fail-closed owner maintenance condition.

## Revocation, deletion, and backups

Credential rotation and policy revocation prevent future successful access through a
freshly authenticated MEMORI request. They cannot erase information already copied by
an authorized recipient or another local process. Assistant-profile
disable and set_expiry mutations take effect immediately at the policy engine,
and disabling or expiring an assistant fails closed for proposing across all
four MCP operations; credential rotation replaces only the token file and
keeps the same policy version.

Dual-reviewed P0-2-C2 makes a strictly validated durable memory tombstone immediately
authoritative for current daemon search, preview, handoff selection, projection
rebuild, and official MCP reads. Physical canonical/projection cleanup is resumable,
and a truthful owner result reports pending cleanup. Current portable export/import
and newly created strict local backups suppress tombstoned canonical records.
F2A likewise reports tombstoned proposal-related records as missing rather than
projecting their metadata.
Isolated restore publishes the complete tombstone history before restored records
and rebuilds its disposable projection. The P0-4D owner wire returns only bounded
leaf names, hashes, revisions, counts, and status; no path, credential, identity,
time, or memory content is returned. Restored policies remain inert until the
owner creates fresh credentials, and the built flow proves source credentials are
rejected. The private runtime memory and assistant mutation outcome registries
remain durable across an ordinary daemon restart, but backup only validates their
source-file boundary: it does not copy their contents, and isolated restore does
not preserve old mutation replay or status results. The main validated audit event
history remains in the backup. Backups are plaintext and may contain user-authored secrets; approval is
an owner attestation, not automatic scanning. The disposable SQLite FTS5 projection stores
owner-private indexed memory text under `0600`. Deletion purges it eagerly from
tombstone authority; other canonical writes invalidate the stored revision and
the next search rebuilds the projection before reading it. Search query text is
never logged. Cache and vector propagation are not yet claimed. Record, handoff,
deletion, rebuild, backup
publication, and restore serialization is in-process only; multiple daemons are
not a supported concurrent-writer configuration. Old external backups, physical
flash erasure, user-managed copies, and deletion from third-party logs are outside
MEMORI's control.

Under P0-CRUD-F1A and P0-CRUD-F1B, memory library and history endpoints are
restricted to authenticated owners. Version history queries return strictly
content-free summaries (`contentIncluded: false`) detailing version numbers,
timestamps, mutation kinds, and actor identities without exposing prior text.
Sensitivity downgrade prevention ensures that memories marked `highly_sensitive`
cannot be downgraded through update mutations. Audited deletions write a durable
tombstone and unlink the canonical markdown file, immediately purging content from
the lexical search projection while preserving local historical JSON files under
private `0600` permissions for owner auditability; assistants have no access to
historical records or tombstones.

Under P0-CRUD-F1C, the owner Memory Library and Quick Capture UI preserve complete
client-side privacy: list rows remain content-free and reveal full canonical text
only upon explicit owner selection. Version history is metadata-only. Quick Capture
and owner edit drafts are ephemeral and kept in memory only; zero sensitive text is
written to `localStorage`, `sessionStorage`, `indexedDB`, Cache API, or URLs.
Locking the interface or losing authority immediately purges all memory data, search
queries, and drafts from the browser DOM and memory references.

Plain loopback HTTP provides no listener authenticity. A hostile local process
may spoof a port and receive a bearer; same-origin XSS, extensions, and DevTools
can observe or use it. A hostile same-user or operating-system process is outside
the application boundary. MEMORI is not an OS sandbox, and session close makes no
memory-scrubbing or secure-erasure claim.
