import { assert, describe, it } from "@memori/testkit";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { Authority, AuthorityError } from "../apps/daemon/src/authority.ts";
import type { Caller } from "../apps/daemon/src/auth.ts";
import { vaultPaths } from "@memori/vault";
import type { HandoffCapsuleV1 } from "@memori/schema";

import { makePolicy } from "./helpers.ts";

const NOW = "2026-09-05T12:00:00.000Z";
const OWNER: Caller = { role: "owner" };

function input(
  id: string,
  version: number,
  marker: string,
  overrides: {
    projectId?: string;
    title?: string;
    status?: HandoffCapsuleV1["status"];
  } = {},
) {
  return {
    schemaVersion: 1 as const,
    id,
    version,
    projectId: overrides.projectId ?? "project_reads",
    title: overrides.title ?? `${marker} title`,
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
    status: overrides.status ?? ("approved" as const),
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function fixture() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "memori-handoff-reads-"));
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

function inventory(directory: string): string {
  const walk = (target: string): unknown =>
    fs
      .readdirSync(target, { withFileTypes: true })
      .sort((left, right) => (left.name < right.name ? -1 : 1))
      .map((entry) => {
        const child = path.join(target, entry.name);
        return entry.isDirectory()
          ? [entry.name, walk(child)]
          : [entry.name, fs.readFileSync(child).toString("base64")];
      });
  return JSON.stringify(walk(directory));
}

async function codeOf(operation: () => Promise<unknown>): Promise<string> {
  try {
    await operation();
  } catch (caught) {
    if (caught instanceof AuthorityError) return caught.code;
    throw caught;
  }
  throw new Error("expected the read to fail");
}

function appendHandoffTombstone(
  root: string,
  targetId: string,
  kind: "memory" | "handoff",
  id: string,
): void {
  fs.appendFileSync(
    path.join(root, "audit", "tombstones.jsonl"),
    `${JSON.stringify({
      schemaVersion: 1,
      id,
      targetId,
      kind,
      reason: "reads fixture",
      deletedAt: NOW,
    })}\n`,
  );
}

describe("owner handoff authority reads", () => {
  it("lists bounded ascending summaries and pages with bound cursors", async () => {
    const f = fixture();
    try {
      const zulu = await f.authority.createHandoff(
        input("handoff_Zulu", 4, "ZULU"),
      );
      const alpha: HandoffCapsuleV1[] = [];
      for (const version of [1, 2, 3])
        alpha.push(
          await f.authority.createHandoff(
            input("handoff_alpha", version, `V${version}`),
          ),
        );
      const beta = await f.authority.createHandoff(
        input("handoff_beta", 1, "BETA"),
      );

      const page1 = await f.authority.ownerHandoffList(OWNER, { limit: 2 });
      assert.eq(page1.total, 3);
      assert.eq(
        page1.handoffs.map((row) => row.id),
        ["handoff_Zulu", "handoff_alpha"],
      );
      assert.eq(page1.truncated, true);
      assert.ok(page1.nextCursor !== undefined);
      assert.eq(page1.contentIncluded, false);
      for (const row of page1.handoffs) {
        assert.eq(
          Object.keys(row).sort(),
          [
            "contentHash",
            "createdAt",
            "id",
            "projectId",
            "status",
            "title",
            "tokenBudget",
            "updatedAt",
            "version",
          ],
          "summary rows carry exactly the wire fields",
        );
      }
      assert.eq(
        page1.handoffs.map((row) => row.title),
        ["ZULU title", "V3 title"],
      );

      const page2 = await f.authority.ownerHandoffList(OWNER, {
        limit: 2,
        cursor: page1.nextCursor,
      });
      assert.eq(
        page2.handoffs.map((row) => row.id),
        ["handoff_beta"],
      );
      assert.eq(page2.total, 3);
      assert.eq(page2.truncated, false);
      assert.eq(Object.hasOwn(page2, "nextCursor"), false);

      const whole = await f.authority.ownerHandoffList(OWNER, {});
      assert.eq(whole.total, 3);
      assert.eq(whole.truncated, false);
      assert.eq(
        whole.handoffs.map((row) => row.contentHash),
        [zulu.contentHash, alpha[2]!.contentHash, beta.contentHash],
      );
    } finally {
      f.cleanup();
    }
  });

  it("filters by exact status and project, and matches query on title only", async () => {
    const f = fixture();
    try {
      await f.authority.createHandoff(
        input("handoff_filter_a", 1, "ALPHA", { status: "draft" }),
      );
      await f.authority.createHandoff(
        input("handoff_filter_b", 1, "BETA", {
          projectId: "project_other",
          title: "Needle in a haystack",
        }),
      );

      const drafts = await f.authority.ownerHandoffList(OWNER, {
        status: "draft",
      });
      assert.eq(
        drafts.handoffs.map((row) => row.id),
        ["handoff_filter_a"],
      );

      const other = await f.authority.ownerHandoffList(OWNER, {
        projectId: "project_other",
      });
      assert.eq(
        other.handoffs.map((row) => row.id),
        ["handoff_filter_b"],
      );

      const titled = await f.authority.ownerHandoffList(OWNER, {
        query: "Needle",
      });
      assert.eq(
        titled.handoffs.map((row) => row.id),
        ["handoff_filter_b"],
      );

      const caseSensitive = await f.authority.ownerHandoffList(OWNER, {
        query: "needle",
      });
      assert.eq(caseSensitive.handoffs.length, 0);

      // Query never matches capsule content, only the title.
      const content = await f.authority.ownerHandoffList(OWNER, {
        query: "goal",
      });
      assert.eq(content.handoffs.length, 0);
    } finally {
      f.cleanup();
    }
  });

  it("discloses the exact current and retained version capsules", async () => {
    const f = fixture();
    try {
      const versions: HandoffCapsuleV1[] = [];
      for (const version of [1, 2, 3])
        versions.push(
          await f.authority.createHandoff(
            input("handoff_detail", version, `V${version}`),
          ),
        );

      const detail = await f.authority.ownerHandoffDetail(
        OWNER,
        "handoff_detail",
      );
      assert.eq(detail.kind, "owner_handoff_detail");
      assert.eq(detail.contentIncluded, true);
      assert.eq(detail.handoff.version, 3);
      assert.eq(detail.handoff.goal, "V3 goal");
      assert.eq(detail.handoff.contentHash, versions[2]!.contentHash);

      const history = await f.authority.ownerHandoffHistory(
        OWNER,
        "handoff_detail",
      );
      assert.eq(history.currentVersion, 3);
      assert.eq(history.earliestRetainedVersion, 1);
      assert.eq(history.continuity, "contiguous_from_earliest_retained");
      assert.eq(history.total, 3);
      assert.eq(history.truncated, false);
      assert.eq(
        history.versions.map((row) => row.version),
        [3, 2, 1],
      );
      assert.eq(
        history.versions.map((row) => row.isCurrent),
        [true, false, false],
      );
      assert.eq(history.versions[0]!.contentHash, versions[2]!.contentHash);
      assert.eq(history.versions[2]!.contentHash, versions[0]!.contentHash);

      const retained = await f.authority.ownerHandoffVersion(
        OWNER,
        "handoff_detail",
        2,
      );
      assert.eq(retained.contentIncluded, true);
      assert.eq(retained.version, 2);
      assert.eq(retained.handoff.version, 2);
      assert.eq(retained.handoff.goal, "V2 goal");
      assert.eq(retained.handoff.contentHash, versions[1]!.contentHash);

      assert.eq(
        await codeOf(() =>
          f.authority.ownerHandoffVersion(OWNER, "handoff_detail", 4),
        ),
        "not_found",
      );
      assert.eq(
        await codeOf(() => f.authority.ownerHandoffDetail(OWNER, "handoff_no")),
        "not_found",
      );
      assert.eq(
        await codeOf(() =>
          f.authority.ownerHandoffHistory(OWNER, "handoff_no"),
        ),
        "not_found",
      );
    } finally {
      f.cleanup();
    }
  });

  it("pages history from the current version down to the retained baseline", async () => {
    const f = fixture();
    try {
      for (const version of [1, 2, 3, 4])
        await f.authority.createHandoff(
          input("handoff_pages", version, `V${version}`),
        );

      const page1 = await f.authority.ownerHandoffHistory(
        OWNER,
        "handoff_pages",
        { limit: 2 },
      );
      assert.eq(page1.total, 4);
      assert.eq(
        page1.versions.map((row) => row.version),
        [4, 3],
      );
      assert.eq(page1.truncated, true);
      assert.ok(page1.nextCursor !== undefined);

      const page2 = await f.authority.ownerHandoffHistory(
        OWNER,
        "handoff_pages",
        { limit: 2, cursor: page1.nextCursor },
      );
      assert.eq(
        page2.versions.map((row) => row.version),
        [2, 1],
      );
      assert.eq(page2.truncated, false);
      assert.eq(Object.hasOwn(page2, "nextCursor"), false);
      assert.eq(
        page2.versions.map((row) => row.isCurrent),
        [false, false],
      );
    } finally {
      f.cleanup();
    }
  });

  it("rejects stale, cross-operation, mismatched-filter, and tampered cursors", async () => {
    const f = fixture();
    try {
      for (const id of [
        "handoff_cursor_a",
        "handoff_cursor_b",
        "handoff_cursor_c",
      ])
        await f.authority.createHandoff(input(id, 1, id.toUpperCase()));
      await f.authority.createHandoff(input("handoff_cursor_a", 2, "REVISED"));

      const page1 = await f.authority.ownerHandoffList(OWNER, { limit: 2 });
      assert.ok(page1.nextCursor !== undefined);

      // A different limit or an added filter rebinds the request.
      assert.eq(
        await codeOf(() =>
          f.authority.ownerHandoffList(OWNER, {
            limit: 3,
            cursor: page1.nextCursor,
          }),
        ),
        "invalid_cursor",
      );
      assert.eq(
        await codeOf(() =>
          f.authority.ownerHandoffList(OWNER, {
            limit: 2,
            status: "approved",
            cursor: page1.nextCursor,
          }),
        ),
        "invalid_cursor",
      );

      // A history cursor never unlocks a list page.
      const history = await f.authority.ownerHandoffHistory(
        OWNER,
        "handoff_cursor_a",
        { limit: 1 },
      );
      assert.ok(history.nextCursor !== undefined);
      assert.eq(
        await codeOf(() =>
          f.authority.ownerHandoffList(OWNER, {
            cursor: history.nextCursor,
          }),
        ),
        "invalid_cursor",
      );

      // Tampered body, tampered mac, and non-token garbage all fail.
      const parts = page1.nextCursor!.split(".");
      assert.eq(parts.length, 2);
      const [body = "", mac = ""] = parts;
      const flippedBody = `${body.slice(0, -2)}${body.slice(-2) === "AA" ? "BB" : "AA"}.${mac}`;
      assert.eq(
        await codeOf(() =>
          f.authority.ownerHandoffList(OWNER, {
            limit: 2,
            cursor: flippedBody,
          }),
        ),
        "invalid_cursor",
      );
      const flippedMac = `${body}.${mac.slice(0, -2)}${mac.slice(-2) === "AA" ? "BB" : "AA"}`;
      assert.eq(
        await codeOf(() =>
          f.authority.ownerHandoffList(OWNER, { limit: 2, cursor: flippedMac }),
        ),
        "invalid_cursor",
      );
      assert.eq(
        await codeOf(() =>
          f.authority.ownerHandoffList(OWNER, {
            limit: 2,
            cursor: "not-a-cursor",
          }),
        ),
        "invalid_cursor",
      );

      // A changed source invalidates even an untampered cursor.
      await f.authority.createHandoff(input("handoff_cursor_d", 1, "DELTA"));
      assert.eq(
        await codeOf(() =>
          f.authority.ownerHandoffList(OWNER, {
            limit: 2,
            cursor: page1.nextCursor,
          }),
        ),
        "invalid_cursor",
      );

      // A new current version invalidates history cursors the same way.
      const stale = await f.authority.ownerHandoffHistory(
        OWNER,
        "handoff_cursor_a",
        { limit: 1 },
      );
      assert.ok(stale.nextCursor !== undefined);
      await f.authority.createHandoff(input("handoff_cursor_a", 3, "REPLACED"));
      assert.eq(
        await codeOf(() =>
          f.authority.ownerHandoffHistory(OWNER, "handoff_cursor_a", {
            limit: 1,
            cursor: stale.nextCursor,
          }),
        ),
        "invalid_cursor",
      );
    } finally {
      f.cleanup();
    }
  });

  it("hides tombstoned capsules everywhere and rebinds cursors", async () => {
    const f = fixture();
    try {
      for (const id of ["handoff_tomb_a", "handoff_tomb_b", "handoff_tomb_c"])
        await f.authority.createHandoff(input(id, 1, id.toUpperCase()));

      const bound = await f.authority.ownerHandoffList(OWNER, { limit: 2 });
      assert.ok(bound.nextCursor !== undefined);

      appendHandoffTombstone(
        f.root,
        "handoff_tomb_a",
        "handoff",
        "tomb_reads_1",
      );

      const after = await f.authority.ownerHandoffList(OWNER, {});
      assert.eq(after.total, 2);
      assert.eq(
        after.handoffs.map((row) => row.id),
        ["handoff_tomb_b", "handoff_tomb_c"],
      );
      assert.eq(
        await codeOf(() =>
          f.authority.ownerHandoffDetail(OWNER, "handoff_tomb_a"),
        ),
        "not_found",
      );
      assert.eq(
        await codeOf(() =>
          f.authority.ownerHandoffHistory(OWNER, "handoff_tomb_a"),
        ),
        "not_found",
      );
      assert.eq(
        await codeOf(() =>
          f.authority.ownerHandoffVersion(OWNER, "handoff_tomb_a", 1),
        ),
        "not_found",
      );
      assert.eq(
        await codeOf(() =>
          f.authority.ownerHandoffList(OWNER, {
            limit: 2,
            cursor: bound.nextCursor,
          }),
        ),
        "invalid_cursor",
      );

      // Only handoff-kind tombstones hide capsules or rebind cursors.
      const rebound = await f.authority.ownerHandoffList(OWNER, { limit: 1 });
      assert.ok(rebound.nextCursor !== undefined);
      appendHandoffTombstone(
        f.root,
        "handoff_tomb_b",
        "memory",
        "tomb_reads_2",
      );
      const continued = await f.authority.ownerHandoffList(OWNER, {
        limit: 1,
        cursor: rebound.nextCursor,
      });
      assert.eq(
        continued.handoffs.map((row) => row.id),
        ["handoff_tomb_c"],
      );
    } finally {
      f.cleanup();
    }
  });

  it("fails closed on malformed current and history sources without writing", async () => {
    const f = fixture();
    try {
      for (const version of [1, 2])
        await f.authority.createHandoff(
          input("handoff_broken", version, `V${version}`),
        );

      fs.writeFileSync(path.join(vaultPaths(f.root).handoffs, "bad.json"), "{");
      const before = inventory(f.root);
      assert.eq(
        await codeOf(() => f.authority.ownerHandoffList(OWNER, {})),
        "memory_unavailable",
      );
      assert.eq(
        await codeOf(() =>
          f.authority.ownerHandoffDetail(OWNER, "handoff_broken"),
        ),
        "memory_unavailable",
      );
      assert.eq(
        await codeOf(() =>
          f.authority.ownerHandoffHistory(OWNER, "handoff_broken"),
        ),
        "history_unavailable",
      );
      assert.eq(
        await codeOf(() =>
          f.authority.ownerHandoffVersion(OWNER, "handoff_broken", 1),
        ),
        "history_unavailable",
      );
      assert.eq(inventory(f.root), before, "failed reads mutated storage");

      fs.unlinkSync(path.join(vaultPaths(f.root).handoffs, "bad.json"));
      fs.writeFileSync(
        path.join(vaultPaths(f.root).historyHandoffs, "handoff_broken.v1.json"),
        JSON.stringify({
          ...(await f.authority.ownerHandoffVersion(OWNER, "handoff_broken", 1))
            .handoff,
          goal: "CONFLICTING ARCHIVE",
        }),
      );
      assert.eq(
        await codeOf(() =>
          f.authority.ownerHandoffHistory(OWNER, "handoff_broken"),
        ),
        "history_unavailable",
      );
    } finally {
      f.cleanup();
    }
  });

  it("performs successful reads with zero writes", async () => {
    const f = fixture();
    try {
      for (const version of [1, 2])
        await f.authority.createHandoff(
          input("handoff_quiet", version, `V${version}`),
        );
      const before = inventory(f.root);
      await f.authority.ownerHandoffList(OWNER, { limit: 1 });
      await f.authority.ownerHandoffDetail(OWNER, "handoff_quiet");
      await f.authority.ownerHandoffHistory(OWNER, "handoff_quiet", {
        limit: 1,
      });
      await f.authority.ownerHandoffVersion(OWNER, "handoff_quiet", 1);
      assert.eq(inventory(f.root), before, "reads appended receipts or events");
    } finally {
      f.cleanup();
    }
  });

  it("requires the owner caller and validates identifiers before access", async () => {
    const f = fixture();
    try {
      await f.authority.createHandoff(input("handoff_gate", 1, "GATE"));
      const assistant: Caller = {
        role: "assistant",
        assistantId: "assistant_reads",
        policy: makePolicy({ assistantId: "assistant_reads" }),
      };
      assert.eq(
        await codeOf(() => f.authority.ownerHandoffList(assistant, {})),
        "owner_required",
      );
      assert.eq(
        await codeOf(() =>
          f.authority.ownerHandoffDetail(assistant, "handoff_gate"),
        ),
        "owner_required",
      );
      assert.eq(
        await codeOf(() =>
          f.authority.ownerHandoffHistory(assistant, "handoff_gate"),
        ),
        "owner_required",
      );
      assert.eq(
        await codeOf(() =>
          f.authority.ownerHandoffVersion(assistant, "handoff_gate", 1),
        ),
        "owner_required",
      );

      assert.eq(
        await codeOf(() => f.authority.ownerHandoffDetail(OWNER, "../escape")),
        "invalid_request",
      );
      assert.eq(
        await codeOf(() => f.authority.ownerHandoffDetail(OWNER, "owner")),
        "invalid_request",
      );
      assert.eq(
        await codeOf(() => f.authority.ownerHandoffDetail(OWNER, "tmp_hidden")),
        "invalid_request",
      );
      assert.eq(
        await codeOf(() =>
          f.authority.ownerHandoffVersion(OWNER, "handoff_gate", 0),
        ),
        "invalid_request",
      );
      assert.eq(
        await codeOf(() => f.authority.ownerHandoffList(OWNER, { limit: 0 })),
        "invalid_request",
      );
      assert.eq(
        await codeOf(() =>
          f.authority.ownerHandoffHistory(OWNER, "handoff_gate", {
            limit: 101,
          }),
        ),
        "invalid_request",
      );
    } finally {
      f.cleanup();
    }
  });

  it("returns an empty list for a vault with no handoffs", async () => {
    const f = fixture();
    try {
      const empty = await f.authority.ownerHandoffList(OWNER, {});
      assert.eq(empty.total, 0);
      assert.eq(empty.handoffs, []);
      assert.eq(empty.truncated, false);
    } finally {
      f.cleanup();
    }
  });
});
