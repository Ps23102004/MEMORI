import { assert, describe, it } from "@memori/testkit";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { eventLog } from "@memori/audit";
import {
  Authority,
  AuthorityError,
  createDaemonServer,
  generateToken,
  writeTokenFile,
} from "@memori/daemon";
import { canonicalStringify } from "@memori/schema";

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);

function transition(
  operationId: string,
  at = "2026-09-01T00:00:00.000Z",
): Record<string, unknown> {
  const identity = {
    domain: "memori/operational-transition/1",
    operationKind: "portable_export",
    operationId,
    state: "published",
  };
  return {
    event: "owner_operational_transition",
    transitionId: createHash("sha256")
      .update(canonicalStringify(identity))
      .digest("hex"),
    operationKind: "portable_export",
    operationId,
    state: "published",
    at,
    planHash: HASH_A,
    outputHash: HASH_B,
  };
}

function fixture() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "memori-event-activity-"));
  const root = path.join(base, "vault");
  const authority = new Authority({ root, createIfMissing: true });
  authority.open();
  return {
    base,
    root,
    authority,
    append(row: Record<string, unknown>): void {
      fs.appendFileSync(eventLog(root).path, `${JSON.stringify(row)}\n`);
    },
    cleanup(): void {
      fs.rmSync(base, { recursive: true, force: true });
    },
  };
}

async function rejectsCode(
  action: () => Promise<unknown>,
  code: AuthorityError["code"],
): Promise<void> {
  try {
    await action();
    assert.ok(false, `expected ${code}`);
  } catch (error) {
    if (!(error instanceof AuthorityError)) throw error;
    assert.eq(error.code, code);
  }
}

describe("operational event activity projection", () => {
  it("projects v2 while preserving every v1 omission and validates the full source", async () => {
    const f = fixture();
    try {
      const row = transition("c".repeat(64));
      f.append(row);
      const v2 = await f.authority.ownerOperationalActivityList({
        kind: "operational_event",
      });
      assert.eq(v2.coverage.auditEvents.capturedCount, 1);
      assert.eq(v2.activities, [
        {
          kind: "operational_event",
          id: row.transitionId,
          observedAt: row.at,
          operationKind: "portable_export",
          operationId: row.operationId,
          state: "published",
          planHash: HASH_A,
          outputHash: HASH_B,
        },
      ]);
      assert.eq((await f.authority.ownerActivityList()).activities.length, 0);
      assert.eq(
        (await f.authority.ownerActivityList({ kind: "audit_event" }))
          .activities.length,
        0,
      );
      await rejectsCode(
        () =>
          f.authority.ownerActivityDetail(
            "audit_event",
            row.transitionId as string,
          ),
        "not_found",
      );
      f.append({
        event: "index_rebuild",
        at: "2026-09-01T00:00:01.000Z",
        entries: 0,
      });
      const legacyId = (
        await f.authority.ownerActivityList({ kind: "audit_event" })
      ).activities[0]!.id;
      f.append({ ...transition("d".repeat(64)), destination: "/secret/path" });
      await rejectsCode(
        () => f.authority.ownerActivityDetail("audit_event", legacyId),
        "audit_unavailable",
      );
      await rejectsCode(
        () => f.authority.ownerActivityList(),
        "audit_unavailable",
      );
      await rejectsCode(
        () =>
          f.authority.ownerOperationalActivityList({
            kind: "operational_event",
          }),
        "activity_unavailable",
      );
    } finally {
      f.cleanup();
    }
  });

  it("collapses identical transitions, binds physical rows, and fails conflicting suffixes", async () => {
    const f = fixture();
    try {
      const first = transition("c".repeat(64));
      const second = transition("d".repeat(64), "2026-09-01T00:00:01.000Z");
      f.append(first);
      f.append(second);
      const page = await f.authority.ownerOperationalActivityList({
        kind: "operational_event",
        limit: 1,
      });
      assert.ok(page.nextCursor !== undefined);
      f.append({ ...first, at: "2026-09-02T00:00:00.000Z" });
      const continuation = await f.authority.ownerOperationalActivityList({
        kind: "operational_event",
        limit: 1,
        cursor: page.nextCursor,
      });
      assert.eq(continuation.activities.length, 1);
      assert.eq(continuation.coverage.auditEvents.capturedCount, 2);
      const collapsed = await f.authority.ownerOperationalActivityList({
        kind: "operational_event",
      });
      assert.eq(collapsed.activities.length, 2);
      assert.eq(collapsed.coverage.auditEvents.capturedCount, 3);
      f.append({ ...first, outputHash: "e".repeat(64) });
      await rejectsCode(
        () =>
          f.authority.ownerOperationalActivityList({
            kind: "operational_event",
            limit: 1,
            cursor: page.nextCursor,
          }),
        "invalid_cursor",
      );
    } finally {
      f.cleanup();
    }
  });

  it("serves selected v2 detail through the real HTTP allowlist", async () => {
    const f = fixture();
    let daemon: Awaited<ReturnType<typeof createDaemonServer>> | undefined;
    try {
      const row = transition("c".repeat(64));
      f.append(row);
      const token = generateToken();
      writeTokenFile(f.root, "owner", token);
      daemon = await createDaemonServer(f.authority, {
        host: "127.0.0.1",
        port: 0,
      });
      const response = await fetch(
        `${daemon.url}/v1/owner/activity/operational_event/${row.transitionId as string}`,
        { headers: { authorization: `Bearer ${token}` } },
      );
      assert.eq(response.status, 200);
      const body = (await response.json()) as Record<string, unknown>;
      assert.eq(body.schema, "memori-owner-activity-detail/2");
      assert.eq(
        (body.activity as Record<string, unknown>).id,
        row.transitionId,
      );
    } finally {
      await daemon?.stop();
      f.cleanup();
    }
  });
});
