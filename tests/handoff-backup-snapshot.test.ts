import { assert, describe, it } from "@memori/testkit";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import {
  handoffCapsuleContentHash,
  type HandoffCapsuleV1,
} from "@memori/schema";
import {
  loadStrictHandoffSnapshot,
  openOrCreateVault,
  vaultPaths,
} from "@memori/vault";

const NOW = "2026-09-05T12:00:00.000Z";

function capsule(id: string, version: number): HandoffCapsuleV1 {
  const payload: Omit<HandoffCapsuleV1, "contentHash"> = {
    schemaVersion: 1,
    id,
    version,
    projectId: "project_backup_snapshot",
    title: `handoff ${version}`,
    goal: "preserve strict source state",
    currentState: "ready",
    completed: [],
    decisions: [],
    openTasks: [],
    blockers: [],
    constraints: [],
    failedApproaches: [],
    relevantFiles: [],
    nextRecommendedAction: "verify",
    memoryIds: [],
    tokenBudget: 1,
    status: "approved",
    createdAt: NOW,
    updatedAt: NOW,
  };
  return { ...payload, contentHash: handoffCapsuleContentHash(payload) };
}

function fixture(): { base: string; root: string } {
  const base = fs.mkdtempSync(
    path.join(os.tmpdir(), "memori-handoff-snapshot-"),
  );
  const root = path.join(base, "vault");
  openOrCreateVault(root, "vault_handoff_snapshot");
  return { base, root };
}

function write(
  root: string,
  capsuleValue: HandoffCapsuleV1,
  history = false,
): void {
  const target = history
    ? path.join(
        vaultPaths(root).historyHandoffs,
        `${capsuleValue.id}.v${String(capsuleValue.version)}.json`,
      )
    : path.join(vaultPaths(root).handoffs, `${capsuleValue.id}.json`);
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  fs.writeFileSync(target, JSON.stringify(capsuleValue), { mode: 0o600 });
}

describe("handoff backup strict snapshot", () => {
  it("returns immutable current and logical retained history, stripping only an exact current duplicate", () => {
    const f = fixture();
    try {
      const v1 = capsule("handoff_snapshot", 1);
      const v2 = capsule("handoff_snapshot", 2);
      const v3 = capsule("handoff_snapshot", 3);
      write(f.root, v1, true);
      write(f.root, v2, true);
      write(f.root, v3, true);
      write(f.root, v3);
      const snapshot = loadStrictHandoffSnapshot(f.root);
      assert.eq(snapshot.current, [v3]);
      assert.eq(snapshot.history, [v2, v1]);
      assert.ok(Object.isFrozen(snapshot));
      assert.ok(Object.isFrozen(snapshot.current));
      assert.ok(Object.isFrozen(snapshot.history));
      snapshot.revalidate();
    } finally {
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });

  it("fails closed for orphan or gapped history and after source replacement", () => {
    const f = fixture();
    try {
      write(f.root, capsule("handoff_snapshot", 3));
      write(f.root, capsule("handoff_snapshot", 1), true);
      assert.throws(() => {
        loadStrictHandoffSnapshot(f.root);
      });
      fs.rmSync(vaultPaths(f.root).historyHandoffs, { recursive: true });
      const snapshot = loadStrictHandoffSnapshot(f.root);
      write(f.root, capsule("handoff_snapshot", 4));
      assert.throws(() => {
        snapshot.revalidate();
      });
    } finally {
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });
});
