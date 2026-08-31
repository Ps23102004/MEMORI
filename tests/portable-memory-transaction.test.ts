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
import { tombstoneLog, type Tombstone } from "@memori/audit";
import {
  MAX_MEMORY_RECORD_BYTES,
  contentHashOf,
  validateMemoryRecord,
  verifyMemoryRecordHash,
  type MemoryRecordV1,
} from "@memori/schema";
import { vaultPaths } from "@memori/vault";
import { isoNow, makeMemory, makePolicy } from "./helpers.ts";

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
          `${JSON.stringify(
            tombstone(deleted.id, { id: "tomb_replacement_delete" }),
          )}\n`,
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
  },
  ["security"],
);
