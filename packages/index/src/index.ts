// Disposable lexical/FTS projections. Canonical Markdown records + tombstones
// remain the source of truth; every projection is rebuildable.
export type { ProjectionEntry, VaultDirs } from "@memori/vault";
export {
  rebuildIndex,
  atomicWrite,
  vaultPaths,
  isInsideRoot,
} from "@memori/vault";
export * from "./sqlite-fts.ts";
