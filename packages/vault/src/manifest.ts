import * as fs from "node:fs";
import * as path from "node:path";
import type { VaultManifest } from "@memori/schema";
import { vaultPaths } from "./persist.ts";
import { assertNoPendingIsolatedRestore } from "./backup-restore.ts";

function failPrivateBackupDirectory(): never {
  throw new Error("vault backup directory is unsafe");
}

function closeCleanup(descriptor: number): void {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.closeSync(descriptor);
      return;
    } catch {
      // Preserve the primary fixed failure.
    }
  }
}

function closeChecked(descriptor: number): void {
  try {
    fs.closeSync(descriptor);
  } catch {
    closeCleanup(descriptor);
    failPrivateBackupDirectory();
  }
}

function sameDirectory(left: fs.BigIntStats, right: fs.BigIntStats): boolean {
  return (
    left.isDirectory() &&
    !left.isSymbolicLink() &&
    right.isDirectory() &&
    !right.isSymbolicLink() &&
    left.dev === right.dev &&
    left.ino === right.ino
  );
}

function requireSecureDirectoryFlags(): number {
  const noFollow = fs.constants.O_NOFOLLOW;
  const directory = fs.constants.O_DIRECTORY;
  if (
    typeof noFollow !== "number" ||
    noFollow === 0 ||
    typeof directory !== "number" ||
    directory === 0
  )
    failPrivateBackupDirectory();
  return fs.constants.O_RDONLY | noFollow | directory;
}

/** Create or migrate only the exact no-follow backup directory inode. */
export function ensurePrivateBackupDirectory(rootValue: string): void {
  const root = path.resolve(rootValue);
  const backup = vaultPaths(root).backups;
  const flags = requireSecureDirectoryFlags();
  let rootDescriptor: number | undefined;
  let backupDescriptor: number | undefined;
  let succeeded = false;
  try {
    const rootBefore = fs.lstatSync(root, { bigint: true });
    if (!rootBefore.isDirectory() || rootBefore.isSymbolicLink())
      failPrivateBackupDirectory();
    rootDescriptor = fs.openSync(root, flags);
    if (
      !sameDirectory(rootBefore, fs.fstatSync(rootDescriptor, { bigint: true }))
    )
      failPrivateBackupDirectory();
    try {
      fs.lstatSync(backup, { bigint: true });
    } catch (error) {
      if (
        error === null ||
        typeof error !== "object" ||
        !("code" in error) ||
        error.code !== "ENOENT"
      )
        throw error;
      if (
        !sameDirectory(
          rootBefore,
          fs.fstatSync(rootDescriptor, { bigint: true }),
        )
      )
        failPrivateBackupDirectory();
      fs.mkdirSync(backup, { mode: 0o700 });
    }
    const backupBefore = fs.lstatSync(backup, { bigint: true });
    if (!backupBefore.isDirectory() || backupBefore.isSymbolicLink())
      failPrivateBackupDirectory();
    backupDescriptor = fs.openSync(backup, flags);
    const backupOpened = fs.fstatSync(backupDescriptor, { bigint: true });
    if (!sameDirectory(backupBefore, backupOpened))
      failPrivateBackupDirectory();
    const currentUid = process.getuid?.();
    if (
      process.platform !== "win32" &&
      currentUid !== undefined &&
      backupOpened.uid !== BigInt(currentUid)
    )
      failPrivateBackupDirectory();
    if (process.platform !== "win32") fs.fchmodSync(backupDescriptor, 0o700);
    const backupFinalDescriptor = fs.fstatSync(backupDescriptor, {
      bigint: true,
    });
    const backupFinalPath = fs.lstatSync(backup, { bigint: true });
    if (
      !sameDirectory(backupBefore, backupFinalDescriptor) ||
      !sameDirectory(backupBefore, backupFinalPath) ||
      (process.platform !== "win32" &&
        ((backupFinalDescriptor.mode & 0o7777n) !== 0o700n ||
          (backupFinalPath.mode & 0o7777n) !== 0o700n)) ||
      !sameDirectory(
        rootBefore,
        fs.fstatSync(rootDescriptor, { bigint: true }),
      ) ||
      !sameDirectory(rootBefore, fs.lstatSync(root, { bigint: true }))
    )
      failPrivateBackupDirectory();
    fs.fsyncSync(backupDescriptor);
    fs.fsyncSync(rootDescriptor);
    const completedBackup = backupDescriptor;
    backupDescriptor = undefined;
    closeChecked(completedBackup);
    const completedRoot = rootDescriptor;
    rootDescriptor = undefined;
    closeChecked(completedRoot);
    succeeded = true;
  } finally {
    if (!succeeded && backupDescriptor !== undefined)
      closeCleanup(backupDescriptor);
    if (!succeeded && rootDescriptor !== undefined)
      closeCleanup(rootDescriptor);
  }
}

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
  assertNoPendingIsolatedRestore(root);
  const dirs = vaultPaths(root);
  fs.mkdirSync(root, { recursive: true });
  const manifestPath = path.join(root, "manifest.json");
  if (fs.existsSync(manifestPath)) {
    ensurePrivateBackupDirectory(root);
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
  ensurePrivateBackupDirectory(root);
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
  assertNoPendingIsolatedRestore(root);
  const manifestPath = path.join(root, "manifest.json");
  if (!fs.existsSync(manifestPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(manifestPath, "utf8")) as VaultManifest;
  } catch {
    return null;
  }
}
