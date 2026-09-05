import { assert, describe, it } from "@memori/testkit";
import { createRequire, syncBuiltinESMExports } from "node:module";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { Authority, AuthorityError } from "@memori/daemon";
import {
  handoffCapsuleContentHash,
  type HandoffCapsuleV1,
} from "@memori/schema";
import { vaultPaths } from "@memori/vault";

const NOW = "2026-09-05T12:00:00.000Z";

function input(id: string, version: number, marker: string) {
  return {
    schemaVersion: 1 as const,
    id,
    version,
    projectId: "project_writer_faults",
    title: `${marker} title`,
    goal: `${marker} goal`,
    currentState: `${marker} state`,
    completed: [],
    decisions: [],
    openTasks: [],
    blockers: [],
    constraints: [],
    failedApproaches: [],
    relevantFiles: [],
    nextRecommendedAction: `${marker} next`,
    memoryIds: [],
    tokenBudget: 32,
    status: "approved" as const,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function fixture() {
  const base = fs.mkdtempSync(
    path.join(os.tmpdir(), "memori-handoff-writer-faults-"),
  );
  const root = path.join(base, "vault");
  const authority = new Authority({ root, createIfMissing: true });
  authority.open();
  return { base, root, authority };
}

function current(root: string, id: string): HandoffCapsuleV1 {
  return JSON.parse(
    fs.readFileSync(path.join(vaultPaths(root).handoffs, `${id}.json`), "utf8"),
  ) as HandoffCapsuleV1;
}

async function errorOf(operation: () => Promise<unknown>): Promise<unknown> {
  try {
    await operation();
  } catch (error) {
    return error;
  }
  throw new Error("expected operation to reject");
}

function names(root: string): string[] {
  const walk = (directory: string): string[] =>
    fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
      const child = path.join(directory, entry.name);
      return entry.isDirectory() ? [entry.name, ...walk(child)] : [entry.name];
    });
  return walk(root).sort();
}

describe("independent handoff writer fault tests", () => {
  it("classifies a directory fsync failure after rename as committed bookkeeping", async () => {
    const f = fixture();
    const mutableFs = createRequire(import.meta.url)("node:fs") as {
      fsyncSync: typeof fs.fsyncSync;
    };
    const original = mutableFs.fsyncSync;
    let calls = 0;
    mutableFs.fsyncSync = ((fd: number) => {
      calls += 1;
      if (calls === 2) throw new Error("injected post-rename fsync failure");
      return original(fd);
    }) as typeof fs.fsyncSync;
    syncBuiltinESMExports();
    try {
      const error = await errorOf(() =>
        f.authority.createHandoff(input("handoff_fsync", 1, "NEW")),
      );
      assert.ok(error instanceof AuthorityError);
      assert.eq((error as AuthorityError).code, "committed_bookkeeping_failed");
      assert.eq(current(f.root, "handoff_fsync").version, 1);
      assert.ok(calls >= 2, "post-rename fsync was not reached");
    } finally {
      mutableFs.fsyncSync = original;
      syncBuiltinESMExports();
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });

  it("cleans a failed archive staged write without publishing a partial archive or temp debris", async () => {
    const f = fixture();
    const mutableFs = createRequire(import.meta.url)("node:fs") as {
      writeFileSync: typeof fs.writeFileSync;
    };
    const first = await f.authority.createHandoff(
      input("handoff_stage", 1, "ONE"),
    );
    const original = mutableFs.writeFileSync;
    let writes = 0;
    mutableFs.writeFileSync = ((
      ...args: Parameters<typeof fs.writeFileSync>
    ) => {
      writes += 1;
      throw new Error("injected archive staged write failure");
    }) as typeof fs.writeFileSync;
    syncBuiltinESMExports();
    try {
      const error = await errorOf(() =>
        f.authority.createHandoff(input("handoff_stage", 2, "TWO")),
      );
      assert.ok(error instanceof AuthorityError);
      assert.eq((error as AuthorityError).code, "conflict");
      assert.eq(current(f.root, first.id), first);
      const paths = vaultPaths(f.root);
      assert.ok(
        !fs.existsSync(
          path.join(paths.historyHandoffs, "handoff_stage.v1.json"),
        ),
        "failed archive write left a final archive",
      );
      assert.ok(
        !names(paths.historyHandoffs).some((name) => name.endsWith(".tmp")),
        "failed archive write left staged temp debris",
      );
      assert.eq(writes, 1);
    } finally {
      mutableFs.writeFileSync = original;
      syncBuiltinESMExports();
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });

  it("rejects a changed MAX_SAFE_INTEGER replacement before any writer filesystem write", async () => {
    const f = fixture();
    const first = await f.authority.createHandoff(
      input("handoff_maxsafe_fault", Number.MAX_SAFE_INTEGER, "MAX"),
    );
    const mutableFs = createRequire(import.meta.url)("node:fs") as {
      writeFileSync: typeof fs.writeFileSync;
    };
    const original = mutableFs.writeFileSync;
    let writes = 0;
    mutableFs.writeFileSync = ((
      ...args: Parameters<typeof fs.writeFileSync>
    ) => {
      writes += 1;
      return original(...args);
    }) as typeof fs.writeFileSync;
    syncBuiltinESMExports();
    try {
      const error = await errorOf(() =>
        f.authority.createHandoff(
          input("handoff_maxsafe_fault", Number.MAX_SAFE_INTEGER, "CHANGED"),
        ),
      );
      assert.ok(error instanceof AuthorityError);
      assert.eq((error as AuthorityError).code, "conflict");
      assert.eq(current(f.root, first.id), first);
      assert.eq(writes, 0, "MAX_SAFE_INTEGER guard reached the writer");
    } finally {
      mutableFs.writeFileSync = original;
      syncBuiltinESMExports();
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });

  it("creates missing history parents, but refuses a symlinked history ancestor", async () => {
    const created = fixture();
    try {
      await created.authority.createHandoff(
        input("handoff_missing_history", 1, "ONE"),
      );
      fs.rmSync(path.join(created.root, "history"), {
        recursive: true,
        force: true,
      });
      const second = await created.authority.createHandoff(
        input("handoff_missing_history", 2, "TWO"),
      );
      const paths = vaultPaths(created.root);
      assert.eq(current(created.root, second.id).version, 2);
      assert.ok(
        fs.existsSync(
          path.join(paths.historyHandoffs, "handoff_missing_history.v1.json"),
        ),
      );
    } finally {
      fs.rmSync(created.base, { recursive: true, force: true });
    }

    const hostile = fixture();
    try {
      const first = await hostile.authority.createHandoff(
        input("handoff_symlink_history", 1, "ONE"),
      );
      const paths = vaultPaths(hostile.root);
      fs.rmSync(path.join(hostile.root, "history"), {
        recursive: true,
        force: true,
      });
      const outside = path.join(hostile.base, "outside-history");
      fs.mkdirSync(outside);
      fs.symlinkSync(outside, path.join(hostile.root, "history"), "dir");
      const error = await errorOf(() =>
        hostile.authority.createHandoff(
          input("handoff_symlink_history", 2, "TWO"),
        ),
      );
      assert.ok(error instanceof AuthorityError);
      assert.eq((error as AuthorityError).code, "conflict");
      assert.eq(current(hostile.root, first.id), first);
      assert.eq(fs.readdirSync(outside), []);
    } finally {
      fs.rmSync(hostile.base, { recursive: true, force: true });
    }
  });

  it("refuses a history-parent swap during current staging before the commit checks", async () => {
    const f = fixture();
    const mutableFs = createRequire(import.meta.url)("node:fs") as {
      fsyncSync: typeof fs.fsyncSync;
    };
    const first = await f.authority.createHandoff(
      input("handoff_history_precommit_swap", 1, "ONE"),
    );
    const original = mutableFs.fsyncSync;
    let calls = 0;
    let swapped = false;
    mutableFs.fsyncSync = ((fd: number) => {
      calls += 1;
      // Replacement order: archive temp, archive directory, current temp.
      if (calls === 3) {
        const held = path.join(f.base, "held-history-precommit");
        fs.renameSync(path.join(f.root, "history"), held);
        fs.mkdirSync(path.join(f.root, "history"), { mode: 0o700 });
        swapped = true;
      }
      return original(fd);
    }) as typeof fs.fsyncSync;
    syncBuiltinESMExports();
    try {
      const error = await errorOf(() =>
        f.authority.createHandoff(
          input("handoff_history_precommit_swap", 2, "TWO"),
        ),
      );
      assert.ok(error instanceof AuthorityError);
      assert.eq((error as AuthorityError).code, "conflict");
      assert.eq(current(f.root, first.id), first);
      assert.ok(swapped, "history parent swap was not injected");
    } finally {
      mutableFs.fsyncSync = original;
      syncBuiltinESMExports();
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });

  it("reports committed bookkeeping failure for a history-parent swap inside current rename", async () => {
    const f = fixture();
    const mutableFs = createRequire(import.meta.url)("node:fs") as {
      renameSync: typeof fs.renameSync;
    };
    const first = await f.authority.createHandoff(
      input("handoff_history_swap", 1, "ONE"),
    );
    const paths = vaultPaths(f.root);
    const original = mutableFs.renameSync;
    let swapped = false;
    mutableFs.renameSync = ((source: fs.PathLike, target: fs.PathLike) => {
      if (
        !swapped &&
        path.resolve(String(target)) ===
          path.resolve(path.join(paths.handoffs, `${first.id}.json`))
      ) {
        const held = path.join(f.base, "held-history");
        fs.renameSync(path.join(f.root, "history"), held);
        fs.mkdirSync(path.join(f.root, "history"), { mode: 0o700 });
        swapped = true;
      }
      return original(source, target);
    }) as typeof fs.renameSync;
    syncBuiltinESMExports();
    try {
      let error: unknown;
      try {
        await f.authority.createHandoff(
          input("handoff_history_swap", 2, "TWO"),
        );
      } catch (caught) {
        error = caught;
      }
      assert.ok(error instanceof AuthorityError);
      assert.eq((error as AuthorityError).code, "committed_bookkeeping_failed");
      assert.eq(current(f.root, first.id).version, 2);
      assert.ok(swapped, "history parent swap was not injected");
    } finally {
      mutableFs.renameSync = original;
      syncBuiltinESMExports();
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });
});
