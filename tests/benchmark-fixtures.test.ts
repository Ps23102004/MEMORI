import { describe, it, assert } from "@memori/testkit";
import {
  canonicalStringify,
  validateMemoryRecord,
  verifyMemoryRecordHash,
} from "@memori/schema";
import { validateTombstone } from "@memori/audit";
import { createBenchmarkFixture } from "../scripts/benchmark-fixtures.ts";

describe("deterministic benchmark fixtures", () => {
  it("returns canonical byte-equivalent content and a stable digest", () => {
    const first = createBenchmarkFixture();
    const second = createBenchmarkFixture();
    assert.eq(first, second, "fixture generation must be deterministic");
    assert.ok(
      Buffer.from(canonicalStringify(first)).equals(
        Buffer.from(canonicalStringify(second)),
      ),
      "canonical fixture bytes must be equal across repeated generation",
    );
    assert.eq(first.digest, second.digest, "fixture digest must be stable");
  });

  it("contains canonically valid records and a durable deletion tombstone", () => {
    const fixture = createBenchmarkFixture();
    for (const record of fixture.preDeletionCandidates) {
      validateMemoryRecord(record);
      verifyMemoryRecordHash(record);
    }
    for (const tombstone of fixture.tombstones) validateTombstone(tombstone);
    assert.eq(fixture.tombstones.length, 1);
    assert.eq(fixture.tombstones[0]?.kind, "memory");
    assert.ok(
      fixture.preDeletionCandidates.some(
        (record) => record.id === fixture.tombstones[0]?.targetId,
      ),
      "a deletion tombstone must name a real pre-deletion candidate",
    );
  });

  it("has benchmark-scale active data, lifecycle coverage, and labeled queries", () => {
    const fixture = createBenchmarkFixture();
    assert.ok(
      fixture.authoritativeLiveRecords.length >= 200,
      "requires at least 200 active memories after deletion authority",
    );
    assert.ok(
      fixture.queries.length >= 50,
      "requires at least 50 labeled queries",
    );
    assert.ok(
      new Set(fixture.queries.map((query) => query.assistantId)).size >= 2,
      "queries must cover multiple assistants",
    );
    assert.ok(
      new Set(fixture.queries.map((query) => query.projectId)).size >= 3,
      "queries must cover multiple projects",
    );
    for (const status of ["superseded", "expired"])
      assert.ok(
        fixture.preDeletionCandidates.some(
          (record) => record.status === status,
        ),
        `missing ${status} lifecycle fixture`,
      );
    for (const tag of ["stale", "conflict", "correction"])
      assert.ok(
        fixture.preDeletionCandidates.some((record) =>
          record.tags.includes(tag),
        ),
        `missing ${tag} fixture`,
      );
    assert.ok(
      fixture.preDeletionCandidates.some(
        (record) => record.sensitivity === "highly_sensitive",
      ),
      "records must cover highly sensitive data",
    );
    assert.ok(
      fixture.preDeletionCandidates.some(
        (record) => record.sensitivity === "private",
      ),
      "records must cover private data",
    );
    assert.ok(
      new Set(fixture.queries.map((query) => query.category)).size >= 5,
      "queries must cover every benchmark label category",
    );
  });

  it("derives every label from its active target and prefers the correction", () => {
    const fixture = createBenchmarkFixture();
    const activeById = new Map(
      fixture.authoritativeLiveRecords.map((record) => [record.id, record]),
    );
    for (const query of fixture.queries)
      for (const id of query.expectedRelevantIds) {
        const record = activeById.get(id);
        assert.ok(
          record !== undefined,
          `${query.id} references inactive ${id}`,
        );
        assert.eq(record?.type, query.expectedMemoryType, `${query.id} type`);
        assert.eq(
          record?.sensitivity,
          query.expectedSensitivity,
          `${query.id} sensitivity`,
        );
        assert.eq(
          query.category,
          query.expectedSensitivity === "highly_sensitive"
            ? "sensitive"
            : query.expectedMemoryType,
          `${query.id} category`,
        );
      }
    const correction = fixture.queries.find(
      (query) => query.id === "benchmark_query_correction_preference",
    );
    assert.eq(correction?.expectedRelevantIds, ["bench_correction_current"]);
    assert.ok(
      !correction?.expectedRelevantIds.includes("bench_preference_prior"),
      "the superseded preference must not be a correction label",
    );
  });

  it("offers a lexical deletion control before authority filtering", () => {
    const fixture = createBenchmarkFixture();
    const query = "deletion authority target";
    const matches = (
      records: readonly { title: string; canonicalText: string; id: string }[],
    ) =>
      records.filter((record) =>
        `${record.title} ${record.canonicalText}`.toLowerCase().includes(query),
      );
    assert.eq(
      matches(fixture.preDeletionCandidates).map((record) => record.id),
      ["bench_deleted_authority_target"],
    );
    assert.eq(matches(fixture.authoritativeLiveRecords), []);
  });
});
