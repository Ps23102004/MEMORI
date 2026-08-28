
# MEMORI — Recovery

- **Backup:** deterministic local snapshot of canonical + audit + tombstones.
- **Restore:** validates vault ID, schema, checksums; applies tombstones before
   additions; never silently changes vault identity.
- **Index rebuild:** the lexical/FTS index is disposable; `memori rebuild`
   reconstructs it from canonical records + tombstones.
- **Corrupt-record quarantine:** malformed canonical files are moved to
   `quarantine/` with a reason; the vault does not crash or silently drop them.
- **External-drive recovery:** if the configured path's manifest is absent,
   MEMORI shows a safe "Vault unavailable" state and never creates or switches to
   a different empty vault.
- **Migration rollback:** migrations are backup-first and reversible where
   practical; destructive schema changes back up first.
