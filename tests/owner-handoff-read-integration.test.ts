import { assert, describe, it } from "@memori/testkit";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";

import {
  Authority,
  createDaemonServer,
  generateToken,
  type DaemonServer,
  writeTokenFile,
} from "@memori/daemon";
import { tombstoneLog } from "@memori/audit";
import { handoffCapsuleContentHash } from "@memori/schema";
import { vaultPaths } from "@memori/vault";

const ISO = "2026-09-05T12:00:00.000Z";

interface Response {
  status: number;
  body: Record<string, unknown>;
}

interface Fixture {
  base: string;
  root: string;
  authority: Authority;
  daemon: DaemonServer;
  ownerToken: string;
  assistantToken: string;
  close(): Promise<void>;
}

function payload(id: string, version: number, marker: string) {
  const payload = {
    schemaVersion: 1 as const,
    id,
    version,
    projectId: "project_handoff_integration",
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
    tokenBudget: 100,
    status: "approved" as const,
    createdAt: ISO,
    updatedAt: ISO,
  };
  return payload;
}

function capsule(id: string, version: number, marker: string) {
  const value = payload(id, version, marker);
  return { ...value, contentHash: handoffCapsuleContentHash(value) };
}

async function fixture(): Promise<Fixture> {
  const base = fs.mkdtempSync(
    path.join(os.tmpdir(), "memori-owner-handoff-read-"),
  );
  const root = path.join(base, "vault");
  const authority = new Authority({ root, createIfMissing: true });
  authority.open();
  const ownerToken = generateToken();
  writeTokenFile(root, "owner", ownerToken);
  const policy = await authority.createPolicy({
    assistantId: "assistant_handoff_read",
    displayName: "Handoff read assistant",
    sensitivityCeiling: "private",
    allowedPurposes: ["review"],
  });
  const daemon = await createDaemonServer(authority, {
    host: "127.0.0.1",
    port: 0,
  });
  return {
    base,
    root,
    authority,
    daemon,
    ownerToken,
    assistantToken: policy.token,
    async close() {
      await daemon.stop();
      fs.rmSync(base, { recursive: true, force: true });
    },
  };
}

function request(
  daemon: DaemonServer,
  pathname: string,
  token?: string,
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const headers = token ? { authorization: `Bearer ${token}` } : undefined;
    const req = http.request(
      new URL(pathname, daemon.url),
      { method: "GET", headers, agent: false },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
          }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });
}

async function rejects(fn: () => Promise<unknown>): Promise<unknown> {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  throw new Error("expected rejection");
}

function fileSnapshot(file: string): string | undefined {
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : undefined;
}

describe("owner Handoff read integration", () => {
  it(
    "denies anonymous and assistant callers before data access",
    async () => {
      const f = await fixture();
      try {
        const paths = vaultPaths(f.root);
        const before = fileSnapshot(path.join(f.root, "manifest.json"));
        assert.eq((await request(f.daemon, "/v1/owner/handoffs")).status, 401);
        assert.eq(
          (await request(f.daemon, "/v1/owner/handoffs", f.assistantToken))
            .status,
          403,
        );
        assert.eq(fileSnapshot(path.join(f.root, "manifest.json")), before);
        assert.eq(
          fileSnapshot(path.join(paths.audit, "receipts.jsonl")),
          undefined,
        );
      } finally {
        await f.close();
      }
    },
    ["integration", "security"],
  );

  it(
    "serves owner list/detail/history/version with exact identity and MAX_SAFE baseline",
    async () => {
      const f = await fixture();
      try {
        await f.authority.createHandoff(
          payload("handoff_maxsafe_read", Number.MAX_SAFE_INTEGER, "MAX"),
        );
        await f.authority.createHandoff(
          payload("handoff_read", 99, "NINETY-NINE"),
        );
        await f.authority.createHandoff(
          payload("handoff_read", 100, "ONE-HUNDRED"),
        );
        await f.authority.createHandoff(
          payload("handoff_read", 101, "ONE-HUNDRED-ONE"),
        );
        const list = await request(
          f.daemon,
          "/v1/owner/handoffs?limit=10",
          f.ownerToken,
        );
        assert.eq(list.status, 200);
        assert.eq(list.body.kind, "owner_handoff_list");
        const detail = await request(
          f.daemon,
          "/v1/owner/handoffs/handoff_read",
          f.ownerToken,
        );
        assert.eq(detail.status, 200);
        assert.eq((detail.body.handoff as { id: string }).id, "handoff_read");
        const history = await request(
          f.daemon,
          "/v1/owner/handoffs/handoff_read/history?limit=2",
          f.ownerToken,
        );
        assert.eq(history.status, 200);
        assert.eq(history.body.currentVersion, 101);
        const version = await request(
          f.daemon,
          "/v1/owner/handoffs/handoff_read/versions/99",
          f.ownerToken,
        );
        assert.eq(version.status, 200);
        assert.eq(version.body.version, 99);
        const max = await request(
          f.daemon,
          "/v1/owner/handoffs/handoff_maxsafe_read/versions/9007199254740991",
          f.ownerToken,
        );
        assert.eq(max.status, 200);
        assert.eq(max.body.version, Number.MAX_SAFE_INTEGER);
      } finally {
        await f.close();
      }
    },
    ["integration", "security"],
  );

  it(
    "paginates terminal list and retained history without false cursors",
    async () => {
      const f = await fixture();
      try {
        await f.authority.createHandoff(payload("handoff_a", 1, "A"));
        await f.authority.createHandoff(payload("handoff_b", 1, "B"));
        const first = await request(
          f.daemon,
          "/v1/owner/handoffs?limit=1",
          f.ownerToken,
        );
        assert.eq(first.status, 200);
        assert.eq(first.body.truncated, true);
        const cursor = String(first.body.nextCursor);
        const terminal = await request(
          f.daemon,
          `/v1/owner/handoffs?limit=1&cursor=${encodeURIComponent(cursor)}`,
          f.ownerToken,
        );
        assert.eq(terminal.status, 200);
        assert.eq(terminal.body.truncated, false);
        assert.ok(!("nextCursor" in terminal.body));

        await f.authority.createHandoff(
          payload("handoff_history_page", 99, "99"),
        );
        await f.authority.createHandoff(
          payload("handoff_history_page", 100, "100"),
        );
        await f.authority.createHandoff(
          payload("handoff_history_page", 101, "101"),
        );
        const h1 = await request(
          f.daemon,
          "/v1/owner/handoffs/handoff_history_page/history?limit=1",
          f.ownerToken,
        );
        assert.eq(h1.body.currentVersion, 101);
        assert.eq(h1.body.truncated, true);
        const h2 = await request(
          f.daemon,
          `/v1/owner/handoffs/handoff_history_page/history?limit=1&cursor=${encodeURIComponent(String(h1.body.nextCursor))}`,
          f.ownerToken,
        );
        assert.eq(h2.body.truncated, true);
        const h3 = await request(
          f.daemon,
          `/v1/owner/handoffs/handoff_history_page/history?limit=1&cursor=${encodeURIComponent(String(h2.body.nextCursor))}`,
          f.ownerToken,
        );
        assert.eq(h3.body.truncated, false);
        assert.ok(!("nextCursor" in h3.body));
        assert.eq(
          (h3.body.versions as Array<{ version: number }>)[0]?.version,
          99,
        );
      } finally {
        await f.close();
      }
    },
    ["integration", "security"],
  );

  it(
    "rejects wrong identities, traversal, duplicate query keys, malformed cursors, and noncanonical versions",
    async () => {
      const f = await fixture();
      try {
        await f.authority.createHandoff(
          payload("handoff_invalid_inputs", 1, "ONE"),
        );
        for (const url of [
          "/v1/owner/handoffs/no_such_handoff",
          "/v1/owner/handoffs/handoff_invalid_inputs/versions/2",
        ])
          assert.eq((await request(f.daemon, url, f.ownerToken)).status, 404);
        const noncanonicalVersion = await request(
          f.daemon,
          "/v1/owner/handoffs/handoff_invalid_inputs/versions/01",
          f.ownerToken,
        );
        assert.ok(
          noncanonicalVersion.status === 400 ||
            noncanonicalVersion.status === 404,
        );
        for (const url of [
          "/v1/owner/handoffs?limit=1&limit=2",
          "/v1/owner/handoffs?cursor=",
        ])
          assert.eq((await request(f.daemon, url, f.ownerToken)).status, 400);
        const traversal = await request(
          f.daemon,
          "/v1/owner/handoffs/%2e%2e/manifest.json",
          f.ownerToken,
        );
        assert.ok(traversal.status === 400 || traversal.status === 404);
      } finally {
        await f.close();
      }
    },
    ["integration", "security"],
  );

  it(
    "invalidates a cursor on tamper, filter change, or source change without manifest change",
    async () => {
      const f = await fixture();
      try {
        await f.authority.createHandoff(payload("handoff_cursor_a", 1, "A"));
        await f.authority.createHandoff(payload("handoff_cursor_b", 1, "B"));
        const first = await request(
          f.daemon,
          "/v1/owner/handoffs?limit=1",
          f.ownerToken,
        );
        const cursor = String(first.body.nextCursor);
        const tampered = `${cursor.slice(0, -1)}${cursor.endsWith("!") ? "~" : "!"}`;
        assert.eq(
          (
            await request(
              f.daemon,
              `/v1/owner/handoffs?limit=1&cursor=${encodeURIComponent(tampered)}`,
              f.ownerToken,
            )
          ).status,
          400,
        );
        assert.eq(
          (
            await request(
              f.daemon,
              `/v1/owner/handoffs?limit=1&projectId=other&cursor=${encodeURIComponent(cursor)}`,
              f.ownerToken,
            )
          ).status,
          400,
        );
        const target = path.join(
          vaultPaths(f.root).handoffs,
          "handoff_cursor_b.json",
        );
        const changed = capsule("handoff_cursor_b", 1, "CHANGED");
        fs.writeFileSync(target, JSON.stringify(changed), { mode: 0o600 });
        assert.eq(
          (
            await request(
              f.daemon,
              `/v1/owner/handoffs?limit=1&cursor=${encodeURIComponent(cursor)}`,
              f.ownerToken,
            )
          ).status,
          400,
        );
      } finally {
        await f.close();
      }
    },
    ["integration", "security"],
  );

  it(
    "hides tombstoned handoffs and fails closed on malformed current storage",
    async () => {
      const f = await fixture();
      try {
        await f.authority.createHandoff(
          payload("handoff_tombstoned", 1, "TOMB"),
        );
        await tombstoneLog(f.root).append({
          schemaVersion: 1,
          id: "tombstone_handoff_read",
          targetId: "handoff_tombstoned",
          kind: "handoff",
          reason: "integration test",
          deletedAt: ISO,
        });
        const list = await request(
          f.daemon,
          "/v1/owner/handoffs",
          f.ownerToken,
        );
        assert.eq(list.status, 200);
        assert.eq(
          (list.body.handoffs as Array<{ id: string }>).some(
            (row) => row.id === "handoff_tombstoned",
          ),
          false,
        );
        assert.eq(
          (
            await request(
              f.daemon,
              "/v1/owner/handoffs/handoff_tombstoned",
              f.ownerToken,
            )
          ).status,
          404,
        );

        const malformed = path.join(
          vaultPaths(f.root).handoffs,
          "handoff_malformed.json",
        );
        fs.writeFileSync(malformed, "{malformed", { mode: 0o600 });
        assert.eq(
          (await request(f.daemon, "/v1/owner/handoffs", f.ownerToken)).status,
          503,
        );
      } finally {
        await f.close();
      }
    },
    ["integration", "security"],
  );
});
