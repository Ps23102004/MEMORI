import { describe, it, assert } from "@memori/testkit";
import {
  exportBundle,
  validateBundle,
  mergeBundleInto,
  MEMBUNDLE_SCHEMA_VERSION,
} from "@memori/portable-memory";
import { makeMemory, isoNow } from "./helpers.ts";
import type { MemoryRecordV1 } from "@memori/schema";
import type { Tombstone } from "@memori/audit";

function tomb(targetId: string): Tombstone {
  return {
    schemaVersion: 1,
    id: `tomb_${targetId}`,
    targetId,
    kind: "memory",
    reason: "user-requested",
    deletedAt: isoNow(),
  };
}

describe(
  "portable .mem L0 export & import",
  () => {
    it("round-trips active records deterministically", () => {
      const a = makeMemory({ canonicalText: "alpha", status: "active" });
      const b = makeMemory({ canonicalText: "beta", status: "active" });
      const tombstoned = makeMemory({
        canonicalText: "ghost",
        status: "deleted",
        id: "ghost_id",
      });
      const t = tomb("ghost_id");
      const bundle = exportBundle({
        vaultId: "v1",
        records: [a, b, tombstoned],
        tombstones: [t],
        exportedAt: isoNow(),
      });
      assert.ok(
        !bundle.records.some((r: MemoryRecordV1) => r.id === "ghost_id"),
        "deleted record excluded from export",
      );
      assert.eq(bundle.records.length, 2);
      assert.eq(bundle.encryption, "plaintext", "plain .mem is not encrypted");
      const restored = JSON.parse(JSON.stringify(bundle));
      assert.ok(
        validateBundle(restored).schema === MEMBUNDLE_SCHEMA_VERSION,
        "round-trip validates",
      );
    });

    it("rejects a tampered checksum", () => {
      const a = makeMemory({ canonicalText: "alpha", status: "active" });
      const bundle = exportBundle({
        vaultId: "v1",
        records: [a],
        tombstones: [],
        exportedAt: isoNow(),
      });
      const tampered = JSON.parse(JSON.stringify(bundle));
      tampered.records[0].canonicalText = "INJECTED";
      assert.throws(() => {
        validateBundle(tampered);
      }, "a tampered record must fail checksum validation");
    });

    it("tombstone prevents resurrection on idempotent re-import", () => {
      const a = makeMemory({ canonicalText: "alpha", status: "active" });
      const ghost = makeMemory({
        canonicalText: "ghost",
        status: "deleted",
        id: "ghost_id",
      });
      const t = tomb("ghost_id");
      const bundle = exportBundle({
        vaultId: "v1",
        records: [ghost],
        tombstones: [t],
        exportedAt: isoNow(),
      });
      const merged = mergeBundleInto([a], [], bundle);
      assert.ok(
        merged.merged.some((r: MemoryRecordV1) => r.id === a.id),
        "existing kept",
      );
      assert.ok(
        !merged.merged.some((r: MemoryRecordV1) => r.id === "ghost_id"),
        "tombstoned record not resurrected by import",
      );
      const merged2 = mergeBundleInto(merged.merged, merged.tombstones, bundle);
      assert.eq(
        merged2.merged.length,
        merged.merged.length,
        "re-import of same bundle is idempotent (count unchanged)",
      );
    });

    it("rejects an oversized record", () => {
      const big = makeMemory({
        canonicalText: "x".repeat(600 * 1024),
        status: "active",
      });
      assert.throws(() => {
        exportBundle({
          vaultId: "v1",
          records: [big],
          tombstones: [],
          exportedAt: isoNow(),
        });
      }, "an oversized record must be rejected");
    });
  },
  ["unit", "integration"],
);
