import type { ReviewFinding } from "@pr-buddy/review-engine";
import {
  CASE_CATEGORIES,
  isCleanCategory,
  type EvaluationCase,
  type Label,
  type Place,
} from "./case.schema.js";
import { LINE_TOLERANCE } from "./limits.js";
import type { AiUsageScore, CaseScore, Report, Scorecard, Tally } from "./scorecard.schema.js";

/** How many lines a report is away from a place, or `undefined` if it does not match it. */
function distanceTo(place: Place, report: Report): number | undefined {
  if (report.path !== place.path) {
    return undefined;
  }
  if (!("startLine" in place)) {
    return 0;
  }
  if (report.line === undefined) {
    return undefined;
  }
  const distance = Math.max(place.startLine - report.line, report.line - place.endLine, 0);
  return distance <= LINE_TOLERANCE ? distance : undefined;
}

/** The label a report is about: the nearest one within the tolerance, the first of equals. */
function matchLabel(labels: readonly Label[], report: Report): number | undefined {
  let best: { readonly index: number; readonly distance: number } | undefined;
  for (const [index, label] of labels.entries()) {
    for (const place of label.places) {
      const distance = distanceTo(place, report);
      if (distance !== undefined && (best === undefined || distance < best.distance)) {
        best = { index, distance };
      }
    }
  }
  return best?.index;
}

/** Keeps the place and the rule ID of a finding and drops everything else. */
function toReport(finding: ReviewFinding): Report {
  return {
    ruleId: finding.ruleId,
    ...(finding.filePath === undefined ? {} : { path: finding.filePath }),
    ...(finding.line === undefined ? {} : { line: finding.line }),
  };
}

/**
 * Compares what a review reported with what is known to be wrong. Only places are compared: no
 * model judges, so the same findings always give the same score (D-123).
 */
export function scoreCase(
  evaluationCase: EvaluationCase,
  findings: readonly ReviewFinding[],
  ai?: AiUsageScore,
): CaseScore {
  const { id, category, labels } = evaluationCase;
  const found = new Set<number>();
  const matched: Report[] = [];
  const unmatched: Report[] = [];
  for (const report of findings.map(toReport)) {
    const index = matchLabel(labels, report);
    if (index === undefined) {
      unmatched.push(report);
    } else {
      found.add(index);
      matched.push(report);
    }
  }
  return {
    id,
    category,
    labels: labels.map((label, index) => ({
      category: label.category,
      isFound: found.has(index),
    })),
    matched,
    unmatched,
    ...(ai === undefined ? {} : { ai }),
  };
}

function tally(cases: readonly CaseScore[]): Tally {
  const labels = cases.flatMap((score) => score.labels);
  const unmatched = cases.flatMap((score) => score.unmatched);
  const clean = cases.filter((score) => isCleanCategory(score.category));
  const found = labels.filter((label) => label.isFound).length;
  return {
    cases: cases.length,
    problems: labels.length,
    found,
    missed: labels.length - found,
    unmatched: unmatched.length,
    unmatchedWithoutLine: unmatched.filter((report) => report.line === undefined).length,
    cleanCases: clean.length,
    cleanCasesReported: clean.filter((score) => score.unmatched.length > 0).length,
  };
}

/** Adds the cases up, per category and in total. `model` is given in AI mode. */
export function createScorecard(cases: readonly CaseScore[], model?: string): Scorecard {
  return {
    mode: model === undefined ? "rules" : "ai",
    ...(model === undefined ? {} : { model }),
    lineTolerance: LINE_TOLERANCE,
    total: tally(cases),
    categories: CASE_CATEGORIES.flatMap((category) => {
      const members = cases.filter((score) => score.category === category);
      return members.length === 0 ? [] : [{ category, ...tally(members) }];
    }),
    cases: [...cases],
  };
}
