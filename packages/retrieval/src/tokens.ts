
import type { MemoryRecordV1 } from "@memori/schema";

/**
 * Conservative deterministic token estimator (spec §12). Labeled ESTIMATED.
 * Heuristic: ~4 chars per token, rounded up, plus a per-line overhead. No model
 * tokenizer involved. A pluggable Tokenizer interface can replace this.
 */
export interface Tokenizer {
   readonly id: string;
   estimate(tokens: string): number;
}

export const conservativeTokenizer: Tokenizer = {
   id: "chars4-est",
   estimate(text: string): number {
      const lines = text.split("\n");
      const chars = text.length;
      const perLineOverhead = Math.ceil(lines.length * 0.5);
      return Math.ceil(chars / 4) + perLineOverhead;
   },
};

export function estimateTokens(text: string, tokenizer: Tokenizer = conservativeTokenizer): number {
   return tokenizer.estimate(text);
}

export function recordTokens(rec: MemoryRecordV1, tokenizer: Tokenizer = conservativeTokenizer): number {
   return tokenizer.estimate(`${rec.title}\n${rec.canonicalText}`);
}
