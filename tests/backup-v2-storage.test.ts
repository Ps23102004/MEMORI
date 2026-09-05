import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { assert, describe, it } from "@memori/testkit";
import {
  createLocalBackup,
  inspectLocalBackup,
  loadVaultBackup,
  openOrCreateVault,
  parseBackupFileAny,
  serializeBackupFileAny,
  vaultPaths,
} from "@memori/vault";

describe("V2 local backup storage", () => {
  it("publishes and inspects a canonical V2 archive without V1 fallback", () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "memori-v2-store-"));
    try {
      if (process.platform !== "win32") fs.chmodSync(base, 0o700);
      const root = path.join(base, "vault");
      openOrCreateVault(root, "vault_v2_storage");
      const publication = createLocalBackup(root, "v2.mbak");
      const bytes = fs.readFileSync(
        path.join(vaultPaths(root).backups, "v2.mbak"),
      );
      const parsed = parseBackupFileAny(bytes);
      assert.eq(parsed.schema, "memori-backup/2");
      assert.eq(Buffer.from(serializeBackupFileAny(parsed)), bytes);
      assert.eq(
        inspectLocalBackup(root, "v2.mbak")?.fileHash,
        publication.fileHash,
      );
      assert.eq(loadVaultBackup(root).schema, "memori-backup/2");
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });
});
