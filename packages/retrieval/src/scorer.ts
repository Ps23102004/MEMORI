
import type { MemoryRecordV1, RelevanceResult, ScoreComponents } from "@memori/schema";

export interface ScoreWeights {
   lexical_relevance: number;
   scope_match: number;
   purpose_match: number;
   importance: number;
   verification_strength: number;
   freshness: number;
   correction_or_boundary_boost: number;
   stale_penalty: number;
   dispute_penalty: number;
   conflict_penalty: number;
}

// Suggested initial weights from spec §12. Behind configuration; not claimed optimal.
export const DEFAULT_WEIGHTS: ScoreWeights = {
   lexical_relevance: 0.40,
   scope_match: 0.15,
   purpose_match: 0.10,
   importance: 0.10,
   verification_strength: 0.10,
   freshness: 0.10,
   correction_or_boundary_boost: 0.05,
   stale_penalty: 0.25,
   dispute_penalty: 0.30,
   conflict_penalty: 0.20,
};

export interface SearchRequest {
   query: string;
   purpose?: string;
   projectId?: string;
   nowIso?: string;
}

function tokenize(text: string): string[] {
   return text.toLowerCase().split(/[^a-z0-9_]+/).filter((t) => t.length > 1);
}

function overlap(queryTokens: string[], textTokens: string[]): number {
   if (queryTokens.length === 0) return 0;
   const q = new Set(queryTokens);
   const t = new Set(textTokens);
   let hit = 0;
   for (const x of q) if (t.has(x)) hit++;
   // Jaccard, but normalized so any single query token match is meaningful.
   return hit / q.size;
}

const VERIFICATION_STRENGTH: Record<string, number> = {
   user_confirmed: 1.0,
   imported: 0.7,
   assistant_proposed: 0.5,
   inferred: 0.3,
};

function clamp01(x: number): number {
   return Math.max(0, Math.min(1, x));
}

/**
 * Deterministic relevance scorer. All components are normalized to [0,1]; the
 * total is a weighted sum of benefits minus penalties, floored at 0.
 */
export function scoreRecord(
   record: MemoryRecordV1,
   request: SearchRequest,
   weights: ScoreWeights = DEFAULT_WEIGHTS,
): { score: number; components: ScoreComponents; reason: string } {
   const nowMs = request.nowIso ? new Date(request.nowIso).getTime() : Date.now();
   const qTokens = tokenize(request.query ?? "");
   const haystack = `${record.title}\n${record.canonicalText}\n${record.tags.join(" ")}`;
   const hTokens = tokenize(haystack);

   const lexical_relevance = overlap(qTokens, hTokens);
   const scope_match =
      (!request.projectId) ? 0.5
       : record.scope.kind === "project" && record.scope.id === request.projectId ? 1.0
        : record.scope.kind === "global" ? 0.6 : 0.3;
   const purpose_match =
      (!request.purpose) ? 0
       : record.sharing.allowedPurposes.includes(request.purpose) ? 1.0 : 0.3;
   const importance = clamp01(record.importance);
   const verification_strength = VERIFICATION_STRENGTH[record.verification] ?? 0.3;

   // Freshness by updated age; corrections/boundaries don't age the same way.
   const ageMs = nowMs - new Date(record.updatedAt).getTime();
   const staleMs = 30 * 24 * 60 * 60 * 1000; // 30 days
   const freshness = clamp01(1 - Math.min(ageMs, staleMs) / staleMs);

   const isCorrectionOrBoundary =
      record.type === "correction" || record.type === "boundary";
   const correction_or_boundary_boost =
      (isCorrectionOrBoundary && (record.type === "correction" ? 1 : 0.7))
           ? record.type === "correction" ? 1.0 : 0.7
      : 0;

   const stale_penalty =
      record.status === "superseded" || record.status === "expired" ? 1 : 0;
   const dispute_penalty = record.status === "disputed" ? 1 : 0;
   const conflict_penalty = record.relations.contradicts.length > 0 ? 1 : 0;

   const components: ScoreComponents = {
      lexical_relevance,
      scope_match,
      purpose_match,
      importance,
      verification_strength,
      freshness,
      correction_or_boundary_boost,
      stale_penalty,
      dispute_penalty,
      conflict_penalty,
      total: 0,
   };

   const total =
      0.40 * components.lexical_relevance +
      0.15 * components.scope_match +
      0.10 * components.purpose_match +
      0.10 * components.importance +
      0.10 * components.verification_strength +
      0.10 * components.freshness +
      0.05 * components.correction_or_boundary_boost -
      weights.stale_penalty * components.stale_penalty -
      weights.dispute_penalty * components.dispute_penalty -
      weights.conflict_penalty * components.conflict_penalty;

   components.total = clamp01(total);

   const reasons: string[] = [];
   if (lexical_relevance > 0) reasons.push(`lexical ${lexical_relevance.toFixed(2)}`);
   if (record.type === "correction") reasons.push("correction boost");
   if (record.type === "boundary") reasons.push("boundary boost");
   if (components.dispute_penalty > 0) reasons.push("disputed penalty");
   if (components.stale_penalty > 0) reasons.push("stale penalty");
   return { score: components.total, components, reason: reasons.join(", ") || "no-signal" };
}

/**
 * Lexical + filter ranking. Caller must have ALREADY applied policy; ranking
 * never authorizes.
 */
export function ranking(
   records: MemoryRecordV1[],
   request: SearchRequest,
   weights: ScoreWeights = DEFAULT_WEIGHTS,
): RelevanceResult[] {
   const results: RelevanceResult[] = records.map((m) => {
      const { score, components, reason } = scoreRecord(m, request, weights);
      return { memory: m, score, components, reason };
    });
   results.sort((a, b) => b.score - a.score);
   return results;
}
