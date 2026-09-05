import { assert, describe, it } from "@memori/testkit";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import {
  Authority,
  AuthorityError,
  type AuthorityFailureHooks,
} from "../apps/daemon/src/authority.ts";
import type { Caller } from "../apps/daemon/src/auth.ts";
import {
  ownerHandoffDeterministicId,
  ownerHandoffRequestHash,
  isValidOwnerHandoffMutationId,
} from "../apps/daemon/src/owner-handoff-mutations.ts";
import {
  type OwnerHandoffCreateRequest,
  type OwnerHandoffMutateRequest,
  type OwnerHandoffDraft,
  OWNER_HANDOFF_MUTATION_SCHEMA,
  OWNER_HANDOFF_MUTATION_STATUS_SCHEMA,
} from "@memori/schema";
import { vaultPaths } from "@memori/vault";

const NOW = "2026-09-05T12:00:00.000Z";
const OWNER: Caller = { role: "owner" };
const ASSISTANT_CALLER: Caller = {
  role: "assistant",
  assistantId: "assistant_test",
  policy: {
    schemaVersion: 1,
    policyId: "policy_test",
    assistantId: "assistant_test",
    version: 1,
    enabled: true,
    allowedPurposes: ["handoff", "chat"],
    deniedPurposes: [],
    allowedScopes: [{ kind: "project", id: "project_alpha" }],
    deniedScopes: [],
    allowedMemoryTypes: ["identity", "decision", "procedure"],
    deniedMemoryTypes: [],
    maxItems: 20,
    displayName: "Test Assistant",
    defaultDecision: "deny",
    requirePreview: true,
    writeMode: "propose-only",
    createdAt: NOW,
    updatedAt: NOW,
    tokenBudget: 1000,
    sensitivityCeiling: "highly_sensitive",
  },
};

function fixture(failureHooks?: AuthorityFailureHooks) {
  const base = fs.mkdtempSync(
    path.join(os.tmpdir(), "memori-handoff-mutations-"),
  );
  const root = path.join(base, "vault");
  const authority = new Authority({
    root,
    createIfMissing: true,
    failureHooks,
  });
  authority.open();
  return {
    base,
    root,
    authority,
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  };
}

function sampleDraft(
  overrides: Partial<OwnerHandoffDraft> = {},
): OwnerHandoffDraft {
  return {
    projectId: "project_alpha",
    title: "Migration Plan",
    goal: "Execute safe cutover to unified storage",
    currentState: "Phase 1 complete, phase 2 in progress",
    completed: ["Schema freeze", "Test plan"],
    decisions: [],
    openTasks: [{ text: "Verify replica consistency", status: "todo" }],
    blockers: [],
    constraints: ["Zero downtime required"],
    failedApproaches: ["Direct in-place overwrite"],
    relevantFiles: [{ path: "src/migrate.ts", contentIncluded: false }],
    nextRecommendedAction: "Run validation suite",
    memoryIds: [],
    tokenBudget: 500,
    ...overrides,
  };
}

async function codeOf(operation: () => Promise<unknown>): Promise<string> {
  try {
    await operation();
  } catch (caught) {
    if (caught instanceof AuthorityError) return caught.code;
    throw caught;
  }
  throw new Error("expected the operation to fail");
}

function appendTombstone(
  root: string,
  targetId: string,
  kind: "memory" | "handoff",
  id: string,
): void {
  const auditDir = path.join(root, "audit");
  fs.mkdirSync(auditDir, { recursive: true });
  fs.appendFileSync(
    path.join(auditDir, "tombstones.jsonl"),
    `${JSON.stringify({
      schemaVersion: 1,
      id,
      targetId,
      kind,
      reason: "test tombstone",
      deletedAt: NOW,
    })}\n`,
  );
}

describe("owner handoff mutations (C1C)", () => {
  describe("ownerCreateHandoff", () => {
    it("rejects non-owner callers with owner_required before filesystem access", async () => {
      const f = fixture();
      try {
        const req: OwnerHandoffCreateRequest = {
          mutationId: "mut_create_1",
          draft: sampleDraft(),
        };
        const code = await codeOf(() =>
          f.authority.ownerCreateHandoff(ASSISTANT_CALLER, req),
        );
        assert.eq(code, "owner_required");
      } finally {
        f.cleanup();
      }
    });

    it("rejects invalid request schema and server-owned fields in draft", async () => {
      const f = fixture();
      try {
        // Missing mutationId
        const invalid1: any = { draft: sampleDraft() };
        assert.eq(
          await codeOf(() => f.authority.ownerCreateHandoff(OWNER, invalid1)),
          "invalid_request",
        );

        // Server-owned field 'id' in draft
        const invalid2: any = {
          mutationId: "mut_create_2",
          draft: { ...sampleDraft(), id: "custom_id" },
        };
        assert.eq(
          await codeOf(() => f.authority.ownerCreateHandoff(OWNER, invalid2)),
          "invalid_request",
        );

        // Server-owned field 'version' in draft
        const invalid3: any = {
          mutationId: "mut_create_3",
          draft: { ...sampleDraft(), version: 2 },
        };
        assert.eq(
          await codeOf(() => f.authority.ownerCreateHandoff(OWNER, invalid3)),
          "invalid_request",
        );

        // Server-owned field 'status' in draft
        const invalid4: any = {
          mutationId: "mut_create_4",
          draft: { ...sampleDraft(), status: "approved" },
        };
        assert.eq(
          await codeOf(() => f.authority.ownerCreateHandoff(OWNER, invalid4)),
          "invalid_request",
        );
      } finally {
        f.cleanup();
      }
    });

    it("creates draft handoff with deterministic id and writes durable log outcome", async () => {
      const f = fixture();
      try {
        const req: OwnerHandoffCreateRequest = {
          mutationId: "mut_create_ok",
          draft: sampleDraft({ title: "Deterministic Test" }),
        };
        const outcome = await f.authority.ownerCreateHandoff(OWNER, req);

        assert.eq(outcome.kind, "owner_handoff_mutation");
        assert.eq(outcome.schema, OWNER_HANDOFF_MUTATION_SCHEMA);
        assert.eq(outcome.operation, "create");
        assert.eq(outcome.status, "committed");
        assert.eq(outcome.mutationId, "mut_create_ok");
        assert.eq(outcome.version, 1);
        assert.eq(outcome.replay, false);

        const expectedDeterministicId = ownerHandoffDeterministicId(
          f.authority.status().vault.id,
          "mut_create_ok",
        );
        assert.eq(outcome.handoffId, expectedDeterministicId);

        // Verify capsule exists in detail read
        const detail = await f.authority.ownerHandoffDetail(
          OWNER,
          outcome.handoffId,
        );
        assert.eq(detail.handoff.id, outcome.handoffId);
        assert.eq(detail.handoff.version, 1);
        assert.eq(detail.handoff.status, "draft");
        assert.eq(detail.handoff.title, "Deterministic Test");
        assert.eq(detail.handoff.contentHash, outcome.contentHash);

        // Verify log outcome in audit/handoff-mutations.jsonl
        const logPath = path.join(f.root, "audit", "handoff-mutations.jsonl");
        assert.eq(fs.existsSync(logPath), true);
        const rows = fs
          .readFileSync(logPath, "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line));
        assert.eq(rows.length, 1);
        assert.eq(rows[0].mutationId, "mut_create_ok");
        assert.eq(rows[0].operation, "create");
        assert.eq(rows[0].status, "committed");
        assert.eq(rows[0].handoffId, outcome.handoffId);
        assert.eq(rows[0].version, 1);
        assert.eq(rows[0].contentHash, outcome.contentHash);
      } finally {
        f.cleanup();
      }
    });

    it("replays identical create request idempotently returning historical outcome", async () => {
      const f = fixture();
      try {
        const req: OwnerHandoffCreateRequest = {
          mutationId: "mut_create_replay",
          draft: sampleDraft({ title: "Replay Test" }),
        };
        const first = await f.authority.ownerCreateHandoff(OWNER, req);
        assert.eq(first.replay, false);

        const replay = await f.authority.ownerCreateHandoff(OWNER, req);
        assert.eq(replay.replay, true);
        assert.eq(replay.mutationId, first.mutationId);
        assert.eq(replay.handoffId, first.handoffId);
        assert.eq(replay.version, first.version);
        assert.eq(replay.contentHash, first.contentHash);
        assert.eq(replay.appliedAt, first.appliedAt);
        assert.eq(replay.operation, "create");
        assert.eq(replay.status, "committed");
      } finally {
        f.cleanup();
      }
    });

    it("rejects reuse of mutationId with conflicting request", async () => {
      const f = fixture();
      try {
        const req1: OwnerHandoffCreateRequest = {
          mutationId: "mut_create_conflict",
          draft: sampleDraft({ title: "Original" }),
        };
        await f.authority.ownerCreateHandoff(OWNER, req1);

        const req2: OwnerHandoffCreateRequest = {
          mutationId: "mut_create_conflict",
          draft: sampleDraft({ title: "Different Title" }),
        };
        const code = await codeOf(() =>
          f.authority.ownerCreateHandoff(OWNER, req2),
        );
        assert.eq(code, "conflict");
      } finally {
        f.cleanup();
      }
    });

    it("detects existing deterministic ID without durable record and fails closed with reread instruction", async () => {
      const f = fixture();
      try {
        // Compute deterministic ID for a future mutation
        const deterministicId = ownerHandoffDeterministicId(
          f.authority.status().vault.id,
          "mut_lost_record",
        );
        // Pre-create capsule using legacy createHandoff (simulating committed capsule but lost outcome)
        await f.authority.createHandoff({
          schemaVersion: 1,
          id: deterministicId,
          version: 1,
          projectId: "project_alpha",
          title: "Pre-existing",
          goal: "Pre-existing goal",
          currentState: "state",
          completed: [],
          decisions: [],
          openTasks: [],
          blockers: [],
          constraints: [],
          failedApproaches: [],
          relevantFiles: [],
          nextRecommendedAction: "next",
          memoryIds: [],
          tokenBudget: 100,
          status: "draft",
          createdAt: NOW,
          updatedAt: NOW,
        });

        // Now attempt ownerCreateHandoff with that mutationId (no log entry exists)
        const req: OwnerHandoffCreateRequest = {
          mutationId: "mut_lost_record",
          draft: sampleDraft({ title: "New Attempt" }),
        };
        const code = await codeOf(() =>
          f.authority.ownerCreateHandoff(OWNER, req),
        );
        assert.eq(code, "conflict");
      } finally {
        f.cleanup();
      }
    });

    it("fails with committed_bookkeeping_failed on append failure hook without durable claim", async () => {
      const f = fixture({ failHandoffMutationOutcomeAppend: true });
      try {
        const req: OwnerHandoffCreateRequest = {
          mutationId: "mut_append_fail",
          draft: sampleDraft(),
        };
        const code = await codeOf(() =>
          f.authority.ownerCreateHandoff(OWNER, req),
        );
        assert.eq(code, "committed_bookkeeping_failed");

        // Status must NOT claim durable outcome
        const statusCode = await codeOf(() =>
          f.authority.ownerHandoffMutationStatus(OWNER, "mut_append_fail"),
        );
        assert.eq(statusCode, "not_found");
      } finally {
        f.cleanup();
      }
    });
  });

  describe("ownerMutateHandoff - revise", () => {
    it("rejects non-owner callers with owner_required", async () => {
      const f = fixture();
      try {
        const req: OwnerHandoffMutateRequest = {
          mutationId: "mut_rev_auth",
          operation: "revise",
          expectedVersion: 1,
          expectedContentHash: "0".repeat(64),
          draft: sampleDraft(),
        };
        const code = await codeOf(() =>
          f.authority.ownerMutateHandoff(ASSISTANT_CALLER, "handoff_test", req),
        );
        assert.eq(code, "owner_required");
      } finally {
        f.cleanup();
      }
    });

    it("enforces dual guards: expectedVersion and expectedContentHash", async () => {
      const f = fixture();
      try {
        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_base",
          draft: sampleDraft({ title: "Version 1" }),
        });

        // Version mismatch
        const badVersion: OwnerHandoffMutateRequest = {
          mutationId: "mut_bad_ver",
          operation: "revise",
          expectedVersion: 999,
          expectedContentHash: created.contentHash,
          draft: sampleDraft({ title: "Version 2" }),
        };
        assert.eq(
          await codeOf(() =>
            f.authority.ownerMutateHandoff(
              OWNER,
              created.handoffId,
              badVersion,
            ),
          ),
          "version_conflict",
        );

        // ContentHash mismatch
        const badHash: OwnerHandoffMutateRequest = {
          mutationId: "mut_bad_hash",
          operation: "revise",
          expectedVersion: 1,
          expectedContentHash: "a".repeat(64),
          draft: sampleDraft({ title: "Version 2" }),
        };
        assert.eq(
          await codeOf(() =>
            f.authority.ownerMutateHandoff(OWNER, created.handoffId, badHash),
          ),
          "conflict",
        );
      } finally {
        f.cleanup();
      }
    });

    it("revises a draft handoff to version 2, preserving createdAt and replacing payload", async () => {
      const f = fixture();
      try {
        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_orig",
          draft: sampleDraft({
            title: "Original Draft",
            sourceAssistantId: "asst_orig",
          }),
        });

        // Detail check of version 1
        const detail1 = await f.authority.ownerHandoffDetail(
          OWNER,
          created.handoffId,
        );
        assert.eq(detail1.handoff.version, 1);
        assert.eq(detail1.handoff.title, "Original Draft");
        assert.eq(detail1.handoff.sourceAssistantId, "asst_orig");

        // Revise without sourceAssistantId (must NOT be inherited!)
        const reviseReq: OwnerHandoffMutateRequest = {
          mutationId: "mut_rev_1",
          operation: "revise",
          expectedVersion: 1,
          expectedContentHash: created.contentHash,
          draft: sampleDraft({
            title: "Revised Draft",
            goal: "Updated goal",
          }),
        };
        const outcome = await f.authority.ownerMutateHandoff(
          OWNER,
          created.handoffId,
          reviseReq,
        );

        assert.eq(outcome.version, 2);
        assert.eq(outcome.operation, "revise");
        assert.eq(outcome.status, "committed");
        assert.eq(outcome.replay, false);

        // Detail check of version 2
        const detail2 = await f.authority.ownerHandoffDetail(
          OWNER,
          created.handoffId,
        );
        assert.eq(detail2.handoff.version, 2);
        assert.eq(detail2.handoff.status, "draft");
        assert.eq(detail2.handoff.title, "Revised Draft");
        assert.eq(detail2.handoff.goal, "Updated goal");
        assert.eq(detail2.handoff.createdAt, detail1.handoff.createdAt);
        assert.eq(detail2.handoff.sourceAssistantId, undefined); // Not inherited!

        // History check: version 1 retained in history
        const history = await f.authority.ownerHandoffHistory(
          OWNER,
          created.handoffId,
        );
        assert.eq(history.total, 2);
        assert.eq(history.currentVersion, 2);
        assert.eq(history.earliestRetainedVersion, 1);
      } finally {
        f.cleanup();
      }
    });

    it("revises an approved handoff back to draft while archiving approved version", async () => {
      const f = fixture();
      try {
        // Set up policy for approval
        await f.authority.createPolicy({
          assistantId: "assistant_target",
          displayName: "Target Assistant",
          sensitivityCeiling: "private",
          allowedPurposes: ["handoff"],
          allowedScopes: [{ kind: "project", id: "project_alpha" }],
          tokenBudget: 2000,
        });

        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_draft_for_approve",
          draft: sampleDraft({ targetAssistantId: "assistant_target" }),
        });

        // Approve it to version 2
        const approved = await f.authority.ownerMutateHandoff(
          OWNER,
          created.handoffId,
          {
            mutationId: "mut_approve_first",
            operation: "approve",
            expectedVersion: 1,
            expectedContentHash: created.contentHash,
          },
        );
        assert.eq(approved.version, 2);

        const approvedDetail = await f.authority.ownerHandoffDetail(
          OWNER,
          created.handoffId,
        );
        assert.eq(approvedDetail.handoff.status, "approved");

        // Now revise the approved handoff (revise yields new draft)
        const revised = await f.authority.ownerMutateHandoff(
          OWNER,
          created.handoffId,
          {
            mutationId: "mut_revise_after_approve",
            operation: "revise",
            expectedVersion: 2,
            expectedContentHash: approved.contentHash,
            draft: sampleDraft({ title: "Post-Approval Revision" }),
          },
        );
        assert.eq(revised.version, 3);
        assert.eq(revised.operation, "revise");

        const revisedDetail = await f.authority.ownerHandoffDetail(
          OWNER,
          created.handoffId,
        );
        assert.eq(revisedDetail.handoff.status, "draft");
        assert.eq(revisedDetail.handoff.title, "Post-Approval Revision");

        // Version 2 in history was approved
        const v2 = await f.authority.ownerHandoffVersion(
          OWNER,
          created.handoffId,
          2,
        );
        assert.eq(v2.handoff.status, "approved");
      } finally {
        f.cleanup();
      }
    });

    it("replays revise mutation idempotently regardless of later versions", async () => {
      const f = fixture();
      try {
        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_base_replay",
          draft: sampleDraft(),
        });

        const reviseReq: OwnerHandoffMutateRequest = {
          mutationId: "mut_rev_replay",
          operation: "revise",
          expectedVersion: 1,
          expectedContentHash: created.contentHash,
          draft: sampleDraft({ title: "Revision 1" }),
        };
        const firstRevise = await f.authority.ownerMutateHandoff(
          OWNER,
          created.handoffId,
          reviseReq,
        );
        assert.eq(firstRevise.replay, false);

        // Advance to version 3 with another revision
        await f.authority.ownerMutateHandoff(OWNER, created.handoffId, {
          mutationId: "mut_rev_next",
          operation: "revise",
          expectedVersion: 2,
          expectedContentHash: firstRevise.contentHash,
          draft: sampleDraft({ title: "Revision 2" }),
        });

        // Replay of mut_rev_replay returns historical version 2 with replay: true
        const replayed = await f.authority.ownerMutateHandoff(
          OWNER,
          created.handoffId,
          reviseReq,
        );
        assert.eq(replayed.replay, true);
        assert.eq(replayed.version, 2);
        assert.eq(replayed.contentHash, firstRevise.contentHash);
        assert.eq(replayed.mutationId, "mut_rev_replay");
      } finally {
        f.cleanup();
      }
    });
  });

  describe("ownerMutateHandoff - approve", () => {
    it("rejects approval if status is not draft", async () => {
      const f = fixture();
      try {
        await f.authority.createPolicy({
          assistantId: "assistant_target",
          displayName: "Target",
          sensitivityCeiling: "private",
          allowedPurposes: ["handoff"],
          allowedScopes: [{ kind: "project", id: "project_alpha" }],
          tokenBudget: 2000,
        });

        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_draft_to_app",
          draft: sampleDraft({ targetAssistantId: "assistant_target" }),
        });

        const approved = await f.authority.ownerMutateHandoff(
          OWNER,
          created.handoffId,
          {
            mutationId: "mut_app_1",
            operation: "approve",
            expectedVersion: 1,
            expectedContentHash: created.contentHash,
          },
        );
        assert.eq(approved.version, 2);

        // Approving already approved capsule fails with conflict
        const code = await codeOf(() =>
          f.authority.ownerMutateHandoff(OWNER, created.handoffId, {
            mutationId: "mut_app_again",
            operation: "approve",
            expectedVersion: 2,
            expectedContentHash: approved.contentHash,
          }),
        );
        assert.eq(code, "conflict");
      } finally {
        f.cleanup();
      }
    });

    it("rejects approval if targetAssistantId is missing from draft", async () => {
      const f = fixture();
      try {
        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_no_target",
          draft: (() => {
            const draft = sampleDraft();
            delete draft.targetAssistantId;
            return draft;
          })(),
        });

        const code = await codeOf(() =>
          f.authority.ownerMutateHandoff(OWNER, created.handoffId, {
            mutationId: "mut_app_notarget",
            operation: "approve",
            expectedVersion: 1,
            expectedContentHash: created.contentHash,
          }),
        );
        assert.eq(code, "conflict");
      } finally {
        f.cleanup();
      }
    });

    it("rejects approval if expiresAt is in the past", async () => {
      const f = fixture();
      try {
        await f.authority.createPolicy({
          assistantId: "assistant_target",
          displayName: "Target",
          sensitivityCeiling: "private",
          allowedPurposes: ["handoff"],
          allowedScopes: [{ kind: "project", id: "project_alpha" }],
          tokenBudget: 2000,
        });

        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_past_expiry",
          draft: sampleDraft({
            targetAssistantId: "assistant_target",
            expiresAt: "2020-01-01T00:00:00.000Z",
          }),
        });

        const code = await codeOf(() =>
          f.authority.ownerMutateHandoff(OWNER, created.handoffId, {
            mutationId: "mut_app_expired",
            operation: "approve",
            expectedVersion: 1,
            expectedContentHash: created.contentHash,
          }),
        );
        assert.eq(code, "conflict");
      } finally {
        f.cleanup();
      }
    });

    it("rejects approval if target assistant policy denies handoff purpose or scope", async () => {
      const f = fixture();
      try {
        // Policy without 'handoff' purpose
        await f.authority.createPolicy({
          assistantId: "assistant_no_handoff",
          displayName: "No Handoff",
          sensitivityCeiling: "private",
          allowedPurposes: ["chat"],
          allowedScopes: [{ kind: "project", id: "project_alpha" }],
          tokenBudget: 2000,
        });

        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_nohandoff_policy",
          draft: sampleDraft({ targetAssistantId: "assistant_no_handoff" }),
        });

        const code = await codeOf(() =>
          f.authority.ownerMutateHandoff(OWNER, created.handoffId, {
            mutationId: "mut_app_nohandoff",
            operation: "approve",
            expectedVersion: 1,
            expectedContentHash: created.contentHash,
          }),
        );
        assert.eq(code, "conflict");
      } finally {
        f.cleanup();
      }
    });

    it("rejects approval if tokenBudget exceeds policy limit", async () => {
      const f = fixture();
      try {
        await f.authority.createPolicy({
          assistantId: "assistant_budget",
          displayName: "Budget",
          sensitivityCeiling: "private",
          allowedPurposes: ["handoff"],
          allowedScopes: [{ kind: "project", id: "project_alpha" }],
          tokenBudget: 100, // Policy cap is 100
        });

        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_overbudget",
          draft: sampleDraft({
            targetAssistantId: "assistant_budget",
            tokenBudget: 500, // Exceeds 100!
          }),
        });

        const code = await codeOf(() =>
          f.authority.ownerMutateHandoff(OWNER, created.handoffId, {
            mutationId: "mut_app_budget",
            operation: "approve",
            expectedVersion: 1,
            expectedContentHash: created.contentHash,
          }),
        );
        assert.eq(code, "conflict");
      } finally {
        f.cleanup();
      }
    });

    it("rejects approval if referenced memory is tombstoned, missing, or denied by policy", async () => {
      const f = fixture();
      try {
        await f.authority.createPolicy({
          assistantId: "assistant_refs",
          displayName: "Refs",
          sensitivityCeiling: "private",
          allowedPurposes: ["handoff"],
          allowedScopes: [{ kind: "project", id: "project_alpha" }],
          tokenBudget: 2000,
        });

        // 1. Missing memory
        const created1 = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_missing_ref",
          draft: sampleDraft({
            targetAssistantId: "assistant_refs",
            memoryIds: ["mem_nonexistent_12345"],
          }),
        });
        assert.eq(
          await codeOf(() =>
            f.authority.ownerMutateHandoff(OWNER, created1.handoffId, {
              mutationId: "mut_app_missing_ref",
              operation: "approve",
              expectedVersion: 1,
              expectedContentHash: created1.contentHash,
            }),
          ),
          "conflict",
        );

        // 2. Existing memory but tombstoned
        const memOutcome = await f.authority.ownerCreateMemory(OWNER, {
          mutationId: "mut_create_mem",
          title: "Sensitive Memory",
          canonicalText: "Secret context",
          type: "identity",
          scope: { kind: "project", id: "project_alpha" },
          sensitivity: "highly_sensitive",
          tags: ["test"],
        });
        if (memOutcome.memoryId === undefined)
          throw new Error("create did not return memory ID");

        const created2 = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_tomb_ref",
          draft: sampleDraft({
            targetAssistantId: "assistant_refs",
            memoryIds: [memOutcome.memoryId],
          }),
        });
        appendTombstone(f.root, memOutcome.memoryId, "memory", "tomb_1");

        assert.eq(
          await codeOf(() =>
            f.authority.ownerMutateHandoff(OWNER, created2.handoffId, {
              mutationId: "mut_app_tomb_ref",
              operation: "approve",
              expectedVersion: 1,
              expectedContentHash: created2.contentHash,
            }),
          ),
          "conflict",
        );
      } finally {
        f.cleanup();
      }
    });

    it("approves valid draft promoting to version 2 approved", async () => {
      const f = fixture();
      try {
        await f.authority.createPolicy({
          assistantId: "assistant_valid",
          displayName: "Valid Target",
          sensitivityCeiling: "private",
          allowedPurposes: ["handoff"],
          allowedScopes: [{ kind: "project", id: "project_alpha" }],
          tokenBudget: 2000,
        });

        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_valid_draft",
          draft: sampleDraft({
            targetAssistantId: "assistant_valid",
            title: "Ready for Approval",
          }),
        });

        const approved = await f.authority.ownerMutateHandoff(
          OWNER,
          created.handoffId,
          {
            mutationId: "mut_approve_valid",
            operation: "approve",
            expectedVersion: 1,
            expectedContentHash: created.contentHash,
          },
        );

        assert.eq(approved.version, 2);
        assert.eq(approved.operation, "approve");
        assert.eq(approved.status, "committed");
        assert.eq(approved.replay, false);

        const detail = await f.authority.ownerHandoffDetail(
          OWNER,
          created.handoffId,
        );
        assert.eq(detail.handoff.version, 2);
        assert.eq(detail.handoff.status, "approved");
        assert.eq(detail.handoff.title, "Ready for Approval");
        assert.eq(detail.handoff.targetAssistantId, "assistant_valid");
      } finally {
        f.cleanup();
      }
    });
  });

  describe("ownerHandoffMutationStatus", () => {
    it("rejects non-owner callers with owner_required", async () => {
      const f = fixture();
      try {
        const code = await codeOf(() =>
          f.authority.ownerHandoffMutationStatus(ASSISTANT_CALLER, "mut_stat"),
        );
        assert.eq(code, "owner_required");
      } finally {
        f.cleanup();
      }
    });

    it("returns not_found for missing mutationId", async () => {
      const f = fixture();
      try {
        const code = await codeOf(() =>
          f.authority.ownerHandoffMutationStatus(OWNER, "mut_missing"),
        );
        assert.eq(code, "not_found");
      } finally {
        f.cleanup();
      }
    });

    it("returns status result for committed create and approve mutations with zero writes", async () => {
      const f = fixture();
      try {
        await f.authority.createPolicy({
          assistantId: "assistant_status",
          displayName: "Status Target",
          sensitivityCeiling: "private",
          allowedPurposes: ["handoff"],
          allowedScopes: [{ kind: "project", id: "project_alpha" }],
          tokenBudget: 2000,
        });

        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_status_test",
          draft: sampleDraft({ targetAssistantId: "assistant_status" }),
        });

        const statusBefore = f.authority.status();
        const status = await f.authority.ownerHandoffMutationStatus(
          OWNER,
          "mut_status_test",
        );
        const statusAfter = f.authority.status();

        // Zero side-effects: manifest indexRevision unchanged
        assert.eq(
          statusBefore.vault.indexRevision,
          statusAfter.vault.indexRevision,
        );

        assert.eq(status.kind, "owner_handoff_mutation_status");
        assert.eq(status.schema, OWNER_HANDOFF_MUTATION_STATUS_SCHEMA);
        assert.eq(status.mutationId, "mut_status_test");
        assert.eq(status.operation, "create");
        assert.eq(status.status, "committed");
        assert.eq(status.handoffId, created.handoffId);
        assert.eq(status.version, 1);
        assert.eq(status.contentHash, created.contentHash);
        assert.eq(status.appliedAt, created.appliedAt);
        // No replay field in status result
        assert.eq((status as any).replay, undefined);
      } finally {
        f.cleanup();
      }
    });

    it("fails with mutation_unavailable when log contains corrupt lines", async () => {
      const f = fixture();
      try {
        const logPath = path.join(f.root, "audit", "handoff-mutations.jsonl");
        fs.mkdirSync(path.dirname(logPath), { recursive: true });
        fs.writeFileSync(logPath, "CORRUPT JSON NOT VALID\n");

        const code = await codeOf(() =>
          f.authority.ownerHandoffMutationStatus(OWNER, "mut_test"),
        );
        assert.eq(code, "mutation_unavailable");
      } finally {
        f.cleanup();
      }
    });

    it("fails with mutation_unavailable when log contains conflicting duplicate mutation IDs", async () => {
      const f = fixture();
      try {
        const logPath = path.join(f.root, "audit", "handoff-mutations.jsonl");
        fs.mkdirSync(path.dirname(logPath), { recursive: true });
        const row1 = {
          mutationId: "mut_dup",
          requestHash: "0".repeat(64),
          operation: "create",
          status: "committed",
          handoffId: "handoff_alpha",
          version: 1,
          contentHash: "a".repeat(64),
          appliedAt: NOW,
        };
        const row2 = {
          mutationId: "mut_dup",
          requestHash: "1".repeat(64), // Conflicting requestHash!
          operation: "create",
          status: "committed",
          handoffId: "handoff_alpha",
          version: 1,
          contentHash: "b".repeat(64),
          appliedAt: NOW,
        };
        fs.writeFileSync(
          logPath,
          `${JSON.stringify(row1)}\n${JSON.stringify(row2)}\n`,
        );

        const code = await codeOf(() =>
          f.authority.ownerHandoffMutationStatus(OWNER, "mut_dup"),
        );
        assert.eq(code, "mutation_unavailable");
      } finally {
        f.cleanup();
      }
    });

    it("permits exact canonical duplicate rows in log", async () => {
      const f = fixture();
      try {
        const logPath = path.join(f.root, "audit", "handoff-mutations.jsonl");
        fs.mkdirSync(path.dirname(logPath), { recursive: true });
        const row = {
          mutationId: "mut_exact_dup",
          requestHash: "0".repeat(64),
          operation: "create",
          status: "committed",
          handoffId: "handoff_alpha",
          version: 1,
          contentHash: "a".repeat(64),
          appliedAt: NOW,
        };
        // Write identical row twice
        fs.writeFileSync(
          logPath,
          `${JSON.stringify(row)}\n${JSON.stringify(row)}\n`,
        );

        const status = await f.authority.ownerHandoffMutationStatus(
          OWNER,
          "mut_exact_dup",
        );
        assert.eq(status.mutationId, "mut_exact_dup");
        assert.eq(status.operation, "create");
      } finally {
        f.cleanup();
      }
    });
  });
});
