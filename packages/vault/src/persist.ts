
import * as fs from "node:fs";
import * as path from "node:path";

/**
 * Atomic write: write to a temp file, fsync where supported, then atomic rename.
 * (spec §17). Never truncates the destination before commit.
 */
export async function atomicWrite(target: string, data: string): Promise<void> {
   const dir = path.dirname(target);
   fs.mkdirSync(dir, { recursive: true });
   const tmp = path.join(dir, `.${path.basename(target)}.${process.pid}.${Date.now()}.tmp`);
   const fh = fs.openSync(tmp, "w");
   try {
      fs.writeSync(fh, data);
      fs.fsyncSync(fh);
      fs.closeSync(fh);
      fs.renameSync(tmp, target);
   } catch (e) {
      try { fs.closeSync(fh); } catch { /* already closed */ }
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      throw e;
   }
}

export interface VaultDirs {
   root: string;
   memories: string;
   proposals: string;
   handoffs: string;
   assistants: string;
   historyMemories: string;
   historyHandoffs: string;
   audit: string;
   index: string;
   cache: string;
   backups: string;
   quarantine: string;
   locks: string;
}

export function vaultPaths(root: string): VaultDirs {
   return {
      root,
      memories: path.join(root, "memories"),
   proposals: path.join(root, "proposals"),
      handoffs: path.join(root, "handoffs"),
   assistants: path.join(root, "policies", "assistants"),
   historyMemories: path.join(root, "history", "memories"),
   historyHandoffs: path.join(root, "history", "handoffs"),
   audit: path.join(root, "audit"),
   index: path.join(root, "index"),
   cache: path.join(root, "cache"),
   backups: path.join(root, "backups"),
   quarantine: path.join(root, "quarantine"),
      locks: path.join(root, ".locks"),
    };
}

/**
 * Containment check: refuse path-traversal or symlink escape outside a vault root
 * (spec §19, threat #8). Resolves symlinks; if the candidate does not exist yet
 * it is resolved lexically. Returns true only if it stays inside root.
 */
export function isInsideRoot(root: string, candidate: string): boolean {
   // Canonicalize the base so the macOS /var -> /private/var symlink resolves
   // consistently for both the lexical fallback and the realpath attempt.
   let base = root;
   try {
      base = fs.realpathSync(root);
   } catch {
      base = path.resolve(root);
    }
   const lexical = path.resolve(base, candidate);
   let resolvedCandidate = lexical;
    // Only attempt a real symlink resolve when the target already exists.
   try {
      if (fs.existsSync(lexical)) resolvedCandidate = fs.realpathSync(lexical);
    } catch {
      resolvedCandidate = lexical;
    }
  const rel = path.relative(base, resolvedCandidate);
   if (rel === "" || rel === ".") return true;
   return rel !== ".." && !rel.startsWith("..") && !path.isAbsolute(rel);
}
