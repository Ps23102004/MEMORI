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

function capsule(
  id: string,
  version: number,
  title = "retained",
): HandoffCapsuleV1 {
  const payload: Omit<HandoffCapsuleV1, "contentHash"> = {
    schemaVersion: 1,
    id,
    version,
    projectId: "snapshot_security",
    title,
    goal: "verify retained-leaf binding",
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
    createdAt: "2026-09-05T12:00:00.000Z",
    updatedAt: "2026-09-05T12:00:00.000Z",
  };
  return { ...payload, contentHash: handoffCapsuleContentHash(payload) };
}

function write(root: string, value: HandoffCapsuleV1, history = false): void {
  const target = history
    ? path.join(
        vaultPaths(root).historyHandoffs,
        `${value.id}.v${value.version}.json`,
      )
    : path.join(vaultPaths(root).handoffs, `${value.id}.json`);
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  fs.writeFileSync(target, JSON.stringify(value), { mode: 0o600 });
}

describe("handoff backup snapshot security", () => {
  it("rejects publication when a retained history leaf changes after capture", () => {
    const base = fs.mkdtempSync(
      path.join(os.tmpdir(), "memori-handoff-snapshot-security-"),
    );
    const root = path.join(base, "vault");
    try {
      openOrCreateVault(root, "vault_snapshot_security");
      write(root, capsule("handoff_security", 3));
      write(root, capsule("handoff_security", 2), true);
      const snapshot = loadStrictHandoffSnapshot(root);
      write(
        root,
        capsule("handoff_security", 2, "replaced retained leaf"),
        true,
      );
      assert.throws(() => snapshot.revalidate());
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });

  it("accepts a valid whitespace-padded retained leaf and binds its physical identity", () => {
    const base = fs.mkdtempSync(
      path.join(os.tmpdir(), "memori-handoff-snapshot-padding-"),
    );
    const root = path.join(base, "vault");
    try {
      openOrCreateVault(root, "vault_snapshot_padding");
      write(root, capsule("handoff_padding", 2));
      const retained = capsule("handoff_padding", 1);
      const target = path.join(
        vaultPaths(root).historyHandoffs,
        "handoff_padding.v1.json",
      );
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      fs.writeFileSync(target, `\n  ${JSON.stringify(retained)}\n`, {
        mode: 0o600,
      });
      const snapshot = loadStrictHandoffSnapshot(root);
      assert.eq(snapshot.history, [retained]);
      snapshot.revalidate();
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });
});
