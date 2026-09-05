import { assert, describe, it } from "@memori/testkit";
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
    projectId: "project_writer",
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

function persisted(value: ReturnType<typeof input>): HandoffCapsuleV1 {
  return { ...value, contentHash: handoffCapsuleContentHash(value) };
}

function fixture(failureHooks?: { failHandoffBookkeeping?: boolean }) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "memori-handoff-writer-"));
  const root = path.join(base, "vault");
  const authority = new Authority({
    root,
    createIfMissing: true,
    failureHooks,
  });
  authority.open();
  return { base, root, authority };
}

function revision(root: string): number {
  return JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"))
    .indexRevision;
}

async function rejects(operation: () => Promise<unknown>): Promise<void> {
  await assert.rejects(async () => {
    await operation();
  });
}

describe("legacy handoff owner writer", () => {
  it("preserves arbitrary valid first versions, including MAX_SAFE_INTEGER, and makes identical requests no-ops", async () => {
    const f = fixture();
    try {
      const ordinary = input("handoff_baseline_99", 99, "BASELINE");
      const created = await f.authority.createHandoff(ordinary);
      assert.eq(created.version, 99);
      const before = revision(f.root);
      assert.eq(await f.authority.createHandoff(ordinary), created);
      assert.eq(revision(f.root), before);
      const maximum = await f.authority.createHandoff(
        input("handoff_baseline_max", Number.MAX_SAFE_INTEGER, "MAX"),
      );
      assert.eq(maximum.version, Number.MAX_SAFE_INTEGER);
    } finally {
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });

  it("archives exactly the prior current before committing an exact next version", async () => {
    const f = fixture();
    try {
      const first = await f.authority.createHandoff(
        input("handoff_replace", 7, "ONE"),
      );
      const second = await f.authority.createHandoff(
        input("handoff_replace", 8, "TWO"),
      );
      const paths = vaultPaths(f.root);
      assert.eq(
        JSON.parse(
          fs.readFileSync(
            path.join(paths.historyHandoffs, "handoff_replace.v7.json"),
            "utf8",
          ),
        ),
        first,
      );
      assert.eq(
        JSON.parse(
          fs.readFileSync(
            path.join(paths.handoffs, "handoff_replace.json"),
            "utf8",
          ),
        ),
        second,
      );
      for (const version of [7, 6, 10])
        await rejects(() =>
          f.authority.createHandoff(input("handoff_replace", version, "BAD")),
        );
      await rejects(() =>
        f.authority.createHandoff(
          input("handoff_replace", Number.MAX_SAFE_INTEGER, "JUMP"),
        ),
      );
    } finally {
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });

  it("rejects malformed source, conflicting archives, and symlink substitutions without overwriting current", async () => {
    const f = fixture();
    try {
      const current = await f.authority.createHandoff(
        input("handoff_guarded", 1, "ONE"),
      );
      const currentPath = path.join(
        vaultPaths(f.root).handoffs,
        "handoff_guarded.json",
      );
      fs.writeFileSync(path.join(vaultPaths(f.root).handoffs, "bad.json"), "{");
      await rejects(() =>
        f.authority.createHandoff(input("handoff_guarded", 2, "TWO")),
      );
      assert.eq(JSON.parse(fs.readFileSync(currentPath, "utf8")), current);
      fs.unlinkSync(path.join(vaultPaths(f.root).handoffs, "bad.json"));
      fs.mkdirSync(vaultPaths(f.root).historyHandoffs, { recursive: true });
      fs.writeFileSync(
        path.join(
          vaultPaths(f.root).historyHandoffs,
          "handoff_guarded.v1.json",
        ),
        JSON.stringify(persisted(input("handoff_guarded", 1, "CONFLICT"))),
      );
      await rejects(() =>
        f.authority.createHandoff(input("handoff_guarded", 2, "TWO")),
      );
      fs.unlinkSync(
        path.join(
          vaultPaths(f.root).historyHandoffs,
          "handoff_guarded.v1.json",
        ),
      );
      fs.symlinkSync(
        path.join(f.base, "outside-archive"),
        path.join(
          vaultPaths(f.root).historyHandoffs,
          "handoff_guarded.v1.json",
        ),
      );
      await rejects(() =>
        f.authority.createHandoff(input("handoff_guarded", 2, "TWO")),
      );
      fs.unlinkSync(
        path.join(
          vaultPaths(f.root).historyHandoffs,
          "handoff_guarded.v1.json",
        ),
      );
      fs.unlinkSync(currentPath);
      fs.symlinkSync(path.join(f.base, "outside"), currentPath);
      await rejects(() =>
        f.authority.createHandoff(input("handoff_guarded", 2, "TWO")),
      );
    } finally {
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });

  it("retries an identical precommit archive and reports committed bookkeeping failure truthfully", async () => {
    const f = fixture();
    try {
      const first = await f.authority.createHandoff(
        input("handoff_retry", 1, "ONE"),
      );
      fs.writeFileSync(
        path.join(vaultPaths(f.root).historyHandoffs, "handoff_retry.v1.json"),
        JSON.stringify(first),
      );
      const second = await f.authority.createHandoff(
        input("handoff_retry", 2, "TWO"),
      );
      assert.eq(second.version, 2);
    } finally {
      fs.rmSync(f.base, { recursive: true, force: true });
    }

    const committed = fixture({ failHandoffBookkeeping: true });
    try {
      let error: unknown;
      try {
        await committed.authority.createHandoff(
          input("handoff_committed", 1, "ONE"),
        );
      } catch (caught) {
        error = caught;
      }
      assert.ok(error instanceof AuthorityError);
      assert.eq((error as AuthorityError).code, "committed_bookkeeping_failed");
      assert.eq(
        JSON.parse(
          fs.readFileSync(
            path.join(
              vaultPaths(committed.root).handoffs,
              "handoff_committed.json",
            ),
            "utf8",
          ),
        ).version,
        1,
      );
    } finally {
      fs.rmSync(committed.base, { recursive: true, force: true });
    }
  });
});
