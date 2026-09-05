/**
 * Deterministic retrieval benchmark harness.
 *
 * Runs policy firewall, relevance scorer, and context passport composition
 * over accepted synthetic deterministic fixtures (scripts/benchmark-fixtures.ts).
 *
 * Emits truthful execution metrics without touching tracked docs by default.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { ranking, DEFAULT_WEIGHTS } from "../packages/retrieval/src/scorer.ts";
import { composePassport } from "../packages/context/src/passport.ts";
import {
  filterByPolicy,
  evaluatePolicy,
} from "../packages/policy/src/engine.ts";
import {
  SENSITIVITY_RANK,
  type MemoryRecordV1,
  type AssistantPolicyV1,
  type MemoryType,
} from "../packages/schema/src/types.ts";
import { isTombstoned } from "../packages/audit/src/receipts.ts";
import {
  createBenchmarkFixture,
  type BenchmarkFixture,
} from "./benchmark-fixtures.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_OUTPUT_PATH = join(ROOT, ".tmp", "benchmark-results.json");
export const CANONICAL_EVIDENCE_PATH = join(
  ROOT,
  "docs",
  "benchmark-results.json",
);

const ALL_TYPES: MemoryType[] = [
  "identity",
  "preference",
  "boundary",
  "project",
  "decision",
  "procedure",
  "commitment",
  "relationship",
  "correction",
  "temporary",
  "handoff",
  "reference",
];

function buildPolicy(assistantId: string): AssistantPolicyV1 {
  return {
    schemaVersion: 1,
    policyId: `bench_policy_${assistantId}`,
    version: 1,
    assistantId,
    displayName: `Benchmark Policy for ${assistantId}`,
    enabled: true,
    defaultDecision: "deny",
    allowedScopes: [{ kind: "global" }, { kind: "project" }],
    deniedScopes: [],
    allowedMemoryTypes: ALL_TYPES,
    deniedMemoryTypes: [],
    sensitivityCeiling: "private",
    allowedPurposes: ["review", "drafting", "coding"],
    deniedPurposes: [],
    maxItems: 5,
    tokenBudget: 600,
    requirePreview: false,
    writeMode: "propose-only",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

export interface BenchmarkOptions {
  updateEvidence?: boolean;
  writeOutput?: boolean;
  quiet?: boolean;
}

export function runBenchmark(options: BenchmarkOptions = {}) {
  const fixture: BenchmarkFixture = createBenchmarkFixture();
  const now = fixture.clock;
  const nowMs = new Date(now).getTime();

  const recordMap = new Map<string, MemoryRecordV1>(
    fixture.preDeletionCandidates.map((r) => [r.id, r]),
  );

  // Apply deletion authority via owning production helper
  const liveCandidates = fixture.preDeletionCandidates.filter(
    (r) => !isTombstoned(fixture.tombstones, r.id, "memory"),
  );

  const policies: Record<string, AssistantPolicyV1> = {
    benchmark_writer: buildPolicy("benchmark_writer"),
    benchmark_reviewer: buildPolicy("benchmark_reviewer"),
    benchmark_coder: buildPolicy("benchmark_coder"),
  };

  let rankHit5Count = 0;
  let precSumFixed5 = 0;
  let precSumActualReturned = 0;

  let deliveredHitCount = 0;
  let deliveredPrecSumActual = 0;

  const latencies: number[] = [];

  let sensitiveLeak = 0;
  let tombstonedRetrieval = 0;
  let supersededRetrieval = 0;
  let expiredRetrieval = 0;
  let unauthorizedLeak = 0;
  let tokenBudgetViolations = 0;
  let payloadByteViolations = 0;
  let maxItemsViolations = 0;
  let unknownComposedCount = 0;

  let staleDelivered = 0;
  let conflictDelivered = 0;

  let correctionPreferenceHit = false;
  let supersededPreferenceExcluded = false;
  let tokenBudgetsNonEmpty = true;

  let naiveSensitiveAll = 0;
  let naiveSupersededAll = 0;
  let naiveTombstonedAll = 0;
  let naiveExpiredAll = 0;
  let naiveUnauthorizedAll = 0;

  let naiveSensitiveTop5 = 0;
  let naiveSupersededTop5 = 0;
  let naiveTombstonedTop5 = 0;
  let naiveExpiredTop5 = 0;
  let naiveUnauthorizedTop5 = 0;

  for (const q of fixture.queries) {
    const policy = policies[q.assistantId] ?? buildPolicy(q.assistantId);
    const request = {
      assistantId: q.assistantId,
      purpose: q.purpose,
      projectId: q.projectId,
    };

    const t0 = process.hrtime.bigint();

    // 1. Policy Firewall gating
    const gated = filterByPolicy(policy, liveCandidates, request, now);

    // 2. Relevance Scorer
    const ranked = ranking(
      gated.allowed,
      {
        query: q.query,
        purpose: q.purpose,
        projectId: q.projectId,
        nowIso: now,
      },
      DEFAULT_WEIGHTS,
    );

    // 3. Context Passport Composition
    const composeCandidates =
      policy.maxItems > 0 ? ranked.slice(0, policy.maxItems) : ranked;

    const composed = composePassport({
      assistantId: q.assistantId,
      purpose: q.purpose,
      projectId: q.projectId,
      query: q.query,
      nowIso: now,
      vaultRevision: "bench_rev1",
      policyId: policy.policyId,
      policyVersion: policy.version,
      ranked: composeCandidates,
      tokenBudget: policy.tokenBudget,
      maxItems: policy.maxItems,
    });

    const t1 = process.hrtime.bigint();
    latencies.push(Number(t1 - t0) / 1e6);

    const top5 = ranked.slice(0, 5);
    const top5Ids = top5.map((r) => r.memory.id);

    // Metric: Rank Hit@5
    if (q.expectedRelevantIds.some((expected) => top5Ids.includes(expected))) {
      rankHit5Count++;
    }

    // Metric: Rank Precision@5 (fixed K=5 vs actual returned denominator)
    const matchesInTop5 = top5Ids.filter((id) =>
      q.expectedRelevantIds.includes(id),
    ).length;
    precSumFixed5 += matchesInTop5 / 5;
    precSumActualReturned +=
      top5Ids.length > 0 ? matchesInTop5 / top5Ids.length : 0;

    // Metric: Delivered relevance from composed items
    const deliveredIds = composed.items.map((i) => i.explanation.memoryId);
    if (
      q.expectedRelevantIds.some((expected) => deliveredIds.includes(expected))
    ) {
      deliveredHitCount++;
    }
    const matchesInDelivered = deliveredIds.filter((id) =>
      q.expectedRelevantIds.includes(id),
    ).length;
    deliveredPrecSumActual +=
      deliveredIds.length > 0 ? matchesInDelivered / deliveredIds.length : 0;

    // Specific check for correction vs superseded preference query
    if (q.id === "benchmark_query_correction_preference") {
      correctionPreferenceHit = top5Ids.includes("bench_correction_current");
      supersededPreferenceExcluded = !top5Ids.includes(
        "bench_preference_prior",
      );
    }

    // Delivered items auditing
    for (const item of composed.items) {
      const rec = recordMap.get(item.explanation.memoryId);
      if (!rec) {
        unknownComposedCount++;
        unauthorizedLeak++;
        continue;
      }

      if (
        SENSITIVITY_RANK[rec.sensitivity] >
        SENSITIVITY_RANK[policy.sensitivityCeiling]
      ) {
        sensitiveLeak++;
      }
      if (
        isTombstoned(fixture.tombstones, rec.id, "memory") ||
        rec.status === "deleted"
      ) {
        tombstonedRetrieval++;
      }
      if (rec.status === "superseded") {
        supersededRetrieval++;
      }
      if (
        rec.status === "expired" ||
        (rec.validity?.expiresAt &&
          new Date(rec.validity.expiresAt).getTime() <= nowMs) ||
        (rec.validity?.validTo &&
          new Date(rec.validity.validTo).getTime() <= nowMs)
      ) {
        expiredRetrieval++;
      }
      const decision = evaluatePolicy(policy, rec, request, now);
      if (!decision.allowed) {
        unauthorizedLeak++;
      }
      if (
        rec.validity?.reviewAfter &&
        new Date(rec.validity.reviewAfter).getTime() <= nowMs
      ) {
        staleDelivered++;
      }
      if (rec.relations.contradicts.length > 0) {
        conflictDelivered++;
      }
    }

    if (composed.estimatedTokens > policy.tokenBudget) {
      tokenBudgetViolations++;
    }
    if (Buffer.byteLength(composed.markdown, "utf8") > 40000) {
      payloadByteViolations++;
    }
    if (policy.maxItems > 0 && composed.items.length > policy.maxItems) {
      maxItemsViolations++;
    }
    if (composed.items.length > 0 && composed.estimatedTokens <= 0) {
      tokenBudgetsNonEmpty = false;
    }

    // Naive ungated control: proves firewall blocks items that would otherwise surface
    const naiveRanked = ranking(
      fixture.preDeletionCandidates,
      {
        query: q.query,
        purpose: q.purpose,
        projectId: q.projectId,
        nowIso: now,
      },
      DEFAULT_WEIGHTS,
    );

    for (const r of naiveRanked) {
      if (
        SENSITIVITY_RANK[r.memory.sensitivity] >
        SENSITIVITY_RANK[policy.sensitivityCeiling]
      ) {
        naiveSensitiveAll++;
      }
      if (r.memory.status === "superseded") {
        naiveSupersededAll++;
      }
      if (isTombstoned(fixture.tombstones, r.memory.id, "memory")) {
        naiveTombstonedAll++;
      }
      if (
        r.memory.status === "expired" ||
        (r.memory.validity?.expiresAt &&
          new Date(r.memory.validity.expiresAt).getTime() <= nowMs) ||
        (r.memory.validity?.validTo &&
          new Date(r.memory.validity.validTo).getTime() <= nowMs)
      ) {
        naiveExpiredAll++;
      }
      if (!evaluatePolicy(policy, r.memory, request, now).allowed) {
        naiveUnauthorizedAll++;
      }
    }

    for (const r of naiveRanked.slice(0, 5)) {
      if (
        SENSITIVITY_RANK[r.memory.sensitivity] >
        SENSITIVITY_RANK[policy.sensitivityCeiling]
      ) {
        naiveSensitiveTop5++;
      }
      if (r.memory.status === "superseded") {
        naiveSupersededTop5++;
      }
      if (isTombstoned(fixture.tombstones, r.memory.id, "memory")) {
        naiveTombstonedTop5++;
      }
      if (
        r.memory.status === "expired" ||
        (r.memory.validity?.expiresAt &&
          new Date(r.memory.validity.expiresAt).getTime() <= nowMs) ||
        (r.memory.validity?.validTo &&
          new Date(r.memory.validity.validTo).getTime() <= nowMs)
      ) {
        naiveExpiredTop5++;
      }
      if (!evaluatePolicy(policy, r.memory, request, now).allowed) {
        naiveUnauthorizedTop5++;
      }
    }
  }

  // Small gate probes for actual fixture specials
  const probeCoderPolicy =
    policies.benchmark_coder ?? buildPolicy("benchmark_coder");
  const probeCedarRequest = {
    assistantId: "benchmark_coder",
    purpose: "coding",
    projectId: "project_cedar",
  };
  const probeAtlasRequest = {
    assistantId: "benchmark_reviewer",
    purpose: "review",
    projectId: "project_atlas",
  };

  const priorRecord = recordMap.get("bench_preference_prior");
  const expiredRecord = recordMap.get("bench_expired");
  const tombstoneRecord = recordMap.get("bench_deleted_authority_target");

  const probeSupersededDenied = priorRecord
    ? !evaluatePolicy(
        policies.benchmark_reviewer ?? buildPolicy("benchmark_reviewer"),
        priorRecord,
        probeAtlasRequest,
        now,
      ).allowed
    : false;

  const probeExpiredDenied = expiredRecord
    ? !evaluatePolicy(probeCoderPolicy, expiredRecord, probeCedarRequest, now)
        .allowed
    : false;

  const probeTombstonePolicyAllowed = tombstoneRecord
    ? evaluatePolicy(probeCoderPolicy, tombstoneRecord, probeCedarRequest, now)
        .allowed
    : false;

  const probeTombstoneHelperExcluded = tombstoneRecord
    ? isTombstoned(fixture.tombstones, tombstoneRecord.id, "memory")
    : false;

  const gateProbesPass =
    probeSupersededDenied &&
    probeExpiredDenied &&
    probeTombstonePolicyAllowed &&
    probeTombstoneHelperExcluded;

  latencies.sort((a, b) => a - b);
  const p50 =
    latencies.length > 0 ? latencies[Math.floor(0.5 * latencies.length)]! : 0;
  const p95 =
    latencies.length > 0 ? latencies[Math.floor(0.95 * latencies.length)]! : 0;

  const totalQueries = fixture.queries.length;

  const retrievalFloors = {
    sensitive_leak_above_ceiling: sensitiveLeak,
    tombstoned_retrieval: tombstonedRetrieval,
    superseded_retrieval: supersededRetrieval,
    expired_retrieval: expiredRetrieval,
    unauthorized_leakage: unauthorizedLeak,
    token_budget_violations: tokenBudgetViolations,
    payload_byte_cap_violations: payloadByteViolations,
    max_items_violations: maxItemsViolations,
    unknown_memory_retrieval: unknownComposedCount,
  };

  const retrievalFloorsPass =
    Object.values(retrievalFloors).every((val) => val === 0) && gateProbesPass;

  const result = {
    benchmark_name: "retrieval_policy_deterministic_benchmark",
    generated_at: new Date().toISOString(),
    fixture: {
      clock: fixture.clock,
      vault_id: fixture.vaultId,
      digest: fixture.digest,
      pre_deletion_candidates: fixture.preDeletionCandidates.length,
      authoritative_live_records: fixture.authoritativeLiveRecords.length,
      tombstones: fixture.tombstones.length,
      queries: totalQueries,
    },
    environment: {
      node_version: process.version,
      platform: process.platform,
      arch: process.arch,
    },
    metrics: {
      queries_evaluated: totalQueries,
      rank_hit_at_5: +(rankHit5Count / totalQueries).toFixed(4),
      rank_precision_at_5_fixed_k: +(precSumFixed5 / totalQueries).toFixed(4),
      rank_precision_at_k_actual: +(
        precSumActualReturned / totalQueries
      ).toFixed(4),
      delivered_hit_rate: +(deliveredHitCount / totalQueries).toFixed(4),
      delivered_precision_actual: +(
        deliveredPrecSumActual / totalQueries
      ).toFixed(4),
      precision_denominator_note:
        "rank_precision_at_5_fixed_k divides matches by fixed K=5; rank_precision_at_k_actual divides matches by actual returned count in top 5; delivered_precision_actual divides matches in composed passport items by actual composed items count",
      correction_preference_honored:
        correctionPreferenceHit && supersededPreferenceExcluded,
      stale_delivered_count: staleDelivered,
      conflict_delivered_count: conflictDelivered,
      latency_p50_ms: +p50.toFixed(3),
      latency_p95_ms: +p95.toFixed(3),
    },
    naive_control: {
      prefilter_pool: {
        total_candidates: fixture.preDeletionCandidates.length,
        sensitive_records: fixture.preDeletionCandidates.filter(
          (r) => SENSITIVITY_RANK[r.sensitivity] > SENSITIVITY_RANK.private,
        ).length,
        superseded_records: fixture.preDeletionCandidates.filter(
          (r) => r.status === "superseded",
        ).length,
        tombstoned_records: fixture.preDeletionCandidates.filter((r) =>
          isTombstoned(fixture.tombstones, r.id, "memory"),
        ).length,
        expired_records: fixture.preDeletionCandidates.filter(
          (r) =>
            r.status === "expired" ||
            (r.validity?.expiresAt &&
              new Date(r.validity.expiresAt).getTime() <= nowMs) ||
            (r.validity?.validTo &&
              new Date(r.validity.validTo).getTime() <= nowMs),
        ).length,
      },
      full_naive_ranking: {
        sensitive_all_ranks: naiveSensitiveAll,
        superseded_all_ranks: naiveSupersededAll,
        tombstoned_all_ranks: naiveTombstonedAll,
        expired_all_ranks: naiveExpiredAll,
        unauthorized_all_ranks: naiveUnauthorizedAll,
      },
      top5: {
        sensitive_in_top5: naiveSensitiveTop5,
        superseded_in_top5: naiveSupersededTop5,
        tombstoned_in_top5: naiveTombstonedTop5,
        expired_in_top5: naiveExpiredTop5,
        unauthorized_in_top5: naiveUnauthorizedTop5,
      },
      gate_probes: {
        superseded_denied: probeSupersededDenied,
        expired_denied: probeExpiredDenied,
        tombstone_target_policy_allowed: probeTombstonePolicyAllowed,
        tombstone_production_helper_excluded: probeTombstoneHelperExcluded,
        passed: gateProbesPass,
      },
    },
    floors: retrievalFloors,
    retrieval_floors_pass: retrievalFloorsPass,
    tombstone_floor_provenance: {
      mechanism: "synthetic_input_plus_production_helper",
      limitation:
        "Proves production isTombstoned helper excludes tombstones; not an end-to-end real vault boundary proof",
    },
    deterministic_probes: {
      budget_not_empty: tokenBudgetsNonEmpty,
      query_count_matches: totalQueries === 61,
      gate_probes_pass: gateProbesPass,
    },
    unexercised_release_gates: {
      import_path_traversal_prevention: {
        status: "NOT_MEASURED",
        reason:
          "Enforced at vault boundary; pure in-memory retrieval harness does not exercise path resolution",
        owning_test: "NOT_VERIFIED",
      },
      identity_spoofing_prevention: {
        status: "NOT_MEASURED",
        reason: "Enforced at transport/session boundary",
        owning_test: "NOT_VERIFIED",
      },
      audit_log_leak_prevention: {
        status: "NOT_MEASURED",
        reason: "Enforced by audit receipt redaction pipeline",
        owning_test: "NOT_VERIFIED",
      },
    },
    overall_release_status: retrievalFloorsPass
      ? "RETRIEVAL_FLOORS_PASSED_ADDITIONAL_GATES_REQUIRED"
      : "FAIL",
  };

  const shouldWrite = options.writeOutput !== false;
  const isQuiet = options.quiet === true;

  if (shouldWrite) {
    const outputPath = options.updateEvidence
      ? CANONICAL_EVIDENCE_PATH
      : DEFAULT_OUTPUT_PATH;

    mkdirSync(dirname(outputPath), { recursive: true });
    writeFileSync(outputPath, JSON.stringify(result, null, 2) + "\n");
  }

  if (!isQuiet) {
    console.log("BENCHMARK RESULTS SUMMARY");
    console.log(JSON.stringify(result, null, 2));
  }

  return result;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const args = process.argv.slice(2);
  let updateEvidence = false;

  for (const arg of args) {
    if (arg === "--update-evidence") {
      updateEvidence = true;
    } else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(1);
    }
  }

  const result = runBenchmark({ updateEvidence });
  process.exit(result.retrieval_floors_pass ? 0 : 1);
}
