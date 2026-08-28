
# MEMORI — Architecture

## Component diagram
```
        ┌─────────────┐   typed REST/loopback   ┌──────────────┐
  web ──► (127.0.0.1) ──────────────────────────► daemon ──────┐
        └─────────────┘                                        │
        ┌─────────────┐   stdio (immutable env identity)         │
  mcp ──► (MEMORI_*    ──────────────────────────────────► core◄─┤
        └─────────────┘                                          │
        ┌─────────────┐                                          ▼
  cli ──└─────────────┘   admin ───────────────────►  vault ──► index
                                                         │
                                                   canonical MD+JSONL
```
- `web` React UI depends on `api-client` + `ui` only.
- `daemon` owns access; depends on `core` services.
- `core` depends on interfaces from `policy/vault/index/audit/retrieval/context`.
- `mcp` depends on `api-client` + MCP SDK (**never** on daemon files directly).
- `policy` has **no** LLM/React/Fastify dependency (deterministic firewall).
- `inference` (`none`/`ollama`) is optional, injected behind an interface.

## Process boundaries
- **Daemon** = the single storage + policy + audit authority. Binds 127.0.0.1/::1.
- **MCP** = a thin stdio bridge per assistant; identity comes from immutable env
  (`MEMORI_ASSISTANT_ID`, `MEMORI_DAEMON_URL`, `MEMORI_TOKEN_FILE`), never from
  tool arguments. It cannot mutate durable memory.
- **CLI** = admin: status, verify, rebuild, assistant setup, backup, diagnostics.

## Consistency & locking
- Canonical Markdown records (YAML frontmatter) + JSON/JSONL are **authoritative**.
- SQLite (FTS5) is a **disposable projection**, rebuildable from canonical + tombstones.
- Writes are atomic: temp file → fsync → rename; stale-lock recovery.
- Crash during write never loses the previous canonical record.
- A failed index update marks the index dirty; canonical is never lost.

## Local auth
- Loopback-only by default; `Host`/`Origin` validated; CSRF on mutating UI.
- Rotatable adapter credentials in 0600 user files; no tokens in URLs/logs.

## Extension points
- `LocalInferenceProvider` (`none`, later `ollama`) — spec §14.
- `EmbeddingProvider` — optional, P1, model-tagged, never auto-pulled.
- `Tokenizer` — pluggable; conservative estimator ships in P0.
- `.mem` portable-memory adapter — internal L0 seam now; official conformance P1.

See ADR-0001 for the zero-runtime-dependency core decision.
