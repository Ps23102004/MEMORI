import { assert, describe, it } from "@memori/testkit";
import {
  validateOwnerMemoryCreateRequest,
  validateOwnerMemoryMutationRequest,
  validateOwnerMemoryMutationResult,
  validateOwnerMemoryMutationStatusResult,
  validateOwnerMemoryHistoryRequest,
  validateOwnerMemoryHistoryResult,
  type OwnerMemoryCreateRequest,
  type OwnerMemoryMutationRequest,
  type OwnerMemoryMutationResult,
  type OwnerMemoryMutationStatusResult,
  type OwnerMemoryHistoryRequest,
  type OwnerMemoryHistoryResult,
} from "@memori/schema";
import {
  LoopbackDaemonClient,
  MemoriClientError,
  type RequestOptions,
} from "@memori/api-client";

describe("owner memory mutation wire contract & validation", () => {
  function validCreateRequest(
    over: Partial<OwnerMemoryCreateRequest> = {},
  ): OwnerMemoryCreateRequest {
    return {
      mutationId: "mut_create_001",
      title: "Valid Title",
      canonicalText: "Valid canonical text content.",
      type: "preference",
      scope: { kind: "global" },
      tags: ["alpha", "beta"],
      sensitivity: "normal",
      sensitivityReasons: ["user stated preference directly"],
      importance: 0.8,
      confidence: 0.9,
      validity: {
        validFrom: "2026-01-01T00:00:00.000Z",
        validTo: "2027-01-01T00:00:00.000Z",
        expiresAt: "2027-01-01T00:00:00.000Z",
        lastReviewedAt: "2026-01-01T00:00:00.000Z",
        reviewAfter: "2026-06-01T00:00:00.000Z",
      },
      sharing: {
        defaultDecision: "deny",
        allowedAssistantIds: ["asst_1"],
        deniedAssistantIds: ["asst_2"],
        allowedPurposes: ["chat"],
        deniedPurposes: ["marketing"],
        allowedProjectIds: ["proj_1"],
      },
      sourceNote: "Created by user in web UI",
      ...over,
    };
  }

  // Case 1: valid OwnerMemoryCreateRequest passes with all optional fields
  it("1. accepts a fully specified valid OwnerMemoryCreateRequest", () => {
    const req = validCreateRequest();
    validateOwnerMemoryCreateRequest(req);
  });

  // Case 2: valid minimal OwnerMemoryCreateRequest passes
  it("2. accepts a minimal valid OwnerMemoryCreateRequest", () => {
    const req: OwnerMemoryCreateRequest = {
      mutationId: "mut_minimal_001",
      title: "Minimal Title",
      canonicalText: "Minimal canonical text.",
      type: "identity",
    };
    validateOwnerMemoryCreateRequest(req);
  });

  // Case 3: rejects missing mutationId
  it("3. rejects create request with missing mutationId", () => {
    const req = validCreateRequest() as unknown as Record<string, unknown>;
    delete req.mutationId;
    assert.throws(() => validateOwnerMemoryCreateRequest(req));
  });

  // Case 4: rejects invalid mutationId syntax
  it("4. rejects create request with invalid mutationId syntax", () => {
    assert.throws(() =>
      validateOwnerMemoryCreateRequest(
        validCreateRequest({ mutationId: "invalid/id" }),
      ),
    );
    assert.throws(() =>
      validateOwnerMemoryCreateRequest(
        validCreateRequest({ mutationId: "../traversal" }),
      ),
    );
    assert.throws(() =>
      validateOwnerMemoryCreateRequest(
        validCreateRequest({ mutationId: "con" }),
      ),
    );
    assert.throws(() =>
      validateOwnerMemoryCreateRequest(validCreateRequest({ mutationId: "" })),
    );
  });

  // Case 5: rejects empty or oversized title
  it("5. rejects create request with empty or oversized title (>512 bytes)", () => {
    assert.throws(() =>
      validateOwnerMemoryCreateRequest(validCreateRequest({ title: "" })),
    );
    assert.throws(() =>
      validateOwnerMemoryCreateRequest(
        validCreateRequest({ title: "a".repeat(513) }),
      ),
    );
  });

  // Case 6: rejects empty or oversized canonicalText
  it("6. rejects create request with empty or oversized canonicalText (>32,000 bytes)", () => {
    assert.throws(() =>
      validateOwnerMemoryCreateRequest(
        validCreateRequest({ canonicalText: "" }),
      ),
    );
    assert.throws(() =>
      validateOwnerMemoryCreateRequest(
        validCreateRequest({ canonicalText: "a".repeat(32001) }),
      ),
    );
  });

  // Case 7: rejects invalid MemoryType enum
  it("7. rejects create request with invalid MemoryType enum", () => {
    assert.throws(() =>
      validateOwnerMemoryCreateRequest(
        validCreateRequest({ type: "unknown_type" as unknown as any }),
      ),
    );
  });

  // Case 8: rejects invalid MemoryScope
  it("8. rejects create request with invalid MemoryScope rules", () => {
    assert.throws(() =>
      validateOwnerMemoryCreateRequest(
        validCreateRequest({
          scope: { kind: "global", id: "not_allowed_on_global" } as any,
        }),
      ),
    );
    assert.throws(() =>
      validateOwnerMemoryCreateRequest(
        validCreateRequest({
          scope: { kind: "project" } as any, // missing id on project scope
        }),
      ),
    );
  });

  // Case 9: rejects tags array with > 128 tags or item > 128 bytes
  it("9. rejects tags exceeding count or length bounds", () => {
    assert.throws(() =>
      validateOwnerMemoryCreateRequest(
        validCreateRequest({
          tags: Array.from({ length: 129 }, (_, i) => `tag${i}`),
        }),
      ),
    );
    assert.throws(() =>
      validateOwnerMemoryCreateRequest(
        validCreateRequest({ tags: ["a".repeat(129)] }),
      ),
    );
  });

  // Case 10: rejects invalid sensitivity enum
  it("10. rejects create request with invalid sensitivity enum", () => {
    assert.throws(() =>
      validateOwnerMemoryCreateRequest(
        validCreateRequest({ sensitivity: "super_secret" as any }),
      ),
    );
  });

  // Case 11: rejects extra unknown fields in create request
  it("11. rejects extra unknown fields in create request", () => {
    const req = { ...validCreateRequest(), unexpectedField: "danger" };
    assert.throws(() => validateOwnerMemoryCreateRequest(req));
  });

  // Case 12: rejects present undefined fields
  it("12. rejects present undefined fields in create request", () => {
    const req = { ...validCreateRequest(), sourceNote: undefined };
    assert.throws(() => validateOwnerMemoryCreateRequest(req));
  });

  // Case 13: valid OwnerMemoryUpdateMutation passes
  it("13. accepts valid OwnerMemoryUpdateMutation", () => {
    const mut: OwnerMemoryMutationRequest = {
      operation: "update",
      mutationId: "mut_update_001",
      expectedVersion: 1,
      patch: {
        title: "Updated Title",
        canonicalText: "Updated canonical text",
      },
      editNote: "User corrected typo",
    };
    validateOwnerMemoryMutationRequest(mut);
  });

  // Case 14: rejects update mutation with empty patch
  it("14. rejects update mutation with empty patch", () => {
    const mut: OwnerMemoryMutationRequest = {
      operation: "update",
      mutationId: "mut_update_empty",
      expectedVersion: 1,
      patch: {},
    };
    assert.throws(() => validateOwnerMemoryMutationRequest(mut));
  });

  // Case 15: rejects update mutation with missing/non-positive expectedVersion
  it("15. rejects update mutation with non-positive expectedVersion", () => {
    assert.throws(() =>
      validateOwnerMemoryMutationRequest({
        operation: "update",
        mutationId: "mut_update_001",
        expectedVersion: 0,
        patch: { title: "New Title" },
      }),
    );
    assert.throws(() =>
      validateOwnerMemoryMutationRequest({
        operation: "update",
        mutationId: "mut_update_001",
        expectedVersion: -1,
        patch: { title: "New Title" },
      }),
    );
  });

  // Case 16: valid OwnerMemorySupersedeMutation passes
  it("16. accepts valid OwnerMemorySupersedeMutation", () => {
    const mut: OwnerMemoryMutationRequest = {
      operation: "supersede",
      mutationId: "mut_super_001",
      expectedVersion: 2,
      replacement: {
        title: "Replacement Title",
        canonicalText: "Replacement canonical text",
        type: "preference",
      },
      supersedeNote: "Superseded by newer decision",
    };
    validateOwnerMemoryMutationRequest(mut);
  });

  // Case 17: rejects supersede mutation with missing/invalid replacement candidate
  it("17. rejects supersede mutation with invalid replacement", () => {
    assert.throws(() =>
      validateOwnerMemoryMutationRequest({
        operation: "supersede",
        mutationId: "mut_super_002",
        expectedVersion: 1,
        replacement: {
          title: "",
          canonicalText: "text",
          type: "preference",
        },
      }),
    );
  });

  // Case 18: valid OwnerMemoryExpireMutation passes
  it("18. accepts valid OwnerMemoryExpireMutation", () => {
    const mut: OwnerMemoryMutationRequest = {
      operation: "expire",
      mutationId: "mut_exp_001",
      expectedVersion: 1,
      expiresAt: "2026-12-31T23:59:59.000Z",
      expireNote: "Temporary preference expired",
    };
    validateOwnerMemoryMutationRequest(mut);
  });

  // Case 19: rejects expire mutation with invalid RFC3339 date string
  it("19. rejects expire mutation with invalid RFC3339 date", () => {
    assert.throws(() =>
      validateOwnerMemoryMutationRequest({
        operation: "expire",
        mutationId: "mut_exp_002",
        expectedVersion: 1,
        expiresAt: "invalid-date",
      }),
    );
  });

  // Case 20: valid OwnerMemoryDeleteMutation passes
  it("20. accepts valid OwnerMemoryDeleteMutation", () => {
    const mut: OwnerMemoryMutationRequest = {
      operation: "delete",
      mutationId: "mut_del_001",
      expectedVersion: 1,
      reason: "Owner requested permanent deletion of sensitive record",
    };
    validateOwnerMemoryMutationRequest(mut);
  });

  // Case 21: rejects delete mutation with empty reason string
  it("21. rejects delete mutation with empty reason", () => {
    assert.throws(() =>
      validateOwnerMemoryMutationRequest({
        operation: "delete",
        mutationId: "mut_del_002",
        expectedVersion: 1,
        reason: "",
      }),
    );
  });

  // Case 22: rejects delete mutation with oversized reason (>8,000 bytes)
  it("22. rejects delete mutation with oversized reason (>8,000 bytes)", () => {
    assert.throws(() =>
      validateOwnerMemoryMutationRequest({
        operation: "delete",
        mutationId: "mut_del_003",
        expectedVersion: 1,
        reason: "a".repeat(8001),
      }),
    );
  });

  // Case 23: rejects mutation request with unknown operation enum
  it("23. rejects mutation request with unknown operation enum", () => {
    assert.throws(() =>
      validateOwnerMemoryMutationRequest({
        operation: "obliterate" as any,
        mutationId: "mut_unknown",
      }),
    );
  });

  // Case 24: rejects mutation request with present undefined
  it("24. rejects mutation request with present undefined fields", () => {
    assert.throws(() =>
      validateOwnerMemoryMutationRequest({
        operation: "delete",
        mutationId: "mut_del_004",
        reason: "reason",
        expectedVersion: undefined,
      }),
    );
  });

  // Case 25: valid OwnerMemoryMutationResult passes
  it("25. accepts valid OwnerMemoryMutationResult", () => {
    const res: OwnerMemoryMutationResult = {
      kind: "owner_memory_mutation",
      schema: "memori-owner-memory-mutation/1",
      vaultId: "vault_test",
      vaultRevision: "42",
      mutationId: "mut_res_001",
      operation: "create",
      status: "committed",
      memoryId: "mem_res_001",
      version: 1,
      contentHash: "a".repeat(64),
      replay: false,
      appliedAt: "2026-01-01T00:00:00.000Z",
    };
    validateOwnerMemoryMutationResult(res);
  });

  // Case 26: rejects mutation result with invalid status enum
  it("26. rejects mutation result with invalid status enum", () => {
    assert.throws(() =>
      validateOwnerMemoryMutationResult({
        kind: "owner_memory_mutation",
        schema: "memori-owner-memory-mutation/1",
        vaultId: "vault_test",
        vaultRevision: "42",
        mutationId: "mut_res_001",
        operation: "create",
        status: "halfway_done" as any,
        replay: false,
        appliedAt: "2026-01-01T00:00:00.000Z",
      }),
    );
  });

  // Case 27: valid OwnerMemoryMutationStatusResult passes
  it("27. accepts valid OwnerMemoryMutationStatusResult", () => {
    const res: OwnerMemoryMutationStatusResult = {
      kind: "owner_memory_mutation_status",
      schema: "memori-owner-memory-mutation-status/1",
      vaultId: "vault_test",
      vaultRevision: "42",
      mutationId: "mut_res_001",
      operation: "create",
      status: "committed",
      memoryId: "mem_res_001",
      version: 1,
      contentHash: "a".repeat(64),
      appliedAt: "2026-01-01T00:00:00.000Z",
    };
    validateOwnerMemoryMutationStatusResult(res);
  });

  // Case 28: rejects mutation status result containing canonicalText
  it("28. rejects mutation status result containing canonicalText", () => {
    assert.throws(() =>
      validateOwnerMemoryMutationStatusResult({
        kind: "owner_memory_mutation_status",
        schema: "memori-owner-memory-mutation-status/1",
        vaultId: "vault_test",
        vaultRevision: "42",
        mutationId: "mut_res_001",
        operation: "create",
        status: "committed",
        canonicalText: "leaked content",
      } as any),
    );
  });

  // Case 29: valid OwnerMemoryHistoryRequest passes
  it("29. accepts valid OwnerMemoryHistoryRequest", () => {
    validateOwnerMemoryHistoryRequest({ limit: 50, cursor: 5 });
    validateOwnerMemoryHistoryRequest({});
  });

  // Case 30: rejects history request with invalid limit
  it("30. rejects history request with limit < 1, > 100, or non-integer", () => {
    assert.throws(() => validateOwnerMemoryHistoryRequest({ limit: 0 }));
    assert.throws(() => validateOwnerMemoryHistoryRequest({ limit: 101 }));
    assert.throws(() => validateOwnerMemoryHistoryRequest({ limit: 1.5 }));
  });

  // Case 31: rejects history request with invalid cursor
  it("31. rejects history request with invalid cursor", () => {
    assert.throws(() => validateOwnerMemoryHistoryRequest({ cursor: 0 }));
    assert.throws(() => validateOwnerMemoryHistoryRequest({ cursor: -1 }));
    assert.throws(() => validateOwnerMemoryHistoryRequest({ cursor: 2.2 }));
  });

  // Case 32: valid OwnerMemoryHistoryResult passes
  it("32. accepts valid OwnerMemoryHistoryResult", () => {
    const res: OwnerMemoryHistoryResult = {
      kind: "owner_memory_history",
      schema: "memori-owner-memory-history/1",
      vaultId: "vault_test",
      vaultRevision: "10",
      memoryId: "mem_hist_001",
      total: 2,
      truncated: false,
      versions: [
        {
          version: 2,
          status: "active",
          title: "Version 2",
          scope: { kind: "global" },
          sensitivity: "normal",
          updatedAt: "2026-02-01T00:00:00.000Z",
          contentHash: "b".repeat(64),
          provenanceType: "manual",
          supersedes: [],
          supersededBy: [],
          isCurrent: true,
        },
        {
          version: 1,
          status: "superseded",
          title: "Version 1",
          scope: { kind: "global" },
          sensitivity: "normal",
          updatedAt: "2026-01-01T00:00:00.000Z",
          contentHash: "a".repeat(64),
          provenanceType: "manual",
          supersedes: [],
          supersededBy: [],
          isCurrent: false,
        },
      ],
      contentIncluded: false,
    };
    validateOwnerMemoryHistoryResult(res);
  });

  // Case 33: rejects history result with contentIncluded: true
  it("33. rejects history result with contentIncluded: true", () => {
    assert.throws(() =>
      validateOwnerMemoryHistoryResult({
        kind: "owner_memory_history",
        schema: "memori-owner-memory-history/1",
        vaultId: "vault_test",
        vaultRevision: "10",
        memoryId: "mem_hist_001",
        total: 1,
        truncated: false,
        versions: [],
        contentIncluded: true as any,
      }),
    );
  });

  // Case 34: rejects history result where versions are not strictly descending
  it("34. rejects history result where versions are not strictly descending", () => {
    assert.throws(() =>
      validateOwnerMemoryHistoryResult({
        kind: "owner_memory_history",
        schema: "memori-owner-memory-history/1",
        vaultId: "vault_test",
        vaultRevision: "10",
        memoryId: "mem_hist_001",
        total: 2,
        truncated: false,
        versions: [
          {
            version: 1, // Ascending order!
            status: "active",
            title: "Version 1",
            scope: { kind: "global" },
            sensitivity: "normal",
            updatedAt: "2026-01-01T00:00:00.000Z",
            contentHash: "a".repeat(64),
            provenanceType: "user_mutation",
            supersedes: [],
            supersededBy: [],
            isCurrent: false,
          },
          {
            version: 2,
            status: "active",
            title: "Version 2",
            scope: { kind: "global" },
            sensitivity: "normal",
            updatedAt: "2026-02-01T00:00:00.000Z",
            contentHash: "b".repeat(64),
            provenanceType: "user_mutation",
            supersedes: [],
            supersededBy: [],
            isCurrent: true,
          },
        ],
        contentIncluded: false,
      }),
    );
  });

  // Case 35: rejects history result with duplicate versions
  it("35. rejects history result with duplicate versions", () => {
    assert.throws(() =>
      validateOwnerMemoryHistoryResult({
        kind: "owner_memory_history",
        schema: "memori-owner-memory-history/1",
        vaultId: "vault_test",
        vaultRevision: "10",
        memoryId: "mem_hist_001",
        total: 2,
        truncated: false,
        versions: [
          {
            version: 1,
            status: "active",
            title: "Version 1",
            scope: { kind: "global" },
            sensitivity: "normal",
            updatedAt: "2026-01-01T00:00:00.000Z",
            contentHash: "a".repeat(64),
            provenanceType: "user_mutation",
            supersedes: [],
            supersededBy: [],
            isCurrent: true,
          },
          {
            version: 1, // Duplicate version 1!
            status: "active",
            title: "Version 1 dup",
            scope: { kind: "global" },
            sensitivity: "normal",
            updatedAt: "2026-01-01T00:00:00.000Z",
            contentHash: "a".repeat(64),
            provenanceType: "user_mutation",
            supersedes: [],
            supersededBy: [],
            isCurrent: false,
          },
        ],
        contentIncluded: false,
      }),
    );
  });

  // Case 36: client parser rejects mutation result on mutationId mismatch
  it("36. client parser rejects mutation result on mutationId mismatch", async () => {
    const client = new LoopbackDaemonClient({
      baseUrl: "http://127.0.0.1:8787",
      testOnlyToken: "0".repeat(32),
    });
    // Stub client.request
    (client as any).request = async () => ({
      kind: "owner_memory_mutation",
      schema: "memori-owner-memory-mutation/1",
      vaultId: "vault_test",
      vaultRevision: "1",
      mutationId: "mut_mismatch",
      operation: "create",
      status: "committed",
      memoryId: "mem_001",
      version: 1,
      contentHash: "a".repeat(64),
      replay: false,
      appliedAt: "2026-01-01T00:00:00.000Z",
    });
    await assert.rejects(async () => {
      await client.ownerCreateMemory({
        mutationId: "mut_expected",
        title: "Title",
        canonicalText: "Text",
        type: "identity",
      });
    }, "invalid_response");
  });

  // Case 37: client parser rejects history result on memoryId mismatch
  it("37. client parser rejects history result on memoryId mismatch", async () => {
    const client = new LoopbackDaemonClient({
      baseUrl: "http://127.0.0.1:8787",
      testOnlyToken: "0".repeat(32),
    });
    // Stub client.request
    (client as any).request = async () => ({
      kind: "owner_memory_history",
      schema: "memori-owner-memory-history/1",
      vaultId: "vault_test",
      vaultRevision: "1",
      memoryId: "mem_other",
      total: 0,
      truncated: false,
      versions: [],
      contentIncluded: false,
    });
    await assert.rejects(async () => {
      await client.ownerMemoryHistory("mem_target");
    }, "invalid_response");
  });
});
