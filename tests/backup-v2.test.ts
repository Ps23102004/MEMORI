import { assert, describe, it } from "@memori/testkit";
import {
  BACKUP_FILE_HEADER_BYTES,
  createBackupBundle,
  createBackupBundleV2,
  parseBackupFile,
  parseBackupFileV2,
  serializeBackupFile,
  serializeBackupFileV2,
} from "@memori/vault";

const manifest = {
  schemaVersion: 1 as const,
  vaultId: "vault_backup_v2",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  indexRevision: 0,
  capabilities: [],
};
const base = {
  manifest,
  records: [],
  policies: [],
  tombstones: [],
  audit: { receipts: [], events: [] },
};

describe("backup v2 framing", () => {
  it("preserves golden V1 bytes while V2 uses explicit eight-section framing", () => {
    const v1 = Buffer.from(serializeBackupFile(createBackupBundle(base)));
    assert.eq(Buffer.from(serializeBackupFile(parseBackupFile(v1))), v1);
    const v2 = Buffer.from(
      serializeBackupFileV2(
        createBackupBundleV2({ ...base, handoffs: [], handoffHistory: [] }),
      ),
    );
    assert.eq(v2.readUInt16BE(8), 2);
    assert.ok(v2.readUInt32BE(40) === 0 && v2.readUInt32BE(44) === 0);
    assert.eq(Buffer.from(serializeBackupFileV2(parseBackupFileV2(v2))), v2);
  });

  it("rejects V2 framing corruption before exposing a bundle", () => {
    const bytes = Buffer.from(
      serializeBackupFileV2(
        createBackupBundleV2({ ...base, handoffs: [], handoffHistory: [] }),
      ),
    );
    bytes.writeUInt16BE(1, 8);
    assert.throws(() => {
      parseBackupFileV2(bytes);
    });
    assert.ok(bytes.length >= BACKUP_FILE_HEADER_BYTES);
  });
});
