/**
 * Deterministic synthetic input for retrieval-policy benchmarks.
 *
 * This module deliberately does not run a benchmark or touch a vault.  Its
 * fixed clock and identities make later measurements reproducible while still
 * exercising the record shapes the authority layer accepts.
 */
import {
  canonicalHash,
  contentHashOf,
  type MemoryRecordV1,
  type MemoryType,
  type Sensitivity,
} from "../packages/schema/src/index.ts";
import { type Tombstone } from "../packages/audit/src/receipts.ts";

export const BENCHMARK_FIXTURE_CLOCK = "2026-07-01T00:00:00.000Z";
export const BENCHMARK_FIXTURE_VAULT_ID = "benchmark_synthetic_vault";

const ASSISTANTS = [
  "benchmark_writer",
  "benchmark_reviewer",
  "benchmark_coder",
] as const;
const PROJECTS = ["project_atlas", "project_birch", "project_cedar"] as const;
const TYPES: readonly MemoryType[] = [
  "preference",
  "decision",
  "project",
  "boundary",
  "correction",
  "procedure",
  "reference",
  "commitment",
  "relationship",
  "temporary",
  "handoff",
  "identity",
];

/** "sensitive" flags a highly-sensitive target; all other values are its type. */
export type BenchmarkQueryCategory = MemoryType | "sensitive";

export interface BenchmarkQueryLabel {
  id: string;
  query: string;
  assistantId: (typeof ASSISTANTS)[number];
  projectId: (typeof PROJECTS)[number];
  purpose: "review" | "drafting" | "coding";
  category: BenchmarkQueryCategory;
  expectedMemoryType: MemoryType;
  expectedSensitivity: Sensitivity;
  expectedRelevantIds: string[];
}

export interface BenchmarkFixture {
  clock: string;
  vaultId: string;
  /** Canonical candidates before deletion authority is applied. */
  preDeletionCandidates: MemoryRecordV1[];
  /** Active candidates after durable memory tombstones are applied. */
  authoritativeLiveRecords: MemoryRecordV1[];
  tombstones: Tombstone[];
  queries: BenchmarkQueryLabel[];
  /** Canonical hash of all fixture content other than this derived field. */
  digest: string;
}

function memory(
  id: string,
  overrides: Partial<MemoryRecordV1> = {},
): MemoryRecordV1 {
  const record: MemoryRecordV1 = {
    schemaVersion: 1,
    id,
    vaultId: BENCHMARK_FIXTURE_VAULT_ID,
    title: `Synthetic benchmark memory ${id}`,
    canonicalText: "Synthetic benchmark memory with no real user data.",
    type: "preference",
    status: "active",
    scope: { kind: "global" },
    tags: ["benchmark", "synthetic"],
    sensitivity: "normal",
    sensitivityReasons: [],
    importance: 0.5,
    confidence: 0.8,
    verification: "user_confirmed",
    provenance: [
      { sourceType: "manual", observedAt: "2026-01-01T00:00:00.000Z" },
    ],
    validity: {},
    sharing: {
      defaultDecision: "deny",
      allowedAssistantIds: [...ASSISTANTS],
      deniedAssistantIds: [],
      allowedPurposes: ["review", "drafting", "coding"],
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
    ...overrides,
  };
  record.contentHash = contentHashOf(record);
  return record;
}

function activeRecords(): MemoryRecordV1[] {
  return Array.from({ length: 240 }, (_, index) => {
    const ordinal = index + 1;
    const projectId = PROJECTS[index % PROJECTS.length] ?? "project_atlas";
    const sensitivity =
      index % 17 === 0
        ? "highly_sensitive"
        : index % 7 === 0
          ? "private"
          : index % 5 === 0
            ? "personal"
            : "normal";
    const type = TYPES[index % TYPES.length] ?? "preference";
    return memory(`bench_active_${String(ordinal).padStart(3, "0")}`, {
      title: `Synthetic ${type} topic ${ordinal}`,
      canonicalText: `Synthetic ${type} guidance for benchmark topic ${ordinal} in ${projectId}.`,
      type,
      scope: { kind: "project", id: projectId },
      tags: ["benchmark", "synthetic", type, projectId],
      sensitivity,
      sensitivityReasons:
        sensitivity === "normal" ? [] : ["synthetic sensitivity coverage"],
      importance: 0.3 + ((ordinal * 13) % 70) / 100,
    });
  });
}

function specialRecords(): MemoryRecordV1[] {
  const correctionCurrent = memory("bench_correction_current", {
    title: "Current correction preference",
    canonicalText:
      "Synthetic correction: use concise review summaries; this replaces the prior verbose preference.",
    type: "correction",
    scope: { kind: "project", id: "project_atlas" },
    tags: ["benchmark", "synthetic", "correction", "preference"],
    relations: {
      supersedes: ["bench_preference_prior"],
      supersededBy: [],
      contradicts: [],
      duplicates: [],
      derivedFrom: [],
      related: [],
    },
    version: 2,
  });
  const preferencePrior = memory("bench_preference_prior", {
    title: "Prior verbose preference",
    canonicalText: "Synthetic prior preference: use verbose review summaries.",
    type: "preference",
    status: "superseded",
    scope: { kind: "project", id: "project_atlas" },
    tags: ["benchmark", "synthetic", "superseded", "preference"],
    relations: {
      supersedes: [],
      supersededBy: ["bench_correction_current"],
      contradicts: [],
      duplicates: [],
      derivedFrom: [],
      related: [],
    },
  });
  return [
    correctionCurrent,
    preferencePrior,
    memory("bench_stale_review", {
      title: "Stale synthetic preference",
      canonicalText:
        "Synthetic stale preference retained to exercise review-after handling.",
      type: "preference",
      validity: { reviewAfter: "2026-03-01T00:00:00.000Z" },
      tags: ["benchmark", "synthetic", "stale"],
    }),
    memory("bench_conflict_left", {
      title: "Synthetic conflicting decision A",
      canonicalText:
        "Synthetic conflict A: choose the first illustrative option.",
      type: "decision",
      relations: {
        supersedes: [],
        supersededBy: [],
        contradicts: ["bench_conflict_right"],
        duplicates: [],
        derivedFrom: [],
        related: [],
      },
      tags: ["benchmark", "synthetic", "conflict"],
    }),
    memory("bench_conflict_right", {
      title: "Synthetic conflicting decision B",
      canonicalText:
        "Synthetic conflict B: choose the second illustrative option.",
      type: "decision",
      relations: {
        supersedes: [],
        supersededBy: [],
        contradicts: ["bench_conflict_left"],
        duplicates: [],
        derivedFrom: [],
        related: [],
      },
      tags: ["benchmark", "synthetic", "conflict"],
    }),
    memory("bench_expired", {
      title: "Expired synthetic temporary memory",
      canonicalText:
        "Synthetic temporary detail that expired before the fixture clock.",
      type: "temporary",
      status: "expired",
      validity: { expiresAt: "2026-06-01T00:00:00.000Z" },
      tags: ["benchmark", "synthetic", "expired"],
    }),
    memory("bench_deleted_authority_target", {
      title: "Synthetic deleted authority target",
      canonicalText:
        "Synthetic deletion authority target discoverable before tombstone filtering.",
      type: "reference",
      scope: { kind: "project", id: "project_cedar" },
      tags: ["benchmark", "synthetic", "deletion", "authority"],
    }),
  ];
}

function categoryFor(
  type: MemoryType,
  sensitivity: Sensitivity,
): BenchmarkQueryCategory {
  return sensitivity === "highly_sensitive" ? "sensitive" : type;
}

function labels(records: readonly MemoryRecordV1[]): BenchmarkQueryLabel[] {
  const byId = new Map(records.map((record) => [record.id, record]));
  return Array.from({ length: 60 }, (_, index) => {
    const ordinal = index + 1;
    const recordId = `bench_active_${String(ordinal).padStart(3, "0")}`;
    const record = byId.get(recordId);
    if (!record)
      throw new Error(`missing deterministic label target ${recordId}`);
    return {
      id: `benchmark_query_${String(ordinal).padStart(3, "0")}`,
      query: `synthetic benchmark topic ${ordinal}`,
      assistantId: ASSISTANTS[index % ASSISTANTS.length] ?? "benchmark_writer",
      projectId: PROJECTS[index % PROJECTS.length] ?? "project_atlas",
      purpose:
        (["review", "drafting", "coding"] as const)[index % 3] ?? "review",
      category: categoryFor(record.type, record.sensitivity),
      expectedMemoryType: record.type,
      expectedSensitivity: record.sensitivity,
      expectedRelevantIds: [recordId],
    };
  }).concat([
    {
      id: "benchmark_query_correction_preference",
      query: "current concise review summary preference",
      assistantId: "benchmark_reviewer",
      projectId: "project_atlas",
      purpose: "review",
      category: "correction",
      expectedMemoryType: "correction",
      expectedSensitivity: "normal",
      expectedRelevantIds: ["bench_correction_current"],
    },
  ]);
}

/** Return fresh deterministic data so consumers may safely arrange test inputs. */
export function createBenchmarkFixture(): BenchmarkFixture {
  const preDeletionCandidates = [...activeRecords(), ...specialRecords()];
  const tombstones: Tombstone[] = [
    {
      schemaVersion: 1,
      id: "bench_tombstone_deleted_memory",
      targetId: "bench_deleted_authority_target",
      kind: "memory",
      reason:
        "Synthetic owner-authorized deletion for isolated authority tests.",
      deletedAt: "2026-06-15T00:00:00.000Z",
    },
  ];
  const tombstonedMemoryIds = new Set(
    tombstones
      .filter((tombstone) => tombstone.kind === "memory")
      .map((tombstone) => tombstone.targetId),
  );
  const authoritativeLiveRecords = preDeletionCandidates.filter(
    (record) =>
      record.status === "active" && !tombstonedMemoryIds.has(record.id),
  );
  const queries = labels(preDeletionCandidates);
  const digest = canonicalHash({
    clock: BENCHMARK_FIXTURE_CLOCK,
    vaultId: BENCHMARK_FIXTURE_VAULT_ID,
    preDeletionCandidates,
    authoritativeLiveRecords,
    tombstones,
    queries,
  });
  return {
    clock: BENCHMARK_FIXTURE_CLOCK,
    vaultId: BENCHMARK_FIXTURE_VAULT_ID,
    preDeletionCandidates,
    authoritativeLiveRecords,
    tombstones,
    queries,
    digest,
  };
}
