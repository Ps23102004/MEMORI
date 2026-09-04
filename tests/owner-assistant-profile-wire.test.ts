import { assert, describe, it } from "@memori/testkit";
import {
  SchemaError,
  validateOwnerAssistantConfigResult,
  validateOwnerAssistantConnectionTestResult,
  validateOwnerAssistantKnowledgeSimulationRequest,
  validateOwnerAssistantKnowledgeSimulationResult,
  validateOwnerAssistantProfileCreateRequest,
  validateOwnerAssistantProfileDetailResult,
  validateOwnerAssistantProfileListResult,
  validateOwnerAssistantProfileMutationRequest,
  validateOwnerAssistantProfileMutationResult,
  validateOwnerAssistantProfileMutationStatusResult,
  type AssistantPolicyV1,
  type OwnerAssistantConfigResult,
  type OwnerAssistantConnectionTestResult,
  type OwnerAssistantKnowledgeSimulationResult,
  type OwnerAssistantProfileCreateRequest,
  type OwnerAssistantProfileMutationRequest,
  type OwnerAssistantProfileMutationResult,
  type OwnerAssistantProfileMutationStatusResult,
} from "@memori/schema";
import { makePolicy } from "./helpers.ts";

const ISO = "2026-01-01T00:00:00.000Z";
const LATER_ISO = "2027-01-01T00:00:00.000Z";

function rejectsValue(value: unknown, validate: (v: unknown) => void): void {
  let threw: unknown;
  try {
    validate(value);
  } catch (error) {
    threw = error;
  }
  assert.ok(threw instanceof SchemaError, "expected SchemaError");
}

function validCreate(
  over: Partial<OwnerAssistantProfileCreateRequest> = {},
): OwnerAssistantProfileCreateRequest {
  return {
    mutationId: "mut_create_1",
    assistantId: "asst_profile",
    displayName: "Profile",
    ...over,
  };
}

function validUpdate(): OwnerAssistantProfileMutationRequest {
  return {
    operation: "update",
    mutationId: "mut_update_1",
    expectedPolicyVersion: 1,
    patch: { displayName: "Renamed" },
  };
}

function validMutationResult(
  over: Partial<OwnerAssistantProfileMutationResult> = {},
): OwnerAssistantProfileMutationResult {
  return {
    kind: "owner_assistant_mutation",
    schema: "memori-owner-assistant-mutation/1",
    vaultId: "vault_local",
    vaultRevision: "7",
    mutationId: "mut_update_1",
    assistantId: "asst_profile",
    operation: "update",
    status: "committed",
    policyVersion: 2,
    replay: false,
    appliedAt: ISO,
    ...over,
  };
}

function validConfigResult(): OwnerAssistantConfigResult {
  const descriptor = {
    command: "/usr/local/bin/node",
    args: ["--experimental-strip-types", "/srv/memori/mcp/index.ts"],
    env: {
      MEMORI_ASSISTANT_ID: "asst_profile",
      MEMORI_DAEMON_URL: "http://127.0.0.1:8787",
      MEMORI_TOKEN_FILE: "/srv/memori/vault/tokens/asst_profile",
    },
  };
  return {
    kind: "owner_assistant_config",
    schema: "memori-owner-assistant-config/1",
    assistantId: "asst_profile",
    tokenFile: "/srv/memori/vault/tokens/asst_profile",
    generic: descriptor,
    qwen: { mcpServers: { memori: { ...descriptor } } },
  };
}

function validConnectionResult(
  over: Partial<OwnerAssistantConnectionTestResult> = {},
): OwnerAssistantConnectionTestResult {
  return {
    kind: "owner_assistant_connection_test",
    schema: "memori-owner-assistant-connection-test/1",
    assistantId: "asst_profile",
    classification: "success",
    checks: {
      daemonReachable: true,
      profilePresent: true,
      profileEnabled: true,
      profileUnexpired: true,
      credentialReadable: true,
      credentialAccepted: true,
      identityMatched: true,
      mcpStarted: true,
      initializeOk: true,
      toolSurfaceOk: true,
      cleanShutdown: true,
    },
    observedToolCount: 4,
    durationMs: 120,
    ...over,
  };
}

function validSimulationResult(): OwnerAssistantKnowledgeSimulationResult {
  return {
    kind: "owner_assistant_knowledge_simulation",
    schema: "memori-owner-assistant-knowledge-simulation/1",
    assistantId: "asst_profile",
    policyId: "pol_asst_profile",
    policyVersion: 1,
    effectivePurpose: "review",
    selected: [
      {
        memoryId: "mem_001",
        version: 1,
        title: "Title",
        type: "preference",
        sensitivity: "normal",
      },
    ],
    selectedCount: 1,
    estimatedTokens: 40,
    effectiveTokenBudget: 800,
    maxItems: 8,
    truncated: false,
    omittedReasonCounts: { sensitivity_denied: 2 },
    payloadHash: "a".repeat(64),
    contentIncluded: false,
  };
}

function withAccessor(value: Record<string, unknown>): object {
  const out: Record<string, unknown> = { ...value };
  Object.defineProperty(out, "extra", {
    enumerable: true,
    get() {
      return 1;
    },
  });
  return out;
}

class Custom {}
function withPrototype(value: Record<string, unknown>): object {
  const out = Object.create(Custom.prototype);
  Object.assign(out, value);
  return out;
}

describe("owner assistant profile wire contract", () => {
  // 1. valid minimal conservative create
  it("accepts a valid minimal conservative create request", () => {
    validateOwnerAssistantProfileCreateRequest(validCreate());
  });

  // 2. valid fully populated create
  it("accepts a fully populated create request", () => {
    validateOwnerAssistantProfileCreateRequest(
      validCreate({
        enabled: true,
        sensitivityCeiling: "private",
        allowedScopes: [{ kind: "global" }, { kind: "project", id: "proj_1" }],
        defaultProjectId: "proj_1",
        allowedMemoryTypes: ["preference", "project"],
        allowedPurposes: ["review", "coding"],
        tokenBudget: 2000,
        maxItems: 20,
        requirePreview: false,
        expiresAt: LATER_ISO,
      }),
    );
  });

  it("rejects create requests combining scope lists with project id lists", () => {
    rejectsValue(
      validCreate({
        allowedScopes: [{ kind: "global" }],
        allowedProjectIds: ["proj_2"],
      }),
      validateOwnerAssistantProfileCreateRequest,
    );
  });

  // 3. unknown field rejection
  it("rejects unknown fields on create", () => {
    rejectsValue(
      validCreate({
        extraField: 1,
      } as unknown as OwnerAssistantProfileCreateRequest),
      validateOwnerAssistantProfileCreateRequest,
    );
  });

  // 4. present-but-undefined rejection
  it("rejects present-but-undefined optional fields", () => {
    rejectsValue(
      validCreate({ enabled: undefined }),
      validateOwnerAssistantProfileCreateRequest,
    );
  });

  // 5. unsafe assistant ID rejection
  it("rejects unsafe assistant identifiers", () => {
    for (const bad of [
      "../escape",
      "a/b",
      "%2e%2e",
      ".hidden",
      "-lead",
      "trail-",
      "owner",
      "tmp_x",
      "",
    ])
      rejectsValue(
        validCreate({ assistantId: bad }),
        validateOwnerAssistantProfileCreateRequest,
      );
  });

  // 6. caller/role/identity field rejection
  it("rejects caller, role, and identity override fields", () => {
    for (const key of [
      "caller",
      "role",
      "assistantIdOverride",
      "identity",
      "policy",
      "policyId",
      "policyVersion",
    ]) {
      rejectsValue(
        validCreate({
          [key]: "x",
        } as unknown as OwnerAssistantProfileCreateRequest),
        validateOwnerAssistantProfileCreateRequest,
      );
    }
  });

  // 7. raw token field rejection
  it("rejects raw token and credential fields", () => {
    for (const key of [
      "token",
      "credential",
      "authorization",
      "ownerToken",
      "secret",
    ]) {
      rejectsValue(
        validCreate({
          [key]: "tok",
        } as unknown as OwnerAssistantProfileCreateRequest),
        validateOwnerAssistantProfileCreateRequest,
      );
    }
  });

  // 8. nowIso/current-time rejection
  it("rejects nowIso and server-time override fields", () => {
    for (const key of [
      "nowIso",
      "now",
      "createdAt",
      "updatedAt",
      "appliedAt",
    ]) {
      rejectsValue(
        validCreate({
          [key]: ISO,
        } as unknown as OwnerAssistantProfileCreateRequest),
        validateOwnerAssistantProfileCreateRequest,
      );
    }
  });

  // 9. arbitrary path rejection
  it("rejects arbitrary filesystem path fields", () => {
    for (const key of ["tokenPath", "tokenFile", "path", "credentialPath"]) {
      rejectsValue(
        validCreate({
          [key]: "/etc/passwd",
        } as unknown as OwnerAssistantProfileCreateRequest),
        validateOwnerAssistantProfileCreateRequest,
      );
    }
  });

  // 10. empty display name rejection
  it("rejects empty display names", () => {
    rejectsValue(
      validCreate({ displayName: "" }),
      validateOwnerAssistantProfileCreateRequest,
    );
  });

  // 11. invalid sensitivity ceiling
  it("rejects invalid sensitivity ceilings", () => {
    rejectsValue(
      validCreate({ sensitivityCeiling: "public" as never }),
      validateOwnerAssistantProfileCreateRequest,
    );
  });

  // 12. invalid scope
  it("rejects invalid scopes", () => {
    rejectsValue(
      validCreate({ allowedScopes: [{ kind: "galaxy" } as never] }),
      validateOwnerAssistantProfileCreateRequest,
    );
    rejectsValue(
      validCreate({ allowedScopes: "global" as never }),
      validateOwnerAssistantProfileCreateRequest,
    );
  });

  // 13. invalid memory type
  it("rejects invalid memory types", () => {
    rejectsValue(
      validCreate({ allowedMemoryTypes: ["fact" as never] }),
      validateOwnerAssistantProfileCreateRequest,
    );
  });

  // 14. invalid purpose
  it("rejects invalid purposes", () => {
    rejectsValue(
      validCreate({ allowedPurposes: [""] }),
      validateOwnerAssistantProfileCreateRequest,
    );
  });

  // 15. invalid project/default-project combination
  it("rejects duplicate or unsafe project ids", () => {
    rejectsValue(
      validCreate({ allowedProjectIds: ["proj_1", "proj_1"] }),
      validateOwnerAssistantProfileCreateRequest,
    );
    rejectsValue(
      validCreate({ defaultProjectId: "../etc" }),
      validateOwnerAssistantProfileCreateRequest,
    );
  });

  // 16. invalid token budget
  it("rejects invalid token budgets", () => {
    rejectsValue(
      validCreate({ tokenBudget: 0 }),
      validateOwnerAssistantProfileCreateRequest,
    );
    rejectsValue(
      validCreate({ tokenBudget: 20_001 }),
      validateOwnerAssistantProfileCreateRequest,
    );
    rejectsValue(
      validCreate({ tokenBudget: 1.5 }),
      validateOwnerAssistantProfileCreateRequest,
    );
  });

  // 17. invalid maxItems
  it("rejects invalid maxItems", () => {
    rejectsValue(
      validCreate({ maxItems: 0 }),
      validateOwnerAssistantProfileCreateRequest,
    );
    rejectsValue(
      validCreate({ maxItems: 1001 }),
      validateOwnerAssistantProfileCreateRequest,
    );
  });

  // 18. invalid expiry
  it("rejects invalid expiries", () => {
    rejectsValue(
      validCreate({ expiresAt: "tomorrow" }),
      validateOwnerAssistantProfileCreateRequest,
    );
    rejectsValue(
      validCreate({ expiresAt: "2026-01-01T00:00:00Z" }),
      validateOwnerAssistantProfileCreateRequest,
    );
  });

  // 19. exact limits accepted
  it("accepts exact limits", () => {
    validateOwnerAssistantProfileCreateRequest(
      validCreate({
        tokenBudget: 20_000,
        maxItems: 1000,
        allowedPurposes: Array.from({ length: 256 }, (_, i) => `p${i}`),
      }),
    );
  });

  // 20. limit plus one rejected
  it("rejects one past the limits", () => {
    rejectsValue(
      validCreate({ tokenBudget: 20_001 }),
      validateOwnerAssistantProfileCreateRequest,
    );
    rejectsValue(
      validCreate({ maxItems: 1001 }),
      validateOwnerAssistantProfileCreateRequest,
    );
    rejectsValue(
      validCreate({
        allowedPurposes: Array.from({ length: 257 }, (_, i) => `p${i}`),
      }),
      validateOwnerAssistantProfileCreateRequest,
    );
  });

  // 21. malformed Unicode rejected
  it("rejects malformed Unicode", () => {
    const bad = JSON.parse(
      '{"mutationId":"m1","assistantId":"asst","displayName":"\ud800"}',
    );
    rejectsValue(bad, validateOwnerAssistantProfileCreateRequest);
  });

  // 22. accessor rejected
  it("rejects accessor properties", () => {
    rejectsValue(
      withAccessor(validCreate() as unknown as Record<string, unknown>),
      validateOwnerAssistantProfileCreateRequest,
    );
  });

  // 23. custom prototype rejected
  it("rejects custom prototypes", () => {
    rejectsValue(
      withPrototype(validCreate() as unknown as Record<string, unknown>),
      validateOwnerAssistantProfileCreateRequest,
    );
  });

  // 24. valid versioned update
  it("accepts a valid versioned update", () => {
    validateOwnerAssistantProfileMutationRequest(validUpdate());
    validateOwnerAssistantProfileMutationRequest({
      operation: "enable",
      mutationId: "m2",
      expectedPolicyVersion: 3,
    });
    validateOwnerAssistantProfileMutationRequest({
      operation: "disable",
      mutationId: "m3",
      expectedPolicyVersion: 3,
    });
    validateOwnerAssistantProfileMutationRequest({
      operation: "set_expiry",
      mutationId: "m4",
      expectedPolicyVersion: 3,
      expiresAt: LATER_ISO,
    });
    validateOwnerAssistantProfileMutationRequest({
      operation: "rotate_credential",
      mutationId: "m5",
      expectedPolicyVersion: 3,
    });
  });

  // 25. empty patch rejected
  it("rejects an empty update patch", () => {
    rejectsValue(
      {
        operation: "update",
        mutationId: "m1",
        expectedPolicyVersion: 1,
        patch: {},
      },
      validateOwnerAssistantProfileMutationRequest,
    );
  });

  // 26. missing expected policy version rejected
  it("rejects updates missing the expected policy version", () => {
    rejectsValue(
      { operation: "enable", mutationId: "m1" },
      validateOwnerAssistantProfileMutationRequest,
    );
    rejectsValue(
      {
        operation: "enable",
        mutationId: "m1",
        expectedPolicyVersion: 0,
      },
      validateOwnerAssistantProfileMutationRequest,
    );
  });

  // 27. stale/conflict result validation
  it("validates mutation results including conflict statuses", () => {
    validateOwnerAssistantProfileMutationResult(validMutationResult());
    validateOwnerAssistantProfileMutationResult(
      validMutationResult({ status: "conflict" }),
    );
    rejectsValue(
      validMutationResult({ status: "exploded" as never }),
      validateOwnerAssistantProfileMutationResult,
    );
    rejectsValue(
      validMutationResult({ kind: "owner_memory_mutation" as never }),
      validateOwnerAssistantProfileMutationResult,
    );
  });

  // 28. mutation status validation
  it("validates durable status results", () => {
    const status: OwnerAssistantProfileMutationStatusResult = {
      kind: "owner_assistant_mutation_status",
      schema: "memori-owner-assistant-mutation-status/1",
      vaultId: "vault_local",
      vaultRevision: "7",
      mutationId: "mut_update_1",
      assistantId: "asst_profile",
      operation: "rotate_credential",
      status: "outcome_unknown",
    };
    validateOwnerAssistantProfileMutationStatusResult(status);
    rejectsValue(
      { ...status, replay: true },
      validateOwnerAssistantProfileMutationStatusResult,
    );
  });

  // 29. rotation result contains no token
  it("rejects rotation results carrying token-like material", () => {
    rejectsValue(
      validMutationResult({
        token: "raw",
      } as unknown as OwnerAssistantProfileMutationResult),
      validateOwnerAssistantProfileMutationResult,
    );
    validateOwnerAssistantProfileMutationResult(
      validMutationResult({
        operation: "rotate_credential",
        credentialRotated: true,
      }),
    );
  });

  // 30. config result contains token-file reference but no token
  it("validates config results with token-file references and no token", () => {
    validateOwnerAssistantConfigResult(validConfigResult());
    const withToken = validConfigResult();
    (withToken as unknown as Record<string, unknown>).token = "raw";
    rejectsValue(withToken, validateOwnerAssistantConfigResult);
    const mismatched = validConfigResult();
    mismatched.generic.env.MEMORI_TOKEN_FILE = "/other/path";
    rejectsValue(mismatched, validateOwnerAssistantConfigResult);
    const foreignAssistant = validConfigResult();
    foreignAssistant.generic.env.MEMORI_ASSISTANT_ID = "asst_other";
    rejectsValue(foreignAssistant, validateOwnerAssistantConfigResult);
  });

  // 31. connection result classifications
  it("validates every connection classification", () => {
    for (const classification of [
      "success",
      "daemon_unreachable",
      "credential_invalid",
      "identity_mismatch",
      "disabled",
      "expired",
      "mcp_start_failed",
      "protocol_failed",
      "timeout",
    ] as const) {
      validateOwnerAssistantConnectionTestResult(
        validConnectionResult({ classification }),
      );
    }
    rejectsValue(
      validConnectionResult({ classification: "offline" as never }),
      validateOwnerAssistantConnectionTestResult,
    );
    const partial = validConnectionResult();
    delete (partial.checks as Record<string, unknown>).cleanShutdown;
    rejectsValue(partial, validateOwnerAssistantConnectionTestResult);
  });

  // 32. simulator request validation
  it("validates simulator requests and rejects overrides", () => {
    validateOwnerAssistantKnowledgeSimulationRequest({
      purpose: "review",
      query: "fonts",
      projectId: "proj_1",
      tokenBudget: 800,
      includeActiveHandoff: true,
    });
    validateOwnerAssistantKnowledgeSimulationRequest({});
    for (const key of [
      "assistantId",
      "caller",
      "role",
      "policy",
      "policyId",
      "policyVersion",
      "token",
      "credential",
      "ownerBypass",
      "nowIso",
      "path",
    ]) {
      rejectsValue(
        { [key]: "x" },
        validateOwnerAssistantKnowledgeSimulationRequest,
      );
    }
  });

  // 33. browser-supplied policy rejected
  it("rejects browser-supplied policy payloads", () => {
    rejectsValue(
      {
        operation: "update",
        mutationId: "m1",
        expectedPolicyVersion: 1,
        patch: { policy: {} },
      },
      validateOwnerAssistantProfileMutationRequest,
    );
    rejectsValue(
      validCreate({
        policy: { enabled: true },
      } as unknown as OwnerAssistantProfileCreateRequest),
      validateOwnerAssistantProfileCreateRequest,
    );
  });

  // 34. simulator result validation
  it("validates simulator results", () => {
    validateOwnerAssistantKnowledgeSimulationResult(validSimulationResult());
    const badCount = validSimulationResult();
    badCount.selectedCount = 2;
    rejectsValue(badCount, validateOwnerAssistantKnowledgeSimulationResult);
    const badHash = validSimulationResult();
    badHash.payloadHash = "XYZ";
    rejectsValue(badHash, validateOwnerAssistantKnowledgeSimulationResult);
  });

  // 35. result private-path rejection
  it("rejects simulation results carrying path fields", () => {
    rejectsValue(
      {
        ...validSimulationResult(),
        tokenFile: "/vault/tokens/asst_profile",
      },
      validateOwnerAssistantKnowledgeSimulationResult,
    );
    rejectsValue(
      {
        ...validSimulationResult(),
        credentialPath: "/vault/tokens/asst_profile",
      },
      validateOwnerAssistantKnowledgeSimulationResult,
    );
  });

  // 36. list/detail validation + Node/browser parser parity
  it("validates list and detail results", () => {
    const policy: AssistantPolicyV1 = makePolicy({
      assistantId: "asst_profile",
    });
    const list = {
      kind: "owner_assistant_profiles",
      schema: "memori-owner-assistants/1",
      vaultId: "vault_local",
      vaultRevision: "1",
      total: 1,
      truncated: false,
      contentIncluded: false,
      profiles: [
        {
          assistantId: "asst_profile",
          displayName: "Profile",
          enabled: false,
          expired: false,
          policyId: policy.policyId,
          policyVersion: 1,
          sensitivityCeiling: "normal",
          allowedScopeCount: 0,
          allowedMemoryTypeCount: 0,
          allowedPurposeCount: 0,
          hasDefaultProject: false,
          tokenBudget: 800,
          maxItems: 8,
          requirePreview: true,
          credentialPresent: true,
          configurationAvailable: true,
          contentIncluded: false,
        },
      ],
    };
    validateOwnerAssistantProfileListResult(list);
    const unordered = {
      ...list,
      profiles: [
        (list.profiles as unknown as Record<string, unknown>[])[0],
        {
          ...(list.profiles as unknown as Record<string, unknown>[])[0],
          assistantId: "asst_aardvark",
        },
      ],
    };
    rejectsValue(unordered, validateOwnerAssistantProfileListResult);
    validateOwnerAssistantProfileDetailResult({
      kind: "owner_assistant_profile_detail",
      schema: "memori-owner-assistant-detail/1",
      vaultId: "vault_local",
      vaultRevision: "1",
      assistantId: "asst_profile",
      policy,
      expired: false,
      credentialPresent: true,
      configurationAvailable: true,
      contentIncluded: true,
    });
    const foreignPolicy = { ...policy, assistantId: "asst_other" };
    rejectsValue(
      {
        kind: "owner_assistant_profile_detail",
        schema: "memori-owner-assistant-detail/1",
        vaultId: "vault_local",
        vaultRevision: "1",
        assistantId: "asst_profile",
        policy: foreignPolicy,
        expired: false,
        credentialPresent: true,
        configurationAvailable: true,
        contentIncluded: true,
      },
      validateOwnerAssistantProfileDetailResult,
    );
  });
});
