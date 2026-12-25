import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { AiToolProvider, ProviderSettings, ToolReview } from "@pr-buddy/ai-reviewer";
import { createReviewEngine, type ReviewEngine } from "@pr-buddy/review-engine";
import { runAiStep } from "@pr-buddy/runner";
import type { EvaluationCase } from "./case.schema.js";
import { createScorecard, scoreCase } from "./score.js";
import type { AiUsageScore, CaseScore, Scorecard } from "./scorecard.schema.js";

export interface AiEvaluationOptions {
  readonly settings: ProviderSettings;
  /** Replaces the real providers; used by tests. */
  readonly createProvider?: (settings: ProviderSettings) => AiToolProvider;
  /** Told of each case when it is done. */
  readonly onCase?: (score: CaseScore) => void;
}

/** Puts a case's files into a folder that looks like a checkout at its head commit. */
async function writeCheckout(root: string, { context, files }: EvaluationCase): Promise<void> {
  const contents = new Map([...files, [".git/HEAD", `${context.pullRequest.headSha}\n`]]);
  for (const [path, text] of contents) {
    const target = join(root, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, text);
  }
}

/** Keeps counts and fixed words. The findings' text is not among them (D-046, D-048). */
function toUsage(review: ToolReview): AiUsageScore {
  const ending = review.failureReason ?? review.stop;
  return {
    status: review.status,
    ...(ending === undefined ? {} : { ending }),
    ...(review.errorName === undefined ? {} : { errorName: review.errorName }),
    requestCount: review.requestCount,
    toolCallCount: review.toolCallCount,
    ...review.usage.tokens,
    rejectedCount: review.rejectedFindingCount,
  };
}

async function evaluateCase(
  evaluationCase: EvaluationCase,
  engine: ReviewEngine,
  options: AiEvaluationOptions,
): Promise<{ readonly score: CaseScore; readonly model: string }> {
  const { context } = evaluationCase;
  const { findings } = await engine.review(context);
  const root = await mkdtemp(join(tmpdir(), "pr-buddy-evaluation-"));
  try {
    await writeCheckout(root, evaluationCase);
    const outcome = await runAiStep({
      ai: {
        inputs: { kind: "configured", settings: options.settings },
        workspacePath: root,
        ...(options.createProvider === undefined ? {} : { createProvider: options.createProvider }),
      },
      isAiEnabled: true,
      headSha: context.pullRequest.headSha,
      context,
      ruleFindings: findings,
      thresholds: engine.thresholds,
      repush: { kind: "first-review" },
      isIncomplete: false,
    });
    if (outcome.kind === "skipped") {
      throw new Error(`Case ${evaluationCase.id}: no model was asked (${outcome.reason})`);
    }
    const { review, model } = outcome;
    return {
      score: scoreCase(evaluationCase, [...findings, ...review.findings], toUsage(review)),
      model,
    };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

/**
 * Reviews every case as the runner does: the rules, then its AI step, with its tools over a real
 * folder, its limits and its filter. Both parts are scored together, because the AI step leaves
 * out what a rule has already said. One request at a time: speed is not worth a rate limit.
 */
export async function evaluateAi(
  cases: readonly EvaluationCase[],
  options: AiEvaluationOptions,
): Promise<Scorecard> {
  const engine = createReviewEngine();
  const scores: CaseScore[] = [];
  let reviewer = `${options.settings.provider}/${options.settings.model}`;
  for (const evaluationCase of cases) {
    const { score, model } = await evaluateCase(evaluationCase, engine, options);
    reviewer = model;
    scores.push(score);
    options.onCase?.(score);
  }
  return createScorecard(scores, reviewer);
}
