import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { describe, it, assert } from "@memori/testkit";
import {
  Authority,
  AuthorityError,
  MAX_PORTABLE_PLAN_CACHE_BYTES,
  PortableTransactionError,
  type PortableCommitInput,
  type PortableExportInput,
  type PortableFileInput,
  type PortableApproval,
  type PortablePlan,
} from "@memori/daemon";
import {
  exportBundle,
  readMemFile,
  writeMemFileExclusive,
  SAFETY,
  type MemBundle,
} from "@memori/portable-memory";
import {
  eventLog,
  ownerOperationalTransitionId,
  tombstoneLog,
  validateBackupAuditEvent,
  type Tombstone,
} from "@memori/audit";
import {
  MAX_MEMORY_RECORD_BYTES,
  contentHashOf,
  validateMemoryRecord,
  verifyMemoryRecordHash,
  type MemoryRecordV1,
} from "@memori/schema";
import { vaultPaths } from "@memori/vault";
import { isoNow, makeMemory, makePolicy } from "./helpers.ts";
import { portableExportActivityId } from "../apps/daemon/src/portable-transaction.ts";

const VAULT_ID = "vault_portable_transaction";
const OWNER = { role: "owner" } as const;

interface Fixture {
  base: string;
  vault: string;
  transfer: string;
  authority: Authority;
}

function fixture(prefix: string): Fixture {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const vault = path.join(base, "vault");
  const transfer = path.join(base, "portable space Ω");
  fs.mkdirSync(transfer, { recursive: true });
  const authority = new Authority({
    root: vault,
    vaultId: VAULT_ID,
    createIfMissing: true,
    now: isoNow,
  });
  authority.open();
  return { base, vault, transfer, authority };
}

function record(overrides: Partial<MemoryRecordV1> = {}): MemoryRecordV1 {
  return makeMemory({ vaultId: VAULT_ID, ...overrides });
}

function revised(
  source: MemoryRecordV1,
  version: number,
  canonicalText: string,
  overrides: Partial<MemoryRecordV1> = {},
): MemoryRecordV1 {
  const result: MemoryRecordV1 = {
    ...structuredClone(source),
    ...overrides,
    version,
    canonicalText,
    updatedAt: `2026-01-01T00:00:${String(Math.min(version, 59)).padStart(2, "0")}.000Z`,
  };
  result.contentHash = contentHashOf(result);
  return result;
}

function tombstone(
  targetId: string,
  options: { id?: string; kind?: "memory" | "handoff" } = {},
): Tombstone {
  return {
    schemaVersion: 1,
    id: options.id ?? `tomb_${targetId}`,
    targetId,
    kind: options.kind ?? "memory",
    reason: "portable transaction test",
    deletedAt: isoNow(),
  };
}

function sourceBundle(
  records: MemoryRecordV1[] = [],
  tombstones: Tombstone[] = [],
  vaultId = VAULT_ID,
): MemBundle {
  return exportBundle({
    vaultId,
    records,
    tombstones,
    exportedAt: isoNow(),
    ext: {},
  });
}

function writeSource(
  directory: string,
  filename: string,
  bundle: MemBundle,
): void {
  writeMemFileExclusive(directory, filename, bundle);
}

function tree(root: string): unknown {
  const walk = (directory: string): unknown[] =>
    fs
      .readdirSync(directory)
      .sort()
      .map((name) => {
        const candidate = path.join(directory, name);
        const stats = fs.lstatSync(candidate);
        if (stats.isSymbolicLink())
          return [name, "link", fs.readlinkSync(candidate)];
        if (stats.isDirectory()) return [name, "dir", walk(candidate)];
        if (stats.isFile())
          return [name, "file", fs.readFileSync(candidate).toString("hex")];
        return [name, "special"];
      });
  return walk(root);
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value))
    return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(object[key])}`)
    .join(",")}}`;
}

function digestTree(root: string): string {
  const digest = createHash("sha256");
  const walk = (directory: string, relative: string): void => {
    for (const name of fs.readdirSync(directory).sort()) {
      const candidate = path.join(directory, name);
      const child = relative.length === 0 ? name : `${relative}/${name}`;
      const stats = fs.lstatSync(candidate);
      if (stats.isSymbolicLink()) {
        digest.update(`link:${child}:${fs.readlinkSync(candidate)}\n`);
      } else if (stats.isDirectory()) {
        digest.update(`dir:${child}\n`);
        walk(candidate, child);
      } else if (stats.isFile()) {
        digest.update(`file:${child}:${String(stats.size)}\n`);
        digest.update(fs.readFileSync(candidate));
      } else {
        digest.update(`special:${child}\n`);
      }
    }
  };
  walk(root, "");
  return digest.digest("hex");
}

function renderPersistedRecord(value: MemoryRecordV1): string {
  const frontmatter = [
    `id: ${value.id}`,
    `title: ${JSON.stringify(value.title)}`,
    `type: ${value.type}`,
    `sensitivity: ${value.sensitivity}`,
    `status: ${value.status}`,
    `version: ${value.version}`,
  ].join("\n");
  return `---\n${frontmatter}\n---\n${JSON.stringify(value, null, 2)}\n`;
}

function approval(plan: {
  planHash: string;
  sourceHash: string;
  destinationHash: string;
}): PortableApproval {
  return {
    planHash: plan.planHash,
    sourceHash: plan.sourceHash,
    destinationHash: plan.destinationHash,
    secretReviewApproved: true,
  };
}

async function rejected(operation: () => Promise<unknown>): Promise<Error> {
  try {
    await operation();
  } catch (error) {
    if (error instanceof Error) return error;
  }
  throw new Error("expected rejection");
}

function rejectedSync(operation: () => unknown): Error {
  try {
    operation();
  } catch (error) {
    if (error instanceof Error) return error;
  }
  throw new Error("expected rejection");
}

function assertSanitized(error: Error, fixtureRoot: string): void {
  assert.ok(!error.message.includes(fixtureRoot));
  assert.ok(!error.message.includes("SECRET_PORTABLE_MARKER"));
  assert.ok(!error.message.includes("ENOENT"));
}

describe(
  "portable vault C0 plan and export boundary",
  () => {
    it("previews and commits an exact active-only owner export without changing the vault", async () => {
      const f = fixture("memori-portable-transaction-export-");
      try {
        const included = record({ canonicalText: "included active record" });
        const inactive = record({
          canonicalText: "excluded inactive record",
          status: "superseded",
        });
        const deleted = record({ canonicalText: "excluded tombstoned record" });
        await f.authority.createDurableRecord(included);
        await f.authority.createDurableRecord(inactive);
        await f.authority.createDurableRecord(deleted);
        const memoryDelete = tombstone(deleted.id, {
          id: "tomb_memory_export",
        });
        const handoffDelete = tombstone("handoff_local_only", {
          id: "tomb_handoff_export",
          kind: "handoff",
        });
        await tombstoneLog(f.vault).append(memoryDelete);
        await tombstoneLog(f.vault).append(handoffDelete);
        const before = tree(f.vault);
        const eventsPath = eventLog(f.vault).path;
        const eventsBefore = fs.existsSync(eventsPath)
          ? fs.readFileSync(eventsPath)
          : undefined;

        const plan = await f.authority.previewPortableExport(OWNER, {
          directory: f.transfer,
          filename: "review Ω.mem",
          ext: { reviewedBy: "owner" },
        });
        assert.eq(plan.operation, "export");
        assert.ok(plan.committable);
        assert.ok(plan.secretReviewRequired);
        assert.ok(Object.isFrozen(plan));
        assert.ok(Object.isFrozen(plan.review.bundle.records));
        const { planHash, ...coveredPlan } = plan;
        assert.eq(
          planHash,
          createHash("sha256").update(canonicalJson(coveredPlan)).digest("hex"),
        );
        assert.eq(
          plan.review.bundle.records.map((entry) => entry.id),
          [included.id],
        );
        assert.eq(plan.review.bundle.tombstones, [memoryDelete]);
        assert.eq(tree(f.vault), before);

        const result = await f.authority.commitPortableExport(OWNER, {
          directory: f.transfer,
          filename: "review Ω.mem",
          ...approval(plan),
        });
        const reread = readMemFile(f.transfer, "review Ω.mem");
        assert.eq(reread, plan.review.bundle);
        assert.eq(result.outputHash, plan.outputHash);
        const eventsAfter = fs.readFileSync(eventsPath);
        const priorLength = eventsBefore?.length ?? 0;
        assert.eq(
          eventsAfter.subarray(0, priorLength),
          eventsBefore ?? Buffer.alloc(0),
        );
        const appendedLines = eventsAfter
          .subarray(priorLength)
          .toString("utf8")
          .split("\n")
          .filter((line) => line.length > 0);
        assert.eq(appendedLines.length, 1);
        const transition = validateBackupAuditEvent(
          JSON.parse(appendedLines[0]!) as unknown,
        );
        assert.eq(transition.event, "owner_operational_transition");
        if (transition.event === "owner_operational_transition") {
          const operationId = portableExportActivityId({
            filename: "review Ω.mem",
            locationHash: plan.locationHash,
            outputHash: result.outputHash,
            planHash: plan.planHash,
          });
          if (transition.operationKind !== "portable_export")
            throw new Error("expected portable export transition");
          assert.eq(transition.operationId, operationId);
          assert.eq(
            transition.transitionId,
            ownerOperationalTransitionId({
              operationKind: "portable_export",
              operationId,
              state: "published",
            }),
          );
          assert.eq(transition.state, "published");
          assert.eq(transition.planHash, plan.planHash);
          assert.eq(transition.outputHash, result.outputHash);
        }
        if (eventsBefore === undefined) fs.unlinkSync(eventsPath);
        else fs.writeFileSync(eventsPath, eventsBefore);
        assert.eq(tree(f.vault), before);
        await assert.rejects(async () => {
          await f.authority.commitPortableExport(OWNER, {
            directory: f.transfer,
            filename: "second.mem",
            ...approval(plan),
          });
        });
      } finally {
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });

    it("requires owner-issued exact approval and detects stale vault or destination state", async () => {
      const f = fixture("memori-portable-transaction-approval-");
      try {
        await f.authority.createDurableRecord(record());
        const assistant = {
          role: "assistant" as const,
          assistantId: "assistant_preview",
          policy: makePolicy({ assistantId: "assistant_preview" }),
        };
        const denied = await rejected(() =>
          f.authority.previewPortableExport(assistant, {
            directory: f.transfer,
            filename: "denied.mem",
          }),
        );
        assert.ok(denied instanceof AuthorityError);

        const plan = await f.authority.previewPortableExport(OWNER, {
          directory: f.transfer,
          filename: "stale.mem",
        });
        const missingReview = await rejected(() =>
          f.authority.commitPortableExport(OWNER, {
            directory: f.transfer,
            filename: "stale.mem",
            ...approval(plan),
            secretReviewApproved: false,
          } as unknown as Parameters<Authority["commitPortableExport"]>[1]),
        );
        assert.ok(missingReview instanceof PortableTransactionError);

        await f.authority.createDurableRecord(record());
        const stale = await rejected(() =>
          f.authority.commitPortableExport(OWNER, {
            directory: f.transfer,
            filename: "stale.mem",
            ...approval(plan),
          }),
        );
        assert.ok(stale instanceof PortableTransactionError);
        assertSanitized(stale, f.base);

        const destinationPlan = await f.authority.previewPortableExport(OWNER, {
          directory: f.transfer,
          filename: "appears.mem",
        });
        fs.writeFileSync(path.join(f.transfer, "appears.mem"), "sentinel");
        const appeared = await rejected(() =>
          f.authority.commitPortableExport(OWNER, {
            directory: f.transfer,
            filename: "appears.mem",
            ...approval(destinationPlan),
          }),
        );
        assertSanitized(appeared, f.base);
        assert.eq(
          fs.readFileSync(path.join(f.transfer, "appears.mem"), "utf8"),
          "sentinel",
        );
        fs.unlinkSync(path.join(f.transfer, "appears.mem"));
        await f.authority.commitPortableExport(OWNER, {
          directory: f.transfer,
          filename: "appears.mem",
          ...approval(destinationPlan),
        });
        assert.eq(
          readMemFile(f.transfer, "appears.mem"),
          destinationPlan.review.bundle,
        );

        const inside = await rejected(() =>
          f.authority.previewPortableExport(OWNER, {
            directory: vaultPaths(f.vault).index,
            filename: "inside.mem",
          }),
        );
        assertSanitized(inside, f.base);
      } finally {
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });

    it("rejects inherited, accessor, symbolic, non-enumerable, and unknown portable inputs before property reads", async () => {
      const f = fixture("memori-portable-transaction-input-boundary-");
      try {
        await f.authority.createDurableRecord(
          record({ canonicalText: "SECRET_PORTABLE_MARKER" }),
        );
        const plan = await f.authority.previewPortableExport(OWNER, {
          directory: f.transfer,
          filename: "boundary.mem",
        });
        const correct: PortableCommitInput = {
          directory: f.transfer,
          filename: "boundary.mem",
          ...approval(plan),
        };
        const previewExport = (value: unknown) =>
          f.authority.previewPortableExport(
            OWNER,
            value as PortableExportInput,
          );
        const previewImport = (value: unknown) =>
          f.authority.previewPortableImport(OWNER, value as PortableFileInput);
        const commit = (value: unknown) =>
          f.authority.commitPortableExport(OWNER, value as PortableCommitInput);

        const inherited = Object.create(correct) as unknown;
        const inheritedError = await rejected(() => commit(inherited));
        assert.ok(inheritedError instanceof PortableTransactionError);

        const unknownError = await rejected(() =>
          commit({ ...correct, unexpected: true }),
        );
        assert.ok(unknownError instanceof PortableTransactionError);

        let getterCalls = 0;
        const accessor = {};
        for (const [key, value] of Object.entries(correct)) {
          Object.defineProperty(accessor, key, {
            enumerable: true,
            configurable: true,
            ...(key === "directory"
              ? {
                  get: () => {
                    getterCalls++;
                    throw new Error("SECRET_PORTABLE_MARKER");
                  },
                }
              : { value }),
          });
        }
        const accessorError = await rejected(() => commit(accessor));
        assert.ok(accessorError instanceof PortableTransactionError);
        assert.eq(getterCalls, 0);
        assertSanitized(accessorError, f.base);

        const previewAccessor = {};
        Object.defineProperties(previewAccessor, {
          directory: {
            enumerable: true,
            get: () => {
              getterCalls++;
              throw new Error("SECRET_PORTABLE_MARKER");
            },
          },
          filename: { enumerable: true, value: "preview-accessor.mem" },
        });
        const previewExportAccessorError = await rejected(() =>
          previewExport(previewAccessor),
        );
        const previewImportAccessorError = await rejected(() =>
          previewImport(previewAccessor),
        );
        assert.ok(
          previewExportAccessorError instanceof PortableTransactionError,
        );
        assert.ok(
          previewImportAccessorError instanceof PortableTransactionError,
        );
        assert.eq(getterCalls, 0);
        assertSanitized(previewExportAccessorError, f.base);
        assertSanitized(previewImportAccessorError, f.base);

        const nonEnumerable = { directory: f.transfer };
        Object.defineProperty(nonEnumerable, "filename", {
          value: "hidden.mem",
          enumerable: false,
        });
        assert.ok(
          (await rejected(() => previewExport(nonEnumerable))) instanceof
            PortableTransactionError,
        );

        const symbolic = {
          directory: f.transfer,
          filename: "symbol.mem",
          [Symbol("secret")]: "SECRET_PORTABLE_MARKER",
        };
        assert.ok(
          (await rejected(() => previewImport(symbolic))) instanceof
            PortableTransactionError,
        );
        assert.ok(
          (await rejected(() =>
            previewExport(Object.create(symbolic)),
          )) instanceof PortableTransactionError,
        );
        assert.ok(
          (await rejected(() => previewImport(null))) instanceof
            PortableTransactionError,
        );
        assert.ok(!fs.existsSync(path.join(f.transfer, "boundary.mem")));
        assert.ok(!fs.existsSync(path.join(f.transfer, "hidden.mem")));
      } finally {
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });

    it("binds approval to the exact external directory inode and real path", async () => {
      const f = fixture("memori-portable-transaction-location-binding-");
      try {
        await f.authority.createDurableRecord(record());
        const plan = await f.authority.previewPortableExport(OWNER, {
          directory: f.transfer,
          filename: "bound.mem",
        });
        const approvedDirectory = `${f.transfer}-approved`;
        fs.renameSync(f.transfer, approvedDirectory);
        fs.mkdirSync(f.transfer);
        const error = await rejected(() =>
          f.authority.commitPortableExport(OWNER, {
            directory: f.transfer,
            filename: "bound.mem",
            ...approval(plan),
          }),
        );
        assert.ok(error instanceof PortableTransactionError);
        assertSanitized(error, f.base);
        assert.ok(!fs.existsSync(path.join(f.transfer, "bound.mem")));
        assert.ok(!fs.existsSync(path.join(approvedDirectory, "bound.mem")));
      } finally {
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });

    it("returns deterministic independent plans and evicts the seventeenth issued plan", async () => {
      const f = fixture("memori-portable-transaction-cache-");
      try {
        await f.authority.createDurableRecord(record());
        const first = await f.authority.previewPortableExport(OWNER, {
          directory: f.transfer,
          filename: "same.mem",
        });
        const second = await f.authority.previewPortableExport(OWNER, {
          directory: f.transfer,
          filename: "same.mem",
        });
        assert.eq(first, second);
        assert.ok(first !== second);
        assert.ok(first.review.bundle !== second.review.bundle);
        assert.ok(
          !Reflect.set(
            first.review.bundle.records[0] as unknown as Record<
              string,
              unknown
            >,
            "title",
            "mutated",
          ),
        );

        const issued: PortablePlan[] = [];
        for (let index = 0; index < 17; index++) {
          issued.push(
            await f.authority.previewPortableExport(OWNER, {
              directory: f.transfer,
              filename: `cache-${String(index)}.mem`,
            }),
          );
        }
        await assert.rejects(async () => {
          await f.authority.commitPortableExport(OWNER, {
            directory: f.transfer,
            filename: "cache-0.mem",
            ...approval(issued[0]!),
          });
        });
      } finally {
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });

    it("keeps only bounded metadata and export ext in the issued-plan cache", async () => {
      const f = fixture("memori-portable-transaction-cache-bytes-");
      try {
        const persisted = record({
          canonicalText: "SECRET_PORTABLE_MARKER cache record content",
        });
        await f.authority.createDurableRecord(persisted);
        const issued: PortablePlan[] = [];
        for (let index = 0; index < 9; index++) {
          issued.push(
            await f.authority.previewPortableExport(OWNER, {
              directory: f.transfer,
              filename: `byte-cache-${String(index)}.mem`,
              ext: {
                label: String(index),
                padding: "x".repeat(240_000),
              },
            }),
          );
        }
        const cache = (
          f.authority as unknown as {
            preparedPortablePlans: Map<string, Record<string, unknown>>;
            preparedPortablePlanBytes: number;
          }
        ).preparedPortablePlans;
        assert.ok(cache.size < issued.length);
        assert.ok(
          (f.authority as unknown as { preparedPortablePlanBytes: number })
            .preparedPortablePlanBytes <= MAX_PORTABLE_PLAN_CACHE_BYTES,
        );
        for (const cached of cache.values()) {
          assert.eq(Object.keys(cached).sort(), [
            "authority",
            "exportExt",
            "logicalBytes",
          ]);
          const serialized = JSON.stringify(cached);
          assert.ok(!serialized.includes("SECRET_PORTABLE_MARKER"));
          assert.ok(!serialized.includes(f.transfer));
          assert.ok(!serialized.includes('"review"'));
          assert.ok(!serialized.includes('"bundle"'));
        }
        await assert.rejects(async () => {
          await f.authority.commitPortableExport(OWNER, {
            directory: f.transfer,
            filename: "byte-cache-0.mem",
            ...approval(issued[0]!),
          });
        });
        await f.authority.commitPortableExport(OWNER, {
          directory: f.transfer,
          filename: "byte-cache-8.mem",
          ...approval(issued[8]!),
        });
      } finally {
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });

    it("previews deterministic create, update, retain, no-op, and tombstone actions without mutation", async () => {
      const f = fixture("memori-portable-transaction-import-");
      try {
        const updateBase = record({
          version: 2,
          canonicalText: "local version two",
          sensitivity: "private",
        });
        const lowerBase = record({
          version: 3,
          canonicalText: "local version three",
        });
        const noOp = record({ canonicalText: "exact no-op" });
        const deleted = record({ canonicalText: "local will be tombstoned" });
        await f.authority.createDurableRecord(updateBase);
        await f.authority.createDurableRecord(lowerBase);
        await f.authority.createDurableRecord(noOp);
        await f.authority.createDurableRecord(deleted);
        const incomingUpdate = revised(updateBase, 4, "incoming version four", {
          sensitivity: "private",
        });
        const incomingLower = revised(lowerBase, 2, "incoming lower version");
        const addition = record({ canonicalText: "incoming addition" });
        const incomingDelete = tombstone(deleted.id, {
          id: "tomb_incoming_delete",
        });
        const incoming = sourceBundle(
          [incomingUpdate, incomingLower, noOp, addition],
          [incomingDelete],
        );
        const incomingBefore = structuredClone(incoming);
        writeSource(f.transfer, "incoming.mem", incoming);
        const before = tree(f.vault);

        const plan = await f.authority.previewPortableImport(OWNER, {
          directory: f.transfer,
          filename: "incoming.mem",
        });
        assert.ok(plan.committable);
        assert.eq(
          plan.actions.map((entry) => [entry.kind, entry.id]),
          [
            ["add", addition.id],
            ["delete", deleted.id],
            ["tombstone_add", incomingDelete.id],
            ["update", updateBase.id],
          ],
        );
        assert.eq(plan.review.bundle, incomingBefore);
        assert.eq(tree(f.vault), before);
        assert.ok(!fs.existsSync(path.join(f.vault, ".transactions")));
      } finally {
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });

    it("reports equal-version, sensitivity, non-active, and tombstone-ID conflicts without mutation", async () => {
      const f = fixture("memori-portable-transaction-conflicts-");
      try {
        const equal = record({ canonicalText: "local equal version" });
        const sensitive = record({
          canonicalText: "local private",
          sensitivity: "private",
        });
        const inactive = record({
          canonicalText: "local inactive",
          status: "superseded",
        });
        await f.authority.createDurableRecord(equal);
        await f.authority.createDurableRecord(sensitive);
        await f.authority.createDurableRecord(inactive);
        const localHandoff = tombstone("handoff_local", {
          id: "tomb_cross_kind",
          kind: "handoff",
        });
        await tombstoneLog(f.vault).append(localHandoff);
        const equalConflict = revised(
          equal,
          equal.version,
          "different equal version",
        );
        const sensitivityConflict = revised(
          sensitive,
          sensitive.version + 1,
          "downgraded sensitivity",
          { sensitivity: "normal" },
        );
        const inactiveConflict = revised(
          inactive,
          inactive.version + 1,
          "incoming active over local inactive",
          { status: "active" },
        );
        const incomingTombstone = tombstone("memory_other", {
          id: localHandoff.id,
        });
        writeSource(
          f.transfer,
          "conflicts.mem",
          sourceBundle(
            [equalConflict, sensitivityConflict, inactiveConflict],
            [incomingTombstone],
          ),
        );
        const before = tree(f.vault);
        const plan = await f.authority.previewPortableImport(OWNER, {
          directory: f.transfer,
          filename: "conflicts.mem",
        });
        assert.ok(!plan.committable);
        assert.eq(
          plan.conflicts,
          [
            `equal_version:${equal.id}`,
            `non_active:${inactive.id}`,
            `sensitivity:${sensitive.id}`,
            `tombstone_id:${localHandoff.id}`,
          ].sort(),
        );
        assert.eq(tree(f.vault), before);
      } finally {
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });

    it("rejects cross-vault and caps large import action plans at 512", async () => {
      const f = fixture("memori-portable-transaction-bounds-");
      try {
        writeSource(
          f.transfer,
          "foreign.mem",
          sourceBundle([], [], "vault_foreign"),
        );
        const foreign = await rejected(() =>
          f.authority.previewPortableImport(OWNER, {
            directory: f.transfer,
            filename: "foreign.mem",
          }),
        );
        assertSanitized(foreign, f.base);

        const many = Array.from({ length: 513 }, (_, index) =>
          record({ canonicalText: `bounded action ${String(index)}` }),
        );
        writeSource(f.transfer, "many.mem", sourceBundle(many));
        const plan = await f.authority.previewPortableImport(OWNER, {
          directory: f.transfer,
          filename: "many.mem",
        });
        assert.ok(!plan.committable);
        assert.eq(plan.actions.length, 512);
        assert.eq(plan.counts.actions, 513);
        assert.ok(plan.conflicts.includes("action_limit"));
      } finally {
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });

    it("fails closed when either required canonical directory is missing", async () => {
      for (const missing of ["memories", "audit"] as const) {
        const f = fixture(`memori-portable-transaction-missing-${missing}-`);
        try {
          const deleted = record({
            canonicalText: "SECRET_PORTABLE_MARKER tombstoned record",
          });
          await f.authority.createDurableRecord(deleted);
          await tombstoneLog(f.vault).append(
            tombstone(deleted.id, { id: `tomb_missing_${missing}` }),
          );
          const removed = path.join(f.base, `removed-${missing}`);
          fs.renameSync(vaultPaths(f.vault)[missing], removed);
          const beforeVault = tree(f.vault);
          const beforeRemoved = digestTree(removed);
          const error = await rejected(() =>
            f.authority.previewPortableExport(OWNER, {
              directory: f.transfer,
              filename: `missing-${missing}.mem`,
            }),
          );
          assert.ok(error instanceof PortableTransactionError);
          assertSanitized(error, f.base);
          assert.eq(tree(f.vault), beforeVault);
          assert.eq(digestTree(removed), beforeRemoved);
          assert.ok(
            !fs.existsSync(path.join(f.transfer, `missing-${missing}.mem`)),
          );
          assert.eq(fs.readdirSync(vaultPaths(f.vault).quarantine), []);
        } finally {
          fs.rmSync(f.base, { recursive: true, force: true });
        }
      }
    });

    it("rejects an audit-directory swap after observing the optional tombstone leaf missing", async () => {
      const f = fixture("memori-portable-transaction-missing-leaf-swap-");
      const mutableFs = createRequire(import.meta.url)("node:fs") as {
        lstatSync: typeof fs.lstatSync;
      };
      const originalLstat = mutableFs.lstatSync;
      try {
        const deleted = record({
          canonicalText: "SECRET_PORTABLE_MARKER must remain suppressed",
        });
        await f.authority.createDurableRecord(deleted);
        const audit = vaultPaths(f.vault).audit;
        const displaced = path.join(f.base, "displaced-audit");
        const replacement = path.join(f.base, "replacement-audit");
        fs.mkdirSync(replacement, { mode: 0o700 });
        fs.writeFileSync(
          path.join(replacement, "tombstones.jsonl"),
          `${JSON.stringify(tombstone(deleted.id, { id: "tomb_replacement_delete" }))}\n`,
          { mode: 0o600 },
        );
        const originalDigest = digestTree(audit);
        const replacementDigest = digestTree(replacement);
        const tombstoneFile = path.join(audit, "tombstones.jsonl");
        let swapped = false;
        mutableFs.lstatSync = ((...args: Parameters<typeof fs.lstatSync>) => {
          try {
            return originalLstat(...args);
          } catch (error) {
            if (
              !swapped &&
              args[0] === tombstoneFile &&
              error !== null &&
              typeof error === "object" &&
              "code" in error &&
              error.code === "ENOENT"
            ) {
              fs.renameSync(audit, displaced);
              fs.renameSync(replacement, audit);
              swapped = true;
            }
            throw error;
          }
        }) as typeof fs.lstatSync;
        syncBuiltinESMExports();

        const error = await rejected(() =>
          f.authority.previewPortableExport(OWNER, {
            directory: f.transfer,
            filename: "must-not-leak.mem",
          }),
        );
        assert.ok(swapped);
        assert.ok(error instanceof PortableTransactionError);
        assertSanitized(error, f.base);
        assert.eq(digestTree(displaced), originalDigest);
        assert.eq(digestTree(audit), replacementDigest);
        assert.ok(!fs.existsSync(path.join(f.transfer, "must-not-leak.mem")));
        assert.eq(fs.readdirSync(vaultPaths(f.vault).quarantine), []);
      } finally {
        mutableFs.lstatSync = originalLstat;
        syncBuiltinESMExports();
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });

    it("hashes raw tombstone order and detects hidden tombstone-ID authority conflicts", async () => {
      const f = fixture("memori-portable-transaction-tombstone-order-");
      try {
        const first = tombstone("same_target", { id: "tomb_order_first" });
        const repeated = tombstone("same_target", {
          id: "tomb_order_repeated",
        });
        const writeRows = (root: string, rows: Tombstone[]): void => {
          fs.writeFileSync(
            path.join(vaultPaths(root).audit, "tombstones.jsonl"),
            `${rows.map((entry) => JSON.stringify(entry)).join("\n")}\n`,
            { mode: 0o600 },
          );
        };
        writeRows(f.vault, [first, repeated]);

        const firstExport = await f.authority.previewPortableExport(OWNER, {
          directory: f.transfer,
          filename: "ordered-first.mem",
        });
        writeRows(f.vault, [repeated, first]);
        const reversedExport = await f.authority.previewPortableExport(OWNER, {
          directory: f.transfer,
          filename: "ordered-reversed.mem",
        });
        assert.ok(firstExport.sourceHash !== reversedExport.sourceHash);
        assert.eq(firstExport.review.bundle.tombstones, [first]);
        assert.eq(reversedExport.review.bundle.tombstones, [repeated]);

        writeSource(
          f.transfer,
          "hidden-id.mem",
          sourceBundle([], [tombstone("different_target", { id: first.id })]),
        );
        const importPlan = await f.authority.previewPortableImport(OWNER, {
          directory: f.transfer,
          filename: "hidden-id.mem",
        });
        assert.ok(!importPlan.committable);
        assert.ok(importPlan.conflicts.includes(`tombstone_id:${first.id}`));
      } finally {
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });

    it("fails malformed, symlink, and nonregular canonical inputs without quarantine or byte mutation", async () => {
      for (const scenario of ["malformed", "symlink", "directory"] as const) {
        const f = fixture(`memori-portable-transaction-${scenario}-`);
        try {
          const memories = vaultPaths(f.vault).memories;
          if (scenario === "malformed") {
            fs.writeFileSync(
              path.join(memories, "mem_malformed.md"),
              "SECRET_PORTABLE_MARKER",
            );
          } else if (scenario === "symlink") {
            const target = path.join(f.base, "external-sentinel");
            fs.writeFileSync(target, "SECRET_PORTABLE_MARKER");
            fs.symlinkSync(target, path.join(memories, "mem_symlink.md"));
          } else {
            fs.mkdirSync(path.join(memories, "mem_directory.md"));
          }
          const before = tree(f.vault);
          const error = await rejected(() =>
            f.authority.previewPortableExport(OWNER, {
              directory: f.transfer,
              filename: `${scenario}.mem`,
            }),
          );
          assertSanitized(error, f.base);
          assert.eq(tree(f.vault), before);
          assert.eq(fs.readdirSync(vaultPaths(f.vault).quarantine), []);
        } finally {
          fs.rmSync(f.base, { recursive: true, force: true });
        }
      }
    });

    it("detects an in-place canonical file change during descriptor reading", async () => {
      const f = fixture("memori-portable-transaction-race-");
      const mutableFs = createRequire(import.meta.url)("node:fs") as {
        readSync: typeof fs.readSync;
      };
      const originalRead = mutableFs.readSync;
      try {
        const persisted = record({ canonicalText: "stable race content" });
        await f.authority.createDurableRecord(persisted);
        const target = path.join(
          vaultPaths(f.vault).memories,
          `${persisted.id}.md`,
        );
        const bytes = fs.readFileSync(target);
        const before = tree(f.vault);
        let calls = 0;
        mutableFs.readSync = ((...args: Parameters<typeof fs.readSync>) => {
          calls++;
          if (calls === 2) fs.writeFileSync(target, bytes);
          return originalRead(...args);
        }) as typeof fs.readSync;
        syncBuiltinESMExports();
        const error = await rejected(() =>
          f.authority.previewPortableExport(OWNER, {
            directory: f.transfer,
            filename: "race.mem",
          }),
        );
        assert.ok(error instanceof PortableTransactionError);
        assertSanitized(error, f.base);
        assert.eq(tree(f.vault), before);
        assert.eq(fs.readdirSync(vaultPaths(f.vault).quarantine), []);
      } finally {
        mutableFs.readSync = originalRead;
        syncBuiltinESMExports();
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });

    it("rejects malformed portable sources without changing the destination vault", async () => {
      const f = fixture("memori-portable-transaction-source-");
      try {
        await f.authority.createDurableRecord(
          record({ canonicalText: "SECRET_PORTABLE_MARKER" }),
        );
        fs.writeFileSync(
          path.join(f.transfer, "malformed.mem"),
          "not a mem file",
        );
        const before = tree(f.vault);
        const error = await rejected(() =>
          f.authority.previewPortableImport(OWNER, {
            directory: f.transfer,
            filename: "malformed.mem",
          }),
        );
        assertSanitized(error, f.base);
        assert.eq(tree(f.vault), before);
      } finally {
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });
  },
  ["unit", "integration", "security"],
);

describe(
  "portable vault C1 aggregate read budget",
  () => {
    it("rejects a valid raw prefix above 64 MiB before a later malformed record", async () => {
      const f = fixture("memori-portable-transaction-aggregate-");
      try {
        const memories = vaultPaths(f.vault).memories;
        const related = Array.from(
          { length: 3_800 },
          (_, index) =>
            `ref_${String(index).padStart(4, "0")}_${"r".repeat(104)}`,
        );
        let rawBytes = 0;
        for (let index = 0; rawBytes <= SAFETY.maxAggregateBytes; index++) {
          const base = record({
            canonicalText: "x".repeat(32_000),
            relations: {
              supersedes: [],
              supersededBy: [],
              contradicts: [],
              duplicates: [],
              derivedFrom: [],
              related,
            },
          });
          const large: MemoryRecordV1 = {
            ...base,
            id: `mem_large_${String(index).padStart(4, "0")}`,
          };
          large.contentHash = contentHashOf(large);
          validateMemoryRecord(large);
          verifyMemoryRecordHash(large);
          const rendered = renderPersistedRecord(large);
          const renderedBytes = Buffer.byteLength(rendered, "utf8");
          assert.ok(renderedBytes <= MAX_MEMORY_RECORD_BYTES);
          fs.writeFileSync(path.join(memories, `${large.id}.md`), rendered);
          rawBytes += renderedBytes;
        }
        fs.writeFileSync(
          path.join(memories, "zzzz_late_malformed.md"),
          "SECRET_PORTABLE_MARKER",
        );
        assert.ok(rawBytes > SAFETY.maxAggregateBytes);
        const before = digestTree(f.vault);
        const error = await rejected(() =>
          f.authority.previewPortableExport(OWNER, {
            directory: f.transfer,
            filename: "oversized.mem",
          }),
        );
        assert.ok(error instanceof PortableTransactionError);
        assert.eq((error as PortableTransactionError).code, "vault_too_large");
        assertSanitized(error, f.base);
        assert.eq(digestTree(f.vault), before);
        assert.ok(!fs.existsSync(path.join(f.transfer, "oversized.mem")));
        assert.eq(fs.readdirSync(vaultPaths(f.vault).quarantine), []);
      } finally {
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });

    it("marks an import noncommittable when its exact prior stage would exceed the stage cap", async () => {
      const f = fixture("memori-portable-transaction-stage-limit-");
      try {
        const memories = vaultPaths(f.vault).memories;
        const related = Array.from(
          { length: 3_800 },
          (_, index) =>
            `stage_ref_${String(index).padStart(4, "0")}_${"s".repeat(98)}`,
        );
        const incoming: MemoryRecordV1[] = [];
        let rawBytes = 0;
        for (let index = 0; rawBytes < 36 * 1024 * 1024; index++) {
          const local = record({
            id: `mem_stage_${String(index).padStart(4, "0")}`,
            canonicalText: "x".repeat(32_000),
            relations: {
              supersedes: [],
              supersededBy: [],
              contradicts: [],
              duplicates: [],
              derivedFrom: [],
              related,
            },
          });
          local.contentHash = contentHashOf(local);
          const rendered = renderPersistedRecord(local);
          validateMemoryRecord(local);
          verifyMemoryRecordHash(local);
          assert.ok(
            Buffer.byteLength(rendered, "utf8") <= MAX_MEMORY_RECORD_BYTES,
          );
          fs.writeFileSync(path.join(memories, `${local.id}.md`), rendered);
          rawBytes += Buffer.byteLength(rendered, "utf8");
          incoming.push(revised(local, 2, `y${local.canonicalText.slice(1)}`));
        }
        writeSource(f.transfer, "stage-limit.mem", sourceBundle(incoming));
        const before = digestTree(f.vault);
        const plan = await f.authority.previewPortableImport(OWNER, {
          directory: f.transfer,
          filename: "stage-limit.mem",
        });
        assert.ok(!plan.committable);
        assert.ok(plan.conflicts.includes("stage_limit"));
        assert.ok(plan.counts.actions <= 512);
        assert.eq(digestTree(f.vault), before);
        assert.ok(!fs.existsSync(path.join(f.vault, ".transactions")));
      } finally {
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });

    it("detects Unicode-expanded projection bytes before staging or intent", async () => {
      const f = fixture("memori-portable-transaction-projection-limit-");
      try {
        const memories = vaultPaths(f.vault).memories;
        for (let index = 0; index < 1_850; index++) {
          const local = record({
            id: `mem_projection_${String(index).padStart(4, "0")}`,
            canonicalText: "İ".repeat(16_000),
          });
          local.contentHash = contentHashOf(local);
          validateMemoryRecord(local);
          const rendered = renderPersistedRecord(local);
          assert.ok(
            Buffer.byteLength(rendered, "utf8") <= MAX_MEMORY_RECORD_BYTES,
          );
          fs.writeFileSync(path.join(memories, `${local.id}.md`), rendered);
        }
        writeSource(f.transfer, "projection-limit.mem", sourceBundle());
        const plan = await f.authority.previewPortableImport(OWNER, {
          directory: f.transfer,
          filename: "projection-limit.mem",
        });
        assert.ok(!plan.committable);
        assert.ok(plan.conflicts.includes("projection_limit"));
        assert.eq(plan.counts.actions, 0);
        assert.ok(!fs.existsSync(path.join(f.vault, ".transactions")));
      } finally {
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });

    it("fails before mutation on a preexisting over-cap projection", async () => {
      const f = fixture("memori-portable-transaction-projection-existing-");
      try {
        writeSource(f.transfer, "projection-existing.mem", sourceBundle());
        const projection = path.join(
          vaultPaths(f.vault).index,
          "projection.json",
        );
        const bytes = Buffer.alloc(SAFETY.maxAggregateBytes + 1, 0x70);
        fs.writeFileSync(projection, bytes);
        const beforeHash = createHash("sha256").update(bytes).digest("hex");
        const manifestBefore = fs.readFileSync(
          path.join(f.vault, "manifest.json"),
        );
        const error = await rejected(() =>
          f.authority.previewPortableImport(OWNER, {
            directory: f.transfer,
            filename: "projection-existing.mem",
          }),
        );
        assertSanitized(error, f.base);
        assert.eq(fs.statSync(projection).size, bytes.length);
        assert.eq(
          createHash("sha256")
            .update(fs.readFileSync(projection))
            .digest("hex"),
          beforeHash,
        );
        assert.eq(
          fs.readFileSync(path.join(f.vault, "manifest.json")),
          manifestBefore,
        );
        assert.ok(!fs.existsSync(path.join(f.vault, ".transactions")));
      } finally {
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });

    it("rejects a merged canonical output above the strict loader aggregate cap", async () => {
      const f = fixture("memori-portable-transaction-output-limit-");
      try {
        const memories = vaultPaths(f.vault).memories;
        const related = Array.from(
          { length: 3_800 },
          (_, index) =>
            `output_ref_${String(index).padStart(4, "0")}_${"o".repeat(98)}`,
        );
        const incoming: MemoryRecordV1[] = [];
        for (let index = 0; index < 200; index++) {
          const value = record({
            id: `mem_output_${String(index).padStart(4, "0")}`,
            canonicalText: "bounded output record",
            relations: {
              supersedes: [],
              supersededBy: [],
              contradicts: [],
              duplicates: [],
              derivedFrom: [],
              related,
            },
          });
          value.contentHash = contentHashOf(value);
          validateMemoryRecord(value);
          if (index < 100) {
            const rendered = renderPersistedRecord(value);
            assert.ok(
              Buffer.byteLength(rendered, "utf8") <= MAX_MEMORY_RECORD_BYTES,
            );
            fs.writeFileSync(path.join(memories, `${value.id}.md`), rendered);
          } else incoming.push(value);
        }
        writeSource(f.transfer, "output-limit.mem", sourceBundle(incoming));
        const before = digestTree(f.vault);
        const plan = await f.authority.previewPortableImport(OWNER, {
          directory: f.transfer,
          filename: "output-limit.mem",
        });
        assert.ok(!plan.committable);
        assert.ok(plan.conflicts.includes("output_limit"));
        assert.eq(plan.counts.actions, 100);
        assert.eq(digestTree(f.vault), before);
        assert.ok(!fs.existsSync(path.join(f.vault, ".transactions")));
      } finally {
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });

    it("rejects a final record inventory above the strict loader count cap", async () => {
      const f = fixture("memori-portable-transaction-record-count-");
      try {
        const memories = vaultPaths(f.vault).memories;
        for (let index = 0; index < 10_000; index++) {
          const local = record({
            id: `mem_count_${String(index).padStart(5, "0")}`,
            canonicalText: "count boundary",
          });
          local.contentHash = contentHashOf(local);
          fs.writeFileSync(
            path.join(memories, `${local.id}.md`),
            renderPersistedRecord(local),
          );
        }
        const addition = record({ id: "mem_count_overflow" });
        addition.contentHash = contentHashOf(addition);
        writeSource(f.transfer, "record-count.mem", sourceBundle([addition]));
        const manifestBefore = fs.readFileSync(
          path.join(f.vault, "manifest.json"),
        );
        const plan = await f.authority.previewPortableImport(OWNER, {
          directory: f.transfer,
          filename: "record-count.mem",
        });
        assert.ok(!plan.committable);
        assert.ok(plan.conflicts.includes("output_limit"));
        assert.eq(plan.counts.actions, 1);
        assert.eq(fs.readdirSync(memories).length, 10_000);
        assert.ok(!fs.existsSync(path.join(memories, `${addition.id}.md`)));
        assert.eq(
          fs.readFileSync(path.join(f.vault, "manifest.json")),
          manifestBefore,
        );
        assert.ok(!fs.existsSync(path.join(f.vault, ".transactions")));
      } finally {
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });
  },
  ["security"],
);

describe(
  "portable vault C1 durable same-vault import",
  () => {
    it("commits exact add, update, and tombstone actions and reopens reads", async () => {
      const f = fixture("memori-portable-transaction-commit-");
      try {
        const updateBase = record({
          id: "mem_import_update",
          canonicalText: "local prior value",
          version: 2,
        });
        updateBase.contentHash = contentHashOf(updateBase);
        const deleted = record({
          id: "mem_import_delete",
          canonicalText: "local deleted value",
        });
        deleted.contentHash = contentHashOf(deleted);
        await f.authority.createDurableRecord(updateBase);
        await f.authority.createDurableRecord(deleted);
        const update = revised(updateBase, 3, "portable updated value");
        const addition = record({
          id: "mem_import_add",
          canonicalText: "portable added value",
        });
        addition.contentHash = contentHashOf(addition);
        const deletion = tombstone(deleted.id, {
          id: "tomb_import_delete",
        });
        writeSource(
          f.transfer,
          "commit.mem",
          sourceBundle([update, addition], [deletion]),
        );
        const plan = await f.authority.previewPortableImport(OWNER, {
          directory: f.transfer,
          filename: "commit.mem",
        });
        const beforeRevision = f.authority.manifest.indexRevision;
        const result = await f.authority.commitPortableImport(OWNER, {
          directory: f.transfer,
          filename: "commit.mem",
          ...approval(plan),
        });
        assert.eq(result.actionsApplied, 4);
        assert.eq(result.recordsAdded, 1);
        assert.eq(result.recordsUpdated, 1);
        assert.eq(result.recordsDeleted, 1);
        assert.eq(result.tombstonesAdded, 1);
        assert.eq(result.indexRevision, beforeRevision + 1);
        assert.ok(!result.cleanupPending);
        assert.ok(
          !fs.existsSync(
            path.join(vaultPaths(f.vault).memories, `${deleted.id}.md`),
          ),
        );
        const updateRaw = fs.readFileSync(
          path.join(vaultPaths(f.vault).memories, `${update.id}.md`),
          "utf8",
        );
        assert.ok(updateRaw.includes("portable updated value"));
        assert.ok(
          fs.existsSync(
            path.join(
              vaultPaths(f.vault).historyMemories,
              `${updateBase.id}.v${String(updateBase.version)}.json`,
            ),
          ),
        );
        assert.eq(f.authority.status().vault.indexRevision, beforeRevision + 1);
        const recovery = await f.authority.recoverPortableTransactions(OWNER);
        assert.ok(recovery.committed);
        assert.ok(!recovery.cleanupPending);
      } finally {
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });

    it("rejects non-owner import commit without creating transaction state", async () => {
      const f = fixture("memori-portable-transaction-owner-");
      try {
        const incoming = record({ id: "mem_owner_denied" });
        incoming.contentHash = contentHashOf(incoming);
        writeSource(f.transfer, "owner.mem", sourceBundle([incoming]));
        const plan = await f.authority.previewPortableImport(OWNER, {
          directory: f.transfer,
          filename: "owner.mem",
        });
        const assistant = {
          role: "assistant" as const,
          assistantId: "assistant_portable",
          policy: makePolicy({ assistantId: "assistant_portable" }),
        };
        const before = tree(f.vault);
        const error = await rejected(() =>
          f.authority.commitPortableImport(assistant, {
            directory: f.transfer,
            filename: "owner.mem",
            ...approval(plan),
          }),
        );
        assert.ok(error instanceof AuthorityError);
        assert.eq(tree(f.vault), before);
      } finally {
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });

    it("reopens committed reads but blocks the next import until cleanup recovery", async () => {
      const f = fixture("memori-portable-transaction-cleanup-pending-");
      const mutableFs = createRequire(import.meta.url)("node:fs") as {
        rmdirSync: typeof fs.rmdirSync;
      };
      const originalRmdir = mutableFs.rmdirSync;
      try {
        const first = record({ id: "mem_cleanup_first" });
        first.contentHash = contentHashOf(first);
        writeSource(f.transfer, "cleanup-first.mem", sourceBundle([first]));
        const firstPlan = await f.authority.previewPortableImport(OWNER, {
          directory: f.transfer,
          filename: "cleanup-first.mem",
        });
        let injected = false;
        mutableFs.rmdirSync = ((target: fs.PathLike) => {
          if (
            !injected &&
            /[/\\]\.transactions[/\\]ptx_[0-9a-f]{32}$/.test(String(target))
          ) {
            injected = true;
            throw new Error("SECRET_PORTABLE_MARKER");
          }
          return originalRmdir(target);
        }) as typeof fs.rmdirSync;
        syncBuiltinESMExports();
        const firstResult = await f.authority.commitPortableImport(OWNER, {
          directory: f.transfer,
          filename: "cleanup-first.mem",
          ...approval(firstPlan),
        });
        assert.ok(injected);
        assert.ok(firstResult.cleanupPending);
        assert.eq(
          f.authority.portableImportStatus(OWNER, firstPlan.planHash).status,
          "cleanup_pending",
        );
        if (process.platform !== "win32") {
          const stage = fs
            .readdirSync(path.join(f.vault, ".transactions"))
            .find((name) => /^ptx_[0-9a-f]{32}$/.test(name));
          assert.ok(stage !== undefined);
          const stagePath = path.join(f.vault, ".transactions", stage!);
          fs.chmodSync(stagePath, 0o755);
          const insecureStatus = rejectedSync(() =>
            f.authority.portableImportStatus(OWNER, firstPlan.planHash),
          );
          assert.ok(insecureStatus instanceof PortableTransactionError);
          assert.eq(
            (insecureStatus as PortableTransactionError).code,
            "recovery_pending",
          );
          fs.chmodSync(stagePath, 0o700);
        }
        assert.ok(f.authority.status().counts.records >= 1);
        await f.authority.search(OWNER, { purpose: "review", query: "" });

        const second = record({ id: "mem_cleanup_second" });
        second.contentHash = contentHashOf(second);
        writeSource(f.transfer, "cleanup-second.mem", sourceBundle([second]));
        const secondPlan = await f.authority.previewPortableImport(OWNER, {
          directory: f.transfer,
          filename: "cleanup-second.mem",
        });
        const blocked = await rejected(() =>
          f.authority.commitPortableImport(OWNER, {
            directory: f.transfer,
            filename: "cleanup-second.mem",
            ...approval(secondPlan),
          }),
        );
        assert.ok(blocked instanceof AuthorityError);
        assert.eq((blocked as AuthorityError).code, "recovery_pending");

        mutableFs.rmdirSync = originalRmdir;
        syncBuiltinESMExports();
        const recovered = await f.authority.recoverPortableTransactions(OWNER);
        assert.ok(!recovered.cleanupPending);
        const secondResult = await f.authority.commitPortableImport(OWNER, {
          directory: f.transfer,
          filename: "cleanup-second.mem",
          ...approval(secondPlan),
        });
        assert.eq(secondResult.recordsAdded, 1);
      } finally {
        mutableFs.rmdirSync = originalRmdir;
        syncBuiltinESMExports();
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });

    it("recovers an admitted add from internal stages after the external source disappears", async () => {
      const f = fixture("memori-portable-transaction-restart-");
      const mutableFs = createRequire(import.meta.url)("node:fs") as {
        linkSync: typeof fs.linkSync;
      };
      const originalLink = mutableFs.linkSync;
      try {
        const addition = record({
          id: "mem_restart_add",
          canonicalText: "restart stage authority",
        });
        addition.contentHash = contentHashOf(addition);
        writeSource(f.transfer, "restart.mem", sourceBundle([addition]));
        const plan = await f.authority.previewPortableImport(OWNER, {
          directory: f.transfer,
          filename: "restart.mem",
        });
        const beforeRevision = f.authority.manifest.indexRevision;
        let injected = false;
        mutableFs.linkSync = ((
          existingPath: fs.PathLike,
          newPath: fs.PathLike,
        ) => {
          if (
            !injected &&
            String(newPath).endsWith(`${path.sep}${addition.id}.md`)
          ) {
            injected = true;
            throw new Error("SECRET_PORTABLE_MARKER");
          }
          return originalLink(existingPath, newPath);
        }) as typeof fs.linkSync;
        syncBuiltinESMExports();
        const error = await rejected(() =>
          f.authority.commitPortableImport(OWNER, {
            directory: f.transfer,
            filename: "restart.mem",
            ...approval(plan),
          }),
        );
        assert.ok(injected);
        assert.ok(error instanceof AuthorityError);
        assert.eq((error as AuthorityError).code, "recovery_pending");
        assertSanitized(error, f.base);
        assert.eq(
          f.authority.portableImportStatus(OWNER, plan.planHash).status,
          "pending",
        );
        assert.throws(() => {
          f.authority.status();
        });

        mutableFs.linkSync = originalLink;
        syncBuiltinESMExports();
        if (process.platform !== "win32") {
          const transactions = path.join(f.vault, ".transactions");
          const transactionId = fs
            .readdirSync(transactions)
            .find((name) => /^ptx_[0-9a-f]{32}$/.test(name));
          assert.ok(transactionId !== undefined);
          for (const privateFile of [
            path.join(transactions, transactionId!, "incoming.mem"),
            path.join(transactions, transactionId!, "prior.json"),
            path.join(transactions, "journal.jsonl"),
          ]) {
            fs.chmodSync(privateFile, 0o640);
            const modeBefore = digestTree(f.vault);
            const insecure = new Authority({ root: f.vault, now: isoNow });
            const insecureError = rejectedSync(() => insecure.open());
            assertSanitized(insecureError, f.base);
            assert.eq(digestTree(f.vault), modeBefore);
            assert.eq(fs.statSync(privateFile).mode & 0o777, 0o640);
            fs.chmodSync(privateFile, 0o600);
          }
        }
        fs.unlinkSync(path.join(f.transfer, "restart.mem"));
        const restarted = new Authority({
          root: f.vault,
          createIfMissing: false,
          now: isoNow,
        });
        restarted.open();
        assert.eq(restarted.status().vault.indexRevision, beforeRevision + 1);
        assert.eq(
          restarted.portableImportStatus(OWNER, plan.planHash).status,
          "committed",
        );
        const raw = fs.readFileSync(
          path.join(vaultPaths(f.vault).memories, `${addition.id}.md`),
          "utf8",
        );
        assert.ok(raw.includes("restart stage authority"));
        const second = new Authority({
          root: f.vault,
          createIfMissing: false,
          now: isoNow,
        });
        second.open();
        assert.eq(second.status().vault.indexRevision, beforeRevision + 1);
        const transactionEntries = fs
          .readdirSync(path.join(f.vault, ".transactions"))
          .sort();
        assert.eq(transactionEntries, ["journal.jsonl"]);
      } finally {
        mutableFs.linkSync = originalLink;
        syncBuiltinESMExports();
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });

    it("retains bounded committed import outcomes across later compaction and restart", async () => {
      const f = fixture("memori-portable-transaction-outcome-retention-");
      try {
        const first = record({ id: "mem_outcome_first" });
        first.contentHash = contentHashOf(first);
        writeSource(f.transfer, "outcome-first.mem", sourceBundle([first]));
        const firstPlan = await f.authority.previewPortableImport(OWNER, {
          directory: f.transfer,
          filename: "outcome-first.mem",
        });
        await f.authority.commitPortableImport(OWNER, {
          directory: f.transfer,
          filename: "outcome-first.mem",
          ...approval(firstPlan),
        });

        const second = record({ id: "mem_outcome_second" });
        second.contentHash = contentHashOf(second);
        writeSource(f.transfer, "outcome-second.mem", sourceBundle([second]));
        const secondPlan = await f.authority.previewPortableImport(OWNER, {
          directory: f.transfer,
          filename: "outcome-second.mem",
        });
        await f.authority.commitPortableImport(OWNER, {
          directory: f.transfer,
          filename: "outcome-second.mem",
          ...approval(secondPlan),
        });

        const restarted = new Authority({
          root: f.vault,
          createIfMissing: false,
          now: isoNow,
        });
        restarted.open();
        restarted.recoverPortableTransactionsForStartup();
        assert.eq(
          restarted.portableImportStatus(OWNER, firstPlan.planHash).status,
          "committed",
        );
        assert.eq(
          restarted.portableImportStatus(OWNER, secondPlan.planHash).status,
          "committed",
        );
      } finally {
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });

    it("never deletes unrecorded publication-temp sentinels during recovery", async () => {
      const f = fixture("memori-portable-transaction-unowned-temp-");
      const mutableFs = createRequire(import.meta.url)("node:fs") as {
        linkSync: typeof fs.linkSync;
      };
      const originalLink = mutableFs.linkSync;
      try {
        const addition = record({ id: "mem_unowned_temp_add" });
        addition.contentHash = contentHashOf(addition);
        writeSource(f.transfer, "unowned-temp.mem", sourceBundle([addition]));
        const plan = await f.authority.previewPortableImport(OWNER, {
          directory: f.transfer,
          filename: "unowned-temp.mem",
        });
        let injected = false;
        mutableFs.linkSync = ((
          existingPath: fs.PathLike,
          newPath: fs.PathLike,
        ) => {
          if (!injected && String(newPath).endsWith(`${addition.id}.md`)) {
            injected = true;
            throw new Error("SECRET_PORTABLE_MARKER");
          }
          return originalLink(existingPath, newPath);
        }) as typeof fs.linkSync;
        syncBuiltinESMExports();
        await rejected(() =>
          f.authority.commitPortableImport(OWNER, {
            directory: f.transfer,
            filename: "unowned-temp.mem",
            ...approval(plan),
          }),
        );
        mutableFs.linkSync = originalLink;
        syncBuiltinESMExports();

        const directories = [
          f.vault,
          vaultPaths(f.vault).memories,
          vaultPaths(f.vault).historyMemories,
          vaultPaths(f.vault).index,
          path.join(f.vault, ".transactions"),
        ];
        for (const [index, directory] of directories.entries()) {
          const sentinel = path.join(
            directory,
            `.portable-${index.toString(16).padStart(32, "0")}.tmp`,
          );
          fs.writeFileSync(sentinel, `unowned-${index}`, { mode: 0o600 });
          const before = digestTree(f.vault);
          const restarted = new Authority({ root: f.vault, now: isoNow });
          const error = rejectedSync(() => restarted.open());
          assert.ok(error instanceof AuthorityError);
          assert.eq((error as AuthorityError).code, "recovery_pending");
          assertSanitized(error, f.base);
          assert.eq(digestTree(f.vault), before);
          assert.eq(fs.readFileSync(sentinel, "utf8"), `unowned-${index}`);
          fs.unlinkSync(sentinel);
        }
        const recovered = new Authority({ root: f.vault, now: isoNow });
        recovered.open();
        assert.ok(
          fs.existsSync(
            path.join(vaultPaths(f.vault).memories, `${addition.id}.md`),
          ),
        );
      } finally {
        mutableFs.linkSync = originalLink;
        syncBuiltinESMExports();
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });

    it("does not recreate a missing manifest ahead of pending recovery", async () => {
      const f = fixture("memori-portable-transaction-missing-manifest-");
      const mutableFs = createRequire(import.meta.url)("node:fs") as {
        linkSync: typeof fs.linkSync;
      };
      const originalLink = mutableFs.linkSync;
      try {
        const addition = record({ id: "mem_missing_manifest_add" });
        addition.contentHash = contentHashOf(addition);
        writeSource(
          f.transfer,
          "missing-manifest.mem",
          sourceBundle([addition]),
        );
        const plan = await f.authority.previewPortableImport(OWNER, {
          directory: f.transfer,
          filename: "missing-manifest.mem",
        });
        let injected = false;
        mutableFs.linkSync = ((
          existingPath: fs.PathLike,
          newPath: fs.PathLike,
        ) => {
          if (!injected && String(newPath).endsWith(`${addition.id}.md`)) {
            injected = true;
            throw new Error("SECRET_PORTABLE_MARKER");
          }
          return originalLink(existingPath, newPath);
        }) as typeof fs.linkSync;
        syncBuiltinESMExports();
        await rejected(() =>
          f.authority.commitPortableImport(OWNER, {
            directory: f.transfer,
            filename: "missing-manifest.mem",
            ...approval(plan),
          }),
        );
        mutableFs.linkSync = originalLink;
        syncBuiltinESMExports();
        fs.unlinkSync(path.join(f.vault, "manifest.json"));
        const before = digestTree(f.vault);
        const restarted = new Authority({
          root: f.vault,
          vaultId: VAULT_ID,
          createIfMissing: true,
          now: isoNow,
        });
        const error = rejectedSync(() => restarted.open());
        assert.ok(error instanceof AuthorityError);
        assert.eq((error as AuthorityError).code, "recovery_pending");
        assertSanitized(error, f.base);
        assert.eq(digestTree(f.vault), before);
        assert.ok(!fs.existsSync(path.join(f.vault, "manifest.json")));
      } finally {
        mutableFs.linkSync = originalLink;
        syncBuiltinESMExports();
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });

    it("checks an over-cap recovery projection before any additional roll-forward mutation", async () => {
      const f = fixture("memori-portable-transaction-recovery-projection-");
      const mutableFs = createRequire(import.meta.url)("node:fs") as {
        linkSync: typeof fs.linkSync;
      };
      const originalLink = mutableFs.linkSync;
      try {
        const deleted = record({ id: "mem_projection_pending_delete" });
        deleted.contentHash = contentHashOf(deleted);
        await f.authority.createDurableRecord(deleted);
        const addition = record({ id: "mem_projection_pending_add" });
        addition.contentHash = contentHashOf(addition);
        const deletion = tombstone(deleted.id, {
          id: "tomb_projection_pending",
        });
        writeSource(
          f.transfer,
          "recovery-projection.mem",
          sourceBundle([addition], [deletion]),
        );
        const plan = await f.authority.previewPortableImport(OWNER, {
          directory: f.transfer,
          filename: "recovery-projection.mem",
        });
        let injected = false;
        mutableFs.linkSync = ((
          existingPath: fs.PathLike,
          newPath: fs.PathLike,
        ) => {
          if (!injected && String(newPath).endsWith(`${addition.id}.md`)) {
            injected = true;
            throw new Error("SECRET_PORTABLE_MARKER");
          }
          return originalLink(existingPath, newPath);
        }) as typeof fs.linkSync;
        syncBuiltinESMExports();
        await rejected(() =>
          f.authority.commitPortableImport(OWNER, {
            directory: f.transfer,
            filename: "recovery-projection.mem",
            ...approval(plan),
          }),
        );
        mutableFs.linkSync = originalLink;
        syncBuiltinESMExports();
        const projection = path.join(
          vaultPaths(f.vault).index,
          "projection.json",
        );
        fs.writeFileSync(
          projection,
          Buffer.alloc(SAFETY.maxAggregateBytes + 1, 0x71),
        );
        const before = digestTree(f.vault);
        const restarted = new Authority({ root: f.vault, now: isoNow });
        const error = rejectedSync(() => restarted.open());
        assert.ok(error instanceof AuthorityError);
        assert.eq((error as AuthorityError).code, "recovery_pending");
        assertSanitized(error, f.base);
        assert.eq(digestTree(f.vault), before);
        assert.ok(
          fs.existsSync(
            path.join(vaultPaths(f.vault).memories, `${deleted.id}.md`),
          ),
        );
        assert.ok(
          !fs.existsSync(
            path.join(vaultPaths(f.vault).memories, `${addition.id}.md`),
          ),
        );
        assert.eq(
          (await tombstoneLog(f.vault).readAll()).filter(
            (row) => row.id === deletion.id,
          ).length,
          1,
        );
      } finally {
        mutableFs.linkSync = originalLink;
        syncBuiltinESMExports();
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });

    it("requires a strict manifest for every transaction-directory state", async () => {
      for (const state of [
        "completed",
        "checkpoint",
        "empty",
        "cleanup",
        "invalid",
      ] as const) {
        const f = fixture(`memori-portable-transaction-manifest-${state}-`);
        try {
          const transactions = path.join(f.vault, ".transactions");
          if (state === "completed" || state === "checkpoint") {
            const addition = record({ id: `mem_manifest_${state}` });
            addition.contentHash = contentHashOf(addition);
            writeSource(f.transfer, `${state}.mem`, sourceBundle([addition]));
            const plan = await f.authority.previewPortableImport(OWNER, {
              directory: f.transfer,
              filename: `${state}.mem`,
            });
            await f.authority.commitPortableImport(OWNER, {
              directory: f.transfer,
              filename: `${state}.mem`,
              ...approval(plan),
            });
            if (state === "checkpoint")
              await f.authority.recoverPortableTransactions(OWNER);
          } else {
            fs.mkdirSync(transactions, { mode: 0o700 });
            if (state === "cleanup")
              fs.mkdirSync(path.join(transactions, `ptx_${"d".repeat(32)}`), {
                mode: 0o700,
              });
          }
          const manifestPath = path.join(f.vault, "manifest.json");
          if (state === "invalid")
            fs.writeFileSync(manifestPath, '{"schemaVersion":1}\n');
          else fs.unlinkSync(manifestPath);
          const before = digestTree(f.vault);
          const reopened = new Authority({
            root: f.vault,
            vaultId: VAULT_ID,
            createIfMissing: true,
            now: isoNow,
          });
          const error = rejectedSync(() => reopened.open());
          assert.ok(error instanceof AuthorityError);
          assert.eq((error as AuthorityError).code, "recovery_pending");
          assertSanitized(error, f.base);
          assert.eq(digestTree(f.vault), before);
          if (state === "invalid")
            assert.eq(
              fs.readFileSync(manifestPath, "utf8"),
              '{"schemaVersion":1}\n',
            );
          else assert.ok(!fs.existsSync(manifestPath));
        } finally {
          fs.rmSync(f.base, { recursive: true, force: true });
        }
      }
    });

    it("resumes from the exact durable tombstone prefix without duplicates", async () => {
      const f = fixture("memori-portable-transaction-tombstone-restart-");
      const mutableFs = createRequire(import.meta.url)("node:fs") as {
        openSync: typeof fs.openSync;
        closeSync: typeof fs.closeSync;
      };
      const originalOpen = mutableFs.openSync;
      const originalClose = mutableFs.closeSync;
      try {
        const first = record({ id: "mem_tomb_restart_first" });
        const second = record({ id: "mem_tomb_restart_second" });
        first.contentHash = contentHashOf(first);
        second.contentHash = contentHashOf(second);
        await f.authority.createDurableRecord(first);
        await f.authority.createDurableRecord(second);
        const firstDelete = tombstone(first.id, {
          id: "tomb_restart_first",
        });
        const secondDelete = tombstone(second.id, {
          id: "tomb_restart_second",
        });
        writeSource(
          f.transfer,
          "tomb-restart.mem",
          sourceBundle([], [firstDelete, secondDelete]),
        );
        const plan = await f.authority.previewPortableImport(OWNER, {
          directory: f.transfer,
          filename: "tomb-restart.mem",
        });
        let appendDescriptor = -1;
        let injected = false;
        mutableFs.openSync = ((...args: Parameters<typeof fs.openSync>) => {
          const descriptor = originalOpen(...args);
          const flags = args[1];
          if (
            String(args[0]).endsWith(`${path.sep}tombstones.jsonl`) &&
            typeof flags === "number" &&
            (flags & fs.constants.O_RDWR) === fs.constants.O_RDWR
          )
            appendDescriptor = descriptor;
          return descriptor;
        }) as typeof fs.openSync;
        mutableFs.closeSync = ((descriptor: number) => {
          if (!injected && descriptor === appendDescriptor) {
            injected = true;
            throw new Error("SECRET_PORTABLE_MARKER");
          }
          return originalClose(descriptor);
        }) as typeof fs.closeSync;
        syncBuiltinESMExports();
        const error = await rejected(() =>
          f.authority.commitPortableImport(OWNER, {
            directory: f.transfer,
            filename: "tomb-restart.mem",
            ...approval(plan),
          }),
        );
        assert.ok(injected);
        assert.ok(error instanceof AuthorityError);
        mutableFs.openSync = originalOpen;
        mutableFs.closeSync = originalClose;
        syncBuiltinESMExports();
        fs.unlinkSync(path.join(f.transfer, "tomb-restart.mem"));
        const restarted = new Authority({ root: f.vault, now: isoNow });
        restarted.open();
        const rows = await tombstoneLog(f.vault).readAll();
        assert.eq(rows.filter((row) => row.id === firstDelete.id).length, 1);
        assert.eq(rows.filter((row) => row.id === secondDelete.id).length, 1);
        assert.ok(
          !fs.existsSync(
            path.join(vaultPaths(f.vault).memories, `${first.id}.md`),
          ),
        );
        assert.ok(
          !fs.existsSync(
            path.join(vaultPaths(f.vault).memories, `${second.id}.md`),
          ),
        );
      } finally {
        mutableFs.openSync = originalOpen;
        mutableFs.closeSync = originalClose;
        syncBuiltinESMExports();
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });

    it("rolls forward every durable publication phase exactly once", async () => {
      for (const phase of [
        "history_before_canonical",
        "canonical_before_projection",
        "projection_before_manifest",
        "manifest_before_commit",
      ] as const) {
        const f = fixture(`memori-portable-transaction-phase-${phase}-`);
        const mutableFs = createRequire(import.meta.url)("node:fs") as {
          renameSync: typeof fs.renameSync;
          linkSync: typeof fs.linkSync;
          openSync: typeof fs.openSync;
        };
        const originalRename = mutableFs.renameSync;
        const originalLink = mutableFs.linkSync;
        const originalOpen = mutableFs.openSync;
        try {
          const seed = record({
            id: `mem_phase_seed_${phase}`,
            canonicalText: "phase seed",
          });
          seed.contentHash = contentHashOf(seed);
          await f.authority.createDurableRecord(seed);
          const incoming =
            phase === "history_before_canonical"
              ? revised(seed, 2, "phase updated")
              : record({
                  id: `mem_phase_add_${phase}`,
                  canonicalText: "phase addition",
                });
          incoming.contentHash = contentHashOf(incoming);
          writeSource(f.transfer, `${phase}.mem`, sourceBundle([incoming]));
          const plan = await f.authority.previewPortableImport(OWNER, {
            directory: f.transfer,
            filename: `${phase}.mem`,
          });
          const preRevision = f.authority.manifest.indexRevision;
          let injected = false;
          let journalWritableOpen = 0;
          mutableFs.renameSync = ((
            oldPath: fs.PathLike,
            newPath: fs.PathLike,
          ) => {
            const target = String(newPath);
            const shouldFail =
              (phase === "history_before_canonical" &&
                target.endsWith(`${path.sep}${seed.id}.md`)) ||
              (phase === "canonical_before_projection" &&
                target.endsWith(`${path.sep}projection.json`)) ||
              (phase === "projection_before_manifest" &&
                target.endsWith(`${path.sep}manifest.json`));
            if (!injected && shouldFail) {
              injected = true;
              throw new Error("SECRET_PORTABLE_MARKER");
            }
            return originalRename(oldPath, newPath);
          }) as typeof fs.renameSync;
          mutableFs.linkSync = ((
            oldPath: fs.PathLike,
            newPath: fs.PathLike,
          ) => {
            if (
              !injected &&
              phase === "canonical_before_projection" &&
              String(newPath).endsWith(`${path.sep}projection.json`)
            ) {
              injected = true;
              throw new Error("SECRET_PORTABLE_MARKER");
            }
            return originalLink(oldPath, newPath);
          }) as typeof fs.linkSync;
          mutableFs.openSync = ((...args: Parameters<typeof fs.openSync>) => {
            const flags = args[1];
            if (
              phase === "manifest_before_commit" &&
              String(args[0]).endsWith(`${path.sep}journal.jsonl`) &&
              typeof flags === "number" &&
              (flags & fs.constants.O_RDWR) === fs.constants.O_RDWR
            ) {
              journalWritableOpen++;
              if (journalWritableOpen === 2) {
                injected = true;
                throw new Error("SECRET_PORTABLE_MARKER");
              }
            }
            return originalOpen(...args);
          }) as typeof fs.openSync;
          syncBuiltinESMExports();
          let failure: Error | undefined;
          try {
            await f.authority.commitPortableImport(OWNER, {
              directory: f.transfer,
              filename: `${phase}.mem`,
              ...approval(plan),
            });
          } catch (error) {
            if (error instanceof Error) failure = error;
          }
          if (failure === undefined)
            throw new Error(`expected rejection in phase ${phase}`);
          assert.ok(injected);
          assert.ok(failure instanceof AuthorityError);
          assert.eq((failure as AuthorityError).code, "recovery_pending");
          mutableFs.renameSync = originalRename;
          mutableFs.linkSync = originalLink;
          mutableFs.openSync = originalOpen;
          syncBuiltinESMExports();
          fs.unlinkSync(path.join(f.transfer, `${phase}.mem`));

          const recovered = new Authority({ root: f.vault, now: isoNow });
          recovered.open();
          assert.eq(recovered.manifest.indexRevision, preRevision + 1);
          const canonicalPath = path.join(
            vaultPaths(f.vault).memories,
            `${incoming.id}.md`,
          );
          const canonical = fs.readFileSync(canonicalPath);
          assert.ok(
            canonical.toString("utf8").includes(incoming.canonicalText),
          );
          const projection = fs.readFileSync(
            path.join(vaultPaths(f.vault).index, "projection.json"),
          );
          const manifest = fs.readFileSync(path.join(f.vault, "manifest.json"));
          const history = fs
            .readdirSync(vaultPaths(f.vault).historyMemories)
            .sort()
            .map(
              (name) =>
                [
                  name,
                  fs.readFileSync(
                    path.join(vaultPaths(f.vault).historyMemories, name),
                  ),
                ] as const,
            );
          assert.eq(
            history.length,
            phase === "history_before_canonical" ? 1 : 0,
          );
          const tombstones = fs.existsSync(
            path.join(vaultPaths(f.vault).audit, "tombstones.jsonl"),
          )
            ? fs.readFileSync(
                path.join(vaultPaths(f.vault).audit, "tombstones.jsonl"),
              )
            : Buffer.alloc(0);
          const journal = path.join(f.vault, ".transactions", "journal.jsonl");
          const rowsAfterRecovery = fs
            .readFileSync(journal, "utf8")
            .trimEnd()
            .split("\n")
            .map((line) => JSON.parse(line) as { type: string });
          assert.eq(
            rowsAfterRecovery.filter((row) => row.type === "commit").length,
            1,
          );

          const second = new Authority({ root: f.vault, now: isoNow });
          second.open();
          assert.eq(second.manifest.indexRevision, preRevision + 1);
          assert.eq(fs.readFileSync(canonicalPath), canonical);
          assert.eq(
            fs.readFileSync(
              path.join(vaultPaths(f.vault).index, "projection.json"),
            ),
            projection,
          );
          assert.eq(
            fs.readFileSync(path.join(f.vault, "manifest.json")),
            manifest,
          );
          assert.eq(
            fs
              .readdirSync(vaultPaths(f.vault).historyMemories)
              .sort()
              .map((name) => [
                name,
                fs.readFileSync(
                  path.join(vaultPaths(f.vault).historyMemories, name),
                ),
              ]),
            history,
          );
          const finalTombstones = fs.existsSync(
            path.join(vaultPaths(f.vault).audit, "tombstones.jsonl"),
          )
            ? fs.readFileSync(
                path.join(vaultPaths(f.vault).audit, "tombstones.jsonl"),
              )
            : Buffer.alloc(0);
          assert.eq(finalTombstones, tombstones);
          const finalRows = fs
            .readFileSync(journal, "utf8")
            .trimEnd()
            .split("\n")
            .map((line) => JSON.parse(line) as { type: string });
          assert.eq(finalRows.length, 1);
          assert.eq(finalRows[0]!.type, "checkpoint");
          assert.eq(
            fs.readdirSync(path.join(f.vault, ".transactions")).sort(),
            ["journal.jsonl"],
          );
        } finally {
          mutableFs.renameSync = originalRename;
          mutableFs.linkSync = originalLink;
          mutableFs.openSync = originalOpen;
          syncBuiltinESMExports();
          fs.rmSync(f.base, { recursive: true, force: true });
        }
      }
    });

    it("closes admission synchronously and drains an active read before intent", async () => {
      const f = fixture("memori-portable-transaction-read-drain-");
      try {
        const addition = record({ id: "mem_read_drain_add" });
        addition.contentHash = contentHashOf(addition);
        writeSource(f.transfer, "drain.mem", sourceBundle([addition]));
        const plan = await f.authority.previewPortableImport(OWNER, {
          directory: f.transfer,
          filename: "drain.mem",
        });
        const target = f.authority as unknown as {
          snapshot: () => Promise<unknown>;
        };
        const originalSnapshot = target.snapshot.bind(f.authority);
        let release!: () => void;
        const held = new Promise<void>((resolve) => {
          release = resolve;
        });
        let first = true;
        target.snapshot = async () => {
          if (first) {
            first = false;
            await held;
          }
          return originalSnapshot();
        };
        const read = f.authority.search(OWNER, {
          purpose: "review",
          query: "drain",
        });
        await Promise.resolve();
        const commit = f.authority.commitPortableImport(OWNER, {
          directory: f.transfer,
          filename: "drain.mem",
          ...approval(plan),
        });
        assert.throws(() => {
          f.authority.status();
        });
        await assert.rejects(async () => {
          await f.authority.createDurableRecord(
            record({ id: "mem_rejected_during_admission" }),
          );
        });
        release();
        await read;
        const result = await commit;
        assert.eq(result.recordsAdded, 1);
      } finally {
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });

    it("lets an already-admitted queued mutation finish before import freshness is checked", async () => {
      const f = fixture("memori-portable-transaction-queued-mutation-");
      try {
        const addition = record({ id: "mem_import_after_queue" });
        addition.contentHash = contentHashOf(addition);
        writeSource(f.transfer, "queued.mem", sourceBundle([addition]));
        const plan = await f.authority.previewPortableImport(OWNER, {
          directory: f.transfer,
          filename: "queued.mem",
        });
        const target = f.authority as unknown as {
          performCreateDurableRecord: (
            value: MemoryRecordV1,
          ) => Promise<{ id: string; version: number; contentHash: string }>;
        };
        const original = target.performCreateDurableRecord.bind(f.authority);
        let release!: () => void;
        const held = new Promise<void>((resolve) => {
          release = resolve;
        });
        let first = true;
        target.performCreateDurableRecord = async (value) => {
          if (first) {
            first = false;
            await held;
          }
          return original(value);
        };
        const firstRecord = record({ id: "mem_queued_first" });
        const secondRecord = record({ id: "mem_queued_second" });
        const firstMutation = f.authority.createDurableRecord(firstRecord);
        await Promise.resolve();
        const secondMutation = f.authority.createDurableRecord(secondRecord);
        const commit = f.authority.commitPortableImport(OWNER, {
          directory: f.transfer,
          filename: "queued.mem",
          ...approval(plan),
        });
        release();
        await firstMutation;
        await secondMutation;
        const error = await rejected(() => commit);
        assert.ok(error instanceof PortableTransactionError);
        assert.eq((error as PortableTransactionError).code, "stale_plan");
        assert.ok(
          fs.existsSync(
            path.join(vaultPaths(f.vault).memories, `${firstRecord.id}.md`),
          ),
        );
        assert.ok(
          fs.existsSync(
            path.join(vaultPaths(f.vault).memories, `${secondRecord.id}.md`),
          ),
        );
        assert.ok(
          !fs.existsSync(
            path.join(vaultPaths(f.vault).memories, `${addition.id}.md`),
          ),
        );
      } finally {
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });

    it("leaves canonical vault state and transaction storage unchanged on stale pre-intent admission", async () => {
      const f = fixture("memori-portable-transaction-pre-intent-");
      try {
        const first = record({ canonicalText: "first reviewed source" });
        const second = record({ canonicalText: "replacement source" });
        writeSource(f.transfer, "stale-import.mem", sourceBundle([first]));
        const plan = await f.authority.previewPortableImport(OWNER, {
          directory: f.transfer,
          filename: "stale-import.mem",
        });
        const before = tree(f.vault);
        fs.unlinkSync(path.join(f.transfer, "stale-import.mem"));
        writeSource(f.transfer, "stale-import.mem", sourceBundle([second]));
        const error = await rejected(() =>
          f.authority.commitPortableImport(OWNER, {
            directory: f.transfer,
            filename: "stale-import.mem",
            ...approval(plan),
          }),
        );
        assert.ok(error instanceof PortableTransactionError);
        assertSanitized(error, f.base);
        assert.eq(tree(f.vault), before);
        assert.ok(!fs.existsSync(path.join(f.vault, ".transactions")));
      } finally {
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });

    it("preserves ambiguous unjournaled stage residue and reports cleanup pending", async () => {
      for (const linked of [false, true]) {
        const f = fixture(
          `memori-portable-transaction-orphan-stage-${linked ? "linked" : "plain"}-`,
        );
        try {
          const transactions = path.join(f.vault, ".transactions");
          const transactionId = `ptx_${linked ? "1" : "0".repeat(1)}${"0".repeat(31)}`;
          const stage = path.join(transactions, transactionId);
          fs.mkdirSync(stage, { recursive: true, mode: 0o700 });
          const temp = path.join(stage, `.memori-123-${"a".repeat(24)}.tmp`);
          fs.writeFileSync(temp, "owned stage residue", { mode: 0o600 });
          if (linked) fs.linkSync(temp, path.join(stage, "incoming.mem"));
          const result = await f.authority.recoverPortableTransactions(OWNER);
          assert.ok(result.cleanupPending);
          assert.eq(fs.readFileSync(temp, "utf8"), "owned stage residue");
          assert.ok(fs.existsSync(stage));
        } finally {
          fs.rmSync(f.base, { recursive: true, force: true });
        }
      }
    });

    it("rejects omitted, substituted, and extra recovery actions not bound to the owner plan", async () => {
      for (const variant of [
        "omitted",
        "substituted",
        "extra",
        "post_manifest",
      ] as const) {
        const f = fixture(`memori-portable-transaction-forged-${variant}-`);
        const mutableFs = createRequire(import.meta.url)("node:fs") as {
          linkSync: typeof fs.linkSync;
        };
        const originalLink = mutableFs.linkSync;
        try {
          const first = record({
            id: `mem_forged_${variant}_first`,
            canonicalText: "first owner-reviewed addition",
          });
          const second = record({
            id: `mem_forged_${variant}_second`,
            canonicalText: "second owner-reviewed addition",
          });
          const zombie = record({
            id: "zz_forged_extra",
            canonicalText: "tombstoned addition must stay suppressed",
          });
          first.contentHash = contentHashOf(first);
          second.contentHash = contentHashOf(second);
          zombie.contentHash = contentHashOf(zombie);
          if (variant === "extra")
            await tombstoneLog(f.vault).append(
              tombstone(zombie.id, { id: "tomb_forged_extra" }),
            );
          writeSource(
            f.transfer,
            `${variant}.mem`,
            sourceBundle(
              variant === "extra" ? [first, second, zombie] : [first, second],
            ),
          );
          const plan = await f.authority.previewPortableImport(OWNER, {
            directory: f.transfer,
            filename: `${variant}.mem`,
          });
          const preRevision = f.authority.manifest.indexRevision;
          let injected = false;
          mutableFs.linkSync = ((
            existingPath: fs.PathLike,
            newPath: fs.PathLike,
          ) => {
            if (!injected && String(newPath).endsWith(".md")) {
              injected = true;
              throw new Error("SECRET_PORTABLE_MARKER");
            }
            return originalLink(existingPath, newPath);
          }) as typeof fs.linkSync;
          syncBuiltinESMExports();
          await rejected(() =>
            f.authority.commitPortableImport(OWNER, {
              directory: f.transfer,
              filename: `${variant}.mem`,
              ...approval(plan),
            }),
          );
          mutableFs.linkSync = originalLink;
          syncBuiltinESMExports();

          const journal = path.join(f.vault, ".transactions", "journal.jsonl");
          const intent = JSON.parse(fs.readFileSync(journal, "utf8")) as {
            actions: Array<Record<string, unknown>>;
            actionDigest: string;
            outputHash: string;
            projectionPostHash: string;
            counts: { actions: number };
            postManifest: { capabilities: string[] };
          };
          const originalActions = structuredClone(intent.actions);
          if (variant === "omitted") {
            intent.actions = originalActions.slice(1);
          } else if (variant === "substituted") {
            intent.actions = originalActions.map((action, index) =>
              index === 0
                ? { ...action, postHash: second.contentHash }
                : action,
            );
          } else if (variant === "extra") {
            intent.actions = [
              ...originalActions,
              {
                kind: "add",
                id: "zz_forged_extra",
                postHash: zombie.contentHash,
                postVersion: 1,
              },
            ];
          } else {
            intent.postManifest.capabilities = [
              ...intent.postManifest.capabilities,
              "forged-capability",
            ];
          }
          if (variant !== "post_manifest") {
            intent.actions.sort((left, right) =>
              String(left.kind) < String(right.kind)
                ? -1
                : String(left.kind) > String(right.kind)
                  ? 1
                  : String(left.id) < String(right.id)
                    ? -1
                    : 1,
            );
            intent.counts.actions = intent.actions.length;
            intent.actionDigest = createHash("sha256")
              .update(
                canonicalJson({
                  actions: intent.actions,
                  actionCount: intent.actions.length,
                }),
              )
              .digest("hex");
            intent.outputHash = "b".repeat(64);
            intent.projectionPostHash = "c".repeat(64);
          }
          fs.writeFileSync(journal, `${canonicalJson(intent)}\n`);
          const forgedBefore = digestTree(f.vault);
          const restarted = new Authority({ root: f.vault, now: isoNow });
          const error = rejectedSync(() => restarted.open());
          assert.ok(error instanceof AuthorityError);
          assert.eq((error as AuthorityError).code, "recovery_pending");
          assertSanitized(error, f.base);
          assert.eq(digestTree(f.vault), forgedBefore);
          assert.eq(
            JSON.parse(
              fs.readFileSync(path.join(f.vault, "manifest.json"), "utf8"),
            ).indexRevision,
            preRevision,
          );
          assert.ok(
            !fs.existsSync(
              path.join(vaultPaths(f.vault).memories, `${first.id}.md`),
            ),
          );
          assert.ok(
            !fs.existsSync(
              path.join(vaultPaths(f.vault).memories, `${second.id}.md`),
            ),
          );
          assert.ok(
            !fs.existsSync(
              path.join(vaultPaths(f.vault).memories, `${zombie.id}.md`),
            ),
          );
        } finally {
          mutableFs.linkSync = originalLink;
          syncBuiltinESMExports();
          fs.rmSync(f.base, { recursive: true, force: true });
        }
      }
    });

    it("preserves admitted stages and exact bytes for partial intent and partial commit tails", async () => {
      for (const variant of ["intent", "commit"] as const) {
        const f = fixture(`memori-portable-transaction-partial-${variant}-`);
        const mutableFs = createRequire(import.meta.url)("node:fs") as {
          linkSync: typeof fs.linkSync;
        };
        const originalLink = mutableFs.linkSync;
        try {
          const addition = record({ id: `mem_partial_${variant}` });
          addition.contentHash = contentHashOf(addition);
          writeSource(f.transfer, `${variant}.mem`, sourceBundle([addition]));
          const plan = await f.authority.previewPortableImport(OWNER, {
            directory: f.transfer,
            filename: `${variant}.mem`,
          });
          let injected = false;
          mutableFs.linkSync = ((
            existingPath: fs.PathLike,
            newPath: fs.PathLike,
          ) => {
            if (!injected && String(newPath).endsWith(`${addition.id}.md`)) {
              injected = true;
              throw new Error("SECRET_PORTABLE_MARKER");
            }
            return originalLink(existingPath, newPath);
          }) as typeof fs.linkSync;
          syncBuiltinESMExports();
          await rejected(() =>
            f.authority.commitPortableImport(OWNER, {
              directory: f.transfer,
              filename: `${variant}.mem`,
              ...approval(plan),
            }),
          );
          mutableFs.linkSync = originalLink;
          syncBuiltinESMExports();
          const journal = path.join(f.vault, ".transactions", "journal.jsonl");
          const fullIntent = fs.readFileSync(journal);
          assert.eq(fullIntent.at(-1), 0x0a);
          const broken =
            variant === "intent"
              ? fullIntent.subarray(0, fullIntent.length - 7)
              : Buffer.concat([
                  fullIntent,
                  Buffer.from('{"schema":"partial-commit'),
                ]);
          fs.writeFileSync(journal, broken);
          const stageNames = fs
            .readdirSync(path.join(f.vault, ".transactions"))
            .filter((name) => /^ptx_[0-9a-f]{32}$/.test(name));
          assert.eq(stageNames.length, 1);
          const before = digestTree(f.vault);
          const restarted = new Authority({ root: f.vault, now: isoNow });
          const error = rejectedSync(() => restarted.open());
          assert.ok(error instanceof AuthorityError);
          assert.eq((error as AuthorityError).code, "recovery_pending");
          assertSanitized(error, f.base);
          assert.eq(digestTree(f.vault), before);
          assert.eq(fs.readFileSync(journal), broken);
          assert.ok(
            fs.existsSync(
              path.join(
                f.vault,
                ".transactions",
                stageNames[0]!,
                "incoming.mem",
              ),
            ),
          );
          assert.ok(
            !fs.existsSync(
              path.join(vaultPaths(f.vault).memories, `${addition.id}.md`),
            ),
          );
        } finally {
          mutableFs.linkSync = originalLink;
          syncBuiltinESMExports();
          fs.rmSync(f.base, { recursive: true, force: true });
        }
      }
    });

    it("fails closed on malformed and duplicate ordered journal authority", async () => {
      const f = fixture("memori-portable-transaction-journal-invalid-");
      try {
        const addition = record({ canonicalText: "journal authority" });
        writeSource(f.transfer, "journal.mem", sourceBundle([addition]));
        const plan = await f.authority.previewPortableImport(OWNER, {
          directory: f.transfer,
          filename: "journal.mem",
        });
        await f.authority.commitPortableImport(OWNER, {
          directory: f.transfer,
          filename: "journal.mem",
          ...approval(plan),
        });
        const journal = path.join(f.vault, ".transactions", "journal.jsonl");
        const committed = fs.readFileSync(journal);
        fs.appendFileSync(journal, "{}\n");
        const before = digestTree(f.vault);
        const malformed = new Authority({ root: f.vault, now: isoNow });
        assert.throws(() => malformed.open());
        assert.eq(digestTree(f.vault), before);

        fs.writeFileSync(
          journal,
          Buffer.concat([committed, Buffer.from('{"schema":"partial-intent')]),
        );
        const partialIntentBefore = digestTree(f.vault);
        const partialIntent = new Authority({ root: f.vault, now: isoNow });
        const partialIntentError = rejectedSync(() => partialIntent.open());
        assertSanitized(partialIntentError, f.base);
        assert.eq(digestTree(f.vault), partialIntentBefore);

        const intentLine = committed.subarray(0, committed.indexOf(0x0a) + 1);
        fs.writeFileSync(
          journal,
          Buffer.concat([intentLine, Buffer.from('{"schema":"partial-commit')]),
        );
        const partialCommitBefore = digestTree(f.vault);
        const partialCommit = new Authority({ root: f.vault, now: isoNow });
        const partialCommitError = rejectedSync(() => partialCommit.open());
        assertSanitized(partialCommitError, f.base);
        assert.eq(digestTree(f.vault), partialCommitBefore);

        fs.writeFileSync(journal, committed);
        fs.appendFileSync(journal, intentLine);
        const duplicateBefore = digestTree(f.vault);
        const duplicate = new Authority({ root: f.vault, now: isoNow });
        assert.throws(() => duplicate.open());
        assert.eq(digestTree(f.vault), duplicateBefore);
      } finally {
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });

    it("bounds and no-follows every strict transaction journal form", async () => {
      const f = fixture("memori-portable-transaction-journal-bounds-");
      try {
        const addition = record({ id: "mem_journal_bounds" });
        addition.contentHash = contentHashOf(addition);
        writeSource(f.transfer, "bounds.mem", sourceBundle([addition]));
        const plan = await f.authority.previewPortableImport(OWNER, {
          directory: f.transfer,
          filename: "bounds.mem",
        });
        await f.authority.commitPortableImport(OWNER, {
          directory: f.transfer,
          filename: "bounds.mem",
          ...approval(plan),
        });
        const journal = path.join(f.vault, ".transactions", "journal.jsonl");
        const committed = fs.readFileSync(journal);
        const intentLine = committed.subarray(0, committed.indexOf(0x0a) + 1);
        const rejectCurrent = (): void => {
          const before = digestTree(f.vault);
          const reopened = new Authority({ root: f.vault, now: isoNow });
          const error = rejectedSync(() => reopened.open());
          assert.ok(error instanceof AuthorityError);
          assert.eq((error as AuthorityError).code, "recovery_pending");
          assertSanitized(error, f.base);
          assert.eq(digestTree(f.vault), before);
        };
        for (const bytes of [
          Buffer.concat([committed, Buffer.from([0xff, 0x0a])]),
          Buffer.concat([
            Buffer.alloc(256 * 1024 + 1, 0x20),
            Buffer.from("\n"),
          ]),
          Buffer.concat([
            Buffer.alloc(8 * 1024 * 1024 + 1, 0x20),
            Buffer.from("\n"),
          ]),
          Buffer.concat(Array.from({ length: 129 }, () => intentLine)),
        ]) {
          fs.writeFileSync(journal, bytes);
          rejectCurrent();
        }

        const external = path.join(f.base, "journal-external-sentinel");
        fs.writeFileSync(external, "journal external sentinel");
        fs.unlinkSync(journal);
        fs.symlinkSync(external, journal);
        rejectCurrent();
        assert.eq(
          fs.readFileSync(external, "utf8"),
          "journal external sentinel",
        );
        assert.ok(fs.lstatSync(journal).isSymbolicLink());
        fs.unlinkSync(journal);
        fs.mkdirSync(journal);
        rejectCurrent();
        assert.ok(fs.lstatSync(journal).isDirectory());
        fs.rmdirSync(journal);
        fs.writeFileSync(journal, committed, { mode: 0o600 });
      } finally {
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });
  },
  ["integration", "security"],
);
