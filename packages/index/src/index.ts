// Disposable lexical/FTS projection. The canonical Markdown records + tombstones
// remain the source of truth; this projection is always rebuildable. It is the
// P0 stand-in for a SQLite FTS5 index (P1). See docs/adr/0001 and
// THREAT_MODEL §13.
export type { ProjectionEntry, VaultDirs } from "@memori/vault";
export {
  rebuildIndex,
  atomicWrite,
  vaultPaths,
  isInsideRoot,
} from "@memori/vault";
