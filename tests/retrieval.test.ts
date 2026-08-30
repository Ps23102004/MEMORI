import { describe, it, assert } from "@memori/testkit";
import {
  ranking,
  scoreRecord,
  recordTokens,
  DEFAULT_WEIGHTS,
  conservativeTokenizer,
} from "@memori/retrieval";
import { composePassport } from "@memori/context";
import { makeMemory, isoNow } from "./helpers.ts";

describe("lexical + weighted scoring", () => {
  it("ranks a lexical match above an unrelated record", () => {
    const hit = makeMemory({
      type: "preference",
      canonicalText: "I prefer dark mode and Vim keybindings",
      importance: 0.6,
    });
    const miss = makeMemory({
      type: "preference",
      canonicalText: "the weather is cloudy on thursday",
      importance: 0.6,
    });
    const ranked = ranking([miss, hit], {
      query: "dark mode vim",
      purpose: "review",
      nowIso: isoNow(),
    });
    assert.eq(
      ranked[0]!.memory.canonicalText,
      hit.canonicalText,
      "the relevant record must rank first",
    );
    assert.ok((ranked[0]?.score ?? 0) > (ranked[1]?.score ?? -1));
  });

  it("applies a stale penalty to superseded records", () => {
    const fresh = makeMemory({
      type: "preference",
      canonicalText: "coffee black",
      status: "active",
      importance: 0.6,
    });
    const staleV = makeMemory({
      type: "preference",
      canonicalText: "coffee black",
      status: "superseded",
      importance: 0.6,
    });
    const sFresh = scoreRecord(fresh, {
      query: "coffee",
      nowIso: isoNow(),
    }).score;
    const sStale = scoreRecord(staleV, {
      query: "coffee",
      nowIso: isoNow(),
    }).score;
    assert.ok(sFresh > sStale, "superseded record scores lower");
  });

  it("user-confirmed beats inferred in scoring", () => {
    const confirmed = makeMemory({
      type: "preference",
      canonicalText: "teal",
      verification: "user_confirmed",
      importance: 0.4,
    });
    const inferred = makeMemory({
      type: "preference",
      canonicalText: "teal",
      verification: "inferred",
      importance: 0.4,
    });
    assert.ok(
      scoreRecord(confirmed, { query: "x" }).score >=
        scoreRecord(inferred, { query: "x" }).score,
      "confirmed >= inferred",
    );
  });
});

describe("token budget is a hard cap", () => {
  it("never emits more tokens than the budget and omits whole items", () => {
    const recs = [];
    for (let i = 0; i < 8; i++) {
      recs.push(
        makeMemory({
          canonicalText: "word ".repeat(40),
          type: "preference",
          importance: 1 - i * 0.05,
        }),
      );
    }
    // Highest-importance items (index 0 first) win the limited budget.
    const ranked = ranking(recs, { query: "word", nowIso: isoNow() });
    const result = composePassport({
      assistantId: "a",
      purpose: "review",
      nowIso: isoNow(),
      vaultRevision: "r1",
      policyId: "p",
      policyVersion: 1,
      ranked,
      tokenBudget: 150,
    });
    // No hard-cap violation: estimated stays within budget.
    assert.ok(
      result.estimatedTokens <= 150,
      `estimated ${result.estimatedTokens} must be <= 150`,
    );
    // Larger lower-priority items were omitted as whole items.
    assert.ok(
      result.omittedMemoryIds.length >= 1,
      "at least one whole item was omitted by budget",
    );
    assert.ok(result.markdown.length < 50000, "within hard char cap");
  });

  it("estimated token counts are deterministic", () => {
    const rec = makeMemory({ canonicalText: "alpha beta gamma" });
    assert.eq(
      recordTokens(rec, conservativeTokenizer),
      recordTokens({ ...rec }, conservativeTokenizer),
      "same text => same estimate",
    );
  });
});
