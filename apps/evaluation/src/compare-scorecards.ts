import type { CaseScore, Scorecard } from "./scorecard.schema.js";

/** How a score differs from the recorded one, in sentences for whoever changed a rule. */
export interface ScoreComparison {
  readonly worse: readonly string[];
  readonly better: readonly string[];
  /** Differences in the set itself, and reports that moved without changing the score. */
  readonly other: readonly string[];
}

function describeProblem(id: string, index: number): string {
  return `${id}, problem ${index + 1}`;
}

/** Compares a score with the recorded one, case by case, so that a gain cannot hide a loss. */
export function compareScorecards(baseline: Scorecard, current: Scorecard): ScoreComparison {
  const worse: string[] = [];
  const better: string[] = [];
  const other: string[] = [];
  const before = new Map<string, CaseScore>(baseline.cases.map((score) => [score.id, score]));

  for (const score of current.cases) {
    const { id } = score;
    const recorded = before.get(id);
    before.delete(id);
    if (recorded === undefined) {
      other.push(`${id}: a new case`);
      continue;
    }
    if (recorded.labels.length !== score.labels.length) {
      other.push(`${id}: its labels changed`);
      continue;
    }
    const changes = worse.length + better.length;
    for (const [index, label] of score.labels.entries()) {
      const wasFound = recorded.labels[index]?.isFound === true;
      if (wasFound && !label.isFound) {
        worse.push(`${describeProblem(id, index)}: was found, is now missed`);
      } else if (!wasFound && label.isFound) {
        better.push(`${describeProblem(id, index)}: was missed, is now found`);
      }
    }
    const [had, has] = [recorded.unmatched.length, score.unmatched.length];
    if (had !== has) {
      (has > had ? worse : better).push(`${id}: ${has} unmatched report(s), was ${had}`);
    }
    if (
      changes === worse.length + better.length &&
      JSON.stringify(recorded) !== JSON.stringify(score)
    ) {
      other.push(`${id}: the reports differ, the counts do not`);
    }
  }
  for (const id of before.keys()) {
    other.push(`${id}: no longer in the set`);
  }
  if (baseline.lineTolerance !== current.lineTolerance) {
    other.push("The line tolerance changed");
  }
  return { worse, better, other };
}
