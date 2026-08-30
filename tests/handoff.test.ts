import { describe, it, assert } from "@memori/testkit";
import {
  capsuleContentHash,
  nextCapsuleVersion,
  capsuleIsDeliverable,
  capsuleDiff,
} from "@memori/core";
import type { HandoffCapsuleV1 } from "@memori/schema";
import {
  handoffCapsuleContentHash,
  validateHandoffCapsule,
} from "@memori/schema";
import { isoNow } from "./helpers.ts";

function basePayload(
  status: HandoffCapsuleV1["status"] = "draft",
  expiresAt?: string,
): Omit<HandoffCapsuleV1, "contentHash"> {
  const p: Omit<HandoffCapsuleV1, "contentHash"> = {
    schemaVersion: 1,
    id: "cap_1",
    version: 1,
    projectId: "proj_x",
    title: "X migration",
    goal: "finish X",
    currentState: "in progress",
    completed: [],
    decisions: [],
    openTasks: [{ text: "do Y", status: "todo" }],
    blockers: [],
    constraints: [],
    failedApproaches: [],
    relevantFiles: [{ path: "src/x.ts", contentIncluded: false }],
    nextRecommendedAction: "review",
    memoryIds: [],
    tokenBudget: 1000,
    status,
    createdAt: isoNow(),
    updatedAt: isoNow(),
  };
  if (expiresAt !== undefined) p.expiresAt = expiresAt;
  return p;
}
function makeCapsule(
  status: HandoffCapsuleV1["status"] = "draft",
  expiresAt?: string,
): HandoffCapsuleV1 {
  const p = basePayload(status, expiresAt);
  return { ...p, contentHash: capsuleContentHash({ ...p }) };
}

describe(
  "handoff capsule versioning & delivery",
  () => {
    it("bumps version and recomputes content hash on change", () => {
      let cap = makeCapsule();
      assert.eq(cap.version, 1);
      cap = nextCapsuleVersion(
        cap,
        { goal: "finish X v2" },
        "2026-02-01T00:00:00.000Z",
      );
      assert.eq(cap.version, 2, "version increments");
      const h1 = capsuleContentHash(makeCapsule());
      const h2 = capsuleContentHash(makeCapsule("draft"));
      assert.eq(h1, h2, "identical base payloads hash identically");
      const changed = { ...basePayload() } as Omit<
        HandoffCapsuleV1,
        "contentHash"
      >;
      changed.goal = "different";
      assert.ok(
        h1 !== capsuleContentHash({ ...changed }),
        "content change => new hash",
      );
    });

    it("diff reports what changed", () => {
      const cap = makeCapsule();
      const cap2 = nextCapsuleVersion(
        cap,
        { nextRecommendedAction: "ship it" },
        "2026-02-01T00:00:00.000Z",
      );
      const d = capsuleDiff(cap, cap2);
      assert.ok(
        d.added.some((l) => l.includes("ship it")),
        "added line present",
      );
    });

    it("only approved & unexpired capsules are deliverable", () => {
      const draft = makeCapsule("draft");
      assert.ok(
        !capsuleIsDeliverable(draft, isoNow()),
        "draft is not deliverable",
      );
      const approved = makeCapsule("approved", "2030-01-01T00:00:00.000Z");
      assert.ok(
        capsuleIsDeliverable(approved, isoNow()),
        "approved unexpired is deliverable",
      );
      const expired = makeCapsule("approved", "2020-01-01T00:00:00.000Z");
      assert.ok(
        !capsuleIsDeliverable(expired, isoNow()),
        "expired capsule is not deliverable",
      );
      const exactBoundary = makeCapsule("approved", isoNow());
      assert.ok(
        !capsuleIsDeliverable(exactBoundary, isoNow()),
        "a capsule expires at the exact expiry boundary",
      );
    });

    it("strictly validates canonical handoffs before persistence or delivery", () => {
      const valid = makeCapsule("approved", "2030-01-01T00:00:00.000Z");
      const validated = validateHandoffCapsule(valid);
      assert.eq(validated.contentHash, valid.contentHash);
      assert.eq(validated.id, valid.id);
      assert.eq(validated.expiresAt, valid.expiresAt);

      const withHash = (
        mutate: (candidate: Record<string, unknown>) => void,
      ): unknown => {
        const candidate = JSON.parse(JSON.stringify(valid)) as Record<
          string,
          unknown
        >;
        mutate(candidate);
        candidate.contentHash = handoffCapsuleContentHash(candidate);
        return candidate;
      };
      const invalid: unknown[] = [
        withHash((candidate) => {
          candidate.unknownField = true;
        }),
        withHash((candidate) => {
          const tasks = candidate.openTasks as Array<Record<string, unknown>>;
          tasks[0]!.status = 42;
        }),
        withHash((candidate) => {
          const tasks = candidate.openTasks as Array<Record<string, unknown>>;
          tasks[0]!.unknownField = "rejected";
        }),
        withHash((candidate) => {
          candidate.id = "../unsafe";
        }),
        withHash((candidate) => {
          candidate.updatedAt = "not-a-date";
        }),
        withHash((candidate) => {
          candidate.currentState = "x".repeat(16_001);
        }),
        withHash((candidate) => {
          candidate.blockers = Array.from({ length: 100 }, () =>
            "x".repeat(3000),
          );
        }),
        withHash((candidate) => {
          candidate.version = 0;
        }),
        withHash((candidate) => {
          candidate.tokenBudget = 20_001;
        }),
        withHash((candidate) => {
          candidate.memoryIds = ["mem_one", "mem_one"];
        }),
        withHash((candidate) => {
          candidate.decisions = [
            {
              decision: "duplicate evidence",
              memoryIds: ["mem_one", "mem_one"],
            },
          ];
        }),
        withHash((candidate) => {
          candidate.relevantFiles = [
            { path: "../secret", contentIncluded: false },
          ];
        }),
        withHash((candidate) => {
          candidate.relevantFiles = [
            { path: "src/x.ts", contentIncluded: true },
          ];
        }),
      ];
      for (const candidate of invalid) {
        assert.throws(() => {
          void validateHandoffCapsule(candidate);
        });
      }
    });
  },
  ["unit", "integration"],
);
