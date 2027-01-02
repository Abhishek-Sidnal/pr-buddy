import {
  addUsage,
  createProvider,
  DEEP_REVIEW_LIMITS,
  DEEP_REVIEW_PASS_COUNT,
  recheckFindings,
  ReviewBudget,
  reviewWithSpecialists,
  reviewWithTools,
  TOOL_LOOP_LIMITS,
  type AiToolProvider,
  type CheckResult,
  type DeepReview,
  type DeepReviewLimits,
  type LocatedFinding,
  type PassReport,
  type ProviderSettings,
  type ToolLoopLimits,
  type ToolReview,
} from "@pr-buddy/ai-reviewer";
import type { ReportThresholds, ReviewContext, ReviewFinding } from "@pr-buddy/review-engine";
import { isDeepReview } from "./deep-review-text.js";
import type { AiInputs, AiPriceInputs } from "./environment.js";
import type { RepushSize } from "./gates.js";
import { chooseReviewShape } from "./review-shape.js";
import { openCheckout } from "./tools/checkout.js";
import { createPassToolbox } from "./tools/pass-tools.js";

/** Why no model was asked. Each is decided before any request that costs money. */
export type AiSkipReason =
  /** The repository's configuration at the base commit does not turn AI review on. */
  | "not-enabled"
  /** The workflow gave no provider. A fork's pull request is always here: it has no secrets. */
  | "no-provider"
  /** The workflow's provider inputs do not make a usable provider. */
  | "invalid-provider"
  /** The pull request has more files or a larger diff than could be loaded. */
  | "too-large"
  /** The push changed little since the last review. */
  | "small-repush"
  /** The workflow did not check the repository out. */
  | "no-checkout"
  /** The checkout is not at the pull request's head commit. */
  | "wrong-checkout";

export type AiOutcome =
  | {
      readonly kind: "skipped";
      readonly reason: AiSkipReason;
      /** For "invalid-provider": the names of the inputs that are wrong, never a value. */
      readonly fields?: readonly string[];
    }
  | {
      readonly kind: "asked";
      /** The service and the model, for the comment and the job summary. */
      readonly model: string;
      /** The same two apart. A model's name may hold a slash, so `model` is not taken apart. */
      readonly providerName: string;
      readonly modelName: string;
      /** With `passes` when the change was large enough for specialists and a lead. */
      readonly review: ToolReview | DeepReview;
      /** What came of looking at `earlier` again. Its use of the budget is part of `review`. */
      readonly recheck?: CheckResult;
      /** Distinct files and lines the tools returned, the diff's own lines included. */
      readonly readFileCount: number;
      readonly readLineCount: number;
      /** What the workflow said tokens cost, for an estimate. */
      readonly prices: AiPriceInputs;
    };

/** What the AI step takes from the workflow. */
export interface AiDependencies {
  readonly inputs: AiInputs;
  /** Absent means that no cost is estimated. It never decides whether a model is asked. */
  readonly prices?: AiPriceInputs;
  /** Where the workflow checked the repository out, if it did. */
  readonly workspacePath: string | undefined;
  /** Replaces the real providers; used by tests. */
  readonly createProvider?: (settings: ProviderSettings) => AiToolProvider;
  /** For the single reviewer. */
  readonly limits?: Partial<ToolLoopLimits>;
  /** For specialists and a lead, over all of them together. */
  readonly deepLimits?: Partial<DeepReviewLimits>;
}

export interface AiStepInput {
  readonly ai: AiDependencies | undefined;
  /** `ai.enabled` of the configuration at the base commit. */
  readonly isAiEnabled: boolean;
  readonly headSha: string;
  /** The validated pull request the rules reviewed. */
  readonly context: ReviewContext;
  readonly ruleFindings: readonly ReviewFinding[];
  readonly thresholds: ReportThresholds;
  readonly repush: RepushSize;
  /** Whether part of the pull request could not be loaded: files unlisted, or diffs omitted. */
  readonly isIncomplete: boolean;
  /** What an earlier review reported and a model should look at again, at the head commit. */
  readonly earlier?: readonly LocatedFinding[];
}

function skipped(reason: AiSkipReason): AiOutcome {
  return { kind: "skipped", reason };
}

function deepLimitsOf(ai: AiDependencies): DeepReviewLimits {
  return { ...DEEP_REVIEW_LIMITS, ...ai.deepLimits };
}

/** The single reviewer's limits, with its closing request counted like any other. */
function singleLimitsOf(ai: AiDependencies): DeepReviewLimits {
  const { maxSteps, ...others } = { ...TOOL_LOOP_LIMITS, ...ai.limits };
  return { ...others, maxRequests: maxSteps + 1 };
}

/** The review with what the look at earlier findings used, so that one total is reported. */
function withRecheck(review: ToolReview | DeepReview, report: PassReport): ToolReview | DeepReview {
  return {
    ...review,
    usage: addUsage(report.usage, review.usage),
    durationMs: report.durationMs + review.durationMs,
    requestCount: report.usage.requests + review.requestCount,
    toolCallCount: report.toolCallCount + review.toolCallCount,
    ...(isDeepReview(review) ? { passes: [report, ...review.passes] } : {}),
  };
}

/**
 * Asks a model about the pull request, if every gate allows it. The gates come first and cost
 * nothing; none of them stops the rules, which have already run (D-109). The model reads the
 * checkout through three read-only tools and nothing else (docs/DESIGN-RUNNER.md, section 8).
 *
 * Never rejects because of the provider: an AI problem must not fail a review whose rules ran.
 */
export async function runAiStep(input: AiStepInput): Promise<AiOutcome> {
  const { ai } = input;
  if (!input.isAiEnabled) {
    return skipped("not-enabled");
  }
  if (ai === undefined || ai.inputs.kind === "none") {
    return skipped("no-provider");
  }
  if (ai.inputs.kind === "invalid") {
    return { kind: "skipped", reason: "invalid-provider", fields: ai.inputs.fields };
  }
  if (input.isIncomplete) {
    return skipped("too-large");
  }
  if (input.repush.kind === "small") {
    return skipped("small-repush");
  }
  const opened = await openCheckout(ai.workspacePath, input.headSha);
  if (!opened.ok) {
    return skipped(opened.problem === "missing" ? "no-checkout" : "wrong-checkout");
  }

  const provider = (ai.createProvider ?? createProvider)(ai.inputs.settings);
  const asked = {
    kind: "asked" as const,
    model: `${provider.name}/${provider.model}`,
    providerName: provider.name,
    modelName: provider.model,
    prices: ai.prices ?? { kind: "none" as const },
  };
  const isDeep = chooseReviewShape(input.context.files) === "specialists";
  const { openPass, openShare, total } = createPassToolbox(opened.checkout);
  const budget = new ReviewBudget(isDeep ? deepLimitsOf(ai) : singleLimitsOf(ai));

  // What an earlier review reported is looked at first, with an equal share of the budget. It is
  // a small task, and what it does not use is there for the review of the change (D-134).
  const earlier = input.earlier ?? [];
  const passCount = isDeep ? DEEP_REVIEW_PASS_COUNT : 1;
  const recheck =
    earlier.length === 0
      ? undefined
      : await recheckFindings({
          provider,
          context: input.context,
          findings: earlier,
          tools: openShare(passCount + 1),
          limits: budget.shareOf(passCount + 1),
        });
  if (recheck !== undefined) {
    budget.add(recheck.report.usage);
  }

  const shared = {
    provider,
    context: input.context,
    thresholds: input.thresholds,
    ruleFindings: input.ruleFindings,
  };
  const left = budget.remaining();
  const review = isDeep
    ? await reviewWithSpecialists({ ...shared, openPass, limits: left })
    : await reviewWithTools({
        ...shared,
        ...openShare(1),
        limits: {
          maxSteps: Math.max(0, left.maxRequests - 1),
          maxTokens: left.maxTokens,
          maxStepOutputTokens: left.maxStepOutputTokens,
          timeoutMs: Math.max(1, left.timeoutMs),
        },
      });
  return {
    ...asked,
    review: recheck === undefined ? review : withRecheck(review, recheck.report),
    ...(recheck === undefined ? {} : { recheck }),
    readFileCount: total.fileCount,
    readLineCount: total.lineCount,
  };
}
