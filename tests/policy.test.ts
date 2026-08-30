import { describe, it, assert } from "@memori/testkit";
import { makeMemory, makePolicy, isoNow } from "./helpers.ts";
import { evaluatePolicy, filterByPolicy } from "@memori/policy";
import {
  contentHashOf,
  type AssistantPolicyV1,
  type MemoryRecordV1,
} from "@memori/schema";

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

  it(
    "denies when no purpose is declared",
    () => {
      const m = makeMemory({
        sharing: {
          defaultDecision: "allow",
          allowedAssistantIds: [],
          deniedAssistantIds: [],
          allowedPurposes: [],
          deniedPurposes: [],
          allowedProjectIds: [],
        },
      });
      const d = evaluatePolicy(
        makePolicy({ assistantId: QA }),
        m,
        { assistantId: QA },
        isoNow(),
      );
      assert.eq(d.reason, "purpose_denied");
      assert.ok(!d.allowed);
    },
    ["unit", "security"],
  );

  it(
    "denies unknown record and policy enum values even with a matching hash",
    () => {
      const base = makeMemory({
        sharing: {
          defaultDecision: "allow",
          allowedAssistantIds: [],
          deniedAssistantIds: [],
          allowedPurposes: [],
          deniedPurposes: [],
          allowedProjectIds: [],
        },
      });
      for (const [field, value] of [
        ["type", "unknown_type"],
        ["status", "unknown_status"],
        ["sensitivity", "unknown_sensitivity"],
      ] as const) {
        const record = {
          ...base,
          [field]: value,
          contentHash: "",
        } as unknown as MemoryRecordV1;
        record.contentHash = contentHashOf(record);
        const decision = evaluatePolicy(
          makePolicy({ assistantId: QA }),
          record,
          { assistantId: QA, purpose: "review" },
          isoNow(),
        );
        assert.eq(decision.reason, "invalid_record");
        assert.ok(!decision.allowed);
      }

      const malformedScope = {
        ...base,
        scope: { kind: "filesystem" },
        contentHash: "",
      } as unknown as MemoryRecordV1;
      malformedScope.contentHash = contentHashOf(malformedScope);
      assert.eq(
        evaluatePolicy(
          makePolicy({ assistantId: QA }),
          malformedScope,
          { assistantId: QA, purpose: "review" },
          isoNow(),
        ).reason,
        "invalid_record",
      );

      const corruptPolicy = {
        ...makePolicy({ assistantId: QA }),
        sensitivityCeiling: "unknown_sensitivity",
      } as unknown as AssistantPolicyV1;
      const policyDecision = evaluatePolicy(
        corruptPolicy,
        base,
        { assistantId: QA, purpose: "review" },
        isoNow(),
      );
      assert.eq(policyDecision.reason, "invalid_policy");
      assert.ok(!policyDecision.allowed);
    },
    ["unit", "security"],
  );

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

  it(
    "requires an explicit global allow and a concrete matching project",
    () => {
      const global = makeMemory({
        sharing: {
          defaultDecision: "allow",
          allowedAssistantIds: [],
          deniedAssistantIds: [],
          allowedPurposes: [],
          deniedPurposes: [],
          allowedProjectIds: [],
        },
      });
      const noGlobal = evaluatePolicy(
        makePolicy({ assistantId: QA, allowedScopes: [] }),
        global,
        { assistantId: QA, purpose: "review" },
        isoNow(),
      );
      assert.eq(noGlobal.reason, "scope_denied");

      const project = makeMemory({
        scope: { kind: "project", id: "project_bound" },
        sharing: {
          defaultDecision: "allow",
          allowedAssistantIds: [],
          deniedAssistantIds: [],
          allowedPurposes: [],
          deniedPurposes: [],
          allowedProjectIds: [],
        },
      });
      const wildcard = makePolicy({
        assistantId: QA,
        allowedScopes: [{ kind: "project" }],
      });
      assert.eq(
        evaluatePolicy(
          wildcard,
          project,
          { assistantId: QA, purpose: "review" },
          isoNow(),
        ).reason,
        "scope_denied",
      );
      assert.eq(
        evaluatePolicy(
          wildcard,
          project,
          {
            assistantId: QA,
            purpose: "review",
            projectId: "project_other",
          },
          isoNow(),
        ).reason,
        "scope_denied",
      );
      assert.ok(
        evaluatePolicy(
          wildcard,
          project,
          {
            assistantId: QA,
            purpose: "review",
            projectId: "project_bound",
          },
          isoNow(),
        ).allowed,
      );
      assert.ok(
        evaluatePolicy(
          makePolicy({
            assistantId: QA,
            allowedScopes: [{ kind: "project" }],
            defaultProjectId: "project_bound",
          }),
          project,
          { assistantId: QA, purpose: "review" },
          isoNow(),
        ).allowed,
        "a matching policy default is the effective project",
      );
    },
    ["unit", "security"],
  );

  it(
    "enforces per-record allowed projects for allow and deny sharing shapes",
    () => {
      for (const defaultDecision of ["allow", "deny"] as const) {
        const record = makeMemory({
          sharing: {
            defaultDecision,
            allowedAssistantIds: defaultDecision === "deny" ? [QA] : [],
            deniedAssistantIds: [],
            allowedPurposes: [],
            deniedPurposes: [],
            allowedProjectIds: ["project_shared"],
          },
        });
        const policy = makePolicy({ assistantId: QA });
        const matching = evaluatePolicy(
          policy,
          record,
          {
            assistantId: QA,
            purpose: "review",
            projectId: "project_shared",
          },
          isoNow(),
        );
        assert.ok(matching.allowed, `${defaultDecision} matching project`);
        const matchingDefault = evaluatePolicy(
          makePolicy({
            assistantId: QA,
            defaultProjectId: "project_shared",
          }),
          record,
          { assistantId: QA, purpose: "review" },
          isoNow(),
        );
        assert.ok(
          matchingDefault.allowed,
          `${defaultDecision} matching default project`,
        );
        for (const request of [
          { assistantId: QA, purpose: "review" },
          {
            assistantId: QA,
            purpose: "review",
            projectId: "project_other",
          },
        ]) {
          const denied = evaluatePolicy(policy, record, request, isoNow());
          assert.eq(denied.reason, "record_override_denied");
          assert.ok(!denied.allowed);
        }
      }
    },
    ["unit", "security"],
  );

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
