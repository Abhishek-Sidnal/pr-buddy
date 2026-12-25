import { describe, expect, it } from "vitest";
import { LINE_TOLERANCE } from "../../src/limits.js";
import { createScorecard, scoreCase } from "../../src/score.js";
import { buildCase, buildFinding, buildLabel } from "../helpers/builders.js";

const isFound = (score: ReturnType<typeof scoreCase>): boolean[] =>
  score.labels.map((label) => label.isFound);

describe("scoreCase", () => {
  // The label covers lines 10 to 12.
  it.each([
    [10 - LINE_TOLERANCE - 1, false],
    [10 - LINE_TOLERANCE, true],
    [11, true],
    [12 + LINE_TOLERANCE, true],
    [12 + LINE_TOLERANCE + 1, false],
  ])("matches by line within the tolerance: line %i, %s", (line, expected) => {
    const score = scoreCase(buildCase(), [buildFinding("src/a.ts", line)]);

    expect(isFound(score)).toEqual([expected]);
    expect(score.matched).toHaveLength(expected ? 1 : 0);
    expect(score.unmatched).toHaveLength(expected ? 0 : 1);
  });

  it("does not match another file, a file without a line, or no place at all", () => {
    const score = scoreCase(buildCase(), [
      buildFinding("src/b.ts", 11),
      buildFinding("src/a.ts"),
      buildFinding(),
    ]);

    expect(isFound(score)).toEqual([false]);
    expect(score.unmatched).toEqual([
      { ruleId: "a-rule", path: "src/b.ts", line: 11 },
      { ruleId: "a-rule", path: "src/a.ts" },
      { ruleId: "a-rule" },
    ]);
  });

  it("matches a label for a whole file with any report that names the file", () => {
    const labels = [buildLabel({ places: [{ path: ".pgpass" }] })];

    expect(isFound(scoreCase(buildCase({ labels }), [buildFinding(".pgpass")]))).toEqual([true]);
    expect(isFound(scoreCase(buildCase({ labels }), [buildFinding(".pgpass", 90)]))).toEqual([
      true,
    ]);
  });

  it("accepts any of a label's places, and counts further reports as matching", () => {
    const labels = [
      buildLabel({
        places: [
          { path: "src/a.ts", startLine: 10, endLine: 10 },
          { path: "src/caller.ts", startLine: 3, endLine: 3 },
        ],
      }),
    ];

    const score = scoreCase(buildCase({ labels }), [
      buildFinding("src/caller.ts", 3),
      buildFinding("src/a.ts", 10),
    ]);

    expect(isFound(score)).toEqual([true]);
    expect(score.matched).toHaveLength(2);
    expect(score.unmatched).toEqual([]);
  });

  it("gives a report to the nearest label only", () => {
    const labels = [
      buildLabel({ places: [{ path: "src/a.ts", startLine: 10, endLine: 10 }] }),
      buildLabel({ places: [{ path: "src/a.ts", startLine: 12, endLine: 12 }] }),
    ];

    expect(isFound(scoreCase(buildCase({ labels }), [buildFinding("src/a.ts", 12)]))).toEqual([
      false,
      true,
    ]);
  });

  it("keeps nothing of a finding's or a label's text", () => {
    const score = scoreCase(buildCase(), [buildFinding("src/a.ts", 11), buildFinding()]);

    expect(JSON.stringify(score)).not.toContain("CANARY");
  });
});

describe("createScorecard", () => {
  it("adds up per category and in total", () => {
    const clean = { category: "clean", labels: [] } as const;
    const scorecard = createScorecard([
      scoreCase(buildCase(), [buildFinding("src/a.ts", 11), buildFinding()]),
      scoreCase(buildCase({ id: "case-2" }), []),
      scoreCase(buildCase({ id: "case-3", ...clean }), [buildFinding("src/a.ts", 1)]),
      scoreCase(buildCase({ id: "case-4", ...clean }), []),
    ]);

    expect(scorecard.mode).toBe("rules");
    expect(scorecard.total).toEqual({
      cases: 4,
      problems: 2,
      found: 1,
      missed: 1,
      unmatched: 2,
      unmatchedWithoutLine: 1,
      cleanCases: 2,
      cleanCasesReported: 1,
    });
    expect(scorecard.categories.map(({ category, cases }) => [category, cases])).toEqual([
      ["off-by-one", 2],
      ["clean", 2],
    ]);
  });
});
