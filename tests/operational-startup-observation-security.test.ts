import { assert, describe, it } from "@memori/testkit";
import {
  eventLog,
  receiptLog,
  type OwnerOperationalTransitionV1,
} from "@memori/audit";
import { Authority } from "@memori/daemon";
import { exportBundle, writeMemFileExclusive } from "@memori/portable-memory";
import { contentHashOf, type MemoryRecordV1 } from "@memori/schema";
import { vaultPaths } from "@memori/vault";
import { createRequire, syncBuiltinESMExports } from "node:module";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { makeMemory } from "./helpers.ts";

const OWNER = { role: "owner" } as const;
const VAULT_ID = "vault_startup_observation_security";

function fixture() {
  const base = fs.mkdtempSync(
    path.join(os.tmpdir(), "memori-startup-observe-"),
  );
  const root = path.join(base, "vault");
  const transfer = path.join(base, "transfer");
  fs.mkdirSync(transfer);
  let tick = 0;
  const authority = new Authority({
    root,
    vaultId: VAULT_ID,
    createIfMissing: true,
    now: () => `2026-09-03T00:00:${String(tick++).padStart(2, "0")}.000Z`,
  });
  authority.open();
  return {
    authority,
    base,
    root,
    transfer,
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  };
}

function transitions(rows: Array<Record<string, unknown>>) {
  return rows.filter(
    (row): row is OwnerOperationalTransitionV1 =>
      row.event === "owner_operational_transition",
  );
}

async function createPendingImport(f: ReturnType<typeof fixture>) {
  const incoming: MemoryRecordV1 = makeMemory({
    vaultId: VAULT_ID,
    id: "mem_startup_observation",
    canonicalText: "canonical recovery payload",
  });
  incoming.contentHash = contentHashOf(incoming);
  writeMemFileExclusive(
    f.transfer,
    "startup.mem",
    exportBundle({
      vaultId: VAULT_ID,
      records: [incoming],
      tombstones: [],
      exportedAt: "2026-09-03T00:00:10.000Z",
      ext: {},
    }),
  );
  const plan = await f.authority.previewPortableImport(OWNER, {
    directory: f.transfer,
    filename: "startup.mem",
  });
  const mutableFs = createRequire(import.meta.url)("node:fs") as {
    linkSync: typeof fs.linkSync;
  };
  const originalLink = mutableFs.linkSync;
  let injected = false;
  mutableFs.linkSync = ((oldPath: fs.PathLike, newPath: fs.PathLike) => {
    if (!injected && String(newPath).endsWith(`${path.sep}${incoming.id}.md`)) {
      injected = true;
      throw new Error("SECRET_PENDING_SETUP");
    }
    return originalLink(oldPath, newPath);
  }) as typeof fs.linkSync;
  syncBuiltinESMExports();
  try {
    await assert.rejects(async () => {
      await f.authority.commitPortableImport(OWNER, {
        directory: f.transfer,
        filename: "startup.mem",
        planHash: plan.planHash,
        sourceHash: plan.sourceHash,
        destinationHash: plan.destinationHash,
        secretReviewApproved: true,
      });
    });
  } finally {
    mutableFs.linkSync = originalLink;
    syncBuiltinESMExports();
  }
  assert.ok(injected);
  assert.eq(
    f.authority.portableImportStatus(OWNER, plan.planHash).status,
    "pending",
  );
  return { incoming, plan };
}

describe("portable startup recovery observation security", () => {
  it("freezes the real startup proof before the public result can be mutated", async () => {
    const f = fixture();
    try {
      const { incoming, plan } = await createPendingImport(f);
      const result = f.authority.recoverPortableTransactionsForStartup();
      assert.eq(Object.keys(result).sort(), [
        "cleanupPending",
        "committed",
        "recovered",
        "transactionId",
      ]);
      assert.eq(result.recovered, true);
      assert.eq(result.committed, true);
      assert.eq(result.cleanupPending, false);
      assert.ok(result.transactionId !== undefined);
      assert.ok(!("transition" in result));
      assert.ok(!("planHash" in result));

      result.cleanupPending = true;
      await f.authority.ownerOperationalActivityList({
        includeOperational: true,
      });
      const rows = transitions(await eventLog(f.root).readAll()).filter(
        (row) => row.operationKind === "portable_import",
      );
      assert.eq(rows.length, 1);
      assert.eq(rows[0], {
        event: "owner_operational_transition",
        transitionId: rows[0]!.transitionId,
        operationKind: "portable_import",
        operationId: rows[0]!.operationId,
        state: "committed",
        at: rows[0]!.at,
        transactionId: result.transactionId,
        planHash: plan.planHash,
      });
      const serialized = JSON.stringify(rows[0]);
      assert.ok(!serialized.includes(f.base));
      assert.ok(!serialized.includes("startup.mem"));
      assert.ok(!serialized.includes("secretReviewApproved"));
      assert.ok(
        fs
          .readFileSync(
            path.join(vaultPaths(f.root).memories, `${incoming.id}.md`),
            "utf8",
          )
          .includes("canonical recovery payload"),
      );

      const eventCount = eventLog(f.root).count();
      const receiptCount = receiptLog(f.root).count();
      f.authority.status();
      f.authority.portableImportStatus(OWNER, plan.planHash);
      await f.authority.previewPortableExport(OWNER, {
        directory: f.transfer,
        filename: "read-only.mem",
      });
      const list = await f.authority.ownerOperationalActivityList({
        includeOperational: true,
      });
      await f.authority.ownerOperationalActivityDetail(
        "operational_event",
        rows[0]!.transitionId,
      );
      assert.ok(list.activities.length > 0);
      assert.eq(eventLog(f.root).count(), eventCount);
      assert.eq(receiptLog(f.root).count(), receiptCount);
    } finally {
      f.cleanup();
    }
  });

  it("does not amplify clean, historical, or cleanup-only recovery", async () => {
    const f = fixture();
    try {
      await createPendingImport(f);
      const first = f.authority.recoverPortableTransactionsForStartup();
      assert.ok(first.recovered);
      await f.authority.ownerOperationalActivityList({
        includeOperational: true,
      });
      const initial = transitions(await eventLog(f.root).readAll());
      assert.eq(initial.length, 1);
      const firstAt = initial[0]!.at;

      const historical = f.authority.recoverPortableTransactionsForStartup();
      assert.eq(historical.recovered, false);
      assert.eq(historical.committed, true);
      const repeated = transitions(await eventLog(f.root).readAll());
      assert.eq(repeated.length, 1);
      assert.eq(repeated[0]!.at, firstAt);

      const clean = fixture();
      try {
        assert.eq(clean.authority.recoverPortableTransactionsForStartup(), {
          recovered: false,
          committed: false,
          cleanupPending: false,
        });
        assert.eq(transitions(await eventLog(clean.root).readAll()), []);
      } finally {
        clean.cleanup();
      }

      const cleanupOnly = fixture();
      try {
        const stage = path.join(
          cleanupOnly.root,
          ".transactions",
          `ptx_${"0".repeat(32)}`,
        );
        fs.mkdirSync(stage, { recursive: true, mode: 0o700 });
        fs.writeFileSync(
          path.join(stage, `.memori-123-${"a".repeat(24)}.tmp`),
          "residue",
          {
            mode: 0o600,
          },
        );
        const cleanup =
          cleanupOnly.authority.recoverPortableTransactionsForStartup();
        assert.eq(cleanup.recovered, false);
        assert.ok(cleanup.cleanupPending);
        assert.eq(transitions(await eventLog(cleanupOnly.root).readAll()), []);
      } finally {
        cleanupOnly.cleanup();
      }
    } finally {
      f.cleanup();
    }
  });

  it("swallows a post-success event append fault without changing recovery", async () => {
    const f = fixture();
    const mutableFs = createRequire(import.meta.url)("node:fs") as {
      openSync: typeof fs.openSync;
      writeSync: typeof fs.writeSync;
    };
    const originalOpen = mutableFs.openSync;
    const originalWrite = mutableFs.writeSync;
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      const { incoming } = await createPendingImport(f);
      const eventsPath = eventLog(f.root).path;
      const eventDescriptors = new Set<number>();
      let injected = false;
      mutableFs.openSync = ((
        target: fs.PathLike,
        flags: fs.OpenMode,
        mode?: fs.Mode,
      ) => {
        const descriptor = originalOpen(target, flags, mode);
        if (String(target) === eventsPath) eventDescriptors.add(descriptor);
        return descriptor;
      }) as typeof fs.openSync;
      mutableFs.writeSync = ((descriptor: number, ...args: unknown[]) => {
        if (!injected && eventDescriptors.has(descriptor)) {
          injected = true;
          throw new Error(`SECRET_EVENT_APPEND ${f.base}`);
        }
        return (originalWrite as (...values: unknown[]) => number)(
          descriptor,
          ...args,
        );
      }) as typeof fs.writeSync;
      syncBuiltinESMExports();

      const result = f.authority.recoverPortableTransactionsForStartup();
      assert.eq(result.recovered, true);
      assert.eq(result.committed, true);
      assert.eq(result.cleanupPending, false);
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.ok(injected);
      assert.eq(unhandled, []);
      assert.ok(!JSON.stringify(result).includes("SECRET_EVENT_APPEND"));
      assert.ok(!JSON.stringify(result).includes(f.base));
      assert.ok(
        fs
          .readFileSync(
            path.join(vaultPaths(f.root).memories, `${incoming.id}.md`),
            "utf8",
          )
          .includes("canonical recovery payload"),
      );
    } finally {
      mutableFs.openSync = originalOpen;
      mutableFs.writeSync = originalWrite;
      syncBuiltinESMExports();
      process.off("unhandledRejection", onUnhandled);
      f.cleanup();
    }
  });

  it("swallows a post-success event read fault without changing recovery", async () => {
    const f = fixture();
    const mutableFs = createRequire(import.meta.url)("node:fs") as {
      openSync: typeof fs.openSync;
    };
    const originalOpen = mutableFs.openSync;
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      const { incoming } = await createPendingImport(f);
      const eventsPath = eventLog(f.root).path;
      fs.appendFileSync(
        eventsPath,
        `${JSON.stringify({ event: "index_rebuild", at: "2026-09-03T00:00:20.000Z", entries: 0 })}\n`,
      );
      let injected = false;
      mutableFs.openSync = ((
        target: fs.PathLike,
        flags: fs.OpenMode,
        mode?: fs.Mode,
      ) => {
        if (!injected && String(target) === eventsPath) {
          injected = true;
          throw new Error(`SECRET_EVENT_READ ${f.base}`);
        }
        return originalOpen(target, flags, mode);
      }) as typeof fs.openSync;
      syncBuiltinESMExports();

      const result = f.authority.recoverPortableTransactionsForStartup();
      assert.eq(Object.keys(result).sort(), [
        "cleanupPending",
        "committed",
        "recovered",
        "transactionId",
      ]);
      assert.eq(result.recovered, true);
      assert.eq(result.committed, true);
      assert.eq(result.cleanupPending, false);
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.ok(injected);
      assert.eq(unhandled, []);
      assert.ok(!JSON.stringify(result).includes("SECRET_EVENT_READ"));
      assert.ok(!JSON.stringify(result).includes(f.base));
      assert.ok(
        fs
          .readFileSync(
            path.join(vaultPaths(f.root).memories, `${incoming.id}.md`),
            "utf8",
          )
          .includes("canonical recovery payload"),
      );
      mutableFs.openSync = originalOpen;
      syncBuiltinESMExports();
      assert.eq(transitions(await eventLog(f.root).readAll()), []);
    } finally {
      mutableFs.openSync = originalOpen;
      syncBuiltinESMExports();
      process.off("unhandledRejection", onUnhandled);
      f.cleanup();
    }
  });
});
