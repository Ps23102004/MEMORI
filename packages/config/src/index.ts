
// Runtime paths and configuration (spec §16/§17).
import * as path from "node:path";

export function defaultVaultPath(home: string): string {
   return path.join(home, "memori-vault");
}
export function configPaths(home: string): Record<string, string> {
   return {
      configDir: path.join(home, ".memori"),
      vaultDir: path.join(home, "memori-vault"),
      tokensDir: path.join(home, ".memori", "tokens"),
      backupsDir: path.join(home, "memori-vault", "backups"),
     };
}
