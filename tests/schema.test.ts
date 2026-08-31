import { describe, it, assert } from "@memori/testkit";
import {
  canonicalStringify,
  canonicalHash,
  contentPayload,
  contentHashOf,
  MAX_ASSISTANT_POLICY_BYTES,
  MAX_MEMORY_RECORD_BYTES,
  MAX_MEMORY_PROPOSAL_BYTES,
  validateAssistantPolicy,
  validateMemoryRecord,
  validateMemoryProposal,
  verifyMemoryRecordHash,
  assertSensitivityNotLowered,
  type ContextPreviewRequest,
  type MemoryRecordV1,
  type MemoryProposalV1,
} from "@memori/schema";
import { evaluatePolicy } from "@memori/policy";
import { makeMemory, makePolicy, isoNow } from "./helpers.ts";

function jsonClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function escapedPolicyPurposes(controlCount: number): string[] {
  return Array.from(
    { length: 256 },
    (_, index) =>
      `purpose_${String(index).padStart(3, "0")}_${"\u0001".repeat(controlCount)}`,
  );
}

function hashOf(
  id: string,
  text: string,
  version: number,
  vaultId: string,
): string {
  const rec: MemoryRecordV1 = {
    schemaVersion: 1,
    id,
    vaultId,
    title: "T",
    canonicalText: text,
    type: "preference",
    status: "active",
    scope: { kind: "global" },
    tags: [],
    sensitivity: "normal",
    sensitivityReasons: [],
    importance: 0.5,
    confidence: 0.7,
    verification: "user_confirmed",
    provenance: [],
    validity: {},
    sharing: {
      defaultDecision: "deny",
      allowedAssistantIds: [],
      deniedAssistantIds: [],
      allowedPurposes: [],
      deniedPurposes: [],
      allowedProjectIds: [],
    },
    relations: {
      supersedes: [],
      supersededBy: [],
      contradicts: [],
      duplicates: [],
      derivedFrom: [],
      related: [],
    },
    contentHash: "",
    version,
    createdAt: isoNow(),
    updatedAt: isoNow(),
    createdBy: "user",
  };
  return canonicalHash(contentPayload(rec));
}

function makeProposal(over: Partial<MemoryProposalV1> = {}): MemoryProposalV1 {
  const proposal: MemoryProposalV1 = {
    schemaVersion: 1,
    id: "prop_schema_test",
    operation: "create",
    candidate: {
      canonicalText: "A bounded proposed memory",
      title: "Proposal title",
      type: "preference",
      scope: { kind: "global" },
      sensitivity: "private",
      tags: ["proposal"],
    },
    rationale: "The assistant observed this fact.",
    confidence: 0.5,
    source: {
      assistantId: "assistant_schema",
      sessionId: "session_schema",
      excerpt: "bounded source excerpt",
      sourceHash: "a".repeat(64),
      createdAt: isoNow(),
    },
    duplicateCandidateIds: [],
    conflictCandidateIds: [],
    sensitivityFlags: [],
    status: "pending",
  };
  return { ...proposal, ...over };
}

describe("canonical serialization & hashing", () => {
  it("is object-key-order independent (deterministic)", () => {
    // Arrays keep position (correct); object keys are sorted.
    const a = canonicalStringify({ b: 1, a: 2, c: { z: 9, a: 1 } });
    const b = canonicalStringify({ c: { a: 1, z: 9 }, a: 2, b: 1 });
    assert.eq(a, b, "object key order must not affect canonical form");
  });

  it("content hash is stable across identical content+version", () => {
    assert.eq(
      hashOf("m1", "same text", 1, "v1"),
      hashOf("m1", "same text", 1, "v1"),
      "identical content+version => identical hash",
    );
  });

  it("changed content or version yields a different hash", () => {
    assert.ok(
      hashOf("m1", "old", 1, "v1") !== hashOf("m1", "new", 1, "v1"),
      "different content => different hash",
    );
    assert.ok(
      hashOf("m1", "text", 1, "v1") !== hashOf("m1", "text", 2, "v1"),
      "different version => different hash",
    );
  });

  it("hashes every authorization and persisted-metadata field", () => {
    const base = makeMemory({
      sensitivity: "private",
      sensitivityReasons: ["owner-declared"],
    });
    const changes: MemoryRecordV1[] = [
      {
        ...base,
        sharing: { ...base.sharing, defaultDecision: "allow" },
      },
      { ...base, sensitivityReasons: ["changed-reason"] },
      { ...base, updatedAt: "2026-01-01T00:00:01.000Z" },
      { ...base, createdBy: "migration" },
      {
        ...base,
        relations: { ...base.relations, related: ["mem_related"] },
      },
    ];
    for (const changed of changes)
      assert.ok(
        contentHashOf(changed) !== base.contentHash,
        "every persisted DTO field except contentHash must affect the hash",
      );
  });

  it("round-trips through JSON without changing the hash", () => {
    const m = makeMemory({ title: "Round trip", canonicalText: "hello world" });
    const restored = JSON.parse(JSON.stringify(m)) as MemoryRecordV1;
    assert.eq(restored.contentHash, m.contentHash);
    assert.eq(restored.canonicalText, "hello world");
  });
});

describe(
  "strict persisted record and policy validation",
  () => {
    it("rejects fractional versions, null nesting, unknown fields, dates, and hashes", () => {
      const valid = makeMemory();
      validateMemoryRecord(valid);
      verifyMemoryRecordHash(valid);

      const invalid: unknown[] = [];
      const fractional = jsonClone(valid) as unknown as Record<string, unknown>;
      fractional.version = 1.5;
      invalid.push(fractional);

      const nullProvenance = jsonClone(valid) as unknown as Record<
        string,
        unknown
      >;
      nullProvenance.provenance = [null];
      invalid.push(nullProvenance);

      const missingNested = jsonClone(valid) as unknown as Record<
        string,
        unknown
      >;
      delete (missingNested.sharing as Record<string, unknown>).allowedPurposes;
      invalid.push(missingNested);

      const unknown = jsonClone(valid) as unknown as Record<string, unknown>;
      unknown.untrusted = true;
      invalid.push(unknown);

      const noncanonicalDate = jsonClone(valid) as unknown as Record<
        string,
        unknown
      >;
      noncanonicalDate.updatedAt = "2026-01-01T00:00:00Z";
      invalid.push(noncanonicalDate);

      const uppercaseHash = jsonClone(valid) as unknown as Record<
        string,
        unknown
      >;
      uppercaseHash.contentHash = "A".repeat(64);
      invalid.push(uppercaseHash);

      for (const value of invalid)
        assert.throws(
          () => validateMemoryRecord(value),
          "invalid persisted record must be rejected",
        );

      const wrongHash = jsonClone(valid);
      wrongHash.canonicalText = "tampered after hashing";
      validateMemoryRecord(wrongHash);
      assert.throws(
        () => verifyMemoryRecordHash(wrongHash),
        "structurally valid record with wrong hash must be rejected",
      );
    });

    it("rejects malformed persisted policy identity, enums, arrays, dates, and literals", () => {
      const valid = makePolicy();
      validateAssistantPolicy(valid);
      const invalid: unknown[] = [];
      for (const [field, value] of [
        ["version", 1.5],
        ["assistantId", "../assistant"],
        ["sensitivityCeiling", "secret"],
        ["defaultDecision", "allow"],
        ["writeMode", "direct"],
        ["expiresAt", "2026-01-01T00:00:00Z"],
      ] as const) {
        const candidate = jsonClone(valid) as unknown as Record<
          string,
          unknown
        >;
        candidate[field] = value;
        invalid.push(candidate);
      }
      const badScope = jsonClone(valid) as unknown as Record<string, unknown>;
      badScope.allowedScopes = [{ kind: "filesystem", extra: true }];
      invalid.push(badScope);
      const badTypes = jsonClone(valid) as unknown as Record<string, unknown>;
      badTypes.allowedMemoryTypes = ["preference", "unknown"];
      invalid.push(badTypes);
      const unknown = jsonClone(valid) as unknown as Record<string, unknown>;
      unknown.role = "owner";
      invalid.push(unknown);

      for (const value of invalid)
        assert.throws(
          () => validateAssistantPolicy(value),
          "invalid persisted policy must be rejected",
        );
    });

    it("rejects aggregate escaped policy JSON above its byte cap", () => {
      const oversized = makePolicy({
        assistantId: "assistant_policy_168",
        allowedPurposes: escapedPolicyPurposes(168),
      });
      assert.ok(
        oversized.allowedPurposes.every(
          (purpose) => Buffer.byteLength(purpose, "utf8") <= 256,
        ),
        "each purpose remains inside its field bound",
      );
      assert.ok(
        Buffer.byteLength(JSON.stringify(oversized), "utf8") >
          MAX_ASSISTANT_POLICY_BYTES,
        "JSON escaping pushes the aggregate DTO above the byte ceiling",
      );
      assert.throws(() => validateAssistantPolicy(oversized));
      const decision = evaluatePolicy(
        oversized,
        makeMemory(),
        { assistantId: oversized.assistantId, purpose: "review" },
        isoNow(),
      );
      assert.eq(decision.reason, "invalid_policy");
      assert.ok(!decision.allowed);
    });

    it("requires canonical record scope identifiers", () => {
      const globalWithId = jsonClone(makeMemory()) as unknown as Record<
        string,
        unknown
      >;
      globalWithId.scope = { kind: "global", id: "project_forbidden" };
      const floatingProject = jsonClone(makeMemory()) as unknown as Record<
        string,
        unknown
      >;
      floatingProject.scope = { kind: "project" };
      assert.throws(() => validateMemoryRecord(globalWithId));
      assert.throws(() => validateMemoryRecord(floatingProject));

      const project = makeMemory({
        scope: { kind: "project", id: "project_bound" },
      });
      validateMemoryRecord(project);
    });

    it("rejects aggregate records above the serialized byte cap", () => {
      const oversized = makeMemory({
        relations: {
          supersedes: [],
          supersededBy: [],
          contradicts: [],
          duplicates: [],
          derivedFrom: [],
          related: Array.from(
            { length: 4050 },
            (_, index) =>
              `mem_${String(index).padStart(4, "0")}_${"x".repeat(118)}`,
          ),
        },
      });
      assert.ok(
        Buffer.byteLength(JSON.stringify(oversized), "utf8") >
          MAX_MEMORY_RECORD_BYTES,
      );
      assert.throws(() => validateMemoryRecord(oversized));
    });

    it("accepts only plain accessor-free JSON data objects", () => {
      const valid = makeMemory();
      const customPrototype = Object.assign(
        Object.create({ inherited: true }) as Record<string, unknown>,
        valid,
      );
      assert.throws(() => validateMemoryRecord(customPrototype));

      const accessor = jsonClone(valid) as unknown as Record<string, unknown>;
      let getterCalled = false;
      Object.defineProperty(accessor, "title", {
        enumerable: true,
        configurable: true,
        get() {
          getterCalled = true;
          return "must not execute";
        },
      });
      assert.throws(() => validateMemoryRecord(accessor));
      assert.ok(
        !getterCalled,
        "validator rejects accessors without invoking them",
      );

      const arrayAccessor = jsonClone(valid) as unknown as Record<
        string,
        unknown
      >;
      const tags = arrayAccessor.tags as unknown[];
      let arrayGetterCalled = false;
      Object.defineProperty(tags, "0", {
        enumerable: true,
        configurable: true,
        get() {
          arrayGetterCalled = true;
          return "must-not-execute";
        },
      });
      assert.throws(() => validateMemoryRecord(arrayAccessor));
      assert.ok(
        !arrayGetterCalled,
        "validator rejects array accessors without invoking them",
      );
    });
  },
  ["unit", "security"],
);

describe(
  "strict persisted proposal validation",
  () => {
    it("accepts a complete pending proposal and an exact decided shape", () => {
      const pending = makeProposal();
      validateMemoryProposal(pending);
      const decided = makeProposal({
        status: "approved",
        decidedAt: "2026-01-02T00:00:00.000Z",
        decisionNote: "Approved after owner review.",
      });
      validateMemoryProposal(decided);
    });

    it("rejects malformed proposal ids, enums, source/candidate/decision shapes", () => {
      const invalid: unknown[] = [];
      const badId = jsonClone(makeProposal()) as unknown as Record<
        string,
        unknown
      >;
      badId.id = "../proposal";
      invalid.push(badId);

      const unknownRoot = jsonClone(makeProposal()) as unknown as Record<
        string,
        unknown
      >;
      unknownRoot.untrusted = true;
      invalid.push(unknownRoot);

      const badCandidate = jsonClone(makeProposal()) as unknown as Record<
        string,
        unknown
      >;
      (badCandidate.candidate as Record<string, unknown>).canonicalText = "";
      (badCandidate.candidate as Record<string, unknown>).unknown = true;
      invalid.push(badCandidate);

      const badSource = jsonClone(makeProposal()) as unknown as Record<
        string,
        unknown
      >;
      (badSource.source as Record<string, unknown>).sourceHash = "A".repeat(64);
      invalid.push(badSource);

      const floatingScope = jsonClone(makeProposal()) as unknown as Record<
        string,
        unknown
      >;
      (floatingScope.candidate as Record<string, unknown>).scope = {
        kind: "project",
      };
      invalid.push(floatingScope);

      const createTarget = jsonClone(makeProposal()) as unknown as Record<
        string,
        unknown
      >;
      createTarget.targetMemoryId = "mem_target";
      invalid.push(createTarget);

      const updateWithoutTarget = jsonClone(
        makeProposal({ operation: "update" }),
      ) as unknown as Record<string, unknown>;
      invalid.push(updateWithoutTarget);

      const pendingDecision = jsonClone(makeProposal()) as unknown as Record<
        string,
        unknown
      >;
      pendingDecision.decidedAt = isoNow();
      invalid.push(pendingDecision);

      const decidedWithoutTime = jsonClone(
        makeProposal({ status: "rejected" }),
      ) as unknown as Record<string, unknown>;
      invalid.push(decidedWithoutTime);

      for (const value of invalid)
        assert.throws(
          () => validateMemoryProposal(value),
          "invalid persisted proposal must be rejected",
        );
    });

    it("rejects inherited, accessor, sparse, and aggregate-overflow proposal data", () => {
      const valid = makeProposal();
      const inherited = Object.assign(
        Object.create({ inherited: true }) as Record<string, unknown>,
        valid,
      );
      assert.throws(() => validateMemoryProposal(inherited));

      const accessor = jsonClone(valid) as unknown as Record<string, unknown>;
      let getterCalled = false;
      Object.defineProperty(accessor, "rationale", {
        enumerable: true,
        configurable: true,
        get() {
          getterCalled = true;
          return "must not execute";
        },
      });
      assert.throws(() => validateMemoryProposal(accessor));
      assert.ok(!getterCalled, "proposal accessors must not execute");

      const sparse = jsonClone(valid) as unknown as Record<string, unknown>;
      const candidates = sparse.duplicateCandidateIds as unknown[];
      candidates.length = 2;
      candidates[0] = "mem_existing";
      assert.throws(() => validateMemoryProposal(sparse));

      const escaped = "\u0001".repeat(124);
      const oversized = makeProposal({
        candidate: {
          ...valid.candidate,
          tags: Array.from(
            { length: 256 },
            (_, index) => `${escaped}${String(index).padStart(3, "0")}`,
          ),
        },
        duplicateCandidateIds: Array.from(
          { length: 256 },
          (_, index) =>
            `mem_dup_${String(index).padStart(3, "0")}_${"x".repeat(116)}`,
        ),
        conflictCandidateIds: Array.from(
          { length: 256 },
          (_, index) =>
            `mem_conflict_${String(index).padStart(3, "0")}_${"y".repeat(111)}`,
        ),
        sensitivityFlags: Array.from(
          { length: 64 },
          (_, index) =>
            `${"\u0002".repeat(253)}${String(index).padStart(3, "0")}`,
        ),
      });
      assert.ok(
        Buffer.byteLength(JSON.stringify(oversized), "utf8") >
          MAX_MEMORY_PROPOSAL_BYTES,
      );
      assert.throws(() => validateMemoryProposal(oversized));
    });
  },
  ["unit", "security"],
);

describe("sensitivity invariant", () => {
  it("automated logic may raise but never lower sensitivity", () => {
    assertSensitivityNotLowered("private", "highly_sensitive"); // ok
    assert.throws(
      () => assertSensitivityNotLowered("private", "personal"),
      "lowering private->personal must throw",
    );
  });
});

describe("canonical preview wire request", () => {
  it("exposes the optional active-handoff selector as a boolean", () => {
    const absent: ContextPreviewRequest = { purpose: "review" };
    const included: ContextPreviewRequest = {
      purpose: "review",
      includeActiveHandoff: true,
    };
    assert.eq(absent.includeActiveHandoff, undefined);
    assert.eq(included.includeActiveHandoff, true);
  });
});
