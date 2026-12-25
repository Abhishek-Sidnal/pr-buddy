import type { ReviewFinding } from "@pr-buddy/review-engine";
import { describe, expect, it } from "vitest";
import { compareScorecards } from "../../src/compare-scorecards.js";
import { createScorecard, scoreCase } from "../../src/score.js";
import type { Scorecard } from "../../src/scorecard.schema.js";
import { buildCase, buildFinding, buildLabel } from "../helpers/builders.js";

const HIT = buildFinding("src/a.ts", 11);
const NOISE = buildFinding("src/z.ts", 1);

const card = (id: string, ...findings: ReviewFinding[]): Scorecard =>
  createScorecard([scoreCase(buildCase({ id }), findings)]);

describe("compareScorecards", () => {
  it("says nothing about equal scores", () => {
    expect(compareScorecards(card("a", HIT), card("a", HIT))).toEqual({
      worse: [],
      better: [],
      other: [],
    });
  });

  it("calls a lost problem and a new unmatched report worse", () => {
    const comparison = compareScorecards(card("a", HIT), card("a", NOISE));

    expect(comparison.worse).toEqual([
      "a, problem 1: was found, is now missed",
      "a: 1 unmatched report(s), was 0",
    ]);
    expect(comparison.better).toEqual([]);
  });

  it("calls the reverse better", () => {
    const comparison = compareScorecards(card("a", NOISE), card("a", HIT));

    expect(comparison.better).toHaveLength(2);
    expect(comparison.worse).toEqual([]);
  });

  it("names changes that are neither", () => {
    const relabelled = createScorecard([
      scoreCase(buildCase({ id: "a", labels: [buildLabel(), buildLabel()] }), []),
    ]);

    expect(compareScorecards(card("a"), card("b")).other).toEqual([
      "b: a new case",
      "a: no longer in the set",
    ]);
    expect(compareScorecards(card("a"), relabelled).other).toEqual(["a: its labels changed"]);
    expect(
      compareScorecards(card("a", NOISE), card("a", buildFinding("src/y.ts", 1))).other,
    ).toEqual(["a: the reports differ, the counts do not"]);
    expect(compareScorecards({ ...card("a"), lineTolerance: 9 }, card("a")).other).toEqual([
      "The line tolerance changed",
    ]);
  });
});
