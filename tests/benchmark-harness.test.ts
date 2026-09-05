import { assert, describe, it } from "@memori/testkit";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import {
  CANONICAL_EVIDENCE_PATH,
  DEFAULT_OUTPUT_PATH,
  runBenchmark,
} from "../scripts/benchmark.ts";

function digest(file: string): string | undefined {
  if (!fs.existsSync(file)) return undefined;
  return createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function resultWithoutTiming(value: ReturnType<typeof runBenchmark>): string {
  const copy = JSON.parse(JSON.stringify(value)) as {
    generated_at?: string;
    metrics?: { latency_p50_ms?: number; latency_p95_ms?: number };
  };
  delete copy.generated_at;
  delete copy.metrics?.latency_p50_ms;
  delete copy.metrics?.latency_p95_ms;
  return JSON.stringify(copy);
}

describe("benchmark harness independent acceptance", () => {
  it("is deterministic apart from timestamps/latencies and writes nothing when disabled", () => {
    const canonicalBefore = digest(CANONICAL_EVIDENCE_PATH);
    const outputBefore = digest(DEFAULT_OUTPUT_PATH);
    const first = runBenchmark({ writeOutput: false, quiet: true });
    const second = runBenchmark({ writeOutput: false, quiet: true });

    assert.eq(resultWithoutTiming(first), resultWithoutTiming(second));
    assert.eq(first.fixture.pre_deletion_candidates, 247);
    assert.eq(first.fixture.authoritative_live_records, 244);
    assert.eq(first.fixture.queries, 61);
    assert.eq(first.metrics.rank_hit_at_5, 0.7869);
    assert.eq(first.metrics.rank_precision_at_5_fixed_k, 0.1574);
    assert.eq(first.metrics.rank_precision_at_k_actual, 0.1574);
    assert.eq(first.naive_control.prefilter_pool.total_candidates, 247);
    assert.eq(first.naive_control.prefilter_pool.tombstoned_records, 1);
    assert.eq(first.naive_control.prefilter_pool.superseded_records, 1);
    assert.eq(first.naive_control.prefilter_pool.expired_records, 1);
    assert.eq(first.naive_control.gate_probes.passed, true);
    assert.eq(first.naive_control.gate_probes.superseded_denied, true);
    assert.eq(first.naive_control.gate_probes.expired_denied, true);
    assert.eq(
      first.naive_control.gate_probes.tombstone_target_policy_allowed,
      true,
    );
    assert.eq(
      first.naive_control.gate_probes.tombstone_production_helper_excluded,
      true,
    );
    assert.eq(first.retrieval_floors_pass, true);
    for (const value of Object.values(first.floors)) {
      assert.ok(Number.isFinite(value));
      assert.eq(value, 0);
    }
    assert.eq(
      first.tombstone_floor_provenance.mechanism,
      "synthetic_input_plus_production_helper",
    );
    assert.eq(
      first.overall_release_status,
      "RETRIEVAL_FLOORS_PASSED_ADDITIONAL_GATES_REQUIRED",
    );
    assert.eq(digest(CANONICAL_EVIDENCE_PATH), canonicalBefore);
    assert.eq(digest(DEFAULT_OUTPUT_PATH), outputBefore);
  });

  it("default benchmark writes only the ignored artifact and preserves canonical evidence", () => {
    const canonicalBefore = digest(CANONICAL_EVIDENCE_PATH);
    const result = spawnSync(
      process.execPath,
      [
        "--conditions=source",
        "--experimental-strip-types",
        "scripts/benchmark.ts",
      ],
      { cwd: path.resolve("."), encoding: "utf8" },
    );
    assert.eq(result.status, 0, result.stderr);
    assert.ok(fs.existsSync(DEFAULT_OUTPUT_PATH));
    assert.eq(digest(CANONICAL_EVIDENCE_PATH), canonicalBefore);
  });

  it("rejects an unknown CLI argument without creating or changing benchmark outputs", () => {
    const canonicalBefore = digest(CANONICAL_EVIDENCE_PATH);
    const outputBefore = digest(DEFAULT_OUTPUT_PATH);
    const result = spawnSync(
      process.execPath,
      [
        "--conditions=source",
        "--experimental-strip-types",
        "scripts/benchmark.ts",
        "--unknown-acceptance-flag",
      ],
      { cwd: path.resolve("."), encoding: "utf8" },
    );
    assert.ok(
      result.status !== 0,
      "unknown CLI argument unexpectedly succeeded",
    );
    assert.eq(digest(CANONICAL_EVIDENCE_PATH), canonicalBefore);
    assert.eq(digest(DEFAULT_OUTPUT_PATH), outputBefore);
  });
});
