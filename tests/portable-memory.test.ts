import { createHash } from "node:crypto";
import { describe, it, assert } from "@memori/testkit";
import {
  BundleValidationError,
  exportBundle,
  validateBundle,
  mergeBundleInto,
  MEMBUNDLE_SCHEMA_VERSION,
  SAFETY,
  type MemBundle,
} from "@memori/portable-memory";
import { contentHashOf, type MemoryRecordV1 } from "@memori/schema";
import type { Tombstone } from "@memori/audit";
import { makeMemory, isoNow } from "./helpers.ts";

const VAULT_ID = "vault_portable";

function record(overrides: Partial<MemoryRecordV1> = {}): MemoryRecordV1 {
  return makeMemory({ vaultId: VAULT_ID, ...overrides });
}

function revised(
  source: MemoryRecordV1,
  version: number,
  canonicalText: string,
): MemoryRecordV1 {
  const result = structuredClone(source);
  result.version = version;
  result.canonicalText = canonicalText;
  result.updatedAt = `2026-01-01T00:00:0${Math.min(version, 9)}.000Z`;
  result.contentHash = contentHashOf(result);
  return result;
}

function tombstone(
  targetId: string,
  options: {
    id?: string;
    kind?: "memory" | "handoff";
    reason?: string;
    deletedAt?: string;
  } = {},
): Tombstone {
  return {
    schemaVersion: 1,
    id: options.id ?? `tomb_${targetId}`,
    targetId,
    kind: options.kind ?? "memory",
    reason: options.reason ?? "user-requested",
    deletedAt: options.deletedAt ?? isoNow(),
  };
}

function bundle(
  records: MemoryRecordV1[] = [],
  tombstones: Tombstone[] = [],
  ext: Record<string, unknown> = {},
): MemBundle {
  return exportBundle({
    vaultId: VAULT_ID,
    records,
    tombstones,
    exportedAt: isoNow(),
    ext,
  });
}

function expectBundleError(operation: () => unknown, code?: string): void {
  let caught: unknown;
  try {
    operation();
  } catch (error) {
    caught = error;
  }
  if (!(caught instanceof BundleValidationError))
    throw new Error("expected BundleValidationError");
  if (code !== undefined) assert.eq(caught.code, code);
}

function ordinal(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function canonical(value: unknown): string {
  if (value === null) return "null";
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  )
    return JSON.stringify(value);
  if (Array.isArray(value))
    return `[${value.map((entry) => canonical(entry)).join(",")}]`;
  if (typeof value !== "object") throw new Error("test value is not JSON");
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object)
    .sort(ordinal)
    .map((key) => `${JSON.stringify(key)}:${canonical(object[key])}`)
    .join(",")}}`;
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

describe(
  "portable object bundle 0.2 validation",
  () => {
    it("exports canonical sorted components with final-LF and empty JSONL hashes", () => {
      const alpha = record({ canonicalText: "alpha" });
      const beta = record({ canonicalText: "beta" });
      const stale = record({ canonicalText: "stale active" });
      const inactive = record({ status: "superseded" });
      const zeta = tombstone(stale.id, { id: "tomb_zeta" });
      const alphaTombstone = tombstone("mem_absent", {
        id: "tomb_alpha",
      });
      const exported = bundle(
        [beta, stale, inactive, alpha],
        [zeta, alphaTombstone],
      );

      assert.eq(MEMBUNDLE_SCHEMA_VERSION, "memori-portable/0.2");
      assert.eq(exported.manifest.schemaVersion, 2);
      assert.eq(
        exported.records.map((entry) => entry.id),
        [alpha.id, beta.id].sort(ordinal),
      );
      assert.eq(
        exported.tombstones.map((entry) => entry.targetId),
        ["mem_absent", stale.id].sort(ordinal),
      );
      assert.eq(
        exported.manifest.tombstoneIds,
        exported.tombstones.map((entry) => entry.id),
      );
      assert.ok(!exported.records.some((entry) => entry.id === stale.id));
      assert.ok(!exported.records.some((entry) => entry.id === inactive.id));
      assert.eq(
        exported.checksums["records.jsonl"],
        sha256(
          exported.records.map((entry) => `${canonical(entry)}\n`).join(""),
        ),
      );
      assert.eq(
        exported.checksums["tombstones.jsonl"],
        sha256(
          exported.tombstones.map((entry) => `${canonical(entry)}\n`).join(""),
        ),
      );
      for (const checksum of Object.values(exported.checksums))
        assert.ok(/^[0-9a-f]{64}$/.test(checksum));
      const empty = bundle();
      assert.eq(empty.checksums["records.jsonl"], sha256(""));
      assert.eq(empty.checksums["tombstones.jsonl"], sha256(""));
      assert.eq(Object.keys(exported.checksums).sort(ordinal), [
        "manifest.json",
        "records.jsonl",
        "tombstones.jsonl",
      ]);
      const aggregateLimit = SAFETY.maxAggregateBytes;
      assert.eq(
        Reflect.set(
          SAFETY as unknown as Record<string, unknown>,
          "maxAggregateBytes",
          1,
        ),
        false,
      );
      assert.eq(SAFETY.maxAggregateBytes, aggregateLimit);
    });

    it("is deterministic across record object order and input array order", () => {
      const alpha = record({ canonicalText: "alpha order" });
      const beta = record({ canonicalText: "beta order" });
      const reordered = Object.fromEntries(
        Object.entries(alpha).reverse(),
      ) as unknown as MemoryRecordV1;
      const first = bundle(
        [reordered, beta],
        [
          tombstone("mem_zed", { id: "tomb_zed" }),
          tombstone("mem_able", { id: "tomb_able" }),
        ],
        { z: 1, nested: { z: false, a: true }, a: 2 },
      );
      const second = bundle(
        [beta, alpha],
        [
          tombstone("mem_able", { id: "tomb_able" }),
          tombstone("mem_zed", { id: "tomb_zed" }),
        ],
        { a: 2, nested: { a: true, z: false }, z: 1 },
      );
      assert.eq(first, second);

      const shuffled = structuredClone(first);
      shuffled.records.reverse();
      shuffled.tombstones.reverse();
      const normalized = validateBundle(shuffled);
      assert.eq(normalized, first);
    });

    it("rejects malformed envelope, manifest, vault, date, and checksum forms", () => {
      const baseline = bundle();
      const probes: unknown[] = [
        null,
        [],
        { ...baseline, schema: "memori-portable/0.1" },
      ];

      const unknownEnvelope = structuredClone(baseline);
      Reflect.set(unknownEnvelope, "unexpected", true);
      probes.push(unknownEnvelope);

      for (const [field, value] of [
        ["schemaVersion", 1],
        ["vaultId", "vault_other"],
        ["recordCount", 1],
        ["recordCount", 0.5],
        ["tombstoneIds", ["tomb_unlisted"]],
      ] as const) {
        const candidate = structuredClone(baseline);
        Reflect.set(candidate.manifest, field, value);
        probes.push(candidate);
      }
      const unknownManifest = structuredClone(baseline);
      Reflect.set(unknownManifest.manifest, "unexpected", true);
      probes.push(unknownManifest);
      probes.push(
        { ...baseline, exportedAt: "2026-01-01" },
        { ...baseline, vaultId: "../vault" },
        { ...baseline, encryption: "encrypted" },
      );

      const missingChecksum = structuredClone(baseline);
      Reflect.deleteProperty(missingChecksum.checksums, "manifest.json");
      probes.push(missingChecksum);
      const unknownChecksum = structuredClone(baseline);
      Reflect.set(unknownChecksum.checksums, "other.json", "a".repeat(64));
      probes.push(unknownChecksum);
      const uppercaseChecksum = structuredClone(baseline);
      uppercaseChecksum.checksums["manifest.json"] = "A".repeat(64);
      probes.push(uppercaseChecksum);
      const wrongChecksum = structuredClone(baseline);
      wrongChecksum.checksums["manifest.json"] = "b".repeat(64);
      probes.push(wrongChecksum);

      for (const candidate of probes)
        expectBundleError(() => validateBundle(candidate));
    });

    it("rejects accessors before invocation and every non-JSON object shape", () => {
      const baseline = bundle();
      let getterCalls = 0;
      const getter = structuredClone(baseline);
      Object.defineProperty(getter, "ext", {
        configurable: true,
        enumerable: true,
        get(): Record<string, unknown> {
          getterCalls++;
          return {};
        },
      });
      expectBundleError(() => validateBundle(getter));
      assert.eq(getterCalls, 0);

      const nestedGetter = structuredClone(baseline);
      Object.defineProperty(nestedGetter.ext, "value", {
        configurable: true,
        enumerable: true,
        get(): string {
          getterCalls++;
          return "secret";
        },
      });
      expectBundleError(() => validateBundle(nestedGetter));
      assert.eq(getterCalls, 0);

      const symbol = structuredClone(baseline);
      Object.defineProperty(symbol, Symbol("hidden"), {
        enumerable: true,
        value: true,
      });
      const sparse = structuredClone(baseline);
      Reflect.set(sparse, "records", new Array(1));
      const cycle = structuredClone(baseline);
      cycle.ext.self = cycle.ext;
      const deep = structuredClone(baseline);
      let cursor: Record<string, unknown> = deep.ext;
      for (let index = 0; index < SAFETY.maxJsonDepth + 2; index++) {
        const next: Record<string, unknown> = {};
        cursor.next = next;
        cursor = next;
      }
      const bigint = structuredClone(baseline);
      bigint.ext.value = 1n;
      const nonFinite = structuredClone(baseline);
      nonFinite.ext.value = Number.NaN;
      const customPrototype = structuredClone(baseline);
      customPrototype.ext = Object.create({ inherited: true });
      for (const candidate of [
        symbol,
        sparse,
        cycle,
        deep,
        bigint,
        nonFinite,
        customPrototype,
      ])
        expectBundleError(() => validateBundle(candidate));
    });

    it("rejects unpaired surrogate field names before access, sorting, or byte accounting", () => {
      for (const invalidKey of ["\ud800", "\udc00"]) {
        let getterCalls = 0;
        const candidate = bundle();
        Object.defineProperty(candidate.ext, invalidKey, {
          configurable: true,
          enumerable: true,
          get(): string {
            getterCalls++;
            return "must not be read";
          },
        });
        expectBundleError(() => validateBundle(candidate), "invalid_ext");
        assert.eq(getterCalls, 0);
      }

      const escapedOversizedKey = "\ud800".repeat(
        Math.floor(SAFETY.maxExtBytes / 6) + 1,
      );
      const escaped = bundle();
      Object.defineProperty(escaped.ext, escapedOversizedKey, {
        configurable: true,
        enumerable: true,
        value: true,
      });
      assert.ok(
        Buffer.byteLength(JSON.stringify(escaped.ext), "utf8") >
          SAFETY.maxExtBytes,
      );
      expectBundleError(() => validateBundle(escaped), "invalid_ext");
    });

    it("returns fresh input-independent data and safely preserves prototype-sensitive ext keys", () => {
      const source = bundle(
        [record({ canonicalText: "fresh result" })],
        [],
        JSON.parse(
          '{"__proto__":{"polluted":false},"constructor":"data","nested":{"value":1}}',
        ) as Record<string, unknown>,
      );
      const validated = validateBundle(source);
      assert.ok(validated !== source);
      assert.ok(validated.records !== source.records);
      assert.ok(validated.records[0] !== source.records[0]);
      assert.ok(validated.ext !== source.ext);
      assert.ok(Object.hasOwn(validated.ext, "__proto__"));
      assert.eq(Object.getPrototypeOf(validated.ext), Object.prototype);

      const rememberedText = validated.records[0]!.canonicalText;
      source.records[0]!.canonicalText = "mutated source";
      (source.ext.nested as Record<string, unknown>).value = 2;
      assert.eq(validated.records[0]!.canonicalText, rememberedText);
      assert.eq((validated.ext.nested as Record<string, unknown>).value, 1);
      validated.records[0]!.title = "mutated result";
      assert.ok(source.records[0]!.title !== "mutated result");
    });

    it("strictly validates every source/direct record and memory tombstone", () => {
      const filtered = record({ status: "deleted" });
      filtered.canonicalText = "hash-invalid filtered record";
      expectBundleError(() => bundle([filtered]));

      const active = record({ canonicalText: "strict record" });
      const staleHash = structuredClone(active);
      staleHash.canonicalText = "changed without hash";
      expectBundleError(() => bundle([staleHash]));
      const unknownRecord = structuredClone(active);
      Reflect.set(unknownRecord, "unexpected", true);
      expectBundleError(() => bundle([unknownRecord]));
      const wrongVault = record({ vaultId: "vault_other" });
      expectBundleError(() => bundle([wrongVault]));

      const handoff = tombstone(active.id, {
        id: "tomb_handoff_only",
        kind: "handoff",
      });
      expectBundleError(() => bundle([], [handoff]));
      const invalidTombstone = tombstone(active.id);
      Reflect.set(invalidTombstone, "unexpected", true);
      expectBundleError(() => bundle([], [invalidTombstone]));
      expectBundleError(() =>
        bundle(
          [],
          [
            tombstone(active.id, {
              id: "tomb_bad_date",
              deletedAt: "2026-01-01",
            }),
          ],
        ),
      );
      const invalidTombstoneHash = tombstone(active.id, {
        id: "tomb_bad_hash",
      });
      invalidTombstoneHash.contentHashAtDelete = "A".repeat(64);
      expectBundleError(() => bundle([], [invalidTombstoneHash]));

      const directNonactive = bundle([active]);
      directNonactive.records[0]!.status = "superseded";
      directNonactive.records[0]!.contentHash = contentHashOf(
        directNonactive.records[0]!,
      );
      expectBundleError(() => validateBundle(directNonactive));
    });

    it("rejects duplicates, record/tombstone contradictions, and early count overflow", () => {
      const active = record({ canonicalText: "duplicate source" });
      expectBundleError(() => bundle([active, active]));
      const first = tombstone("mem_repeat", { id: "tomb_first" });
      const duplicateId = tombstone("mem_other", { id: first.id });
      const duplicateTarget = tombstone("mem_repeat", { id: "tomb_second" });
      expectBundleError(() => bundle([], [first, duplicateId]));
      expectBundleError(() => bundle([], [first, duplicateTarget]));

      const contradictory = bundle([active]);
      contradictory.tombstones.push(tombstone(active.id));
      expectBundleError(() => validateBundle(contradictory));

      const tooManyRecords = bundle();
      Reflect.set(
        tooManyRecords,
        "records",
        new Array(SAFETY.maxRecords + 1).fill(active),
      );
      expectBundleError(() => validateBundle(tooManyRecords));
      const tooManyTombstones = bundle();
      Reflect.set(
        tooManyTombstones,
        "tombstones",
        new Array(SAFETY.maxTombstones + 1).fill(first),
      );
      expectBundleError(() => validateBundle(tooManyTombstones));
    });

    it("enforces UTF-8 extension bounds and integrity-covers all metadata/ext", () => {
      const exactCharacters = Math.floor((SAFETY.maxExtBytes - 12) / 2);
      const exactExt = { value: "é".repeat(exactCharacters) };
      assert.eq(
        Buffer.byteLength(canonical(exactExt), "utf8"),
        SAFETY.maxExtBytes,
      );
      const accepted = bundle([], [], exactExt);
      assert.eq(validateBundle(accepted), accepted);
      expectBundleError(() =>
        bundle([], [], { value: "é".repeat(exactCharacters + 1) }),
      );

      const metadata = bundle([], [], { nested: { value: "covered" } });
      const changedExt = structuredClone(metadata);
      (changedExt.ext.nested as Record<string, unknown>).value = "tampered";
      expectBundleError(() => validateBundle(changedExt));
      const changedDate = structuredClone(metadata);
      changedDate.exportedAt = "2026-01-02T00:00:00.000Z";
      expectBundleError(() => validateBundle(changedDate));
      const changedManifest = structuredClone(metadata);
      changedManifest.manifest.recordCount = 1;
      expectBundleError(() => validateBundle(changedManifest));

      const multibyteRecord = record({
        canonicalText: "é".repeat(16_000),
      });
      assert.eq(bundle([multibyteRecord]).records.length, 1);
      const oversizedText = record();
      oversizedText.canonicalText = "é".repeat(16_001);
      oversizedText.contentHash = contentHashOf(oversizedText);
      expectBundleError(() => bundle([oversizedText]));
    });
  },
  ["unit", "security"],
);

describe(
  "portable object bundle 0.2 merge",
  () => {
    it("applies memory tombstones to stale local/incoming records and is deeply idempotent", () => {
      const keep = record({ canonicalText: "keep" });
      const stale = record({ canonicalText: "remove stale local" });
      const incoming = revised(stale, 2, "remove incoming too");
      const deletion = tombstone(stale.id, { id: "tomb_delete_stale" });
      const imported = bundle([incoming], [deletion]);
      const importedBefore = structuredClone(imported);
      const staleBefore = structuredClone(stale);
      const keepBefore = structuredClone(keep);
      const first = mergeBundleInto([stale, keep], [], imported);
      assert.eq(
        first.merged.map((entry) => entry.id),
        [keep.id],
      );
      const second = mergeBundleInto(first.merged, first.tombstones, imported);
      assert.eq(second, first);
      assert.ok(second !== first);
      assert.ok(second.merged !== first.merged);
      assert.ok(second.tombstones !== first.tombstones);
      assert.eq(imported, importedBefore);
      assert.eq(stale, staleBefore);
      assert.eq(keep, keepBefore);
    });

    it("keeps handoff tombstone authority isolated from same-ID memory", () => {
      const active = record({ canonicalText: "must survive handoff delete" });
      const handoff = tombstone(active.id, {
        id: "tomb_handoff_isolated",
        kind: "handoff",
      });
      const merged = mergeBundleInto([active], [handoff], bundle());
      assert.eq(
        merged.merged.map((entry) => entry.id),
        [active.id],
      );
      assert.eq(merged.tombstones, [handoff]);
    });

    it("preserves local tombstone metadata and rejects ambiguous cross-input IDs", () => {
      const target = record({ canonicalText: "local tombstone wins" });
      const local = tombstone(target.id, {
        id: "tomb_local",
        reason: "local reason",
      });
      const incoming = tombstone(target.id, {
        id: "tomb_incoming",
        reason: "incoming reason",
      });
      const merged = mergeBundleInto([], [local], bundle([], [incoming]));
      assert.eq(merged.tombstones, [local]);

      const colliding = tombstone("mem_other_key", {
        id: local.id,
      });
      expectBundleError(() =>
        mergeBundleInto([], [local], bundle([], [colliding])),
      );
    });

    it("uses higher versions, dedupes exact equals, and rejects equal-version conflicts", () => {
      const versionOne = record({ canonicalText: "version one" });
      const versionTwo = revised(versionOne, 2, "version two");
      const versionThree = revised(versionOne, 3, "version three");
      const winningTwo = mergeBundleInto([versionOne], [], bundle([versionTwo]))
        .merged[0]!;
      assert.eq(
        [winningTwo.id, winningTwo.version, winningTwo.contentHash],
        [versionTwo.id, versionTwo.version, versionTwo.contentHash],
      );
      const winningThree = mergeBundleInto(
        [versionThree],
        [],
        bundle([versionTwo]),
      ).merged[0]!;
      assert.eq(
        [winningThree.id, winningThree.version, winningThree.contentHash],
        [versionThree.id, versionThree.version, versionThree.contentHash],
      );
      const deduped = mergeBundleInto(
        [versionTwo],
        [],
        bundle([versionTwo]),
      ).merged;
      assert.eq(deduped.length, 1);
      assert.eq(deduped[0]!.contentHash, versionTwo.contentHash);

      const conflicting = revised(versionOne, 2, "other version two");
      expectBundleError(() =>
        mergeBundleInto([versionTwo], [], bundle([conflicting])),
      );
    });

    it("rejects cross-vault/nonactive/duplicate local authority and returns stable fresh order", () => {
      const alpha = record({ canonicalText: "alpha merge" });
      const beta = record({ canonicalText: "beta merge" });
      const imported = bundle([beta, alpha]);
      const result = mergeBundleInto([], [], imported);
      assert.eq(
        result.merged.map((entry) => entry.id),
        [alpha.id, beta.id].sort(ordinal),
      );
      assert.ok(result.merged[0] !== imported.records[0]);

      expectBundleError(() =>
        mergeBundleInto([record({ vaultId: "vault_other" })], [], imported),
      );
      expectBundleError(() =>
        mergeBundleInto([record({ status: "superseded" })], [], imported),
      );
      expectBundleError(() => mergeBundleInto([alpha, alpha], [], imported));
      const invalidExisting = structuredClone(alpha);
      invalidExisting.canonicalText = "invalid existing hash";
      expectBundleError(() => mergeBundleInto([invalidExisting], [], imported));
      const localTombstone = tombstone("mem_duplicate_local", {
        id: "tomb_duplicate_local_a",
      });
      expectBundleError(() =>
        mergeBundleInto(
          [],
          [
            localTombstone,
            tombstone(localTombstone.targetId, {
              id: "tomb_duplicate_local_b",
            }),
          ],
          imported,
        ),
      );
      const invalidLocalTombstone = tombstone("mem_invalid_local", {
        id: "tomb_invalid_local",
        deletedAt: "not-a-date",
      });
      expectBundleError(() =>
        mergeBundleInto([], [invalidLocalTombstone], imported),
      );
    });
  },
  ["unit", "integration", "security"],
);

describe(
  "portable aggregate byte ceiling",
  () => {
    it("rejects incrementally hashed canonical components above 64 MiB", () => {
      const payload = "x".repeat(32_000);
      const sample = record({ canonicalText: payload });
      const rowBytes = Buffer.byteLength(canonical(sample), "utf8") + 1;
      const count = Math.floor(SAFETY.maxAggregateBytes / rowBytes) + 1;
      assert.ok(count < SAFETY.maxRecords);
      const records = [sample];
      for (let index = 1; index < count; index++)
        records.push(record({ canonicalText: payload }));
      const direct = bundle();
      Reflect.set(direct, "records", records);
      direct.manifest.recordCount = records.length;
      expectBundleError(() => validateBundle(direct));
      expectBundleError(() => mergeBundleInto(records, [], bundle()));
    });

    it("stops export at the aggregate ceiling before a later invalid row", () => {
      const payload = "x".repeat(32_000);
      const sample = record({ canonicalText: payload });
      const rowBytes = Buffer.byteLength(canonical(sample), "utf8") + 1;
      const count = Math.floor(SAFETY.maxAggregateBytes / rowBytes) + 1;
      const records = [sample];
      for (let index = 1; index < count; index++)
        records.push(record({ canonicalText: payload }));
      const lateInvalid = record({ canonicalText: "late invalid row" });
      lateInvalid.contentHash = "0".repeat(64);
      records.push(lateInvalid);

      expectBundleError(
        () =>
          exportBundle({
            vaultId: VAULT_ID,
            records,
            tombstones: [],
            exportedAt: isoNow(),
          }),
        "bundle_too_large",
      );
    });
  },
  ["unit"],
);
