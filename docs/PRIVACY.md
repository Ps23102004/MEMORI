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

## Logs and errors

MCP stdout is reserved for official protocol frames. MCP and daemon lifecycle
diagnostics use stderr and are fixed/sanitized. Client, HTTP, auth, loader, CLI, and
MCP errors are designed not to include raw memory text, tokens, authorization headers,
attacker URLs, absolute vault/token paths, raw selectors, stacks, or server error
bodies. Owner-only receipts may retain bounded denied identifiers and hashed query or
selector evidence; assistant summaries do not.

## Revocation, deletion, and backups

Credential rotation and policy revocation prevent future successful access through a
freshly authenticated MEMORI request. They cannot erase information already copied by
an authorized recipient or another local process.

Tombstone non-resurrection is tested at the core seam, but complete deletion through
all daemon, retrieval, handoff, export, cache, and future backup paths is not yet
proven. Backup/restore is not implemented. Physical flash erasure, user-managed copies,
and deletion from third-party logs are outside MEMORI's control.
