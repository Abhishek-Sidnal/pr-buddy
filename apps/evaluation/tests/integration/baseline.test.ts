import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { PROBLEM_CATEGORIES, type EvaluationCase } from "../../src/case.schema.js";
import { renderJson } from "../../src/command.js";
import { compareScorecards } from "../../src/compare-scorecards.js";
import { evaluateRules } from "../../src/evaluate-rules.js";
import { loadCases } from "../../src/load-cases.js";
import { renderScorecard } from "../../src/render-scorecard.js";
import { scorecardSchema, type Scorecard } from "../../src/scorecard.schema.js";
import { WORKSPACE_ROOT } from "../helpers/builders.js";

const HOW_TO_UPDATE =
  "The score differs from the recorded baseline. If that is intended, record it with: npm run evaluate -w @pr-buddy/evaluation -- --update-baseline";

const readBaseline = (name: string): Promise<string> =>
  readFile(new URL(`baseline/${name}`, WORKSPACE_ROOT), "utf8");

let cases: EvaluationCase[];
let current: Scorecard;

beforeAll(async () => {
  // Loading checks every case: its diff against its files, and its labels against both.
  cases = await loadCases(fileURLToPath(new URL("cases", WORKSPACE_ROOT)));
  current = await evaluateRules(cases);
});

describe("the evaluation set", () => {
  it("has a case for every category of problem", () => {
    const covered = new Set(cases.map(({ category }) => category));

    expect(PROBLEM_CATEGORIES.filter((category) => !covered.has(category))).toEqual([]);
  });
});

describe("today's rules on the evaluation set", () => {
  it("score what the baseline records", async () => {
    const baseline = scorecardSchema.parse(JSON.parse(await readBaseline("rules.json")));

    // First the differences in words, so that a failure says what got worse and where.
    expect(compareScorecards(baseline, current), HOW_TO_UPDATE).toEqual({
      worse: [],
      better: [],
      other: [],
    });
    expect(renderJson(current), HOW_TO_UPDATE).toBe(await readBaseline("rules.json"));
    expect(renderScorecard(current), HOW_TO_UPDATE).toBe(await readBaseline("rules.md"));
  });

  it("score the same every time", async () => {
    expect(await evaluateRules(cases)).toEqual(current);
  });
});
