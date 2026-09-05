import { assert, describe, it } from "@memori/testkit";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { Authority, AuthorityError } from "../apps/daemon/src/authority.ts";
import type { Caller } from "../apps/daemon/src/auth.ts";

const OWNER: Caller = { role: "owner" };

async function authorityCode(
  operation: () => Promise<unknown>,
): Promise<string> {
  try {
    await operation();
  } catch (error) {
    if (error instanceof AuthorityError) return error.code;
    throw error;
  }
  throw new Error("expected AuthorityError");
}

describe("owner handoff approval preview security", () => {
  it("includes and deduplicates decision-embedded references before approval", async () => {
    const base = fs.mkdtempSync(
      path.join(os.tmpdir(), "memori-preview-security-"),
    );
    const root = path.join(base, "vault");
    const authority = new Authority({ root, createIfMissing: true });
    authority.open();

    try {
      await authority.createPolicy({
        assistantId: "assistant_target",
        displayName: "Target",
        sensitivityCeiling: "private",
        allowedPurposes: ["handoff"],
        allowedScopes: [{ kind: "project", id: "project_alpha" }],
        allowedMemoryTypes: ["decision"],
        tokenBudget: 2000,
      });
      const memory = await authority.ownerCreateMemory(OWNER, {
        mutationId: "mut_preview_decision_memory",
        title: "Allowed decision",
        canonicalText: "Approved context",
        type: "decision",
        scope: { kind: "project", id: "project_alpha" },
        sensitivity: "normal",
        tags: [],
        sharing: {
          defaultDecision: "deny",
          allowedAssistantIds: [],
          deniedAssistantIds: [],
          allowedPurposes: ["handoff"],
          deniedPurposes: [],
          allowedProjectIds: [],
        },
      });
      if (memory.memoryId === undefined) throw new Error("expected memory id");
      const deletedMemory = await authority.ownerCreateMemory(OWNER, {
        mutationId: "mut_preview_deleted_decision_memory",
        title: "Deleted decision",
        canonicalText: "This context must block approval after deletion.",
        type: "decision",
        scope: { kind: "project", id: "project_alpha" },
        sensitivity: "normal",
        tags: [],
        sharing: {
          defaultDecision: "deny",
          allowedAssistantIds: [],
          deniedAssistantIds: [],
          allowedPurposes: ["handoff"],
          deniedPurposes: [],
          allowedProjectIds: [],
        },
      });
      if (deletedMemory.memoryId === undefined) {
        throw new Error("expected deleted memory id");
      }

      const created = await authority.ownerCreateHandoff(OWNER, {
        mutationId: "mut_preview_decision_handoff",
        draft: {
          projectId: "project_alpha",
          title: "Decision reference coverage",
          goal: "Ensure decision references cannot bypass approval",
          currentState: "draft",
          completed: [],
          decisions: [
            {
              decision: "Use the approved memory",
              memoryIds: [memory.memoryId, deletedMemory.memoryId],
            },
          ],
          openTasks: [],
          blockers: [],
          constraints: [],
          failedApproaches: [],
          relevantFiles: [],
          nextRecommendedAction: "Review approval preview",
          memoryIds: [memory.memoryId],
          tokenBudget: 500,
          targetAssistantId: "assistant_target",
        },
      });

      await authority.deleteMemory(deletedMemory.memoryId, "test deletion");

      const preview = await authority.ownerHandoffApprovalPreview(
        OWNER,
        created.handoffId,
      );
      assert.eq(preview.reason, "reference_deleted");
      if (preview.referenceCounts === null)
        throw new Error("expected reference counts");
      assert.eq(preview.referenceCounts.total, 2);
      assert.eq(preview.referenceCounts.eligible, 1);
      assert.eq(preview.referenceCounts.denied, 0);
      assert.eq(preview.referenceCounts.deleted, 1);
      assert.eq(preview.referenceCounts.unavailable, 0);

      assert.eq(
        await authorityCode(() =>
          authority.ownerMutateHandoff(OWNER, created.handoffId, {
            mutationId: "mut_preview_decision_approve",
            operation: "approve",
            expectedVersion: 1,
            expectedContentHash: created.contentHash,
          }),
        ),
        "conflict",
      );
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });
});
