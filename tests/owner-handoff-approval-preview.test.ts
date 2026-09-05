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
  type OwnerHandoffDraft,
  type OwnerHandoffCreateRequest,
  type OwnerHandoffMutateRequest,
  type OwnerHandoffApprovalPreviewResult,
  OWNER_HANDOFF_APPROVAL_PREVIEW_SCHEMA,
  MAX_OWNER_HANDOFF_APPROVAL_PREVIEW_BYTES,
  validateOwnerHandoffApprovalPreviewResult,
  OwnerHandoffApprovalPreviewSchemaError,
} from "@memori/schema";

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

interface FixtureOptions {
  failureHooks?: AuthorityFailureHooks;
  now?: () => string;
}

function fixture(options: FixtureOptions = {}) {
  const base = fs.mkdtempSync(
    path.join(os.tmpdir(), "memori-handoff-preview-"),
  );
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
    title: "Preview Test Plan",
    goal: "Verify approval preview invariants",
    currentState: "In evaluation",
    completed: ["Initial prep"],
    decisions: [],
    openTasks: [{ text: "Evaluate preview", status: "todo" }],
    blockers: [],
    constraints: ["Read-only guarantee"],
    failedApproaches: [],
    relevantFiles: [
      { path: "apps/daemon/src/authority.ts", contentIncluded: false },
    ],
    nextRecommendedAction: "Run preview checks",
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
  throw new Error("expected the operation to fail with AuthorityError");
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
      reason: "test tombstone",
      deletedAt,
    })}\n`,
  );
}

function collectDirectorySnapshot(dir: string): Map<string, Buffer> {
  const map = new Map<string, Buffer>();
  if (!fs.existsSync(dir)) return map;

  function walk(current: string) {
    const entries = fs.readdirSync(current, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile()) {
        map.set(path.relative(dir, fullPath), fs.readFileSync(fullPath));
      }
    }
  }
  walk(dir);
  return map;
}

function assertSnapshotsEqual(
  before: Map<string, Buffer>,
  after: Map<string, Buffer>,
): void {
  assert.eq(
    Array.from(before.keys()).sort(),
    Array.from(after.keys()).sort(),
    "directory file list changed",
  );
  for (const [filePath, contentBefore] of before.entries()) {
    const contentAfter = after.get(filePath);
    if (!contentAfter) {
      throw new Error(`missing file in after snapshot: ${filePath}`);
    }
    assert.ok(
      contentBefore.equals(contentAfter),
      `file modified during read-only preview: ${filePath}`,
    );
  }
}

describe("owner handoff approval preview (C2)", () => {
  describe("Group 1: Authentication and Caller Invariants", () => {
    it("rejects non-owner callers with owner_required", async () => {
      const f = fixture();
      try {
        const code = await codeOf(() =>
          f.authority.ownerHandoffApprovalPreview(
            ASSISTANT_CALLER,
            "handoff_test_1",
          ),
        );
        assert.eq(code, "owner_required");
      } finally {
        f.cleanup();
      }
    });

    it("rejects invalid handoff identifiers with invalid_request", async () => {
      const f = fixture();
      try {
        assert.eq(
          await codeOf(() =>
            f.authority.ownerHandoffApprovalPreview(OWNER, ""),
          ),
          "invalid_request",
        );
        assert.eq(
          await codeOf(() =>
            f.authority.ownerHandoffApprovalPreview(OWNER, "con"),
          ),
          "invalid_request",
        );
        assert.eq(
          await codeOf(() =>
            f.authority.ownerHandoffApprovalPreview(OWNER, "invalid..id"),
          ),
          "invalid_request",
        );
        assert.eq(
          await codeOf(() =>
            f.authority.ownerHandoffApprovalPreview(OWNER, "../escape"),
          ),
          "invalid_request",
        );
      } finally {
        f.cleanup();
      }
    });

    it("returns not_found for missing handoff id", async () => {
      const f = fixture();
      try {
        const code = await codeOf(() =>
          f.authority.ownerHandoffApprovalPreview(
            OWNER,
            "handoff_nonexistent_1",
          ),
        );
        assert.eq(code, "not_found");
      } finally {
        f.cleanup();
      }
    });

    it("returns not_found for tombstoned handoff id", async () => {
      const f = fixture();
      try {
        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_create_tomb_target",
          draft: sampleDraft(),
        });
        appendTombstone(f.root, created.handoffId, "handoff", "tomb_handoff_1");

        const code = await codeOf(() =>
          f.authority.ownerHandoffApprovalPreview(OWNER, created.handoffId),
        );
        assert.eq(code, "not_found");
      } finally {
        f.cleanup();
      }
    });
  });

  describe("Group 2: Strict Read-Only Verification (No-Writes)", () => {
    it("performs zero writes to manifest, receipts, audit logs, mutation logs, or files", async () => {
      const f = fixture();
      try {
        await f.authority.createPolicy({
          assistantId: "asst_readonly_test",
          displayName: "Readonly Test Assistant",
          sensitivityCeiling: "private",
          allowedPurposes: ["handoff"],
          allowedScopes: [{ kind: "project", id: "project_alpha" }],
          tokenBudget: 2000,
        });

        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_create_readonly",
          draft: sampleDraft({ targetAssistantId: "asst_readonly_test" }),
        });

        // Take snapshot before preview
        const before = collectDirectorySnapshot(f.root);

        // Execute preview
        const preview = await f.authority.ownerHandoffApprovalPreview(
          OWNER,
          created.handoffId,
        );
        assert.eq(preview.reason, "eligible");

        // Take snapshot after preview
        const after = collectDirectorySnapshot(f.root);

        // Verify exact byte-for-byte equality across the entire vault root
        assertSnapshotsEqual(before, after);
      } finally {
        f.cleanup();
      }
    });
  });

  describe("Group 3: Approval/Preview Parity and Reason Matrix", () => {
    it("evaluates target_required when targetAssistantId is missing", async () => {
      const f = fixture();
      try {
        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_create_no_target",
          draft: sampleDraft(), // targetAssistantId omitted
        });

        const preview = await f.authority.ownerHandoffApprovalPreview(
          OWNER,
          created.handoffId,
        );
        assert.eq(preview.reason, "target_required");
        assert.eq(preview.targetAssistantId, null);
        assert.eq(preview.targetPolicy, null);
        assert.eq(preview.effectiveTokenBudget, null);
        assert.eq(preview.referenceCounts, null);

        // Approval parity: must fail with conflict (target assistant is required)
        const code = await codeOf(() =>
          f.authority.ownerMutateHandoff(OWNER, created.handoffId, {
            mutationId: "mut_app_no_target",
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

    it("evaluates policy_unavailable when target assistant has no policy", async () => {
      const f = fixture();
      try {
        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_create_no_policy",
          draft: sampleDraft({
            targetAssistantId: "asst_missing_policy",
          }),
        });

        const preview = await f.authority.ownerHandoffApprovalPreview(
          OWNER,
          created.handoffId,
        );
        assert.eq(preview.reason, "policy_unavailable");
        assert.eq(preview.targetAssistantId, "asst_missing_policy");
        assert.eq(preview.targetPolicy, null);
        assert.eq(preview.effectiveTokenBudget, null);
        assert.eq(preview.referenceCounts, null);

        // Approval parity: must fail with conflict
        const code = await codeOf(() =>
          f.authority.ownerMutateHandoff(OWNER, created.handoffId, {
            mutationId: "mut_app_no_policy",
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

    it("evaluates budget_exceeded when requested budget exceeds policy cap", async () => {
      const f = fixture();
      try {
        await f.authority.createPolicy({
          assistantId: "asst_low_budget",
          displayName: "Low Budget",
          sensitivityCeiling: "private",
          allowedPurposes: ["handoff"],
          allowedScopes: [{ kind: "project", id: "project_alpha" }],
          tokenBudget: 300,
        });

        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_create_overbudget",
          draft: sampleDraft({
            targetAssistantId: "asst_low_budget",
            tokenBudget: 500, // 500 > 300
          }),
        });

        const preview = await f.authority.ownerHandoffApprovalPreview(
          OWNER,
          created.handoffId,
        );
        assert.eq(preview.reason, "budget_exceeded");
        assert.eq(preview.targetAssistantId, "asst_low_budget");
        if (preview.targetPolicy === null) {
          throw new Error("expected targetPolicy to be non-null");
        }
        assert.eq(preview.targetPolicy.tokenBudget, 300);
        assert.eq(preview.effectiveTokenBudget, 300);
        assert.eq(preview.requestedTokenBudget, 500);
        assert.eq(preview.referenceCounts, null);

        // Approval parity: must fail with conflict
        const code = await codeOf(() =>
          f.authority.ownerMutateHandoff(OWNER, created.handoffId, {
            mutationId: "mut_app_overbudget",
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

    it("evaluates handoff_expired when capsule expiresAt is in the past", async () => {
      const f = fixture();
      try {
        await f.authority.createPolicy({
          assistantId: "asst_expired_test",
          displayName: "Expired Target",
          sensitivityCeiling: "private",
          allowedPurposes: ["handoff"],
          allowedScopes: [{ kind: "project", id: "project_alpha" }],
          tokenBudget: 2000,
        });

        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_create_expired_cap",
          draft: sampleDraft({
            targetAssistantId: "asst_expired_test",
            expiresAt: "2020-01-01T00:00:00.000Z",
          }),
        });

        const preview = await f.authority.ownerHandoffApprovalPreview(
          OWNER,
          created.handoffId,
        );
        assert.eq(preview.reason, "handoff_expired");
        assert.eq(preview.targetAssistantId, "asst_expired_test");
        if (preview.targetPolicy === null) {
          throw new Error("expected targetPolicy to be non-null");
        }
        assert.eq(preview.targetPolicy.assistantId, "asst_expired_test");
        assert.eq(preview.referenceCounts, null);

        // Approval parity: must fail with conflict
        const code = await codeOf(() =>
          f.authority.ownerMutateHandoff(OWNER, created.handoffId, {
            mutationId: "mut_app_expired_cap",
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

    it("evaluates reference_deleted when referenced memory is tombstoned", async () => {
      const f = fixture();
      try {
        await f.authority.createPolicy({
          assistantId: "asst_tomb_ref",
          displayName: "Tomb Ref",
          sensitivityCeiling: "private",
          allowedPurposes: ["handoff"],
          allowedScopes: [{ kind: "project", id: "project_alpha" }],
          tokenBudget: 2000,
        });

        const memOutcome = await f.authority.ownerCreateMemory(OWNER, {
          mutationId: "mut_create_mem_for_tomb",
          title: "Memory To Tombstone",
          canonicalText: "Will be deleted",
          type: "decision",
          scope: { kind: "project", id: "project_alpha" },
          sensitivity: "normal",
          tags: ["ref"],
        });
        if (!memOutcome.memoryId) {
          throw new Error("expected memoryId from createMemory");
        }

        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_create_handoff_tomb",
          draft: sampleDraft({
            targetAssistantId: "asst_tomb_ref",
            memoryIds: [memOutcome.memoryId],
          }),
        });

        appendTombstone(f.root, memOutcome.memoryId, "memory", "tomb_mem_1");

        const preview = await f.authority.ownerHandoffApprovalPreview(
          OWNER,
          created.handoffId,
        );
        assert.eq(preview.reason, "reference_deleted");
        if (preview.referenceCounts === null) {
          throw new Error("expected referenceCounts to be non-null");
        }
        assert.eq(preview.referenceCounts.total, 1);
        assert.eq(preview.referenceCounts.eligible, 0);
        assert.eq(preview.referenceCounts.denied, 0);
        assert.eq(preview.referenceCounts.deleted, 1);
        assert.eq(preview.referenceCounts.unavailable, 0);

        // Approval parity: must fail with conflict (handoff reference is deleted)
        const code = await codeOf(() =>
          f.authority.ownerMutateHandoff(OWNER, created.handoffId, {
            mutationId: "mut_app_tomb_ref",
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

    it("evaluates reference_unavailable when referenced memory does not exist", async () => {
      const f = fixture();
      try {
        await f.authority.createPolicy({
          assistantId: "asst_missing_ref",
          displayName: "Missing Ref",
          sensitivityCeiling: "private",
          allowedPurposes: ["handoff"],
          allowedScopes: [{ kind: "project", id: "project_alpha" }],
          tokenBudget: 2000,
        });

        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_create_missing_ref",
          draft: sampleDraft({
            targetAssistantId: "asst_missing_ref",
            memoryIds: ["mem_nonexistent_999"],
          }),
        });

        const preview = await f.authority.ownerHandoffApprovalPreview(
          OWNER,
          created.handoffId,
        );
        assert.eq(preview.reason, "reference_unavailable");
        if (preview.referenceCounts === null) {
          throw new Error("expected referenceCounts to be non-null");
        }
        assert.eq(preview.referenceCounts.total, 1);
        assert.eq(preview.referenceCounts.eligible, 0);
        assert.eq(preview.referenceCounts.denied, 0);
        assert.eq(preview.referenceCounts.deleted, 0);
        assert.eq(preview.referenceCounts.unavailable, 1);

        // Approval parity: must fail with conflict (referenced memory is unavailable)
        const code = await codeOf(() =>
          f.authority.ownerMutateHandoff(OWNER, created.handoffId, {
            mutationId: "mut_app_missing_ref",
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

    it("evaluates reference_denied when referenced memory is denied by policy", async () => {
      const f = fixture();
      try {
        // Policy allows up to 'personal' sensitivity
        await f.authority.createPolicy({
          assistantId: "asst_policy_denied_ref",
          displayName: "Low Sensitivity Policy",
          sensitivityCeiling: "personal",
          allowedPurposes: ["handoff"],
          allowedScopes: [{ kind: "project", id: "project_alpha" }],
          tokenBudget: 2000,
        });

        // Memory has 'highly_sensitive' sensitivity -> policy will deny!
        const memOutcome = await f.authority.ownerCreateMemory(OWNER, {
          mutationId: "mut_create_high_sens_mem",
          title: "Highly Sensitive Memory",
          canonicalText: "Classified details",
          type: "decision",
          scope: { kind: "project", id: "project_alpha" },
          sensitivity: "highly_sensitive",
          tags: ["confidential"],
        });
        if (!memOutcome.memoryId) {
          throw new Error("expected memoryId");
        }

        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_create_denied_ref_handoff",
          draft: sampleDraft({
            targetAssistantId: "asst_policy_denied_ref",
            memoryIds: [memOutcome.memoryId],
          }),
        });

        const preview = await f.authority.ownerHandoffApprovalPreview(
          OWNER,
          created.handoffId,
        );
        assert.eq(preview.reason, "reference_denied");
        if (preview.referenceCounts === null) {
          throw new Error("expected referenceCounts to be non-null");
        }
        assert.eq(preview.referenceCounts.total, 1);
        assert.eq(preview.referenceCounts.eligible, 0);
        assert.eq(preview.referenceCounts.denied, 1);
        assert.eq(preview.referenceCounts.deleted, 0);
        assert.eq(preview.referenceCounts.unavailable, 0);

        // Approval parity: must fail with conflict (referenced memory is not eligible)
        const code = await codeOf(() =>
          f.authority.ownerMutateHandoff(OWNER, created.handoffId, {
            mutationId: "mut_app_denied_ref",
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

    it("evaluates target_not_authorized when policy is disabled or project scope mismatch", async () => {
      const f = fixture();
      try {
        await f.authority.createPolicy({
          assistantId: "asst_disabled_target",
          displayName: "Disabled Target",
          sensitivityCeiling: "private",
          enabled: false, // Disabled!
          allowedPurposes: ["handoff"],
          allowedScopes: [{ kind: "project", id: "project_alpha" }],
          tokenBudget: 2000,
        });

        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_create_disabled_target",
          draft: sampleDraft({
            targetAssistantId: "asst_disabled_target",
            memoryIds: [],
          }),
        });

        const preview = await f.authority.ownerHandoffApprovalPreview(
          OWNER,
          created.handoffId,
        );
        assert.eq(preview.reason, "target_not_authorized");
        if (preview.referenceCounts === null) {
          throw new Error("expected referenceCounts to be non-null");
        }
        assert.eq(preview.referenceCounts.total, 0);
        assert.eq(preview.referenceCounts.eligible, 0);

        // Approval parity: must fail with conflict
        const code = await codeOf(() =>
          f.authority.ownerMutateHandoff(OWNER, created.handoffId, {
            mutationId: "mut_app_disabled_target",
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

    it("evaluates eligible and allows approval promoting to version 2 approved", async () => {
      const f = fixture();
      try {
        await f.authority.createPolicy({
          assistantId: "asst_fully_valid",
          displayName: "Valid Target Assistant",
          sensitivityCeiling: "private",
          enabled: true,
          allowedMemoryTypes: ["decision"],
          allowedPurposes: ["handoff"],
          allowedScopes: [{ kind: "project", id: "project_alpha" }],
          tokenBudget: 2000,
        });

        const memOutcome = await f.authority.ownerCreateMemory(OWNER, {
          mutationId: "mut_create_eligible_mem",
          title: "Eligible Memory",
          canonicalText: "Clean context text",
          type: "decision",
          scope: { kind: "project", id: "project_alpha" },
          sensitivity: "normal",
          tags: ["valid"],
          sharing: {
            defaultDecision: "deny",
            allowedAssistantIds: [],
            deniedAssistantIds: [],
            allowedPurposes: ["handoff"],
            deniedPurposes: [],
            allowedProjectIds: [],
          },
        });
        if (!memOutcome.memoryId) {
          throw new Error("expected memoryId");
        }

        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_create_eligible_handoff",
          draft: sampleDraft({
            targetAssistantId: "asst_fully_valid",
            memoryIds: [memOutcome.memoryId],
            tokenBudget: 500,
          }),
        });

        const preview = await f.authority.ownerHandoffApprovalPreview(
          OWNER,
          created.handoffId,
        );
        assert.eq(preview.reason, "eligible");
        assert.eq(preview.targetAssistantId, "asst_fully_valid");
        if (preview.targetPolicy === null) {
          throw new Error("expected targetPolicy");
        }
        assert.eq(preview.targetPolicy.enabled, true);
        assert.eq(preview.effectiveTokenBudget, 2000);
        if (preview.referenceCounts === null) {
          throw new Error("expected referenceCounts");
        }
        assert.eq(preview.referenceCounts.total, 1);
        assert.eq(preview.referenceCounts.eligible, 1);
        assert.eq(preview.referenceCounts.denied, 0);
        assert.eq(preview.referenceCounts.deleted, 0);
        assert.eq(preview.referenceCounts.unavailable, 0);

        // Validate preview result with pure validator
        const validated = validateOwnerHandoffApprovalPreviewResult(preview);
        assert.eq(validated.reason, "eligible");

        // Approval parity: approval succeeds!
        const approved = await f.authority.ownerMutateHandoff(
          OWNER,
          created.handoffId,
          {
            mutationId: "mut_app_eligible_ok",
            operation: "approve",
            expectedVersion: 1,
            expectedContentHash: created.contentHash,
          },
        );
        assert.eq(approved.version, 2);
        assert.eq(approved.status, "committed");
        assert.eq(approved.operation, "approve");

        // After approval, preview now reflects not_draft
        const postApprovalPreview =
          await f.authority.ownerHandoffApprovalPreview(
            OWNER,
            created.handoffId,
          );
        assert.eq(postApprovalPreview.reason, "not_draft");
        assert.eq(postApprovalPreview.version, 2);
        assert.eq(postApprovalPreview.referenceCounts, null);
      } finally {
        f.cleanup();
      }
    });
  });

  describe("Group 4: Corrupt Memory Error Propagation", () => {
    it("propagates memory_unavailable for corrupt memory file, not ordinary absence", async () => {
      const f = fixture();
      try {
        await f.authority.createPolicy({
          assistantId: "asst_corrupt_test",
          displayName: "Corrupt Target",
          sensitivityCeiling: "private",
          enabled: true,
          allowedMemoryTypes: ["decision"],
          allowedPurposes: ["handoff"],
          allowedScopes: [{ kind: "project", id: "project_alpha" }],
          tokenBudget: 2000,
        });

        // Create a memory then corrupt its content on disk
        const memOutcome = await f.authority.ownerCreateMemory(OWNER, {
          mutationId: "mut_create_corrupt_mem",
          title: "Memory To Corrupt",
          canonicalText: "Will be corrupted",
          type: "decision",
          scope: { kind: "project", id: "project_alpha" },
          sensitivity: "normal",
          tags: ["corrupt"],
        });
        if (!memOutcome.memoryId) {
          throw new Error("expected memoryId");
        }

        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_create_corrupt_ref_handoff",
          draft: sampleDraft({
            targetAssistantId: "asst_corrupt_test",
            memoryIds: [memOutcome.memoryId],
          }),
        });

        // Corrupt the memory file on disk
        const memFile = path.join(
          f.root,
          "memories",
          `${memOutcome.memoryId}.md`,
        );
        fs.writeFileSync(memFile, "corrupted non-json content", "utf-8");

        // Preview must throw memory_unavailable, NEVER return reference_unavailable
        const previewCode = await codeOf(() =>
          f.authority.ownerHandoffApprovalPreview(OWNER, created.handoffId),
        );
        assert.eq(previewCode, "memory_unavailable");

        // Approval must also throw memory_unavailable
        const appCode = await codeOf(() =>
          f.authority.ownerMutateHandoff(OWNER, created.handoffId, {
            mutationId: "mut_app_corrupt_mem",
            operation: "approve",
            expectedVersion: 1,
            expectedContentHash: created.contentHash,
          }),
        );
        assert.eq(appCode, "memory_unavailable");
      } finally {
        f.cleanup();
      }
    });
  });

  describe("Group 5: Freshness Recheck / Advisory Nature", () => {
    it("re-evaluates freshness under serialization when state changes between preview and approval", async () => {
      const f = fixture();
      try {
        await f.authority.createPolicy({
          assistantId: "asst_freshness_test",
          displayName: "Freshness Target",
          sensitivityCeiling: "private",
          enabled: true,
          allowedPurposes: ["handoff"],
          allowedScopes: [{ kind: "project", id: "project_alpha" }],
          tokenBudget: 2000,
        });

        const memOutcome = await f.authority.ownerCreateMemory(OWNER, {
          mutationId: "mut_create_freshness_mem",
          title: "Freshness Memory",
          canonicalText: "Fresh context",
          type: "decision",
          scope: { kind: "project", id: "project_alpha" },
          sensitivity: "normal",
          tags: ["fresh"],
          sharing: {
            defaultDecision: "deny",
            allowedAssistantIds: [],
            deniedAssistantIds: [],
            allowedPurposes: ["handoff"],
            deniedPurposes: [],
            allowedProjectIds: [],
          },
        });
        if (!memOutcome.memoryId) {
          throw new Error("expected memoryId");
        }

        const created = await f.authority.ownerCreateHandoff(OWNER, {
          mutationId: "mut_create_freshness_handoff",
          draft: sampleDraft({
            targetAssistantId: "asst_freshness_test",
            memoryIds: [memOutcome.memoryId],
          }),
        });

        // Initial preview is eligible
        const p1 = await f.authority.ownerHandoffApprovalPreview(
          OWNER,
          created.handoffId,
        );
        assert.eq(p1.reason, "eligible");

        // Intervening change: tombstone the memory
        appendTombstone(f.root, memOutcome.memoryId, "memory", "tomb_fresh_1");

        // Approval must recheck freshly and fail!
        const code = await codeOf(() =>
          f.authority.ownerMutateHandoff(OWNER, created.handoffId, {
            mutationId: "mut_app_after_tomb",
            operation: "approve",
            expectedVersion: 1,
            expectedContentHash: created.contentHash,
          }),
        );
        assert.eq(code, "conflict");

        // Subsequent preview freshly reflects reference_deleted
        const p2 = await f.authority.ownerHandoffApprovalPreview(
          OWNER,
          created.handoffId,
        );
        assert.eq(p2.reason, "reference_deleted");
        if (p2.referenceCounts === null) {
          throw new Error("expected referenceCounts");
        }
        assert.eq(p2.referenceCounts.deleted, 1);
        assert.eq(p2.referenceCounts.unavailable, 0);
      } finally {
        f.cleanup();
      }
    });
  });

  describe("Group 6: Schema and Validator Strict Invariants", () => {
    const validResult: OwnerHandoffApprovalPreviewResult = {
      kind: "owner_handoff_approval_preview",
      schema: OWNER_HANDOFF_APPROVAL_PREVIEW_SCHEMA,
      vaultId: "vault_alpha",
      vaultRevision: "42",
      checkedAt: NOW,
      handoffId: "handoff_val_1",
      version: 1,
      contentHash: "a".repeat(64),
      projectId: "project_alpha",
      targetAssistantId: "asst_test",
      reason: "eligible",
      targetPolicy: {
        assistantId: "asst_test",
        policyId: "pol_test",
        policyVersion: 1,
        enabled: true,
        expiresAt: null,
        tokenBudget: 5000,
      },
      requestedTokenBudget: 500,
      effectiveTokenBudget: 5000,
      referenceCounts: {
        total: 2,
        eligible: 2,
        denied: 0,
        deleted: 0,
        unavailable: 0,
      },
    };

    it("accepts valid result and returns deeply matching object", () => {
      const res = validateOwnerHandoffApprovalPreviewResult(validResult);
      assert.eq(res.kind, "owner_handoff_approval_preview");
      assert.eq(res.schema, OWNER_HANDOFF_APPROVAL_PREVIEW_SCHEMA);
      assert.eq(res.reason, "eligible");
      assert.eq(res.effectiveTokenBudget, 5000);
    });

    it("enforces canonical policy token budgets and exact effective budget", () => {
      const highPolicyResult: OwnerHandoffApprovalPreviewResult = {
        ...validResult,
        targetPolicy: {
          ...validResult.targetPolicy!,
          tokenBudget: 50_000,
        },
        effectiveTokenBudget: 20_000,
      };
      assert.throws(() => {
        validateOwnerHandoffApprovalPreviewResult({
          ...highPolicyResult,
        });
      });
      assert.throws(() => {
        validateOwnerHandoffApprovalPreviewResult({
          ...validResult,
          targetPolicy: { ...validResult.targetPolicy!, tokenBudget: 1 },
          effectiveTokenBudget: 2,
        });
      });
    });

    it("rejects unknown and undefined fields", () => {
      assert.throws(() => {
        validateOwnerHandoffApprovalPreviewResult({
          ...validResult,
          unknownField: true,
        });
      });
      assert.throws(() => {
        validateOwnerHandoffApprovalPreviewResult({
          ...validResult,
          reason: undefined,
        });
      });
    });

    it("rejects payload exceeding 16KiB", () => {
      const hugeResult = {
        ...validResult,
        vaultId: "x".repeat(20 * 1024),
      };
      assert.throws(() => {
        validateOwnerHandoffApprovalPreviewResult(hugeResult);
      });
    });

    it("rejects targetPolicy with assistantId mismatching targetAssistantId", () => {
      assert.throws(() => {
        validateOwnerHandoffApprovalPreviewResult({
          ...validResult,
          targetPolicy: {
            ...validResult.targetPolicy!,
            assistantId: "different_asst",
          },
        });
      });
    });

    it("rejects targetPolicy present when targetAssistantId is null", () => {
      assert.throws(() => {
        validateOwnerHandoffApprovalPreviewResult({
          ...validResult,
          targetAssistantId: null,
          targetPolicy: validResult.targetPolicy,
        });
      });
    });

    it("rejects null targetPolicy with non-null effectiveTokenBudget", () => {
      assert.throws(() => {
        validateOwnerHandoffApprovalPreviewResult({
          ...validResult,
          targetAssistantId: null,
          targetPolicy: null,
          effectiveTokenBudget: 500,
          reason: "target_required",
          referenceCounts: null,
        });
      });
    });

    it("rejects non-null referenceCounts when reason is budget_exceeded", () => {
      assert.throws(() => {
        validateOwnerHandoffApprovalPreviewResult({
          ...validResult,
          reason: "budget_exceeded",
          requestedTokenBudget: 6000,
          referenceCounts: {
            total: 1,
            eligible: 1,
            denied: 0,
            deleted: 0,
            unavailable: 0,
          },
        });
      });
    });

    it("rejects null referenceCounts when reason is reference_denied", () => {
      assert.throws(() => {
        validateOwnerHandoffApprovalPreviewResult({
          ...validResult,
          reason: "reference_denied",
          referenceCounts: null,
        });
      });
    });

    it("rejects referenceCounts where total does not equal sum of parts", () => {
      assert.throws(() => {
        validateOwnerHandoffApprovalPreviewResult({
          ...validResult,
          referenceCounts: {
            total: 5,
            eligible: 2,
            denied: 1,
            deleted: 0,
            unavailable: 1, // 2 + 1 + 1 = 4 != 5
          },
        });
      });
    });

    it("rejects reason eligible when references are denied or unavailable", () => {
      assert.throws(() => {
        validateOwnerHandoffApprovalPreviewResult({
          ...validResult,
          reason: "eligible",
          referenceCounts: {
            total: 2,
            eligible: 1,
            denied: 1,
            deleted: 0,
            unavailable: 0,
          },
        });
      });
    });

    it("rejects reason eligible when targetPolicy is disabled or expired", () => {
      assert.throws(() => {
        validateOwnerHandoffApprovalPreviewResult({
          ...validResult,
          reason: "eligible",
          targetPolicy: {
            ...validResult.targetPolicy!,
            enabled: false,
          },
        });
      });

      assert.throws(() => {
        validateOwnerHandoffApprovalPreviewResult({
          ...validResult,
          reason: "eligible",
          targetPolicy: {
            ...validResult.targetPolicy!,
            expiresAt: "2020-01-01T00:00:00.000Z",
          },
        });
      });
    });

    it("rejects contradictory reference precedence and post-reference outcomes", () => {
      assert.throws(() => {
        validateOwnerHandoffApprovalPreviewResult({
          ...validResult,
          reason: "reference_unavailable",
          referenceCounts: {
            total: 1,
            eligible: 0,
            denied: 0,
            deleted: 1,
            unavailable: 0,
          },
        });
      });
      assert.throws(() => {
        validateOwnerHandoffApprovalPreviewResult({
          ...validResult,
          reason: "reference_denied",
          referenceCounts: {
            total: 2,
            eligible: 0,
            denied: 1,
            deleted: 0,
            unavailable: 1,
          },
        });
      });
      assert.throws(() => {
        validateOwnerHandoffApprovalPreviewResult({
          ...validResult,
          reason: "target_not_authorized",
          targetPolicy: { ...validResult.targetPolicy!, enabled: false },
          referenceCounts: {
            total: 1,
            eligible: 0,
            denied: 1,
            deleted: 0,
            unavailable: 0,
          },
        });
      });
    });

    it("rejects unsafe vault IDs and count values beyond the canonical union bound", () => {
      assert.throws(() => {
        validateOwnerHandoffApprovalPreviewResult({
          ...validResult,
          vaultId: "../vault",
        });
      });
      assert.throws(() => {
        validateOwnerHandoffApprovalPreviewResult({
          ...validResult,
          referenceCounts: {
            total: 2_101_249,
            eligible: 2_101_249,
            denied: 0,
            deleted: 0,
            unavailable: 0,
          },
        });
      });
    });
  });
});
