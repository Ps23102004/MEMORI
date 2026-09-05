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
import { ownerHandoffDeterministicId } from "../apps/daemon/src/owner-handoff-mutations.ts";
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

interface FixtureOptions {
  failureHooks?: AuthorityFailureHooks;
  now?: () => string;
}

function fixture(options: FixtureOptions = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "memori-handoff-sec-"));
  const root = path.join(base, "vault");
  let currentClock = options.now ?? (() => NOW);
  const authority = new Authority({
    root,
    createIfMissing: true,
    failureHooks: options.failureHooks,
    now: () => currentClock(),
  });
  authority.open();
  return {
    base,
    root,
    authority,
    setClock(fn: () => string): void {
      currentClock = fn;
    },
    cleanup(): void {
      fs.rmSync(base, { recursive: true, force: true });
    },
  };
}

function sampleDraft(
  overrides: Partial<OwnerHandoffDraft> = {},
): OwnerHandoffDraft {
  return {
    projectId: "project_alpha",
    title: "Security Handoff Plan",
    goal: "Execute safe isolated handoff cutover",
    currentState: "Draft stage ready for policy evaluation",
    completed: ["Boundary review", "Classification check"],
    decisions: [],
    openTasks: [{ text: "Verify policy authorization", status: "todo" }],
    blockers: [],
    constraints: ["Fail closed on unauthorized access"],
    failedApproaches: ["Bypassing policy gate"],
    relevantFiles: [
      { path: "apps/daemon/src/authority.ts", contentIncluded: false },
    ],
    nextRecommendedAction: "Evaluate target policy compliance",
    memoryIds: [],
    tokenBudget: 500,
    ...overrides,
  };
}

async function errorOf(
  operation: () => Promise<unknown>,
): Promise<AuthorityError> {
  try {
    await operation();
  } catch (caught) {
    if (caught instanceof AuthorityError) return caught;
    throw caught;
  }
  throw new Error("expected operation to fail with AuthorityError");
}

function assertSafeErrorMessage(
  error: AuthorityError,
  sensitiveStrings: string[],
): void {
  for (const str of sensitiveStrings) {
    assert.ok(
      !error.message.includes(str),
      `Security violation: error message leaked sensitive string "${str}"`,
    );
  }
}

function appendTombstone(
  root: string,
  targetId: string,
  kind: "memory" | "handoff",
  id: string,
  deletedAt = NOW,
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
      reason: "security test tombstone",
      deletedAt,
    })}\n`,
  );
}

describe("owner handoff mutation security (C1C)", () => {
  describe("Group 1: Target Policy Gate: Disabled Policy Denied (Zero References)", () => {
    it("rejects approval when target assistant policy is disabled, even with zero memory references", async () => {
      const f = fixture();
      try {
        await f.authority.createPolicy({
          assistantId: "asst_disabled_static",
          displayName: "Disabled Assistant",
          sensitivityCeiling: "private",
          enabled: false,
          allowedPurposes: ["handoff"],
          allowedScopes: [{ kind: "project", id: "project_alpha" }],
          tokenBudget: 2000,
        });

        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_create_dis_static",
          draft: sampleDraft({
            targetAssistantId: "asst_disabled_static",
            title: "SuperSecretDisabledPlanTitle",
            memoryIds: [],
            decisions: [],
          }),
        });
        assert.eq(created.version, 1);
        assert.eq(created.status, "committed");

        const err = await errorOf(() =>
          f.authority.ownerMutateHandoff(OWNER, created.handoffId, {
            mutationId: "mut_app_dis_static",
            operation: "approve",
            expectedVersion: 1,
            expectedContentHash: created.contentHash,
          }),
        );
        assert.eq(err.code, "conflict");
        assertSafeErrorMessage(err, [
          "SuperSecretDisabledPlanTitle",
          "SuperSecret",
        ]);

        const detail = await f.authority.ownerHandoffDetail(
          OWNER,
          created.handoffId,
        );
        assert.eq(detail.handoff.version, 1);
        assert.eq(detail.handoff.status, "draft");
        assert.eq(detail.handoff.contentHash, created.contentHash);
      } finally {
        f.cleanup();
      }
    });

    it("rejects approval when target assistant policy is dynamically disabled after draft creation", async () => {
      const f = fixture();
      try {
        await f.authority.createPolicy({
          assistantId: "asst_disabled_dynamic",
          displayName: "Dynamic Disabled Assistant",
          sensitivityCeiling: "private",
          enabled: true,
          allowedPurposes: ["handoff"],
          allowedScopes: [{ kind: "project", id: "project_alpha" }],
          tokenBudget: 2000,
        });

        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_create_dis_dyn",
          draft: sampleDraft({
            targetAssistantId: "asst_disabled_dynamic",
            memoryIds: [],
            decisions: [],
          }),
        });
        assert.eq(created.version, 1);

        await f.authority.ownerMutateAssistantProfile(
          OWNER,
          "asst_disabled_dynamic",
          {
            mutationId: "mut_prof_disable",
            operation: "disable",
            expectedPolicyVersion: 1,
          },
        );

        const err = await errorOf(() =>
          f.authority.ownerMutateHandoff(OWNER, created.handoffId, {
            mutationId: "mut_app_dis_dyn",
            operation: "approve",
            expectedVersion: 1,
            expectedContentHash: created.contentHash,
          }),
        );
        assert.eq(err.code, "conflict");

        const detail = await f.authority.ownerHandoffDetail(
          OWNER,
          created.handoffId,
        );
        assert.eq(detail.handoff.version, 1);
        assert.eq(detail.handoff.status, "draft");
      } finally {
        f.cleanup();
      }
    });
  });

  describe("Group 2: Target Policy Gate: Expired Policy Denied (Zero References)", () => {
    it("rejects approval when target assistant policy is expired before approval, even with zero references", async () => {
      const f = fixture();
      try {
        await f.authority.createPolicy({
          assistantId: "asst_expired_static",
          displayName: "Expired Assistant",
          sensitivityCeiling: "private",
          enabled: true,
          allowedPurposes: ["handoff"],
          allowedScopes: [{ kind: "project", id: "project_alpha" }],
          tokenBudget: 2000,
        });

        await f.authority.ownerMutateAssistantProfile(
          OWNER,
          "asst_expired_static",
          {
            mutationId: "mut_set_exp_static",
            operation: "set_expiry",
            expectedPolicyVersion: 1,
            expiresAt: "2026-09-05T10:00:00.000Z",
          },
        );

        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_create_exp_static",
          draft: sampleDraft({
            targetAssistantId: "asst_expired_static",
            title: "ConfidentialExpiredPlanTitle",
            memoryIds: [],
          }),
        });

        const err = await errorOf(() =>
          f.authority.ownerMutateHandoff(OWNER, created.handoffId, {
            mutationId: "mut_app_exp_static",
            operation: "approve",
            expectedVersion: 1,
            expectedContentHash: created.contentHash,
          }),
        );
        assert.eq(err.code, "conflict");
        assertSafeErrorMessage(err, [
          "ConfidentialExpiredPlanTitle",
          "ConfidentialExpired",
        ]);

        const detail = await f.authority.ownerHandoffDetail(
          OWNER,
          created.handoffId,
        );
        assert.eq(detail.handoff.version, 1);
        assert.eq(detail.handoff.status, "draft");
      } finally {
        f.cleanup();
      }
    });

    it("rejects approval after injected clock advances past target assistant policy expiry", async () => {
      const f = fixture();
      try {
        await f.authority.createPolicy({
          assistantId: "asst_clock_expiry",
          displayName: "Clock Expiry Assistant",
          sensitivityCeiling: "private",
          enabled: true,
          allowedPurposes: ["handoff"],
          allowedScopes: [{ kind: "project", id: "project_alpha" }],
          tokenBudget: 2000,
        });

        await f.authority.ownerMutateAssistantProfile(
          OWNER,
          "asst_clock_expiry",
          {
            mutationId: "mut_set_clock_exp",
            operation: "set_expiry",
            expectedPolicyVersion: 1,
            expiresAt: "2026-09-05T12:30:00.000Z",
          },
        );

        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_create_clock_exp",
          draft: sampleDraft({
            targetAssistantId: "asst_clock_expiry",
            memoryIds: [],
          }),
        });

        f.setClock(() => "2026-09-05T13:00:00.000Z");

        const err = await errorOf(() =>
          f.authority.ownerMutateHandoff(OWNER, created.handoffId, {
            mutationId: "mut_app_clock_exp",
            operation: "approve",
            expectedVersion: 1,
            expectedContentHash: created.contentHash,
          }),
        );
        assert.eq(err.code, "conflict");

        const detail = await f.authority.ownerHandoffDetail(
          OWNER,
          created.handoffId,
        );
        assert.eq(detail.handoff.version, 1);
        assert.eq(detail.handoff.status, "draft");
      } finally {
        f.cleanup();
      }
    });
  });

  describe("Group 3: Target Policy Scope and Purpose Authorization Gate", () => {
    it("rejects approval when handoff projectId does not match target assistant allowed scopes", async () => {
      const f = fixture();
      try {
        await f.authority.createPolicy({
          assistantId: "asst_scope_mismatch",
          displayName: "Finance Only Assistant",
          sensitivityCeiling: "private",
          enabled: true,
          allowedPurposes: ["handoff"],
          allowedScopes: [{ kind: "project", id: "project_finance" }],
          tokenBudget: 2000,
        });

        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_scope_mismatch_draft",
          draft: sampleDraft({
            projectId: "project_alpha",
            targetAssistantId: "asst_scope_mismatch",
            memoryIds: [],
          }),
        });

        const err = await errorOf(() =>
          f.authority.ownerMutateHandoff(OWNER, created.handoffId, {
            mutationId: "mut_app_scope_mismatch",
            operation: "approve",
            expectedVersion: 1,
            expectedContentHash: created.contentHash,
          }),
        );
        assert.eq(err.code, "conflict");

        const detail = await f.authority.ownerHandoffDetail(
          OWNER,
          created.handoffId,
        );
        assert.eq(detail.handoff.version, 1);
        assert.eq(detail.handoff.status, "draft");
      } finally {
        f.cleanup();
      }
    });

    it("rejects approval when target assistant policy omits 'handoff' purpose", async () => {
      const f = fixture();
      try {
        await f.authority.createPolicy({
          assistantId: "asst_no_handoff_purpose",
          displayName: "Chat Only Assistant",
          sensitivityCeiling: "private",
          enabled: true,
          allowedPurposes: ["chat", "review"],
          allowedScopes: [{ kind: "project", id: "project_alpha" }],
          tokenBudget: 2000,
        });

        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_no_handoff_draft",
          draft: sampleDraft({
            targetAssistantId: "asst_no_handoff_purpose",
            memoryIds: [],
          }),
        });

        const err = await errorOf(() =>
          f.authority.ownerMutateHandoff(OWNER, created.handoffId, {
            mutationId: "mut_app_no_handoff",
            operation: "approve",
            expectedVersion: 1,
            expectedContentHash: created.contentHash,
          }),
        );
        assert.eq(err.code, "conflict");

        const detail = await f.authority.ownerHandoffDetail(
          OWNER,
          created.handoffId,
        );
        assert.eq(detail.handoff.version, 1);
        assert.eq(detail.handoff.status, "draft");
      } finally {
        f.cleanup();
      }
    });

    it("rejects approval when draft tokenBudget exceeds target assistant policy limit", async () => {
      const f = fixture();
      try {
        await f.authority.createPolicy({
          assistantId: "asst_budget_capped",
          displayName: "Budget Capped Assistant",
          sensitivityCeiling: "private",
          enabled: true,
          allowedPurposes: ["handoff"],
          allowedScopes: [{ kind: "project", id: "project_alpha" }],
          tokenBudget: 300,
        });

        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_budget_exceeded_draft",
          draft: sampleDraft({
            targetAssistantId: "asst_budget_capped",
            tokenBudget: 800,
            memoryIds: [],
          }),
        });

        const err = await errorOf(() =>
          f.authority.ownerMutateHandoff(OWNER, created.handoffId, {
            mutationId: "mut_app_budget_exceeded",
            operation: "approve",
            expectedVersion: 1,
            expectedContentHash: created.contentHash,
          }),
        );
        assert.eq(err.code, "conflict");

        const detail = await f.authority.ownerHandoffDetail(
          OWNER,
          created.handoffId,
        );
        assert.eq(detail.handoff.version, 1);
        assert.eq(detail.handoff.status, "draft");
      } finally {
        f.cleanup();
      }
    });
  });

  describe("Group 4: Reference Classification & Sensitivity Boundaries", () => {
    it("rejects approval referencing highly_sensitive memory when target policy has normal ceiling", async () => {
      const f = fixture();
      try {
        await f.authority.createPolicy({
          assistantId: "asst_normal_ceiling",
          displayName: "Normal Ceiling Assistant",
          sensitivityCeiling: "normal",
          enabled: true,
          allowedPurposes: ["handoff"],
          allowedScopes: [{ kind: "project", id: "project_alpha" }],
          allowedMemoryTypes: ["identity", "decision", "procedure"],
          tokenBudget: 2000,
        });

        const memOutcome = await f.authority.ownerCreateMemory(OWNER, {
          mutationId: "mut_mem_hs_secret",
          title: "Root Key Material",
          canonicalText: "EXTREMELY_CONFIDENTIAL_KEY_STREAM_XYZ99",
          type: "identity",
          scope: { kind: "project", id: "project_alpha" },
          sensitivity: "highly_sensitive",
          tags: ["crypto"],
        });
        if (memOutcome.memoryId === undefined) {
          throw new Error("memoryId must be defined");
        }
        const memId: string = memOutcome.memoryId;

        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_draft_hs_ref",
          draft: sampleDraft({
            targetAssistantId: "asst_normal_ceiling",
            memoryIds: [memId],
          }),
        });

        const err = await errorOf(() =>
          f.authority.ownerMutateHandoff(OWNER, created.handoffId, {
            mutationId: "mut_app_hs_ref",
            operation: "approve",
            expectedVersion: 1,
            expectedContentHash: created.contentHash,
          }),
        );
        assert.eq(err.code, "conflict");
        assertSafeErrorMessage(err, [
          "EXTREMELY_CONFIDENTIAL_KEY_STREAM_XYZ99",
          "XYZ99",
        ]);

        const detail = await f.authority.ownerHandoffDetail(
          OWNER,
          created.handoffId,
        );
        assert.eq(detail.handoff.version, 1);
        assert.eq(detail.handoff.status, "draft");
      } finally {
        f.cleanup();
      }
    });

    it("rejects approval when decision embedded reference memory type is disallowed by target policy", async () => {
      const f = fixture();
      try {
        await f.authority.createPolicy({
          assistantId: "asst_typed_ceiling",
          displayName: "Identity Only Assistant",
          sensitivityCeiling: "normal",
          enabled: true,
          allowedPurposes: ["handoff"],
          allowedScopes: [{ kind: "project", id: "project_alpha" }],
          allowedMemoryTypes: ["identity"],
          tokenBudget: 2000,
        });

        const memOutcome = await f.authority.ownerCreateMemory(OWNER, {
          mutationId: "mut_mem_disallowed_type",
          title: "Runbook Step",
          canonicalText: "Step 1: Execute manual cluster reconfiguration",
          type: "procedure",
          scope: { kind: "project", id: "project_alpha" },
          sensitivity: "normal",
          tags: ["ops"],
        });
        if (memOutcome.memoryId === undefined) {
          throw new Error("memoryId must be defined");
        }
        const memId: string = memOutcome.memoryId;

        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_draft_decision_ref",
          draft: sampleDraft({
            targetAssistantId: "asst_typed_ceiling",
            memoryIds: [],
            decisions: [
              {
                decision: "Perform manual failover",
                memoryIds: [memId],
              },
            ],
          }),
        });

        const err = await errorOf(() =>
          f.authority.ownerMutateHandoff(OWNER, created.handoffId, {
            mutationId: "mut_app_decision_ref",
            operation: "approve",
            expectedVersion: 1,
            expectedContentHash: created.contentHash,
          }),
        );
        assert.eq(err.code, "conflict");

        const detail = await f.authority.ownerHandoffDetail(
          OWNER,
          created.handoffId,
        );
        assert.eq(detail.handoff.version, 1);
        assert.eq(detail.handoff.status, "draft");
      } finally {
        f.cleanup();
      }
    });
  });

  describe("Group 5: Integrity Gate: Absent Then Injected Tombstones Block Approval", () => {
    it("blocks approval if referenced memory is tombstoned after draft creation", async () => {
      const f = fixture();
      try {
        await f.authority.createPolicy({
          assistantId: "asst_tomb_race",
          displayName: "Tombstone Race Assistant",
          sensitivityCeiling: "private",
          enabled: true,
          allowedPurposes: ["handoff"],
          allowedScopes: [{ kind: "project", id: "project_alpha" }],
          tokenBudget: 2000,
        });

        const memOutcome = await f.authority.ownerCreateMemory(OWNER, {
          mutationId: "mut_mem_active_first",
          title: "Active Context",
          canonicalText: "Active context to be deleted post draft",
          type: "identity",
          scope: { kind: "project", id: "project_alpha" },
          sensitivity: "normal",
          tags: ["race"],
        });
        if (memOutcome.memoryId === undefined) {
          throw new Error("memoryId must be defined");
        }
        const memId: string = memOutcome.memoryId;

        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_draft_tomb_race",
          draft: sampleDraft({
            targetAssistantId: "asst_tomb_race",
            memoryIds: [memId],
          }),
        });
        assert.eq(created.version, 1);

        appendTombstone(f.root, memId, "memory", "tomb_mem_race_1");

        const err = await errorOf(() =>
          f.authority.ownerMutateHandoff(OWNER, created.handoffId, {
            mutationId: "mut_app_tomb_race",
            operation: "approve",
            expectedVersion: 1,
            expectedContentHash: created.contentHash,
          }),
        );
        assert.eq(err.code, "conflict");

        const detail = await f.authority.ownerHandoffDetail(
          OWNER,
          created.handoffId,
        );
        assert.eq(detail.handoff.version, 1);
        assert.eq(detail.handoff.status, "draft");
      } finally {
        f.cleanup();
      }
    });

    it("blocks approval if draft handoff itself is tombstoned after creation", async () => {
      const f = fixture();
      try {
        await f.authority.createPolicy({
          assistantId: "asst_handoff_tomb",
          displayName: "Handoff Tombstone Assistant",
          sensitivityCeiling: "private",
          enabled: true,
          allowedPurposes: ["handoff"],
          allowedScopes: [{ kind: "project", id: "project_alpha" }],
          tokenBudget: 2000,
        });

        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_draft_to_be_tombstoned",
          draft: sampleDraft({
            targetAssistantId: "asst_handoff_tomb",
            memoryIds: [],
          }),
        });
        assert.eq(created.version, 1);

        appendTombstone(f.root, created.handoffId, "handoff", "tomb_handoff_1");

        const err = await errorOf(() =>
          f.authority.ownerMutateHandoff(OWNER, created.handoffId, {
            mutationId: "mut_app_after_tomb",
            operation: "approve",
            expectedVersion: 1,
            expectedContentHash: created.contentHash,
          }),
        );
        assert.eq(err.code, "not_found");

        const detailErr = await errorOf(() =>
          f.authority.ownerHandoffDetail(OWNER, created.handoffId),
        );
        assert.eq(detailErr.code, "not_found");
      } finally {
        f.cleanup();
      }
    });

    it("rejects draft creation if deterministic handoff ID is pre-tombstoned", async () => {
      const f = fixture();
      try {
        const vaultId = f.authority.status().vault.id;
        const pretombMutationId = "mut_pretomb_create_reject";
        const deterministicId = ownerHandoffDeterministicId(
          vaultId,
          pretombMutationId,
        );

        appendTombstone(f.root, deterministicId, "handoff", "tomb_pre_1");

        const err = await errorOf(() =>
          f.authority.ownerCreateHandoff(OWNER, {
            mutationId: pretombMutationId,
            draft: sampleDraft({ title: "Pretombstoned Draft" }),
          }),
        );
        assert.eq(err.code, "conflict");

        const capsuleFile = path.join(
          vaultPaths(f.root).handoffs,
          `${deterministicId}.json`,
        );
        assert.eq(fs.existsSync(capsuleFile), false);
      } finally {
        f.cleanup();
      }
    });
  });

  describe("Group 6: Durability & Fail-Closed Semantics: Outcome Append Failures, Restarts & Corrupt Logs", () => {
    it("failHandoffMutationOutcomeAppend leaves capsule committed but outcome unknown; restart shows not_found and blocks duplicate create", async () => {
      const f = fixture({
        failureHooks: { failHandoffMutationOutcomeAppend: true },
      });
      try {
        const mutationId = "mut_append_fail_sec";
        const vaultId = f.authority.status().vault.id;
        const deterministicId = ownerHandoffDeterministicId(
          vaultId,
          mutationId,
        );

        const err = await errorOf(() =>
          f.authority.ownerCreateHandoff(OWNER, {
            mutationId,
            draft: sampleDraft({ title: "Bookkeeping Failure Capsule" }),
          }),
        );
        assert.eq(err.code, "committed_bookkeeping_failed");

        const restarted = new Authority({
          root: f.root,
          createIfMissing: false,
          now: () => NOW,
        });
        restarted.open();

        const statusErr = await errorOf(() =>
          restarted.ownerHandoffMutationStatus(OWNER, mutationId),
        );
        assert.eq(statusErr.code, "not_found");

        const detail = await restarted.ownerHandoffDetail(
          OWNER,
          deterministicId,
        );
        assert.eq(detail.handoff.version, 1);
        assert.eq(detail.handoff.status, "draft");
        assert.eq(detail.handoff.title, "Bookkeeping Failure Capsule");

        const duplicateErr = await errorOf(() =>
          restarted.ownerCreateHandoff(OWNER, {
            mutationId,
            draft: sampleDraft({ title: "Attacker Overwrite Attempt" }),
          }),
        );
        assert.eq(duplicateErr.code, "conflict");

        const history = await restarted.ownerHandoffHistory(
          OWNER,
          deterministicId,
        );
        assert.eq(history.total, 1);
      } finally {
        f.cleanup();
      }
    });

    it("restarted authority executes exact durable replay and rejects conflicting duplicate mutation IDs", async () => {
      const f = fixture();
      try {
        const mutationId = "mut_durable_replay_sec";
        const initialReq: OwnerHandoffCreateRequest = {
          mutationId,
          draft: sampleDraft({ title: "Durable Replay Title" }),
        };
        const firstOutcome = await f.authority.ownerCreateHandoff(
          OWNER,
          initialReq,
        );
        assert.eq(firstOutcome.replay, false);
        assert.eq(firstOutcome.status, "committed");

        const restarted = new Authority({
          root: f.root,
          createIfMissing: false,
          now: () => NOW,
        });
        restarted.open();

        const replayOutcome = await restarted.ownerCreateHandoff(
          OWNER,
          initialReq,
        );
        assert.eq(replayOutcome.replay, true);
        assert.eq(replayOutcome.mutationId, mutationId);
        assert.eq(replayOutcome.handoffId, firstOutcome.handoffId);
        assert.eq(replayOutcome.version, 1);
        assert.eq(replayOutcome.contentHash, firstOutcome.contentHash);
        assert.eq(replayOutcome.appliedAt, firstOutcome.appliedAt);

        const conflictReq: OwnerHandoffCreateRequest = {
          mutationId,
          draft: sampleDraft({ title: "Different Conflicting Title" }),
        };
        const conflictErr = await errorOf(() =>
          restarted.ownerCreateHandoff(OWNER, conflictReq),
        );
        assert.eq(conflictErr.code, "conflict");
      } finally {
        f.cleanup();
      }
    });

    it("corrupted outcomes log fails closed with mutation_unavailable without publishing new capsules", async () => {
      const f = fixture();
      try {
        const handoffsDir = vaultPaths(f.root).handoffs;
        const initialCapsules = fs.existsSync(handoffsDir)
          ? fs.readdirSync(handoffsDir).filter((e) => e.endsWith(".json"))
              .length
          : 0;

        const logPath = path.join(f.root, "audit", "handoff-mutations.jsonl");
        fs.mkdirSync(path.dirname(logPath), { recursive: true });
        fs.writeFileSync(logPath, "{corrupt-invalid-json-payload-line\n");

        const errCreate = await errorOf(() =>
          f.authority.ownerCreateHandoff(OWNER, {
            mutationId: "mut_on_corrupt_log",
            draft: sampleDraft(),
          }),
        );
        assert.eq(errCreate.code, "mutation_unavailable");

        const currentCapsules = fs.existsSync(handoffsDir)
          ? fs.readdirSync(handoffsDir).filter((e) => e.endsWith(".json"))
              .length
          : 0;
        assert.eq(currentCapsules, initialCapsules);

        const errStatus = await errorOf(() =>
          f.authority.ownerHandoffMutationStatus(OWNER, "mut_on_corrupt_log"),
        );
        assert.eq(errStatus.code, "mutation_unavailable");
      } finally {
        f.cleanup();
      }
    });
  });

  describe("Group 7: Non-Mutating Owner Status Reads and Historical Immutability Under Revision", () => {
    it("owner status and mutation status reads cause zero side-effects or vault deltas", async () => {
      const f = fixture();
      try {
        await f.authority.createPolicy({
          assistantId: "asst_status_clean",
          displayName: "Status Clean Target",
          sensitivityCeiling: "private",
          enabled: true,
          allowedPurposes: ["handoff"],
          allowedScopes: [{ kind: "project", id: "project_alpha" }],
          tokenBudget: 2000,
        });

        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_status_purity",
          draft: sampleDraft({ targetAssistantId: "asst_status_clean" }),
        });

        const statusBefore = f.authority.status();
        const manifestBefore = fs.readFileSync(
          path.join(f.root, "manifest.json"),
          "utf8",
        );
        const logPath = path.join(f.root, "audit", "handoff-mutations.jsonl");
        const logBefore = fs.readFileSync(logPath, "utf8");

        for (let i = 0; i < 5; i += 1) {
          f.authority.status();
          const mutStatus = await f.authority.ownerHandoffMutationStatus(
            OWNER,
            "mut_status_purity",
          );
          assert.eq(mutStatus.kind, "owner_handoff_mutation_status");
          assert.eq(mutStatus.schema, OWNER_HANDOFF_MUTATION_STATUS_SCHEMA);
          assert.eq(mutStatus.mutationId, "mut_status_purity");
          assert.eq(mutStatus.version, 1);
          assert.eq(mutStatus.status, "committed");
          assert.eq((mutStatus as any).replay, undefined);
        }

        const statusAfter = f.authority.status();
        const manifestAfter = fs.readFileSync(
          path.join(f.root, "manifest.json"),
          "utf8",
        );
        const logAfter = fs.readFileSync(logPath, "utf8");

        assert.eq(
          statusBefore.vault.indexRevision,
          statusAfter.vault.indexRevision,
        );
        assert.eq(statusBefore.counts, statusAfter.counts);
        assert.eq(manifestBefore, manifestAfter);
        assert.eq(logBefore, logAfter);
      } finally {
        f.cleanup();
      }
    });

    it("dual guards reject out-of-order mutations preserving current version intact", async () => {
      const f = fixture();
      try {
        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_guards_base",
          draft: sampleDraft({ title: "Guards Base V1" }),
        });

        const badVersionReq: OwnerHandoffMutateRequest = {
          mutationId: "mut_rev_bad_version",
          operation: "revise",
          expectedVersion: 42,
          expectedContentHash: created.contentHash,
          draft: sampleDraft({ title: "Attempt Bad Version" }),
        };
        const errVersion = await errorOf(() =>
          f.authority.ownerMutateHandoff(
            OWNER,
            created.handoffId,
            badVersionReq,
          ),
        );
        assert.eq(errVersion.code, "version_conflict");

        const badHashReq: OwnerHandoffMutateRequest = {
          mutationId: "mut_rev_bad_hash",
          operation: "revise",
          expectedVersion: 1,
          expectedContentHash: "0".repeat(64),
          draft: sampleDraft({ title: "Attempt Bad Hash" }),
        };
        const errHash = await errorOf(() =>
          f.authority.ownerMutateHandoff(OWNER, created.handoffId, badHashReq),
        );
        assert.eq(errHash.code, "conflict");

        const detail = await f.authority.ownerHandoffDetail(
          OWNER,
          created.handoffId,
        );
        assert.eq(detail.handoff.version, 1);
        assert.eq(detail.handoff.status, "draft");
        assert.eq(detail.handoff.contentHash, created.contentHash);
      } finally {
        f.cleanup();
      }
    });

    it("preserves historical approved version as strictly immutable after subsequent revision", async () => {
      const f = fixture();
      try {
        await f.authority.createPolicy({
          assistantId: "asst_immutability_target",
          displayName: "Immutability Target",
          sensitivityCeiling: "private",
          enabled: true,
          allowedPurposes: ["handoff"],
          allowedScopes: [{ kind: "project", id: "project_alpha" }],
          tokenBudget: 2000,
        });

        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_imm_draft_1",
          draft: sampleDraft({
            targetAssistantId: "asst_immutability_target",
            title: "Original Approved Milestone Plan",
            goal: "Deliver immutable milestone checkpoint",
          }),
        });

        const approved = await f.authority.ownerMutateHandoff(
          OWNER,
          created.handoffId,
          {
            mutationId: "mut_imm_approve_2",
            operation: "approve",
            expectedVersion: 1,
            expectedContentHash: created.contentHash,
          },
        );
        assert.eq(approved.version, 2);
        assert.eq(approved.operation, "approve");
        assert.eq(approved.status, "committed");

        const v2Record = await f.authority.ownerHandoffVersion(
          OWNER,
          created.handoffId,
          2,
        );
        assert.eq(v2Record.handoff.version, 2);
        assert.eq(v2Record.handoff.status, "approved");
        assert.eq(v2Record.handoff.title, "Original Approved Milestone Plan");
        assert.eq(v2Record.handoff.contentHash, approved.contentHash);
        const originalV2Snapshot = { ...v2Record.handoff };

        const revised = await f.authority.ownerMutateHandoff(
          OWNER,
          created.handoffId,
          {
            mutationId: "mut_imm_revise_3",
            operation: "revise",
            expectedVersion: 2,
            expectedContentHash: approved.contentHash,
            draft: sampleDraft({
              title: "Next Generation Draft Post Approval",
              goal: "Completely new follow-on goal",
            }),
          },
        );
        assert.eq(revised.version, 3);
        assert.eq(revised.operation, "revise");

        const detailV3 = await f.authority.ownerHandoffDetail(
          OWNER,
          created.handoffId,
        );
        assert.eq(detailV3.handoff.version, 3);
        assert.eq(detailV3.handoff.status, "draft");
        assert.eq(
          detailV3.handoff.title,
          "Next Generation Draft Post Approval",
        );

        const v2AfterRevise = await f.authority.ownerHandoffVersion(
          OWNER,
          created.handoffId,
          2,
        );
        assert.eq(v2AfterRevise.handoff.version, 2);
        assert.eq(v2AfterRevise.handoff.status, "approved");
        assert.eq(
          v2AfterRevise.handoff.title,
          "Original Approved Milestone Plan",
        );
        assert.eq(v2AfterRevise.handoff.goal, originalV2Snapshot.goal);
        assert.eq(
          v2AfterRevise.handoff.contentHash,
          originalV2Snapshot.contentHash,
        );
        assert.eq(
          v2AfterRevise.handoff.createdAt,
          originalV2Snapshot.createdAt,
        );
        assert.eq(
          v2AfterRevise.handoff.updatedAt,
          originalV2Snapshot.updatedAt,
        );

        const history = await f.authority.ownerHandoffHistory(
          OWNER,
          created.handoffId,
        );
        assert.eq(history.total, 3);
        assert.eq(history.currentVersion, 3);
        assert.eq(history.earliestRetainedVersion, 1);
      } finally {
        f.cleanup();
      }
    });
  });
});
