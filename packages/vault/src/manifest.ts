import * as fs from "node:fs";
import * as path from "node:path";
import type { VaultManifest } from "@memori/schema";
import { vaultPaths } from "./persist.ts";

/**
 * Open or create a vault. If a manifest already exists, it is returned as-is.
 * Never silently creates a second vault: if root has a manifest we use it; if
 * root has unrelated files we still proceed only because the caller chose this
 * exact path. A disconnected external drive leaves no manifest → unavailable.
 */
export function openOrCreateVault(
  root: string,
  vaultId: string,
): VaultManifest {
  const dirs = vaultPaths(root);
  fs.mkdirSync(root, { recursive: true });
  const manifestPath = path.join(root, "manifest.json");
  if (fs.existsSync(manifestPath)) {
    return JSON.parse(fs.readFileSync(manifestPath, "utf8")) as VaultManifest;
  }
  const now = new Date().toISOString();
  const manifest: VaultManifest = {
    schemaVersion: 1,
    vaultId,
    createdAt: now,
    updatedAt: now,
    indexRevision: 0,
    capabilities: [
      "markdown-canonical",
      "lexical-index",
      "policy-firewall",
      "context-passport",
    ],
  };
  for (const d of [
    dirs.memories,
    dirs.proposals,
    dirs.handoffs,
    dirs.assistants,
    dirs.historyMemories,
    dirs.historyHandoffs,
    dirs.audit,
    dirs.index,
    dirs.cache,
    dirs.backups,
    dirs.quarantine,
    dirs.locks,
  ]) {
    fs.mkdirSync(d, { recursive: true });
  }
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  return manifest;
}

/** Returns null when the manifest is absent (e.g. a disconnected drive). */
export function readVault(root: string): VaultManifest | null {
  const manifestPath = path.join(root, "manifest.json");
  if (!fs.existsSync(manifestPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(manifestPath, "utf8")) as VaultManifest;
  } catch {
    return null;
  }
}
