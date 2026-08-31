# MEMORI — Privacy

## Stored locally

The daemon uses a user-selected local vault. Canonical records, policy, handoffs,
proposals, audit events/receipts, tombstones, credential files, and a disposable
lexical projection are stored there. Memory records currently accept arbitrary
owner-approved text; a secret-value detector/rejection gate is not implemented.
Treat all vault content as sensitive. Authentication bearer credentials are stored
in private token files and must be protected as secrets.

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

P0-WEB-F0 ships only a credential-free local health view. Its request omits
credentials and cookies and contains no owner token, CSRF value, body, memory
content, or mutation. Only an exact configured loopback Origin can read the
bounded health record. Presentation preferences may be stored locally; the
daemon address is not persisted as a connection claim. Browser owner authority
and the Privacy Center remain unimplemented.

## Logs and errors

MCP stdout is reserved for official protocol frames. MCP and daemon lifecycle
diagnostics use stderr and are fixed/sanitized. Client, HTTP, auth, loader, CLI, and
MCP errors are designed not to include raw memory text, tokens, authorization headers,
attacker URLs, absolute vault/token paths, raw selectors, stacks, or server error
bodies. Owner-only receipts may retain bounded denied identifiers and hashed query or
selector evidence; assistant summaries do not.

Audit JSONL is bounded by row, entry count, and total bytes, uses fatal UTF-8 and
strict tombstone validation, and tightens controlled POSIX storage to private
directory/file modes. Rotation is not implemented, so reaching a bound is a
fail-closed owner maintenance condition.

## Revocation, deletion, and backups

Credential rotation and policy revocation prevent future successful access through a
freshly authenticated MEMORI request. They cannot erase information already copied by
an authorized recipient or another local process.

Dual-reviewed P0-2-C2 makes a strictly validated durable memory tombstone immediately
authoritative for current daemon search, preview, handoff selection, projection
rebuild, and official MCP reads. Physical canonical/projection cleanup is resumable,
and a truthful owner result reports pending cleanup. Current portable export/import
and newly created strict local backups suppress tombstoned canonical records.
Isolated restore publishes the complete tombstone history before restored records
and rebuilds its disposable projection. The P0-4D owner wire returns only bounded
leaf names, hashes, revisions, counts, and status; no path, credential, identity,
time, or memory content is returned. Restored policies remain inert until the
owner creates fresh credentials, and the built flow proves source credentials are
rejected. Backups are plaintext and may contain user-authored secrets; approval is
an owner attestation, not automatic scanning. Cache, vector, and durable FTS
propagation are not yet claimed. Record, handoff, deletion, rebuild, backup
publication, and restore serialization is in-process only; multiple daemons are
not a supported concurrent-writer configuration. Old external backups, physical
flash erasure, user-managed copies, and deletion from third-party logs are outside
MEMORI's control.
