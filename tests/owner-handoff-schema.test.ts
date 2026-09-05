import { assert, describe, it } from "@memori/testkit";
import { handoffCapsuleContentHash } from "../packages/schema/src/handoff.ts";
import type { HandoffCapsuleV1 } from "../packages/schema/src/types.ts";
import type {
  OwnerHandoffDetailResult,
  OwnerHandoffHistoryResult,
  OwnerHandoffListResult,
  OwnerHandoffVersionResult,
} from "../packages/schema/src/wire.ts";
import {
  validateOwnerHandoffDetailResult,
  validateOwnerHandoffHistoryRequest,
  validateOwnerHandoffHistoryResult,
  validateOwnerHandoffListRequest,
  validateOwnerHandoffListResult,
  validateOwnerHandoffVersionResult,
} from "../packages/schema/src/validate.ts";

const ISO = "2026-09-05T12:00:00.000Z";
const HASH = "a".repeat(64);

function capsule(
  id = "handoff_schema",
  version = 1,
  title = "Schema handoff",
): HandoffCapsuleV1 {
  const payload = {
    schemaVersion: 1 as const,
    id,
    version,
    projectId: "project_schema",
    title,
    goal: "Verify the owner handoff wire contract",
    currentState: "Testing",
    completed: [],
    decisions: [],
    openTasks: [],
    blockers: [],
    constraints: [],
    failedApproaches: [],
    relevantFiles: [],
    nextRecommendedAction: "Continue with C1B",
    memoryIds: [],
    tokenBudget: 100,
    status: "approved" as const,
    createdAt: ISO,
    updatedAt: ISO,
  };
  return { ...payload, contentHash: handoffCapsuleContentHash(payload) };
}

function summary(id: string, version: number, title = "Schema summary") {
  return {
    id,
    version,
    projectId: "project_schema",
    title,
    status: "approved" as const,
    tokenBudget: 100,
    createdAt: ISO,
    updatedAt: ISO,
    contentHash: HASH,
  };
}

function listResult(
  overrides: Partial<OwnerHandoffListResult> = {},
): OwnerHandoffListResult {
  return {
    kind: "owner_handoff_list",
    schema: "memori-owner-handoffs/1",
    vaultId: "vault_schema",
    vaultRevision: "rev1",
    total: 1,
    truncated: false,
    contentIncluded: false,
    handoffs: [summary("handoff_schema", 1)],
    ...overrides,
  };
}

function historyResult(
  overrides: Partial<OwnerHandoffHistoryResult> = {},
): OwnerHandoffHistoryResult {
  return {
    kind: "owner_handoff_history",
    schema: "memori-owner-handoff-history/1",
    vaultId: "vault_schema",
    vaultRevision: "rev1",
    handoffId: "handoff_schema",
    currentVersion: 2,
    earliestRetainedVersion: 1,
    continuity: "contiguous_from_earliest_retained",
    total: 2,
    truncated: false,
    contentIncluded: false,
    versions: [
      {
        version: 2,
        status: "approved",
        title: "Current",
        updatedAt: ISO,
        contentHash: HASH,
        isCurrent: true,
      },
      {
        version: 1,
        status: "draft",
        title: "Prior",
        updatedAt: ISO,
        contentHash: HASH,
        isCurrent: false,
      },
    ],
    ...overrides,
  };
}

function rejects(fn: () => void): void {
  assert.throws(fn);
}

describe("owner handoff C1B schema validators", () => {
  it("accepts valid current, list, history, and version projections", () => {
    const max = capsule("handoff_maxsafe", Number.MAX_SAFE_INTEGER);
    const detail: OwnerHandoffDetailResult = {
      kind: "owner_handoff_detail",
      schema: "memori-owner-handoff-detail/1",
      vaultId: "vault_schema",
      vaultRevision: "rev1",
      handoff: max,
      contentIncluded: true,
    };
    validateOwnerHandoffDetailResult(detail);

    const rows = [summary("handoff_a", 1), summary("handoff_b", 1)];
    validateOwnerHandoffListResult(listResult({ total: 2, handoffs: rows }));
    validateOwnerHandoffListRequest({
      query: "schema",
      status: "approved",
      projectId: "project_schema",
      limit: 50,
      cursor: "cursor-token",
    });
    validateOwnerHandoffHistoryRequest({ limit: 50, cursor: "cursor-token" });
    validateOwnerHandoffHistoryResult(historyResult());
    const version: OwnerHandoffVersionResult = {
      kind: "owner_handoff_version",
      schema: "memori-owner-handoff-version/1",
      vaultId: "vault_schema",
      vaultRevision: "rev1",
      handoffId: max.id,
      version: max.version,
      handoff: max,
      contentIncluded: true,
    };
    validateOwnerHandoffVersionResult(version);
  });

  it("preserves the owning 512-code-unit multibyte title across detail/list/history/version", () => {
    const unicodeTitle = "é".repeat(512);
    const maxUnicode = capsule("handoff_unicode", 1, unicodeTitle);
    validateOwnerHandoffDetailResult({
      kind: "owner_handoff_detail",
      schema: "memori-owner-handoff-detail/1",
      vaultId: "vault_schema",
      vaultRevision: "rev1",
      handoff: maxUnicode,
      contentIncluded: true,
    });
    validateOwnerHandoffVersionResult({
      kind: "owner_handoff_version",
      schema: "memori-owner-handoff-version/1",
      vaultId: "vault_schema",
      vaultRevision: "rev1",
      handoffId: maxUnicode.id,
      version: maxUnicode.version,
      handoff: maxUnicode,
      contentIncluded: true,
    });
    validateOwnerHandoffListResult(
      listResult({ handoffs: [summary("handoff_unicode", 1, unicodeTitle)] }),
    );
    validateOwnerHandoffHistoryResult(
      historyResult({
        handoffId: "handoff_unicode",
        currentVersion: 1,
        earliestRetainedVersion: 1,
        total: 1,
        versions: [
          {
            version: 1,
            status: "approved",
            title: unicodeTitle,
            updatedAt: ISO,
            contentHash: maxUnicode.contentHash,
            isCurrent: true,
          },
        ],
      }),
    );
    const tooLong = capsule("handoff_unicode", 1, `${unicodeTitle}a`);
    rejects(() =>
      validateOwnerHandoffDetailResult({
        kind: "owner_handoff_detail",
        schema: "memori-owner-handoff-detail/1",
        vaultId: "vault_schema",
        vaultRevision: "rev1",
        handoff: tooLong,
        contentIncluded: true,
      }),
    );
    rejects(() =>
      validateOwnerHandoffListResult(
        listResult({
          handoffs: [summary("handoff_unicode", 1, `${unicodeTitle}a`)],
        }),
      ),
    );
    rejects(() =>
      validateOwnerHandoffHistoryResult(
        historyResult({
          currentVersion: 1,
          earliestRetainedVersion: 1,
          total: 1,
          versions: [
            {
              version: 1,
              status: "approved",
              title: `${unicodeTitle}a`,
              updatedAt: ISO,
              contentHash: HASH,
              isCurrent: true,
            },
          ],
        }),
      ),
    );
  });

  it("accepts a terminal list and history page without a cursor", () => {
    validateOwnerHandoffListResult(
      listResult({
        total: 2,
        truncated: false,
        handoffs: [summary("handoff_schema", 1)],
      }),
    );
    validateOwnerHandoffHistoryResult(
      historyResult({
        currentVersion: 100,
        earliestRetainedVersion: 99,
        total: 2,
        truncated: false,
        versions: [
          {
            version: 99,
            status: "draft",
            title: "Final retained",
            updatedAt: ISO,
            contentHash: HASH,
            isCurrent: false,
          },
        ],
      }),
    );
  });

  it("rejects inconsistent cursor and truncation claims", () => {
    rejects(() =>
      validateOwnerHandoffListResult(
        listResult({
          total: 2,
          truncated: true,
          handoffs: [summary("handoff_schema", 1)],
        }),
      ),
    );
    rejects(() =>
      validateOwnerHandoffListResult(
        listResult({ nextCursor: "cursor-token" }),
      ),
    );
    rejects(() =>
      validateOwnerHandoffListResult(
        listResult({ total: 0, truncated: true, handoffs: [] }),
      ),
    );
    rejects(() =>
      validateOwnerHandoffHistoryResult(
        historyResult({ nextCursor: "cursor-token" }),
      ),
    );
  });

  it("rejects wrong current markers, duplicate, reversed, noncontiguous, and out-of-span history", () => {
    const wrongCurrent = historyResult();
    wrongCurrent.versions[1]!.isCurrent = true;
    rejects(() => validateOwnerHandoffHistoryResult(wrongCurrent));

    const duplicate = historyResult();
    duplicate.versions[1]!.version = 2;
    rejects(() => validateOwnerHandoffHistoryResult(duplicate));

    const reversed = historyResult();
    reversed.versions.reverse();
    rejects(() => validateOwnerHandoffHistoryResult(reversed));

    const gap = historyResult();
    gap.versions[1]!.version = 0;
    rejects(() => validateOwnerHandoffHistoryResult(gap));

    const outside = historyResult({ earliestRetainedVersion: 3 });
    rejects(() => validateOwnerHandoffHistoryResult(outside));
  });

  it("rejects mismatched totals, identities, versions, hashes, and noncanonical fields", () => {
    rejects(() => validateOwnerHandoffListResult(listResult({ total: 0 })));

    const version = {
      kind: "owner_handoff_version",
      schema: "memori-owner-handoff-version/1",
      vaultId: "vault_schema",
      vaultRevision: "rev1",
      handoffId: "handoff_schema",
      version: 2,
      handoff: capsule("handoff_schema", 1),
      contentIncluded: true,
    };
    rejects(() => validateOwnerHandoffVersionResult(version));
    version.handoffId = "handoff_other";
    rejects(() => validateOwnerHandoffVersionResult(version));

    const badHash = summary("handoff_schema", 1);
    badHash.contentHash = "B".repeat(64);
    rejects(() =>
      validateOwnerHandoffListResult(listResult({ handoffs: [badHash] })),
    );

    const badIso = summary("handoff_schema", 1);
    badIso.updatedAt = "2026-09-05T12:00:00Z";
    rejects(() =>
      validateOwnerHandoffListResult(listResult({ handoffs: [badIso] })),
    );

    rejects(() => validateOwnerHandoffListRequest({ cursor: "" }));
    rejects(() => validateOwnerHandoffListRequest({ projectId: "../escape" }));
    rejects(() => validateOwnerHandoffListRequest({ query: "x".repeat(5000) }));
  });

  it("rejects unknown fields and present undefined values at every request/result boundary", () => {
    rejects(() => validateOwnerHandoffListRequest({ extra: true }));
    rejects(() => validateOwnerHandoffListRequest({ cursor: undefined }));
    rejects(() => validateOwnerHandoffHistoryRequest({ extra: true }));
    rejects(() => validateOwnerHandoffHistoryRequest({ limit: undefined }));

    const list = listResult() as unknown as Record<string, unknown>;
    list.extra = true;
    rejects(() => validateOwnerHandoffListResult(list));
    const listUndefined = listResult() as unknown as Record<string, unknown>;
    listUndefined.nextCursor = undefined;
    rejects(() => validateOwnerHandoffListResult(listUndefined));

    const history = historyResult() as unknown as Record<string, unknown>;
    history.extra = true;
    rejects(() => validateOwnerHandoffHistoryResult(history));
    const detail = {
      kind: "owner_handoff_detail",
      schema: "memori-owner-handoff-detail/1",
      vaultId: "vault_schema",
      vaultRevision: "rev1",
      handoff: capsule(),
      contentIncluded: true,
      extra: true,
    };
    rejects(() => validateOwnerHandoffDetailResult(detail));
  });
});
