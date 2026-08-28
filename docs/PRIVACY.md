
# MEMORI — Privacy

## What is stored
Local vault at user-chosen path (supports spaces, Unicode, external drives).
Markdown + JSON/JSONL canonical records; SQLite as a disposable projection.
Secret values are **never** stored — only `SecretRef` metadata with
`valuePresent: false`.

## What leaves the device
**Nothing by default.** No outbound request is required for startup, search,
review, policy, handoff, backup, or export. Network access is centralized in a
client layer; in local-only mode non-loopback destinations are refused. The
Privacy Center shows current network mode.

## Optional local model
Ollama (P1) is loopback-only, discovered dynamically, never auto-pulled. A
missing/stopped Ollama degrades to deterministic mode. No data is sent to a
suspected secret for classification.

## Logs
Application logs exclude raw memory content by default. MCP protocol output →
stdout; MCP diagnostics → stderr.

## Backups & revocation
Backups are deterministic and local; restore verifies vault ID, checksums,
schema, and applies tombstones. **Revocation limitation:** revocation prevents
future MEMORI retrieval but cannot erase copies already copied by another
assistant or stored in a user-managed backup or SSD wear-leveling.
