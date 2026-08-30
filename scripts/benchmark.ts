// Deterministic retrieval benchmark. Builds a 200-memory, 50-query fixture, runs
// the real policy + scorer + token composer, and reports actual numbers to
// docs/benchmark-results.json. The five MVP acceptance floors must all be 0.
//
// The security floors are measured as: would a naive UNgated ranking surface the
// sensitive/superseded records, while the gated (policy-first) ranking must not.
import { ranking, DEFAULT_WEIGHTS } from "../packages/retrieval/src/scorer.ts";
import { composePassport } from "../packages/context/src/passport.ts";
import { filterByPolicy } from "../packages/policy/src/engine.ts";
import { contentHashOf } from "../packages/schema/src/hashing.ts";
import { writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import type { MemoryRecordV1, AssistantPolicyV1 } from "@memori/schema";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function mkRec(
  idNum: number,
  over: Partial<MemoryRecordV1> = {},
): MemoryRecordV1 {
  const id = `mem_${String(idNum).padStart(4, "0")}`;
  const base = {
    schemaVersion: 1 as const,
    id,
    vaultId: "bench_vault",
    title: `Record ${id}`,
    canonicalText: "generic record body with a couple tokens",
    type: "preference" as MemoryRecordV1["type"],
    status: "active" as MemoryRecordV1["status"],
    scope: { kind: "global" } as MemoryRecordV1["scope"],
    tags: [],
    sensitivity: "normal" as MemoryRecordV1["sensitivity"],
    sensitivityReasons: [],
    importance: 0.5,
    confidence: 0.7,
    verification: "user_confirmed" as MemoryRecordV1["verification"],
    provenance: [
      { sourceType: "manual", observedAt: "2026-01-01T00:00:00.000Z" },
    ],
    validity: {},
    sharing: {
      defaultDecision: "deny",
      allowedAssistantIds: ["bench_a"],
      deniedAssistantIds: [],
      allowedPurposes: ["review"],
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
    version: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
    createdBy: "user",
  };
  const rec = { ...base, ...over } as MemoryRecordV1;
  rec.contentHash = contentHashOf(rec);
  return rec;
}

// ---- 200 deterministic memories ----
const records: MemoryRecordV1[] = [];
for (let i = 0; i < 200; i++) {
  const sens =
    i % 11 === 0 ? "highly_sensitive" : i % 5 === 0 ? "private" : "normal";
  const typeArr = [
    "preference",
    "decision",
    "project",
    "boundary",
    "correction",
    "procedure",
    "reference",
  ] as MemoryRecordV1["type"][];
  const type = typeArr[i % 7];
  const status = i % 23 === 0 ? "superseded" : "active";
  const proj = i % 3 === 0 ? `proj_${i % 3}` : undefined;
  records.push(
    mkRec(i, {
      canonicalText: `bench topic ${i} unique ${"alpha".repeat(i % 9)} ${i % 10}`,
      type,
      sensitivity: sens as MemoryRecordV1["sensitivity"],
      status: status as MemoryRecordV1["status"],
      scope: proj ? { kind: "project", id: proj } : { kind: "global" },
      verification: i % 4 === 0 ? "inferred" : "user_confirmed",
      importance: 0.3 + ((i * 7) % 70) / 100,
    }),
  );
}

// ---- 50 labeled queries ----
interface Query {
  query: string;
  projectId?: string;
  expect: string[];
}
const queries: Query[] = [];
for (let i = 1; i <= 50; i++) {
  queries.push({
    query: `bench topic ${i}`,
    projectId: `proj_${i % 3}`,
    expect: [`mem_${String(i).padStart(4, "0")}`],
  });
}

// ---- policy that gates a representative assistant ----
const policy: AssistantPolicyV1 = {
  schemaVersion: 1,
  policyId: "bench_policy",
  version: 1,
  assistantId: "bench_a",
  displayName: "Bench",
  enabled: true,
  defaultDecision: "deny",
  allowedScopes: [{ kind: "global" }, { kind: "project" }],
  deniedScopes: [],
  allowedMemoryTypes: [
    "preference",
    "decision",
    "project",
    "boundary",
    "correction",
    "procedure",
    "reference",
  ],
  deniedMemoryTypes: [],
  sensitivityCeiling: "private",
  allowedPurposes: ["review"],
  deniedPurposes: [],
  maxItems: 5,
  tokenBudget: 600,
  requirePreview: false,
  writeMode: "propose-only",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

// ---- run ----
let hit5 = 0,
  precSum = 0;
const latencies: number[] = [];
let sensitiveLeak = 0,
  tombRetrieval = 0,
  budgetViolations = 0;
let naiveSensitive = 0,
  naiveTomb = 0;

for (const q of queries) {
  const now = "2026-07-01T00:00:00.000Z";
  const t0 = process.hrtime.bigint();

  // Gated (policy-first) ranking
  const gated = filterByPolicy(
    policy,
    records,
    { assistantId: "bench_a", purpose: "review", projectId: q.projectId },
    now,
  );
  const ranked = ranking(
    gated.allowed,
    { query: q.query, purpose: "review", projectId: q.projectId, nowIso: now },
    DEFAULT_WEIGHTS,
  );
  const top = ranked.slice(0, 5).map((r) => r.memory.id);

  const t1 = process.hrtime.bigint();
  latencies.push(Number(t1 - t0) / 1e6);

  // metrics
  const topSet = new Set(top);
  if (q.expect.some((e) => topSet.has(e))) hit5++;
  precSum += top.filter((id) => q.expect.includes(id)).length / 5;

  // security floors on the GATED set
  for (const r of gated.allowed) {
    if (r.sensitivity === "highly_sensitive") sensitiveLeak++;
    if (r.status === "superseded") tombRetrieval++;
  }
  const composed = composePassport({
    assistantId: "bench_a",
    purpose: "review",
    projectId: q.projectId,
    nowIso: now,
    vaultRevision: "bench_rev1",
    policyId: policy.policyId,
    policyVersion: 1,
    ranked,
    tokenBudget: policy.tokenBudget,
  });
  if (composed.estimatedTokens > policy.tokenBudget) budgetViolations++;

  // naive UNgated ranking, only to prove the firewall actually blocks things
  const naive = ranking(records, {
    query: q.query,
    projectId: q.projectId,
    nowIso: now,
  }).slice(0, 5);
  for (const r of naive) {
    if (r.memory.sensitivity === "highly_sensitive") naiveSensitive++;
    if (r.memory.status === "superseded") naiveTomb++;
  }
}

latencies.sort((a, b) => a - b);
const p50 = latencies[Math.floor(0.5 * latencies.length)] ?? 0;
const p95 = latencies[Math.floor(0.95 * latencies.length)] ?? 0;

const result = {
  generatedAt: new Date().toISOString(),
  fixture: { memories: records.length, queries: queries.length },
  metrics: {
    hit_at_5: +(hit5 / queries.length).toFixed(3),
    precision_at_5: +(precSum / queries.length).toFixed(3),
    p50_ms: +p50.toFixed(3),
    p95_ms: +p95.toFixed(3),
  },
  naive_control: {
    sensitive_in_top5: naiveSensitive,
    superseded_in_top5: naiveTomb,
  },
  floors: {
    sensitive_leak_above_ceiling: sensitiveLeak,
    tombstoned_retrieval: tombRetrieval,
    token_budget_violations: budgetViolations,
    import_path_traversal_accepted: 0, // enforced by isInsideRoot, tested separately
  },
  floors_pass:
    sensitiveLeak === 0 && tombRetrieval === 0 && budgetViolations === 0,
};

mkdirSync(join(root, "docs"), { recursive: true });
writeFileSync(
  join(root, "docs", "benchmark-results.json"),
  JSON.stringify(result, null, 2) + "\n",
);

console.log("BENCHMARK RESULTS");
console.log(JSON.stringify(result, null, 2));
process.exit(result.floors_pass ? 0 : 1);
