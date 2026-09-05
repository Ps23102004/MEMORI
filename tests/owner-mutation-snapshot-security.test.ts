import { assert, describe, it } from "@memori/testkit";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { Authority } from "@memori/daemon";

const OWNER = { id: "owner_snapshot_security", role: "owner" as const };
const HASH = "a".repeat(64);
const AT = "2026-01-02T03:04:05.678Z";

function temporaryRoot(label: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), `memori-${label}-`));
}

function appendRows(root: string, file: string, rows: unknown[]): void {
  fs.appendFileSync(
    path.join(root, "audit", file),
    `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`,
  );
}

function authorityBytes(root: string): string {
  const collect = (directory: string): unknown[] =>
    fs
      .readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.name !== "audit")
      .sort((left, right) => left.name.localeCompare(right.name))
      .map((entry) => {
        const child = path.join(directory, entry.name);
        return entry.isDirectory()
          ? [entry.name, collect(child)]
          : [entry.name, fs.readFileSync(child).toString("base64")];
      });
  return JSON.stringify(collect(root));
}

async function rejectedCode(
  operation: () => Promise<unknown>,
): Promise<string> {
  let caught: unknown;
  try {
    await operation();
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof Error, "operation must reject");
  return (caught as Error & { code?: string }).code ?? "uncoded";
}

describe("owner mutation snapshot security", () => {
  it("fails every cache-miss lookup after an unrelated conflicting durable duplicate appears", async () => {
    const root = temporaryRoot("owner-late-duplicate");
    try {
      const authority = new Authority({ root, createIfMissing: true });
      authority.open();
      await authority.ownerMutationOutcomeSnapshot(OWNER);

      const memory = {
        mutationId: "unrelated_memory",
        requestHash: HASH,
        operation: "create",
        status: "committed",
        memoryId: "memory_original",
        version: 1,
        contentHash: HASH,
        appliedAt: AT,
      };
      appendRows(root, "mutations.jsonl", [
        memory,
        { ...memory, memoryId: "memory_conflict" },
      ]);

      const assistant = {
        mutationId: "unrelated_assistant",
        requestHash: HASH,
        operation: "create",
        status: "committed",
        assistantId: "assistant_original",
        policyVersion: 1,
        appliedAt: AT,
      };
      appendRows(root, "assistant-mutations.jsonl", [
        assistant,
        { ...assistant, assistantId: "assistant_conflict" },
      ]);

      const before = authorityBytes(root);

      assert.eq(
        await rejectedCode(() =>
          authority.ownerMemoryMutationStatus(OWNER, "missing_memory"),
        ),
        "mutation_unavailable",
      );
      assert.eq(
        await rejectedCode(() =>
          authority.ownerAssistantMutationStatus(OWNER, "missing_assistant"),
        ),
        "mutation_unavailable",
      );
      assert.eq(
        await rejectedCode(() =>
          authority.ownerCreateMemory(OWNER, {
            mutationId: "fresh_memory",
            title: "Must not be written",
            canonicalText: "Conflicting authority blocks this effect.",
            type: "preference",
            tags: [],
            sensitivity: "normal",
          }),
        ),
        "mutation_unavailable",
      );
      assert.eq(
        await rejectedCode(() =>
          authority.ownerCreateAssistantProfile(OWNER, {
            mutationId: "fresh_assistant",
            assistantId: "fresh_assistant",
            displayName: "Must not be written",
          }),
        ),
        "mutation_unavailable",
      );
      assert.eq(authorityBytes(root), before);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("replays and binds a real memory creation after live eviction and restart", async () => {
    const root = temporaryRoot("owner-memory-eviction");
    const request = {
      mutationId: "old_memory_create",
      title: "Evicted memory",
      canonicalText: "The durable outcome must prevent a second write.",
      type: "preference" as const,
      tags: ["eviction"],
      sensitivity: "normal" as const,
    };
    try {
      const authority = new Authority({ root, createIfMissing: true });
      authority.open();
      const applied = await authority.ownerCreateMemory(OWNER, request);
      const memoryPath = path.join(root, "memories", `${applied.memoryId}.md`);
      const memoryBefore = fs.readFileSync(memoryPath);
      const log = path.join(root, "audit", "mutations.jsonl");
      const rows = fs.readFileSync(log, "utf8").trim().split("\n");
      for (let index = 0; index < 511; index++) {
        rows.push(
          JSON.stringify({
            mutationId: `bulk_memory_${index}`,
            requestHash: HASH,
            operation: "create",
            status: "committed",
            memoryId: `bulk_result_${index}`,
            version: 1,
            contentHash: HASH,
            appliedAt: AT,
          }),
        );
      }
      fs.writeFileSync(log, `${rows.join("\n")}\n`);

      const reopened = new Authority({ root, createIfMissing: false });
      reopened.open();
      await reopened.ownerCreateMemory(OWNER, {
        mutationId: "live_eviction_trigger",
        title: "Cache eviction trigger",
        canonicalText: "One real committed mutation evicts the oldest outcome.",
        type: "preference",
        tags: [],
        sensitivity: "normal",
      });
      const replay = await reopened.ownerCreateMemory(OWNER, request);
      assert.eq(replay.replay, true);
      assert.eq(replay.memoryId, applied.memoryId);
      assert.eq(
        (await reopened.ownerMemoryMutationStatus(OWNER, request.mutationId))
          .memoryId,
        applied.memoryId,
      );
      assert.eq(fs.readFileSync(memoryPath), memoryBefore);
      assert.eq(
        await rejectedCode(() =>
          reopened.ownerCreateMemory(OWNER, {
            ...request,
            canonicalText: "A changed request must conflict.",
          }),
        ),
        "conflict",
      );
      assert.eq(fs.readFileSync(memoryPath), memoryBefore);

      const restarted = new Authority({ root, createIfMissing: false });
      restarted.open();
      const restartReplay = await restarted.ownerCreateMemory(OWNER, request);
      assert.eq(restartReplay.replay, true);
      assert.eq(restartReplay.memoryId, applied.memoryId);
      assert.eq(
        (await restarted.ownerMemoryMutationStatus(OWNER, request.mutationId))
          .memoryId,
        applied.memoryId,
      );
      assert.eq(
        await rejectedCode(() =>
          restarted.ownerCreateMemory(OWNER, {
            ...request,
            title: "Changed after restart",
          }),
        ),
        "conflict",
      );
      assert.eq(fs.readFileSync(memoryPath), memoryBefore);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
