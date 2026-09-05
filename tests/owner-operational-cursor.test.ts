import { assert, describe, it } from "@memori/testkit";
import * as fs from "node:fs";
import * as crypto from "node:crypto";
import * as os from "node:os";
import * as path from "node:path";
import { receiptLog } from "@memori/audit";
import { Authority } from "@memori/daemon";
import type { AccessReceiptV1 } from "@memori/schema";
import {
  preparePortableExport,
  readPortableOperationSnapshot,
  recordPortableExportAttempt,
} from "../apps/daemon/src/portable-transaction.ts";

const OWNER = { role: "owner" as const };
const HASH = "a".repeat(64);

function appendMutation(
  root: string,
  file: "mutations.jsonl" | "assistant-mutations.jsonl",
  row: Record<string, unknown>,
): void {
  fs.appendFileSync(path.join(root, "audit", file), `${JSON.stringify(row)}\n`);
}

function memoryMutation(index: number): Record<string, unknown> {
  return {
    mutationId: `memory_cursor_${index}`,
    requestHash: HASH,
    operation: "create",
    status: "committed",
    memoryId: `memory_cursor_${index}`,
    version: 1,
    contentHash: HASH,
    appliedAt: `2026-01-02T00:00:${String(index).padStart(2, "0")}.000Z`,
  };
}

function receipt(id: string, timestamp: string): AccessReceiptV1 {
  return {
    schemaVersion: 1,
    id,
    timestamp,
    assistantId: "assistant_cursor",
    operation: "search",
    declaredPurpose: "cursor test",
    policyId: "policy_cursor",
    policyVersion: 1,
    vaultRevision: "1",
    returnedMemoryIds: [],
    returnedVersions: [],
    redactedMemoryIds: [],
    omittedReasonCounts: {},
    payloadHash: "b".repeat(64),
    estimatedTokens: 0,
    durationMs: 1,
  };
}

function fixture() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "memori-v2-cursor-"));
  const root = path.join(base, "vault");
  const authority = new Authority({ root, createIfMissing: true });
  authority.open();
  return {
    base,
    root,
    authority,
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  };
}

describe("owner operational activity cursor", () => {
  it("keeps captured prefixes stable across appends with a bounded cursor", async () => {
    const f = fixture();
    try {
      for (let index = 0; index < 3; index++)
        await receiptLog(f.root).append(
          receipt(`receipt_${index}`, `2026-01-01T00:00:0${index}.000Z`),
        );
      const first = await f.authority.ownerOperationalActivityList({
        includeOperational: true,
        limit: 1,
      });
      assert.ok(first.nextCursor !== undefined);
      assert.ok(Buffer.byteLength(first.nextCursor!, "utf8") <= 512);
      await receiptLog(f.root).append(
        receipt("receipt_later", "2026-01-01T00:00:09.000Z"),
      );
      const remaining: string[] = [];
      let cursor = first.nextCursor;
      while (cursor !== undefined) {
        const page = await f.authority.ownerOperationalActivityList({
          includeOperational: true,
          limit: 1,
          cursor,
        });
        remaining.push(...page.activities.map((row) => row.id));
        cursor = page.nextCursor;
      }
      assert.eq(remaining.length, 2);
      assert.ok(!remaining.includes("receipt_later"));
    } finally {
      f.cleanup();
    }
  });

  it("keeps below-cap export, memory, and assistant prefixes stable", async () => {
    const f = fixture();
    try {
      for (let index = 0; index < 3; index++)
        await receiptLog(f.root).append(
          receipt(
            `receipt_operational_${index}`,
            `2026-01-01T00:00:0${index}.000Z`,
          ),
        );
      const prepared = preparePortableExport({
        root: f.root,
        directory: f.base,
        filename: "cursor.mem",
        preparedAt: "2026-01-01T01:00:00.000Z",
      });
      recordPortableExportAttempt(f.root, prepared);
      appendMutation(f.root, "mutations.jsonl", memoryMutation(0));
      appendMutation(f.root, "assistant-mutations.jsonl", {
        mutationId: "assistant_cursor_0",
        requestHash: HASH,
        operation: "create",
        status: "committed",
        assistantId: "assistant_cursor_0",
        policyVersion: 1,
        appliedAt: "2026-01-02T00:01:00.000Z",
      });
      const first = await f.authority.ownerOperationalActivityList({
        includeOperational: true,
        limit: 1,
      });
      const later = preparePortableExport({
        root: f.root,
        directory: f.base,
        filename: "cursor-later.mem",
        preparedAt: "2026-01-03T01:00:00.000Z",
      });
      recordPortableExportAttempt(f.root, later);
      const laterExportId = readPortableOperationSnapshot(f.root).exports.at(
        -1,
      )!.id;
      await f.authority.ownerCreateMemory(OWNER, {
        mutationId: "memory_cursor_actual",
        title: "Cursor memory",
        canonicalText: "A later durable memory outcome.",
        type: "preference",
      });
      await f.authority.ownerCreateAssistantProfile(OWNER, {
        mutationId: "assistant_cursor_actual",
        assistantId: "assistant_cursor_actual",
        displayName: "Cursor assistant",
      });
      const seen: string[] = [];
      let cursor = first.nextCursor;
      while (cursor !== undefined) {
        const page = await f.authority.ownerOperationalActivityList({
          includeOperational: true,
          limit: 1,
          cursor,
        });
        seen.push(...page.activities.map((row) => row.id));
        cursor = page.nextCursor;
      }
      assert.eq(seen.length, 5);
      assert.ok(!seen.includes("memory_cursor_actual"));
      assert.ok(!seen.includes("assistant_cursor_actual"));
      assert.ok(!seen.includes(laterExportId));
    } finally {
      f.cleanup();
    }
  });

  it("invalidates a full mutation window rollover even with a receipt append", async () => {
    const f = fixture();
    try {
      for (let index = 0; index < 32; index++)
        appendMutation(f.root, "mutations.jsonl", memoryMutation(index));
      await receiptLog(f.root).append(
        receipt("rollover_a", "2026-01-01T00:00:00.000Z"),
      );
      await receiptLog(f.root).append(
        receipt("rollover_b", "2026-01-01T00:00:01.000Z"),
      );
      const first = await f.authority.ownerOperationalActivityList({
        includeOperational: true,
        limit: 1,
      });
      await receiptLog(f.root).append(
        receipt("rollover_later", "2026-01-03T00:00:00.000Z"),
      );
      appendMutation(f.root, "mutations.jsonl", memoryMutation(32));
      await assert.rejects(async () => {
        await f.authority.ownerOperationalActivityList({
          includeOperational: true,
          limit: 1,
          cursor: first.nextCursor!,
        });
      });
    } finally {
      f.cleanup();
    }
  });

  it("rejects a malformed semantic event appended after capture", async () => {
    const f = fixture();
    try {
      await receiptLog(f.root).append(
        receipt("event_a", "2026-01-01T00:00:00.000Z"),
      );
      await receiptLog(f.root).append(
        receipt("event_b", "2026-01-01T00:00:01.000Z"),
      );
      const first = await f.authority.ownerOperationalActivityList({
        includeOperational: true,
        limit: 1,
      });
      fs.appendFileSync(
        path.join(f.root, "audit", "events.jsonl"),
        `${JSON.stringify({ event: "index_rebuild", at: "not-a-time", entries: 1, secret: "do-not-echo" })}\n`,
      );
      let caught: unknown;
      try {
        await f.authority.ownerOperationalActivityList({
          includeOperational: true,
          limit: 1,
          cursor: first.nextCursor!,
        });
      } catch (error) {
        caught = error;
      }
      assert.ok(caught instanceof Error);
      assert.ok(!(caught as Error).message.includes("do-not-echo"));
    } finally {
      f.cleanup();
    }
  });

  it("rejects signed invalid cursor indices and offset and stays within the maximum budget", async () => {
    const f = fixture();
    try {
      await receiptLog(f.root).append(
        receipt("signed_a", "2026-01-01T00:00:00.000Z"),
      );
      await receiptLog(f.root).append(
        receipt("signed_b", "2026-01-01T00:00:01.000Z"),
      );
      const first = await f.authority.ownerOperationalActivityList({
        includeOperational: true,
        limit: 1,
      });
      assert.ok(Buffer.byteLength(first.nextCursor!, "utf8") <= 512);
      const [encoded] = first.nextCursor!.split(".");
      const original = JSON.parse(
        Buffer.from(encoded!, "base64url").toString("utf8"),
      ) as {
        c: number[];
        o: number;
      };
      const key = (f.authority as unknown as { activityCursorKey: Buffer })
        .activityCursorKey;
      const maximumState = {
        ...structuredClone(original),
        r: 10_000,
        e: 10_000,
        c: [32, 33, 1, 32, 1, 32, 32, 32],
        o: Number.MAX_SAFE_INTEGER,
      };
      const maximumBody = Buffer.from(JSON.stringify(maximumState)).toString(
        "base64url",
      );
      const maximumCursor = `${maximumBody}.${crypto.createHmac("sha256", key).update(maximumBody).digest("base64url")}`;
      assert.ok(Buffer.byteLength(maximumCursor, "utf8") <= 512);
      for (const mutate of [
        (state: typeof original) => {
          state.c[0] = -1;
        },
        (state: typeof original) => {
          state.c[1] = 34;
        },
        (state: typeof original) => {
          state.c[6] = 0.5;
        },
        (state: typeof original) => {
          state.o = -1;
        },
        (state: typeof original) => {
          state.o = 9;
        },
      ]) {
        const state = structuredClone(original);
        mutate(state);
        const body = Buffer.from(JSON.stringify(state)).toString("base64url");
        const cursor = `${body}.${crypto.createHmac("sha256", key).update(body).digest("base64url")}`;
        await assert.rejects(async () => {
          await f.authority.ownerOperationalActivityList({
            includeOperational: true,
            limit: 1,
            cursor,
          });
        });
      }
    } finally {
      f.cleanup();
    }
  });

  it("invalidates restart, filter, prefix mutation, HMAC, and inventory changes", async () => {
    for (const testCase of [
      "restart",
      "filter",
      "prefix",
      "hmac",
      "inventory",
    ]) {
      const f = fixture();
      try {
        if (testCase === "inventory")
          await f.authority.createBackup({ role: "owner" }, "first.mbak");
        await receiptLog(f.root).append(
          receipt("receipt_a", "2026-01-01T00:00:00.000Z"),
        );
        await receiptLog(f.root).append(
          receipt("receipt_b", "2026-01-01T00:00:01.000Z"),
        );
        const first = await f.authority.ownerOperationalActivityList({
          includeOperational: true,
          limit: 1,
        });
        let authority = f.authority;
        const request: Parameters<
          Authority["ownerOperationalActivityList"]
        >[0] = {
          includeOperational: true,
          limit: 1,
          cursor: first.nextCursor!,
        };
        if (testCase === "restart") {
          authority = new Authority({ root: f.root });
          authority.open();
        } else if (testCase === "filter") request.kind = "receipt";
        else if (testCase === "hmac") request.cursor = `${request.cursor}x`;
        else if (testCase === "prefix") {
          const logPath = receiptLog(f.root).path;
          const lines = fs.readFileSync(logPath, "utf8").trimEnd().split("\n");
          const changed = JSON.parse(lines[0]!) as AccessReceiptV1;
          changed.timestamp = "2026-01-01T00:00:02.000Z";
          lines[0] = JSON.stringify(changed);
          fs.writeFileSync(logPath, `${lines.join("\n")}\n`, { mode: 0o600 });
        } else
          fs.copyFileSync(
            path.join(f.root, "backups", "first.mbak"),
            path.join(f.root, "backups", "second.mbak"),
          );
        await assert.rejects(async () => {
          await authority.ownerOperationalActivityList(request);
        }, `${testCase} must invalidate`);
      } finally {
        f.cleanup();
      }
    }
  });

  it("does not mutate owning logs during reads", async () => {
    const f = fixture();
    try {
      await receiptLog(f.root).append(
        receipt("receipt_read", "2026-01-01T00:00:00.000Z"),
      );
      const logPath = receiptLog(f.root).path;
      const before = fs.readFileSync(logPath);
      await f.authority.ownerOperationalActivityList({
        includeOperational: true,
      });
      await f.authority.ownerActivityDetail("receipt", "receipt_read");
      assert.eq(
        fs.readFileSync(logPath).toString("hex"),
        before.toString("hex"),
      );
    } finally {
      f.cleanup();
    }
  });
});
