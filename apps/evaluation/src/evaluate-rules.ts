import { createReviewEngine, type ReviewEngine } from "@pr-buddy/review-engine";
import type { EvaluationCase } from "./case.schema.js";
import { createScorecard, scoreCase } from "./score.js";
import type { CaseScore, Scorecard } from "./scorecard.schema.js";

/**
 * Reviews every case with the deterministic rules, with the defaults a repository without a
 * configuration file gets. The same rules always give the same score.
 */
export async function evaluateRules(
  cases: readonly EvaluationCase[],
  engine: ReviewEngine = createReviewEngine(),
): Promise<Scorecard> {
  const scores: CaseScore[] = [];
  for (const evaluationCase of cases) {
    const { findings } = await engine.review(evaluationCase.context);
    scores.push(scoreCase(evaluationCase, findings));
  }
  return createScorecard(scores);
}
