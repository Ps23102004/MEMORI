import { describe, it, assert } from "@memori/testkit";
import { makeMemory, makePolicy, isoNow } from "./helpers.ts";
import { evaluatePolicy, filterByPolicy } from "@memori/policy";

const QA = "assistant_qwen";

describe("policy fires default-deny at each gate", () => {
  it("allows a reachable global record for an authorized assistant", () => {
    const m = makeMemory({
      type: "preference",
      sensitivity: "normal",
      sharing: {
        defaultDecision: "deny",
        allowedAssistantIds: [QA],
        deniedAssistantIds: [],
        allowedPurposes: ["review"],
        deniedPurposes: [],
        allowedProjectIds: [],
      },
    });
    const d = evaluatePolicy(
      makePolicy({ assistantId: QA }),
      m,
      { assistantId: QA, purpose: "review" },
      isoNow(),
    );
    assert.eq(d.allowed, true);
    assert.eq(d.reason, "allowed");
  });

  it("denies when the assistant is disabled", () => {
    const m = makeMemory();
    const d = evaluatePolicy(
      makePolicy({ assistantId: QA, enabled: false }),
      m,
      { assistantId: QA, purpose: "review" },
      isoNow(),
    );
    assert.eq(d.reason, "assistant_disabled");
    assert.ok(!d.allowed);
  });

  it("denies when the policy has expired", () => {
    const m = makeMemory();
    const d = evaluatePolicy(
      makePolicy({
        assistantId: QA,
        expiresAt: "2020-01-01T00:00:00.000Z",
      }),
      m,
      { assistantId: QA, purpose: "review" },
      isoNow(),
    );
    assert.eq(d.reason, "policy_expired");
  });

  it("denies a memory type not in the allow-list", () => {
    const m = makeMemory({
      type: "identity",
      sharing: {
        defaultDecision: "deny",
        allowedAssistantIds: [QA],
        deniedAssistantIds: [],
        allowedPurposes: ["review"],
        deniedPurposes: [],
        allowedProjectIds: [],
      },
    });
    const d = evaluatePolicy(
      makePolicy({
        assistantId: QA,
        allowedMemoryTypes: ["preference"],
      }),
      m,
      { assistantId: QA, purpose: "review" },
      isoNow(),
    );
    assert.eq(d.reason, "type_denied");
    assert.ok(!d.allowed);
  });

  it("denies a record above the sensitivity ceiling", () => {
    const m = makeMemory({
      type: "reference",
      sensitivity: "highly_sensitive",
      sensitivityReasons: ["health"],
      verification: "user_confirmed",
      sharing: {
        defaultDecision: "deny",
        allowedAssistantIds: [QA],
        deniedAssistantIds: [],
        allowedPurposes: ["review"],
        deniedPurposes: [],
        allowedProjectIds: [],
      },
    });
    const d = evaluatePolicy(
      makePolicy({
        assistantId: QA,
        sensitivityCeiling: "private",
      }),
      m,
      { assistantId: QA, purpose: "review" },
      isoNow(),
    );
    assert.eq(d.reason, "sensitivity_denied");
    assert.ok(!d.allowed);
  });

  it("denies a purpose outside the allow-list", () => {
    const m = makeMemory({
      sensitivity: "normal",
      sharing: {
        defaultDecision: "deny",
        allowedAssistantIds: [QA],
        deniedAssistantIds: [],
        allowedPurposes: ["review"],
        deniedPurposes: [],
        allowedProjectIds: [],
      },
    });
    const d = evaluatePolicy(
      makePolicy({
        assistantId: QA,
        allowedPurposes: ["review"],
      }),
      m,
      { assistantId: QA, purpose: "deletion" },
      isoNow(),
    );
    assert.eq(d.reason, "purpose_denied");
  });

  it("denies a project scope that mismatches the request project", () => {
    const m = makeMemory({
      type: "project",
      scope: { kind: "project", id: "proj_alpha" },
      sharing: {
        defaultDecision: "deny",
        allowedAssistantIds: [QA],
        deniedAssistantIds: [],
        allowedPurposes: ["review"],
        deniedPurposes: [],
        allowedProjectIds: [],
      },
    });
    const d = evaluatePolicy(
      makePolicy({
        assistantId: QA,
        defaultProjectId: "proj_beta",
      }),
      m,
      { assistantId: QA, purpose: "review", projectId: "proj_beta" },
      isoNow(),
    );
    assert.eq(d.reason, "scope_denied");
  });

  it("denies records that are not active", () => {
    for (const status of ["superseded", "disputed", "proposed"] as const) {
      const m = makeMemory({
        status,
        sharing: {
          defaultDecision: "deny",
          allowedAssistantIds: [QA],
          deniedAssistantIds: [],
          allowedPurposes: ["review"],
          deniedPurposes: [],
          allowedProjectIds: [],
        },
      });
      const d = evaluatePolicy(
        makePolicy({ assistantId: QA }),
        m,
        { assistantId: QA, purpose: "review" },
        isoNow(),
      );
      assert.eq(d.reason, "record_inactive");
      assert.ok(!d.allowed);
    }
    const exp = makeMemory({
      status: "expired",
      sharing: {
        defaultDecision: "deny",
        allowedAssistantIds: [QA],
        deniedAssistantIds: [],
        allowedPurposes: ["review"],
        deniedPurposes: [],
        allowedProjectIds: [],
      },
    });
    const de = evaluatePolicy(
      makePolicy({ assistantId: QA }),
      exp,
      { assistantId: QA, purpose: "review" },
      isoNow(),
    );
    assert.eq(de.reason, "record_expired");
  });

  it("per-record sharing override denies an otherwise-permissive policy", () => {
    const m = makeMemory({
      sharing: {
        defaultDecision: "deny",
        allowedAssistantIds: ["other_assistant"],
        deniedAssistantIds: [QA],
        allowedPurposes: [],
        deniedPurposes: [],
        allowedProjectIds: [],
      },
    });
    const d = evaluatePolicy(
      makePolicy({ assistantId: QA }),
      m,
      { assistantId: QA, purpose: "review" },
      isoNow(),
    );
    assert.eq(d.reason, "record_override_denied");
    assert.ok(!d.allowed);
  });

  it("explicit denied scope beats an allow", () => {
    const m = makeMemory({
      type: "project",
      scope: { kind: "project", id: "secret" },
      sharing: {
        defaultDecision: "deny",
        allowedAssistantIds: [QA],
        deniedAssistantIds: [],
        allowedPurposes: ["review"],
        deniedPurposes: [],
        allowedProjectIds: [],
      },
    });
    const p = makePolicy({
      assistantId: QA,
      allowedScopes: [{ kind: "project" }, { kind: "global" }],
      deniedScopes: [{ kind: "project", id: "secret" }],
    });
    const d = evaluatePolicy(
      p,
      m,
      { assistantId: QA, purpose: "review", projectId: "secret" },
      isoNow(),
    );
    assert.eq(d.reason, "scope_denied");
  });
});

// Security-critical: identity cannot be spoofed, and denied items are never
// returned to the caller.
describe(
  "identity cannot be spoofed / denied items are not leaked",
  () => {
    it("uses only the identity passed by the daemon, not tool input", () => {
      const m = makeMemory({
        sharing: {
          defaultDecision: "deny",
          allowedAssistantIds: [QA],
          deniedAssistantIds: [],
          allowedPurposes: [],
          deniedPurposes: [],
          allowedProjectIds: [],
        },
      });
      const good = evaluatePolicy(
        makePolicy({ assistantId: QA }),
        m,
        { assistantId: QA, purpose: "review" },
        isoNow(),
      );
      assert.ok(good.allowed, "qwen is explicitly authorized by the record");
      const bad = evaluatePolicy(
        makePolicy({ assistantId: "assistant_other" }),
        m,
        { assistantId: "assistant_other", purpose: "review" },
        isoNow(),
      );
      assert.ok(
        !bad.allowed,
        "a different identity is denied by the same deny-by-default record",
      );
    });

    it("filterByPolicy never returns a denied (highly-sensitive) item", () => {
      const privateRec = makeMemory({
        type: "reference",
        sensitivity: "highly_sensitive",
        sensitivityReasons: ["health"],
        verification: "user_confirmed",
        sharing: {
          defaultDecision: "deny",
          allowedAssistantIds: [QA],
          deniedAssistantIds: [],
          allowedPurposes: [],
          deniedPurposes: [],
          allowedProjectIds: [],
        },
      });
      const normal = makeMemory({
        sensitivity: "normal",
        sharing: {
          defaultDecision: "deny",
          allowedAssistantIds: [QA],
          deniedAssistantIds: [],
          allowedPurposes: ["review"],
          deniedPurposes: [],
          allowedProjectIds: [],
        },
      });
      const p = makePolicy({ assistantId: QA, sensitivityCeiling: "private" });
      const { allowed } = filterByPolicy(
        p,
        [privateRec, normal],
        { assistantId: QA, purpose: "review" },
        isoNow(),
      );
      assert.eq(allowed.map((m) => m.id).sort(), [normal.id]);
      assert.eq(allowed.length, 1);
      assert.ok(
        !allowed.some((m) => m.id === privateRec.id),
        "highly-sensitive record must be absent from allowed results",
      );
    });
  },
  ["unit", "security"],
);
