import { createHash } from "node:crypto";
import { TextDecoder } from "node:util";
import { describe, it, assert } from "@memori/testkit";
import {
  BACKUP_SAFETY,
  BACKUP_SCHEMA_VERSION,
  BackupValidationError,
  type BackupInputV1,
  backupFileHash,
  createBackupBundle,
  parseBackupFile,
  serializeBackupFile,
  validateBackupBundle,
} from "@memori/vault";
import {
  contentHashOf,
  type AccessReceiptV1,
  type AssistantPolicyV1,
} from "@memori/schema";
import type { BackupAuditEventV1, Tombstone } from "@memori/audit";
import { isoNow, makeMemory, makePolicy } from "./helpers.ts";

const VAULT_ID = "vault_backup";
const COMPONENTS = [
  "manifest.json",
  "records.jsonl",
  "policies.jsonl",
  "tombstones.jsonl",
  "receipts.jsonl",
  "events.jsonl",
] as const;
const FILE_MAGIC = "MEMBKUP\n";
const FILE_HEADER_BYTES = 48;

type BackupBundle = ReturnType<typeof createBackupBundle>;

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

function sha256(bytes: string | Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function jsonl(rows: readonly unknown[]): string {
  return rows.map((row) => `${canonical(row)}\n`).join("");
}

function manifest() {
  return {
    schemaVersion: 1 as const,
    vaultId: VAULT_ID,
    createdAt: isoNow(),
    updatedAt: isoNow(),
    indexRevision: 7,
    capabilities: [
      "markdown-canonical",
      "lexical-index",
      "policy-firewall",
      "context-passport",
    ],
  };
}

function record(id: string, text = id) {
  const value = makeMemory({
    id,
    vaultId: VAULT_ID,
    title: `Memory ${id}`,
    canonicalText: `backup ${text}`,
  });
  value.id = id;
  value.contentHash = contentHashOf(value);
  return value;
}

function revised(source: ReturnType<typeof record>, version: number) {
  const result = structuredClone(source);
  result.version = version;
  result.canonicalText = `${source.canonicalText} v${version}`;
  result.updatedAt = `2026-01-01T00:00:0${Math.min(version, 9)}.000Z`;
  result.contentHash = contentHashOf(result);
  return result;
}

function policy(
  assistantId: string,
  overrides: Partial<AssistantPolicyV1> = {},
): AssistantPolicyV1 {
  return makePolicy({
    assistantId,
    policyId: `policy_${assistantId}`,
    displayName: `Assistant ${assistantId}`,
    ...overrides,
  });
}

function tombstone(
  targetId: string,
  options: Partial<Tombstone> = {},
): Tombstone {
  return {
    schemaVersion: 1,
    id: options.id ?? `tomb_${targetId}`,
    targetId,
    kind: options.kind ?? "memory",
    reason: options.reason ?? "owner-requested backup test deletion",
    deletedAt: options.deletedAt ?? isoNow(),
    ...(options.contentHashAtDelete === undefined
      ? {}
      : { contentHashAtDelete: options.contentHashAtDelete }),
  };
}

function receipt(id: string): AccessReceiptV1 {
  return {
    schemaVersion: 1,
    id,
    timestamp: isoNow(),
    assistantId: "assistant_backup",
    operation: "preview",
    declaredPurpose: "review",
    policyId: "policy_assistant_backup",
    policyVersion: 1,
    vaultRevision: "7",
    returnedMemoryIds: ["mem_alpha"],
    returnedVersions: [1],
    redactedMemoryIds: [],
    omittedReasonCounts: {},
    payloadHash: "a".repeat(64),
    estimatedTokens: 4,
    durationMs: 1,
  };
}

function exactSizeReceipt(targetBytes: number): AccessReceiptV1 {
  for (let count = 1_900; count <= 2_100; count++) {
    const ids = Array.from({ length: count - 1 }, (_, index) => {
      const prefix = `mem_exact_${String(index).padStart(4, "0")}_`;
      return `${prefix}${"x".repeat(128 - prefix.length)}`;
    });
    const finalPrefix = `mem_exact_${String(count - 1).padStart(4, "0")}_`;
    const candidate = {
      ...receipt("receipt_exact_limit"),
      declaredPurpose: "x",
      returnedMemoryIds: [],
      returnedVersions: [],
      redactedMemoryIds: [...ids, finalPrefix],
    };
    const currentBytes = Buffer.byteLength(JSON.stringify(candidate), "utf8");
    const remaining = targetBytes - currentBytes;
    const finalCapacity = 128 - finalPrefix.length;
    if (remaining < 0 || remaining > finalCapacity + 255) continue;
    const finalExtra = Math.min(finalCapacity, remaining);
    const purposeExtra = remaining - finalExtra;
    candidate.redactedMemoryIds[candidate.redactedMemoryIds.length - 1] =
      `${finalPrefix}${"x".repeat(finalExtra)}`;
    candidate.declaredPurpose = "x".repeat(1 + purposeExtra);
    if (Buffer.byteLength(JSON.stringify(candidate), "utf8") === targetBytes)
      return candidate;
  }
  throw new Error("could not construct exact-size receipt fixture");
}

function event(entries: number): BackupAuditEventV1 {
  return {
    event: "index_rebuild",
    at: isoNow(),
    entries,
  };
}

function input(
  overrides: {
    manifest?: ReturnType<typeof manifest>;
    records?: ReturnType<typeof record>[];
    policies?: AssistantPolicyV1[];
    tombstones?: Tombstone[];
    receipts?: AccessReceiptV1[];
    events?: BackupAuditEventV1[];
  } = {},
): BackupInputV1 {
  return {
    manifest: overrides.manifest ?? manifest(),
    records: overrides.records ?? [record("mem_beta"), record("mem_alpha")],
    policies: overrides.policies ?? [
      policy("assistant_zed"),
      policy("assistant_alpha"),
    ],
    tombstones: overrides.tombstones ?? [
      tombstone("mem_deleted_beta", { id: "tomb_second" }),
      tombstone("mem_deleted_alpha", { id: "tomb_first" }),
    ],
    audit: {
      receipts: overrides.receipts ?? [
        receipt("receipt_2"),
        receipt("receipt_1"),
      ],
      events: overrides.events ?? [event(2), event(1)],
    },
  };
}

function backup(overrides: Parameters<typeof input>[0] = {}): BackupBundle {
  return createBackupBundle(input(overrides));
}

function expectBackupError(operation: () => unknown): BackupValidationError {
  let caught: unknown;
  try {
    operation();
  } catch (error) {
    caught = error;
  }
  if (!(caught instanceof BackupValidationError))
    throw new Error("expected BackupValidationError");
  assert.ok(!caught.message.includes(VAULT_ID));
  assert.ok(!caught.message.includes("backup secret"));
  return caught;
}

function safetyLimit(name: string): number {
  const value = (BACKUP_SAFETY as unknown as Record<string, unknown>)[name];
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0)
    throw new Error(`BACKUP_SAFETY.${name} must be a positive safe integer`);
  return value;
}

function utf8(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

function splitFramed(bytes: Uint8Array): Buffer[] {
  const framed = Buffer.from(bytes);
  assert.eq(framed.subarray(0, 8).toString("ascii"), FILE_MAGIC);
  assert.eq(framed.readUInt16BE(8), 1);
  assert.eq(framed.readUInt16BE(10), 0);
  assert.eq(framed.readUInt32BE(12), FILE_HEADER_BYTES);
  assert.eq([...framed.subarray(40, 48)], new Array(8).fill(0));
  const sections: Buffer[] = [];
  let offset = FILE_HEADER_BYTES;
  for (let index = 0; index < COMPONENTS.length; index++) {
    const length = framed.readUInt32BE(16 + index * 4);
    sections.push(framed.subarray(offset, offset + length));
    offset += length;
  }
  assert.eq(offset, framed.byteLength);
  return sections;
}

function frameSections(sections: readonly Uint8Array[]): Buffer {
  const header = Buffer.alloc(FILE_HEADER_BYTES);
  header.write(FILE_MAGIC, 0, "ascii");
  header.writeUInt16BE(1, 8);
  header.writeUInt16BE(0, 10);
  header.writeUInt32BE(FILE_HEADER_BYTES, 12);
  for (let index = 0; index < sections.length; index++)
    header.writeUInt32BE(sections[index]!.byteLength, 16 + index * 4);
  return Buffer.concat([
    header,
    ...sections.map((section) => Buffer.from(section)),
  ]);
}

describe(
  "backup bundle pure contract",
  () => {
    it("normalizes fresh deterministic components and preserves authoritative order", () => {
      const alpha = record("mem_alpha");
      const beta = record("mem_beta");
      const alphaReordered = Object.fromEntries(
        Object.entries(alpha).reverse(),
      ) as unknown as ReturnType<typeof record>;
      const alphaPolicy = policy("assistant_alpha");
      const zedPolicy = policy("assistant_zed");
      const first = createBackupBundle(
        input({
          records: [beta, alphaReordered],
          policies: [zedPolicy, alphaPolicy],
        }),
      );
      const second = createBackupBundle(
        input({
          records: [alpha, beta],
          policies: [alphaPolicy, zedPolicy],
        }),
      );

      assert.eq(BACKUP_SCHEMA_VERSION, "memori-backup/1");
      assert.eq(first, second);
      assert.ok(first !== second);
      assert.eq(first.schema, BACKUP_SCHEMA_VERSION);
      assert.eq(first.encryption, "plaintext");
      assert.eq(first.manifest.schemaVersion, 1);
      assert.eq(first.manifest.vaultId, VAULT_ID);
      assert.eq(canonical(first.manifest.source), canonical(manifest()));
      assert.eq(first.manifest.components, COMPONENTS);
      assert.eq(
        first.records.map((entry) => entry.id),
        ["mem_alpha", "mem_beta"],
      );
      assert.eq(
        first.policies.map((entry) => entry.assistantId),
        ["assistant_alpha", "assistant_zed"],
      );
      assert.eq(
        first.tombstones.map((entry) => entry.id),
        ["tomb_second", "tomb_first"],
      );
      assert.eq(
        first.audit.receipts.map((entry) => entry.id),
        ["receipt_2", "receipt_1"],
      );
      assert.eq(
        first.audit.events.map((entry) =>
          entry.event === "index_rebuild" ? entry.entries : -1,
        ),
        [2, 1],
      );
      assert.eq(first.manifest.counts, {
        records: 2,
        policies: 2,
        tombstones: 2,
        receipts: 2,
        events: 2,
      });
      assert.eq(
        Object.keys(first.checksums).sort(ordinal),
        [...COMPONENTS].sort(ordinal),
      );
      assert.eq(
        first.checksums["manifest.json"],
        sha256(
          `${canonical({
            schema: first.schema,
            manifest: first.manifest,
            encryption: first.encryption,
          })}\n`,
        ),
      );
      assert.eq(first.checksums["records.jsonl"], sha256(jsonl(first.records)));
      assert.eq(
        first.checksums["policies.jsonl"],
        sha256(jsonl(first.policies)),
      );
      assert.eq(
        first.checksums["tombstones.jsonl"],
        sha256(jsonl(first.tombstones)),
      );
      assert.eq(
        first.checksums["receipts.jsonl"],
        sha256(jsonl(first.audit.receipts)),
      );
      assert.eq(
        first.checksums["events.jsonl"],
        sha256(jsonl(first.audit.events)),
      );
      assert.eq(
        backup({ records: [], policies: [], tombstones: [] }).checksums,
        {
          "manifest.json": sha256(
            `${canonical({
              schema: BACKUP_SCHEMA_VERSION,
              manifest: backup({
                records: [],
                policies: [],
                tombstones: [],
              }).manifest,
              encryption: "plaintext",
            })}\n`,
          ),
          "records.jsonl": sha256(""),
          "policies.jsonl": sha256(""),
          "tombstones.jsonl": sha256(""),
          "receipts.jsonl": sha256(
            jsonl([receipt("receipt_2"), receipt("receipt_1")]),
          ),
          "events.jsonl": sha256(jsonl([event(2), event(1)])),
        },
      );
    });

    it("returns fresh immutable-normalized data and a stable content hash", () => {
      const source = input();
      const created = createBackupBundle(source);
      const validated = validateBackupBundle(created);
      assert.eq(validated, created);
      assert.ok(validated !== created);
      assert.ok(validated.records !== created.records);
      assert.ok(validated.records[0] !== created.records[0]);
      assert.ok(validated.policies[0] !== created.policies[0]);
      assert.ok(validated.audit.receipts[0] !== created.audit.receipts[0]);

      const hash = backupFileHash(created);
      assert.eq(hash, backupFileHash(validated));
      assert.eq(hash, sha256(serializeBackupFile(created)));

      source.records[0]!.canonicalText = "mutated input after creation";
      Reflect.set(source.audit.receipts[0]!, "payload", "mutated audit input");
      assert.ok(!created.records[0]!.canonicalText.includes("mutated"));
      assert.ok(!("payload" in created.audit.receipts[0]!));
    });

    it("suppresses tombstoned input records but rejects tombstoned records in validated bundles", () => {
      const active = record("mem_active");
      const deleted = record("mem_deleted");
      const deletedTombstone = tombstone("mem_deleted", { id: "tomb_deleted" });
      const created = createBackupBundle(
        input({
          records: [deleted, active],
          tombstones: [deletedTombstone],
        }),
      );
      assert.eq(
        created.records.map((entry) => entry.id),
        ["mem_active"],
      );
      assert.eq(created.manifest.counts.records, 1);
      assert.eq(validateBackupBundle(created), created);

      const invalid = structuredClone(created);
      invalid.records.push(deleted);
      invalid.manifest.counts.records = invalid.records.length;
      const error = expectBackupError(() => validateBackupBundle(invalid));
      assert.eq(error.code, "invalid_records");
    });

    it("rejects tampering, unknown fields, and inconsistent checksums", () => {
      const baseline = backup();
      const probes: unknown[] = [
        null,
        [],
        { ...baseline, schema: "memori-backup/0" },
        { ...baseline, encryption: "age" },
        { ...baseline, unexpected: true },
      ];

      const changedManifest = structuredClone(baseline);
      changedManifest.manifest.counts.records += 1;
      probes.push(changedManifest);
      const changedSource = structuredClone(baseline);
      changedSource.manifest.source.vaultId = "vault_other";
      probes.push(changedSource);
      const changedRecord = structuredClone(baseline);
      changedRecord.records[0]!.canonicalText = "backup secret tamper";
      probes.push(changedRecord);
      const changedPolicy = structuredClone(baseline);
      changedPolicy.policies[0]!.assistantId = "assistant_other";
      probes.push(changedPolicy);
      const changedTombstone = structuredClone(baseline);
      changedTombstone.tombstones[0]!.targetId = "mem_other";
      probes.push(changedTombstone);
      const changedReceipt = structuredClone(baseline);
      changedReceipt.audit.receipts[0]!.payloadHash = "b".repeat(64);
      probes.push(changedReceipt);
      const changedEvent = structuredClone(baseline);
      Reflect.set(changedEvent.audit.events[0]!, "event", "changed");
      probes.push(changedEvent);
      const missingChecksum = structuredClone(baseline);
      Reflect.deleteProperty(missingChecksum.checksums, "events.jsonl");
      probes.push(missingChecksum);
      const unknownChecksum = structuredClone(baseline);
      Reflect.set(unknownChecksum.checksums, "extra.jsonl", "a".repeat(64));
      probes.push(unknownChecksum);
      const uppercaseChecksum = structuredClone(baseline);
      uppercaseChecksum.checksums["records.jsonl"] = "A".repeat(64);
      probes.push(uppercaseChecksum);

      for (const candidate of probes)
        expectBackupError(() => validateBackupBundle(candidate));
    });

    it("rejects inherited, accessor, symbol, sparse, cyclic, non-finite, and malformed Unicode inputs", () => {
      const baseline = backup();
      let getterCalls = 0;
      const rootGetter = structuredClone(baseline);
      Object.defineProperty(rootGetter, "records", {
        configurable: true,
        enumerable: true,
        get(): unknown[] {
          getterCalls++;
          return [];
        },
      });
      expectBackupError(() => validateBackupBundle(rootGetter));
      assert.eq(getterCalls, 0);

      const nestedGetter = structuredClone(baseline);
      Object.defineProperty(nestedGetter.audit.receipts[0]!, "secret", {
        configurable: true,
        enumerable: true,
        get(): string {
          getterCalls++;
          return "backup secret";
        },
      });
      expectBackupError(() => validateBackupBundle(nestedGetter));
      assert.eq(getterCalls, 0);

      const symbol = structuredClone(baseline);
      Object.defineProperty(symbol, Symbol("hidden"), {
        enumerable: true,
        value: true,
      });
      const sparse = structuredClone(baseline);
      Reflect.set(sparse, "records", new Array(1));
      const cyclic = structuredClone(baseline);
      Reflect.set(cyclic.audit.events[0]!, "self", cyclic.audit.events[0]!);
      const nonFinite = structuredClone(baseline);
      Reflect.set(
        nonFinite.audit.events[0]!,
        "value",
        Number.POSITIVE_INFINITY,
      );
      const bigint = structuredClone(baseline);
      Reflect.set(bigint.audit.events[0]!, "value", 1n);
      const inherited = structuredClone(baseline);
      Reflect.set(
        inherited.audit.events,
        "0",
        Object.create({ inherited: true }),
      );
      const highSurrogateValue = structuredClone(baseline);
      Reflect.set(highSurrogateValue.audit.events[0]!, "value", "\ud800");
      const lowSurrogateKey = structuredClone(baseline);
      Object.defineProperty(lowSurrogateKey.audit.events[0]!, "\udc00", {
        configurable: true,
        enumerable: true,
        value: true,
      });

      for (const candidate of [
        symbol,
        sparse,
        cyclic,
        nonFinite,
        bigint,
        inherited,
        highSurrogateValue,
        lowSurrogateKey,
      ])
        expectBackupError(() => validateBackupBundle(candidate));

      const allocationProbe = structuredClone(baseline);
      allocationProbe.records[0]!.canonicalText = "x".repeat(32 * 1024 * 1024);
      const allocationError = expectBackupError(() =>
        validateBackupBundle(allocationProbe),
      );
      assert.eq(allocationError.code, "invalid_records");
    });

    it("enforces vault identity, duplicate authority, and declared bounds", () => {
      const base = input();
      expectBackupError(() =>
        createBackupBundle({
          ...base,
          manifest: { ...base.manifest, vaultId: "" },
        }),
      );
      expectBackupError(() =>
        createBackupBundle({
          ...base,
          records: [record("mem_alpha"), record("mem_alpha")],
        }),
      );
      expectBackupError(() =>
        createBackupBundle({
          ...base,
          records: [record("mem_foreign", "foreign")].map((entry) => ({
            ...entry,
            vaultId: "vault_other",
            contentHash: contentHashOf({ ...entry, vaultId: "vault_other" }),
          })),
        }),
      );
      expectBackupError(() =>
        createBackupBundle({
          ...base,
          policies: [
            policy("assistant_duplicate"),
            policy("assistant_duplicate", { policyId: "policy_other" }),
          ],
        }),
      );
      expectBackupError(() =>
        createBackupBundle({
          ...base,
          tombstones: [
            tombstone("mem_alpha", { id: "tomb_duplicate" }),
            tombstone("mem_beta", { id: "tomb_duplicate" }),
          ],
        }),
      );
      const repeatedTarget = createBackupBundle({
        ...base,
        tombstones: [
          tombstone("mem_alpha", { id: "tomb_alpha_a" }),
          tombstone("mem_alpha", { id: "tomb_alpha_b" }),
        ],
      });
      assert.eq(
        repeatedTarget.tombstones.map((entry) => entry.id),
        ["tomb_alpha_a", "tomb_alpha_b"],
      );

      expectBackupError(() =>
        createBackupBundle({
          ...base,
          audit: {
            ...base.audit,
            receipts: [
              receipt("receipt_duplicate"),
              receipt("receipt_duplicate"),
            ],
          },
        }),
      );

      const impossibleReceipts = [
        { ...receipt("receipt_future"), vaultRevision: "8" },
        {
          ...receipt("receipt_forged_owner"),
          assistantId: "owner",
          policyId: "policy_assistant_backup",
        },
        {
          ...receipt("receipt_forged_policy"),
          policyId: "__owner__",
        },
        { ...receipt("receipt_huge_revision"), vaultRevision: "9999999999" },
      ];
      for (const invalidReceipt of impossibleReceipts)
        expectBackupError(() =>
          createBackupBundle({
            ...base,
            audit: { ...base.audit, receipts: [invalidReceipt] },
          }),
        );

      const prototypeReason = receipt("receipt_proto_reason");
      Object.defineProperty(prototypeReason.omittedReasonCounts, "__proto__", {
        configurable: true,
        enumerable: true,
        writable: true,
        value: 1,
      });
      expectBackupError(() =>
        createBackupBundle({
          ...base,
          audit: { ...base.audit, receipts: [prototypeReason] },
        }),
      );

      assert.eq(
        Reflect.set(
          BACKUP_SAFETY as unknown as Record<string, unknown>,
          "maxRecords",
          1,
        ),
        false,
      );
      expectBackupError(() =>
        createBackupBundle({
          ...base,
          records: new Array(safetyLimit("maxRecords") + 1).fill(
            record("mem_alpha"),
          ),
        }),
      );
      expectBackupError(() =>
        createBackupBundle({
          ...base,
          policies: new Array(safetyLimit("maxPolicies") + 1).fill(
            policy("assistant_alpha"),
          ),
        }),
      );
      expectBackupError(() =>
        createBackupBundle({
          ...base,
          tombstones: new Array(safetyLimit("maxTombstones") + 1).fill(
            tombstone("mem_alpha"),
          ),
        }),
      );
      expectBackupError(() =>
        createBackupBundle({
          ...base,
          audit: {
            receipts: new Array(safetyLimit("maxReceipts") + 1).fill(
              receipt("receipt_many"),
            ),
            events: [],
          },
        }),
      );
      expectBackupError(() =>
        createBackupBundle({
          ...base,
          audit: {
            receipts: [],
            events: new Array(safetyLimit("maxEvents") + 1).fill(event(1)),
          },
        }),
      );
    });

    it("supports the exact six-event union and rejects impossible event states", () => {
      const events: BackupAuditEventV1[] = [
        {
          event: "quarantine",
          reason: "invalid_record",
          at: isoNow(),
          kind: "memory_record",
        },
        {
          event: "propose",
          at: isoNow(),
          assistantId: "assistant_backup",
          proposalId: "proposal_backup",
          operation: "create",
          status: "pending",
          duplicates: 0,
          conflicts: 0,
          durationMs: 1,
        },
        {
          event: "durable_upsert",
          at: isoNow(),
          memoryId: "mem_alpha",
          version: 1,
          contentHash: "a".repeat(64),
        },
        {
          event: "delete_memory",
          at: isoNow(),
          memoryId: "mem_deleted",
          tombstoned: true,
          alreadyTombstoned: false,
          removedCanonical: true,
          indexPurged: true,
          cleanupPending: false,
        },
        {
          event: "create_policy",
          at: isoNow(),
          assistantId: "assistant_backup",
        },
        { event: "index_rebuild", at: isoNow(), entries: 2 },
      ];
      assert.eq(canonical(backup({ events }).audit.events), canonical(events));

      for (const state of [
        { tombstoned: false, alreadyTombstoned: false },
        { tombstoned: true, alreadyTombstoned: true },
      ])
        expectBackupError(() =>
          backup({
            events: [
              {
                event: "delete_memory",
                at: isoNow(),
                memoryId: "mem_deleted",
                ...state,
                removedCanonical: false,
                indexPurged: false,
                cleanupPending: false,
              },
            ],
          }),
        );
    });

    it("round-trips every legitimate modern owner audit event through bytes", () => {
      const events: BackupAuditEventV1[] = [
        {
          event: "owner_memory_mutation",
          mutationId: "mut_create_1",
          operation: "create",
          memoryId: "mem_alpha",
          version: 1,
          contentHash: "c".repeat(64),
          at: isoNow(),
        },
        {
          event: "owner_memory_mutation",
          mutationId: "mut_update_1",
          operation: "update",
          memoryId: "mem_alpha",
          version: 2,
          contentHash: "d".repeat(64),
          at: isoNow(),
        },
        {
          event: "owner_memory_mutation",
          mutationId: "mut_supersede_1",
          operation: "supersede",
          targetMemoryId: "mem_alpha",
          memoryId: "mem_replacement",
          version: 1,
          contentHash: "e".repeat(64),
          at: isoNow(),
        },
        {
          event: "owner_memory_mutation",
          mutationId: "mut_expire_1",
          operation: "expire",
          targetMemoryId: "mem_alpha",
          memoryId: "mem_alpha",
          version: 3,
          contentHash: "f".repeat(64),
          at: isoNow(),
        },
        {
          event: "proposal_decision",
          at: isoNow(),
          proposalId: "proposal_create",
          decision: "approve",
          operation: "create",
          status: "approved",
          decisionNotePresent: false,
          memoryId: "mem_alpha",
          version: 1,
          contentHash: "1".repeat(64),
        },
        {
          event: "proposal_decision",
          at: isoNow(),
          proposalId: "proposal_reject",
          decision: "reject",
          operation: "update",
          status: "rejected",
          decisionNotePresent: true,
        },
        {
          event: "proposal_decision",
          at: isoNow(),
          proposalId: "proposal_merge",
          decision: "merge",
          operation: "create",
          status: "merged",
          decisionNotePresent: false,
          memoryId: "mem_alpha",
          version: 1,
          contentHash: "2".repeat(64),
          duplicateIds: ["mem_beta", "mem_deleted"],
        },
        {
          event: "proposal_decision",
          at: isoNow(),
          proposalId: "proposal_edit",
          decision: "edit_and_approve",
          operation: "update",
          status: "edited_and_approved",
          decisionNotePresent: false,
          memoryId: "mem_alpha",
          version: 4,
          contentHash: "3".repeat(64),
          originalCanonicalHash: "4".repeat(64),
        },
        {
          event: "proposal_decision",
          at: isoNow(),
          proposalId: "proposal_delete",
          decision: "approve",
          operation: "delete_request",
          status: "approved",
          decisionNotePresent: false,
          memoryId: "mem_deleted",
          deleted: true,
        },
        ...(
          [
            "create",
            "update",
            "enable",
            "disable",
            "set_expiry",
            "rotate_credential",
          ] as const
        ).map((operation): BackupAuditEventV1 => ({
          event: "owner_assistant_mutation",
          mutationId: `amut_${operation}`,
          operation,
          assistantId: "assistant_backup",
          at: isoNow(),
        })),
      ];
      const source = backup({ events });
      assert.eq(canonical(source.audit.events), canonical(events));
      assert.eq(source.manifest.counts.events, events.length);
      const bytes = serializeBackupFile(source);
      const parsed = parseBackupFile(bytes);
      assert.eq(canonical(parsed.audit.events), canonical(events));
      assert.eq(parsed, validateBackupBundle(source));
      assert.eq(backupFileHash(parsed), backupFileHash(source));
    });

    it("rejects owner memory mutations with missing, surplus, or invalid targets", () => {
      const base = {
        event: "owner_memory_mutation",
        mutationId: "mut_probe",
        memoryId: "mem_alpha",
        version: 2,
        contentHash: "c".repeat(64),
        at: isoNow(),
      } as const;
      const invalid: unknown[] = [
        { ...base, operation: "create", targetMemoryId: "mem_beta" },
        { ...base, operation: "update", targetMemoryId: "mem_beta" },
        {
          ...base,
          operation: "supersede",
          targetMemoryId: "mem_beta",
          target: "mem_gamma",
        },
        { ...base, operation: "delete", targetMemoryId: "mem_beta" },
        { ...base, operation: "purge" },
        { ...base, operation: "create", version: 0 },
        { ...base, operation: "create", contentHash: "C".repeat(64) },
        { ...base, operation: "create", contentHash: "c".repeat(63) },
        { ...base, operation: "create", memoryId: "../escape" },
        { ...base, operation: "create", mutationId: "" },
        { ...base, operation: "create", at: "2026-01-01T00:00:00Z" },
        { ...base, operation: "create", replay: false },
        {
          ...base,
          operation: "expire",
          targetMemoryId: "mem_beta",
        },
        {
          event: "owner_memory_mutation",
          mutationId: "mut_supersede_probe",
          operation: "supersede",
          memoryId: "mem_alpha",
          version: 1,
          contentHash: "c".repeat(64),
          at: isoNow(),
        },
      ];
      for (const probe of invalid)
        expectBackupError(() =>
          backup({ events: [probe as BackupAuditEventV1] }),
        );
    });

    it("accepts only coherent proposal decision application groups", () => {
      const header = {
        event: "proposal_decision",
        at: isoNow(),
        proposalId: "proposal_probe",
        decisionNotePresent: false,
      } as const;
      const legitimate: BackupAuditEventV1[] = [
        {
          ...header,
          proposalId: "proposal_merge_create",
          decision: "merge",
          operation: "create",
          status: "merged",
          memoryId: "mem_alpha",
          version: 2,
          contentHash: "5".repeat(64),
          duplicateIds: ["mem_beta"],
        },
        {
          ...header,
          proposalId: "proposal_edited_delete",
          decision: "edit_and_approve",
          operation: "delete_request",
          status: "edited_and_approved",
          memoryId: "mem_deleted",
          deleted: true,
          originalCanonicalHash: "6".repeat(64),
        },
        {
          ...header,
          proposalId: "proposal_merge_update",
          decision: "merge",
          operation: "update",
          status: "merged",
          memoryId: "mem_alpha",
          version: 5,
          contentHash: "7".repeat(64),
          duplicateIds: ["mem_deleted"],
        },
      ];
      assert.eq(
        canonical(backup({ events: legitimate }).audit.events),
        canonical(legitimate),
      );

      const invalid: unknown[] = [
        {
          ...header,
          decision: "approve",
          operation: "create",
          status: "merged",
        },
        {
          ...header,
          decision: "reject",
          operation: "create",
          status: "rejected",
          memoryId: "mem_alpha",
        },
        {
          ...header,
          decision: "reject",
          operation: "create",
          status: "rejected",
          originalCanonicalHash: "8".repeat(64),
        },
        {
          ...header,
          decision: "approve",
          operation: "create",
          status: "approved",
          memoryId: "mem_alpha",
        },
        {
          ...header,
          decision: "approve",
          operation: "create",
          status: "approved",
          memoryId: "mem_alpha",
          version: 1,
        },
        {
          ...header,
          decision: "approve",
          operation: "create",
          status: "approved",
          version: 1,
          contentHash: "9".repeat(64),
        },
        {
          ...header,
          decision: "approve",
          operation: "create",
          status: "approved",
          memoryId: "mem_alpha",
          version: 1,
          contentHash: "9".repeat(64),
          deleted: false,
        },
        {
          ...header,
          decision: "approve",
          operation: "delete_request",
          status: "approved",
          deleted: true,
        },
        {
          ...header,
          decision: "approve",
          operation: "delete_request",
          status: "approved",
          memoryId: "mem_deleted",
          deleted: true,
          version: 1,
        },
        {
          ...header,
          decision: "approve",
          operation: "delete_request",
          status: "approved",
          memoryId: "mem_deleted",
          deleted: true,
          duplicateIds: ["mem_beta"],
        },
        {
          ...header,
          decision: "approve",
          operation: "create",
          status: "approved",
          memoryId: "mem_alpha",
          version: 1,
          contentHash: "9".repeat(64),
          duplicateIds: ["mem_beta"],
        },
        {
          ...header,
          decision: "merge",
          operation: "supersede",
          status: "merged",
          memoryId: "mem_alpha",
          version: 1,
          contentHash: "9".repeat(64),
          duplicateIds: ["mem_beta"],
        },
        {
          ...header,
          decision: "merge",
          operation: "supersede",
          status: "merged",
          memoryId: "mem_alpha",
          version: 1,
          contentHash: "9".repeat(64),
        },
        {
          ...header,
          decision: "merge",
          operation: "expire",
          status: "merged",
          memoryId: "mem_alpha",
          version: 1,
          contentHash: "9".repeat(64),
          duplicateIds: ["mem_beta"],
        },
        {
          ...header,
          decision: "merge",
          operation: "delete_request",
          status: "merged",
          memoryId: "mem_deleted",
          deleted: true,
        },
        {
          ...header,
          decision: "merge",
          operation: "create",
          status: "merged",
          memoryId: "mem_alpha",
          version: 1,
          contentHash: "9".repeat(64),
        },
        {
          ...header,
          decision: "merge",
          operation: "create",
          status: "merged",
          memoryId: "mem_alpha",
          version: 1,
          contentHash: "9".repeat(64),
          duplicateIds: ["mem_beta", "mem_beta"],
        },
        {
          ...header,
          decision: "merge",
          operation: "create",
          status: "merged",
          memoryId: "mem_alpha",
          version: 1,
          contentHash: "9".repeat(64),
          duplicateIds: [],
        },
        {
          ...header,
          decision: "approve",
          operation: "create",
          status: "approved",
          memoryId: "mem_alpha",
          version: 1,
          contentHash: "9".repeat(64),
          originalCanonicalHash: "8".repeat(64),
        },
        {
          ...header,
          decision: "edit_and_approve",
          operation: "create",
          status: "edited_and_approved",
          memoryId: "mem_alpha",
          version: 1,
          contentHash: "9".repeat(64),
          originalCanonicalHash: "NOT_A_HASH",
        },
        {
          ...header,
          decision: "approve",
          operation: "create",
          status: "approved",
          memoryId: "mem_alpha",
          version: 0,
          contentHash: "9".repeat(64),
        },
        {
          ...header,
          decision: "approve",
          operation: "create",
          status: "approved",
          decisionNote: "SECRET_BACKUP_DECISION_NOTE",
        },
        {
          ...header,
          decision: "approve",
          operation: "create",
          status: "approved",
          decisionNotePresent: "yes",
        },
        { ...header, decision: "approve", operation: "create" },
        {
          ...header,
          decision: "escalate",
          operation: "create",
          status: "approved",
        },
        {
          ...header,
          decision: "approve",
          operation: "merge_all",
          status: "approved",
        },
      ];
      for (const probe of invalid)
        expectBackupError(() =>
          backup({ events: [probe as BackupAuditEventV1] }),
        );
    });

    it("rejects unknown assistant mutation operations and invented fields", () => {
      const base = {
        event: "owner_assistant_mutation",
        mutationId: "amut_probe",
        assistantId: "assistant_backup",
        at: isoNow(),
      } as const;
      const invalid: unknown[] = [
        { ...base, operation: "rotate" },
        { ...base, operation: "rotate_credential", policyVersion: 2 },
        { ...base, operation: "rotate_credential", token: "SECRET_TOKEN" },
        {
          ...base,
          operation: "rotate_credential",
          tokenPath: "/secret/token/path",
        },
        { ...base, operation: "set_expiry", expiresAt: isoNow() },
        {
          ...base,
          operation: "update",
          patch: { displayName: "invented patch" },
        },
        { ...base, operation: "create", assistantId: "assistant owner" },
        { ...base, operation: "create", mutationId: "../escape" },
        { ...base, operation: "create", at: "not-a-timestamp" },
      ];
      for (const probe of invalid)
        expectBackupError(() =>
          backup({ events: [probe as BackupAuditEventV1] }),
        );
    });

    it("rejects forged modern event kinds and secret canaries without echo", () => {
      const canary = "SECRET_BACKUP_MODERN_EVENT";
      const invalid: unknown[] = [
        { event: "forged_modern", secret: canary },
        { event: "owner_memory_mutation_v2", secret: canary },
        {
          event: "owner_memory_mutation",
          mutationId: "mut_canary",
          operation: "create",
          memoryId: "mem_alpha",
          version: 1,
          contentHash: "c".repeat(64),
          at: isoNow(),
          secret: canary,
        },
        {
          event: "proposal_decision",
          at: isoNow(),
          proposalId: "proposal_canary",
          decision: "approve",
          operation: "create",
          status: "approved",
          decisionNotePresent: false,
          rationale: canary,
        },
        {
          event: "owner_assistant_mutation",
          mutationId: "amut_canary",
          operation: "create",
          assistantId: "assistant_backup",
          at: isoNow(),
          requestHash: canary,
        },
      ];
      for (const probe of invalid) {
        const error = expectBackupError(() =>
          backup({ events: [probe as BackupAuditEventV1] }),
        );
        assert.ok(!error.message.includes(canary));
      }
    });

    it("enforces aggregate and component bytes before later semantic failures", () => {
      const largeRecords = Array.from({ length: 2_100 }, (_, index) =>
        record(
          `mem_large_${String(index).padStart(4, "0")}`,
          "x".repeat(31_990),
        ),
      );
      Reflect.set(largeRecords.at(-1)!, "unexpected", true);
      const aggregateError = expectBackupError(() =>
        createBackupBundle(
          input({
            records: largeRecords,
            policies: [],
            tombstones: [],
            receipts: [],
            events: [],
          }),
        ),
      );
      assert.eq(aggregateError.code, "aggregate_limit");

      const memoryIds = Array.from(
        { length: 100 },
        (_, index) => `mem_returned_${String(index).padStart(3, "0")}`,
      );
      const oversizedReceipts = Array.from({ length: 10_000 }, (_, index) => ({
        ...receipt(`receipt_large_${String(index).padStart(5, "0")}`),
        returnedMemoryIds: memoryIds,
        returnedVersions: memoryIds.map(() => 1),
      }));
      const componentError = expectBackupError(() =>
        createBackupBundle(
          input({
            records: [],
            policies: [],
            tombstones: [],
            receipts: oversizedReceipts,
            events: [],
          }),
        ),
      );
      assert.eq(componentError.code, "component_limit");
    });

    it("treats final LF as component bytes outside the exact JSON row limit", () => {
      const exactReceipt = exactSizeReceipt(BACKUP_SAFETY.maxAuditRowBytes);
      assert.eq(
        Buffer.byteLength(JSON.stringify(exactReceipt), "utf8"),
        BACKUP_SAFETY.maxAuditRowBytes,
      );
      const source = backup({
        records: [],
        policies: [],
        tombstones: [],
        receipts: [exactReceipt],
        events: [],
      });
      const bytes = serializeBackupFile(source);
      assert.eq(parseBackupFile(bytes), validateBackupBundle(source));

      const oversized = structuredClone(exactReceipt);
      const lastIndex = oversized.redactedMemoryIds.length - 1;
      const lastId = oversized.redactedMemoryIds[lastIndex]!;
      if (lastId.length < 128)
        oversized.redactedMemoryIds[lastIndex] = `${lastId}x`;
      else oversized.declaredPurpose = `${oversized.declaredPurpose}x`;
      assert.eq(
        Buffer.byteLength(JSON.stringify(oversized), "utf8"),
        BACKUP_SAFETY.maxAuditRowBytes + 1,
      );
      const error = expectBackupError(() =>
        backup({
          records: [],
          policies: [],
          tombstones: [],
          receipts: [oversized],
          events: [],
        }),
      );
      assert.eq(error.code, "invalid_receipts");
    });

    it("serializes fixed framing with canonical final-LF sections and rejects malformed bytes", () => {
      const source = backup();
      const bytes = serializeBackupFile(source);
      assert.eq(bytes.byteOffset, 0);
      assert.eq(bytes.buffer.byteLength, bytes.byteLength);
      const sections = splitFramed(bytes);
      assert.eq(sections.length, COMPONENTS.length);
      assert.eq(
        utf8(sections[0]!),
        `${canonical({
          schema: source.schema,
          manifest: source.manifest,
          checksums: source.checksums,
          encryption: source.encryption,
        })}\n`,
      );
      assert.eq(utf8(sections[1]!), jsonl(source.records));
      assert.eq(utf8(sections[2]!), jsonl(source.policies));
      assert.eq(utf8(sections[3]!), jsonl(source.tombstones));
      assert.eq(utf8(sections[4]!), jsonl(source.audit.receipts));
      assert.eq(utf8(sections[5]!), jsonl(source.audit.events));
      assert.eq(parseBackupFile(bytes), validateBackupBundle(source));

      const pooledSecret = "MEMORI_BACKUP_POOLED_BUFFER_MARKER";
      Buffer.allocUnsafe(pooledSecret.length).write(pooledSecret, "ascii");
      const isolated = serializeBackupFile(source);
      assert.ok(
        !Buffer.from(isolated.buffer).includes(Buffer.from(pooledSecret)),
      );

      const physical = JSON.parse(utf8(sections[0]!).slice(0, -1)) as {
        schema: string;
        manifest: unknown;
        checksums: unknown;
        encryption: string;
      };
      const noncanonicalManifestSection = Buffer.from(
        `${JSON.stringify({
          encryption: physical.encryption,
          checksums: physical.checksums,
          manifest: physical.manifest,
          schema: physical.schema,
        })}\n`,
        "utf8",
      );
      const missingRecordLf = sections[1]!.subarray(
        0,
        sections[1]!.byteLength - 1,
      );
      const invalidUtf8RecordSection = Buffer.from([0xff, 0x0a]);
      const invalidVersion = Buffer.from(bytes);
      invalidVersion.writeUInt16BE(2, 8);
      const invalidFlags = Buffer.from(bytes);
      invalidFlags.writeUInt16BE(1, 10);
      const invalidHeaderLength = Buffer.from(bytes);
      invalidHeaderLength.writeUInt32BE(FILE_HEADER_BYTES + 1, 12);
      const invalidSectionLength = Buffer.from(bytes);
      invalidSectionLength.writeUInt32BE(0xffffffff, 16);
      const invalidReserved = Buffer.from(bytes);
      invalidReserved[47] = 1;
      for (const candidate of [
        Buffer.from(bytes).subarray(0, bytes.byteLength - 1),
        Buffer.concat([Buffer.from(bytes), Buffer.from(" ")]),
        Buffer.from(`${canonical(validateBackupBundle(source))}\n`, "utf8"),
        frameSections([noncanonicalManifestSection, ...sections.slice(1)]),
        frameSections([sections[0]!, missingRecordLf, ...sections.slice(2)]),
        frameSections([
          sections[0]!,
          invalidUtf8RecordSection,
          ...sections.slice(2),
        ]),
        invalidVersion,
        invalidFlags,
        invalidHeaderLength,
        invalidSectionLength,
        invalidReserved,
      ])
        expectBackupError(() => parseBackupFile(candidate));
    });

    it("round-trips through stable parse/hash without retaining input aliases", () => {
      const alpha = record("mem_alpha", "initial");
      const newer = revised(alpha, 2);
      const source = backup({ records: [newer] });
      const bytes = serializeBackupFile(source);
      const parsed = parseBackupFile(bytes);
      assert.eq(parsed, validateBackupBundle(source));
      assert.eq(backupFileHash(parsed), backupFileHash(source));
      assert.eq(backupFileHash(parsed), sha256(bytes));

      const before = parsed.records[0]!.canonicalText;
      source.records[0]!.canonicalText = "mutated after parse";
      parsed.records[0]!.canonicalText = "mutated parsed copy";
      assert.ok(source.records[0]!.canonicalText !== "mutated parsed copy");
      const reparsed = parseBackupFile(bytes);
      assert.eq(reparsed.records[0]!.canonicalText, before);
    });
  },
  ["unit", "security"],
);
