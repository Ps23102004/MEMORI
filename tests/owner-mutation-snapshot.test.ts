import { assert, describe, it } from "@memori/testkit";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { Authority } from "@memori/daemon";

const OWNER = { id: "owner_snapshot", role: "owner" as const };
const HASH = "a".repeat(64);
const AT = "2026-01-02T03:04:05.678Z";

function temporaryRoot(label: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), `memori-${label}-`));
}

function memoryCreate(mutationId: string, memoryId = `memory_${mutationId}`) {
  return {
    mutationId,
    requestHash: HASH,
    operation: "create",
    status: "committed",
    memoryId,
    version: 1,
    contentHash: HASH,
    appliedAt: AT,
  };
}

function assistantRow(
  mutationId: string,
  operation:
    | "create"
    | "update"
    | "enable"
    | "disable"
    | "set_expiry"
    | "rotate_credential" = "create",
) {
  return {
    mutationId,
    requestHash: HASH,
    operation,
    status: "committed",
    assistantId: "snapshot_assistant",
    policyVersion: 1,
    appliedAt: AT,
    ...(operation === "rotate_credential" ? { credentialRotated: true } : {}),
  };
}

function writeRows(root: string, file: string, rows: unknown[]): void {
  fs.writeFileSync(
    path.join(root, "audit", file),
    `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`,
  );
}

describe("owner durable mutation replay snapshot", () => {
  it("replays an evicted real rotation with exactly the original credential bytes", async () => {
    const root = temporaryRoot("owner-rotation");
    try {
      const authority = new Authority({
        root,
        createIfMissing: true,
        now: () => AT,
      });
      authority.open();
      await authority.ownerCreateAssistantProfile(OWNER, {
        mutationId: "profile_create",
        assistantId: "snapshot_assistant",
        displayName: "Snapshot assistant",
      });
      const rotation = {
        mutationId: "old_rotation",
        operation: "rotate_credential" as const,
        expectedPolicyVersion: 1,
      };
      const applied = await authority.ownerMutateAssistantProfile(
        OWNER,
        "snapshot_assistant",
        rotation,
      );
      assert.eq(applied.credentialRotated, true);
      const tokenPath = path.join(root, "tokens", "snapshot_assistant");
      const tokenBefore = fs.readFileSync(tokenPath, "utf8");
      const assistantLog = path.join(
        root,
        "audit",
        "assistant-mutations.jsonl",
      );
      const rows = fs
        .readFileSync(assistantLog, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      for (let index = 0; index < 513; index++)
        rows.push(assistantRow(`bulk_rotation_${index}`));
      fs.writeFileSync(
        assistantLog,
        `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`,
      );

      const reopened = new Authority({ root, createIfMissing: false });
      reopened.open();
      const replay = await reopened.ownerMutateAssistantProfile(
        OWNER,
        "snapshot_assistant",
        rotation,
      );
      assert.eq(replay.replay, true);
      assert.eq(fs.readFileSync(tokenPath, "utf8"), tokenBefore);
      assert.eq(
        (await reopened.ownerAssistantMutationStatus(OWNER, "old_rotation"))
          .credentialRotated,
        true,
      );
      await assert.rejects(async () => {
        await reopened.ownerMutateAssistantProfile(
          OWNER,
          "snapshot_assistant",
          {
            ...rotation,
            expectedPolicyVersion: 2,
          },
        );
      }, "changed rotation binding conflicts");
      assert.eq(fs.readFileSync(tokenPath, "utf8"), tokenBefore);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("fails closed on malformed startup evidence without changing authority bytes", async () => {
    const root = temporaryRoot("owner-malformed");
    try {
      const authority = new Authority({
        root,
        createIfMissing: true,
        now: () => AT,
      });
      authority.open();
      await authority.ownerCreateAssistantProfile(OWNER, {
        mutationId: "good_profile",
        assistantId: "snapshot_assistant",
        displayName: "Snapshot assistant",
      });
      const watched = [
        path.join(root, "tokens", "snapshot_assistant"),
        path.join(
          root,
          "policies",
          "assistants",
          "snapshot_assistant.policy.json",
        ),
        path.join(root, "manifest.json"),
      ];
      const before = watched.map((file) => fs.readFileSync(file, "utf8"));
      writeRows(root, "assistant-mutations.jsonl", [
        assistantRow("good_profile"),
        { ...assistantRow("bad_row"), expiresAt: "2026-02-30T00:00:00.000Z" },
      ]);
      const reopened = new Authority({ root, createIfMissing: false });
      reopened.open();
      await assert.rejects(async () => {
        await reopened.ownerAssistantMutationStatus(OWNER, "good_profile");
      });
      await assert.rejects(async () => {
        await reopened.ownerMutationOutcomeSnapshot(OWNER);
      });
      await assert.rejects(async () => {
        await reopened.ownerMutateAssistantProfile(
          OWNER,
          "snapshot_assistant",
          {
            mutationId: "would_rotate",
            operation: "rotate_credential",
            expectedPolicyVersion: 1,
          },
        );
      });
      assert.eq(
        watched.map((file) => fs.readFileSync(file, "utf8")),
        before,
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("keeps an append-failed assistant outcome only in the same-process replay cache", async () => {
    const root = temporaryRoot("owner-append-gap");
    try {
      const hooks = { failAssistantMutationOutcomeAppend: false };
      const authority = new Authority({
        root,
        createIfMissing: true,
        now: () => AT,
        failureHooks: hooks,
      });
      authority.open();
      await authority.ownerCreateAssistantProfile(OWNER, {
        mutationId: "gap_create",
        assistantId: "snapshot_assistant",
        displayName: "Snapshot assistant",
      });
      hooks.failAssistantMutationOutcomeAppend = true;
      const rotate = {
        mutationId: "memory_only_rotation",
        operation: "rotate_credential" as const,
        expectedPolicyVersion: 1,
      };
      const applied = await authority.ownerMutateAssistantProfile(
        OWNER,
        "snapshot_assistant",
        rotate,
      );
      const token = fs.readFileSync(
        path.join(root, "tokens", "snapshot_assistant"),
        "utf8",
      );
      hooks.failAssistantMutationOutcomeAppend = false;
      const replay = await authority.ownerMutateAssistantProfile(
        OWNER,
        "snapshot_assistant",
        rotate,
      );
      assert.eq(applied.replay, false);
      assert.eq(replay.replay, true);
      assert.eq(
        fs.readFileSync(
          path.join(root, "tokens", "snapshot_assistant"),
          "utf8",
        ),
        token,
      );
      const snapshot = await authority.ownerMutationOutcomeSnapshot(OWNER);
      assert.ok(
        !snapshot.assistants.some(
          (row) => row.mutationId === rotate.mutationId,
        ),
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("rejects hostile matrices, impossible dates, secrets, and malformed rows beyond the suffix", async () => {
    const root = temporaryRoot("owner-matrix");
    try {
      const cases: Array<{ file: string; row: Record<string, unknown> }> = [
        {
          file: "mutations.jsonl",
          row: {
            ...memoryCreate("delete_bad"),
            operation: "delete",
            targetMemoryId: "x",
            memoryId: "x",
            deleted: true,
          },
        },
        {
          file: "mutations.jsonl",
          row: {
            ...memoryCreate("update_bad"),
            operation: "update",
            targetMemoryId: "one",
            memoryId: "two",
          },
        },
        {
          file: "mutations.jsonl",
          row: {
            ...memoryCreate("supersede_bad"),
            operation: "supersede",
            targetMemoryId: "same",
            memoryId: "same",
          },
        },
        {
          file: "mutations.jsonl",
          row: {
            ...memoryCreate("date_bad"),
            appliedAt: "2026-02-30T00:00:00.000Z",
          },
        },
        {
          file: "mutations.jsonl",
          row: { ...memoryCreate("path_bad"), sourcePath: "/secret/token" },
        },
        {
          file: "assistant-mutations.jsonl",
          row: {
            ...assistantRow("rotate_bad", "rotate_credential"),
            credentialRotated: false,
          },
        },
        {
          file: "assistant-mutations.jsonl",
          row: { ...assistantRow("create_expiry"), expiresAt: AT },
        },
        {
          file: "assistant-mutations.jsonl",
          row: {
            ...assistantRow("body_bad"),
            requestBody: "credential=secret",
          },
        },
      ];
      for (const item of cases) {
        const caseRoot = temporaryRoot("owner-hostile");
        try {
          const authority = new Authority({
            root: caseRoot,
            createIfMissing: true,
          });
          authority.open();
          writeRows(caseRoot, item.file, [item.row]);
          const reopened = new Authority({
            root: caseRoot,
            createIfMissing: false,
          });
          reopened.open();
          await assert.rejects(async () => {
            await reopened.ownerMutationOutcomeSnapshot(OWNER);
          });
        } finally {
          fs.rmSync(caseRoot, { recursive: true, force: true });
        }
      }
      const authority = new Authority({ root, createIfMissing: true });
      authority.open();
      writeRows(root, "mutations.jsonl", [
        ...Array.from({ length: 33 }, (_, index) =>
          memoryCreate(`good_${index}`),
        ),
        { ...memoryCreate("late_bad"), requestHash: "not-a-hash" },
      ]);
      const reopened = new Authority({ root, createIfMissing: false });
      reopened.open();
      await assert.rejects(async () => {
        await reopened.ownerMutationOutcomeSnapshot(OWNER);
      }, "invalid evidence outside the returned suffix remains fail closed");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("dedupes identical durable rows in first order and returns independent deep-frozen suffixes", async () => {
    const root = temporaryRoot("owner-suffix");
    try {
      const authority = new Authority({ root, createIfMissing: true });
      authority.open();
      const memory = Array.from({ length: 34 }, (_, index) =>
        memoryCreate(`memory_${index}`),
      );
      memory.splice(2, 0, { ...memory[1]! });
      const assistants = Array.from({ length: 34 }, (_, index) =>
        assistantRow(`assistant_${index}`),
      );
      assistants.splice(2, 0, { ...assistants[1]! });
      writeRows(root, "mutations.jsonl", memory);
      writeRows(root, "assistant-mutations.jsonl", assistants);
      const reopened = new Authority({ root, createIfMissing: false });
      reopened.open();
      const first = await reopened.ownerMutationOutcomeSnapshot(OWNER);
      const second = await reopened.ownerMutationOutcomeSnapshot(OWNER);
      assert.eq(Object.keys(first), [
        "schema",
        "historicalComplete",
        "coverage",
        "memory",
        "assistants",
      ]);
      assert.eq(
        first.memory.map((row) => row.mutationId),
        Array.from({ length: 32 }, (_, index) => `memory_${index + 2}`),
      );
      assert.eq(
        first.assistants.map((row) => row.mutationId),
        Array.from({ length: 32 }, (_, index) => `assistant_${index + 2}`),
      );
      assert.eq(first.memory.length, 32);
      assert.eq(first.assistants.length, 32);
      assert.ok(Object.isFrozen(first));
      assert.ok(Object.isFrozen(first.coverage));
      assert.ok(Object.isFrozen(first.memory));
      assert.ok(Object.isFrozen(first.memory[0]));
      assert.ok(first !== second);
      assert.ok(!JSON.stringify(first).includes("requestHash"));
      assert.ok(!JSON.stringify(first).includes("vaultRevision"));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("honors the audit reader's partial-tail and no-follow behavior", async () => {
    const root = temporaryRoot("owner-audit-reader");
    try {
      const authority = new Authority({ root, createIfMissing: true });
      authority.open();
      const log = path.join(root, "audit", "mutations.jsonl");
      fs.writeFileSync(
        log,
        `${JSON.stringify(memoryCreate("tail_good"))}\n{"partial"`,
      );
      const partialTail = new Authority({ root, createIfMissing: false });
      partialTail.open();
      assert.eq(
        (await partialTail.ownerMutationOutcomeSnapshot(OWNER)).memory.length,
        1,
      );

      const target = path.join(root, "audit", "mutations-real.jsonl");
      fs.renameSync(log, target);
      fs.symlinkSync(target, log);
      const symlinked = new Authority({ root, createIfMissing: false });
      symlinked.open();
      await assert.rejects(async () => {
        await symlinked.ownerMutationOutcomeSnapshot(OWNER);
      });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("rejects conflicting durable duplicates instead of selecting a last writer", async () => {
    const root = temporaryRoot("owner-duplicate");
    try {
      const authority = new Authority({ root, createIfMissing: true });
      authority.open();
      const row = memoryCreate("duplicate");
      writeRows(root, "mutations.jsonl", [
        row,
        { ...row, memoryId: "other_memory" },
      ]);
      const reopened = new Authority({ root, createIfMissing: false });
      reopened.open();
      await assert.rejects(async () => {
        await reopened.ownerMemoryMutationStatus(OWNER, "duplicate");
      });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
