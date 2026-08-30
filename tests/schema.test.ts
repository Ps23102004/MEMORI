import { describe, it, assert } from "@memori/testkit";
import {
  canonicalStringify,
  canonicalHash,
  contentPayload,
  assertSensitivityNotLowered,
  type ContextPreviewRequest,
  type MemoryRecordV1,
} from "@memori/schema";
import { makeMemory, isoNow } from "./helpers.ts";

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

  it("round-trips through JSON without changing the hash", () => {
    const m = makeMemory({ title: "Round trip", canonicalText: "hello world" });
    const restored = JSON.parse(JSON.stringify(m)) as MemoryRecordV1;
    assert.eq(restored.contentHash, m.contentHash);
    assert.eq(restored.canonicalText, "hello world");
  });
});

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
