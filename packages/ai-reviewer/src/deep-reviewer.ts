import {
  dedupeFindings,
  sortFindings,
  type ReportThresholds,
  type ReviewContext,
  type ReviewFinding,
} from "@pr-buddy/review-engine";
import {
  notRun,
  runCheckPass,
  type CheckResult,
  type PassReport,
  type PassTools,
  type ReviewPass,
} from "./check-pass.js";
import {
  DEEP_REVIEW_TIMEOUT_MS,
  MAX_DEEP_REVIEW_REQUESTS,
  MAX_DEEP_REVIEW_TOKENS,
  MAX_TOOL_STEP_OUTPUT_TOKENS,
} from "./limits.js";
import {
  buildLeadPrompt,
  type Candidate,
  type LocatedFinding,
} from "./prompt/build-lead-prompt.js";
import { SPECIALIST_SYSTEM_PROMPTS, SPECIALISTS } from "./prompt/build-tool-prompt.js";
import { selectFiles } from "./prompt/select-files.js";
import type { AiToolProvider } from "./provider.js";
import { ReviewBudget, type DeepReviewLimits } from "./review-budget.js";
import { runReviewPass, type ToolReview } from "./tool-reviewer.js";
import { NO_USAGE } from "./usage.js";

export const DEEP_REVIEW_LIMITS: DeepReviewLimits = {
  maxRequests: MAX_DEEP_REVIEW_REQUESTS,
  maxTokens: MAX_DEEP_REVIEW_TOKENS,
  maxStepOutputTokens: MAX_TOOL_STEP_OUTPUT_TOKENS,
  timeoutMs: DEEP_REVIEW_TIMEOUT_MS,
};

/** What became of the specialists' findings. Counts only: nothing of a dropped one is kept. */
export interface CandidateCounts {
  /** Findings that passed the filter and were to be checked by the lead. */
  readonly candidates: number;
  /** The lead was given the line and decided against the finding. */
  readonly rejectedByLead: number;
  /** The lead never answered, gave no decision, or was not given the line. */
  readonly unchecked: number;
}

/** A review by specialists and a lead. */
export interface DeepReview extends ToolReview {
  readonly passes: readonly PassReport[];
  readonly checks: CandidateCounts;
}

export interface DeepReviewOptions {
  readonly provider: AiToolProvider;
  /** A pull request that the engine has already validated. */
  readonly context: ReviewContext;
  /**
   * Gives a pass its tools and an empty record. `passesLeft` counts this pass too: a limit the
   * caller keeps, such as one on tool output, is shared as `1 / passesLeft` of what is left.
   */
  readonly openPass: (pass: ReviewPass, passesLeft: number) => PassTools;
  readonly thresholds?: ReportThresholds;
  /** The rules' findings. A suggestion at the same file and line as one of them is dropped. */
  readonly ruleFindings?: readonly ReviewFinding[];
  readonly limits?: Partial<DeepReviewLimits>;
  /** Replaceable so tests control time. Returns milliseconds. */
  readonly now?: () => number;
}

/** Passes of a larger review: the specialists and the lead. */
export const DEEP_REVIEW_PASS_COUNT = SPECIALISTS.length + 1;

/** The lead can only check a claim about a line, so a finding without one is no candidate. */
function isLocated(finding: ReviewFinding): finding is LocatedFinding {
  return finding.filePath !== undefined && finding.line !== undefined;
}

/** Keeps one finding for each line: the most severe, as `findings` is sorted. */
function dedupePlaces(findings: readonly LocatedFinding[]): LocatedFinding[] {
  const seen = new Set<string>();
  return findings.filter(({ filePath, line }) => {
    const place = JSON.stringify([filePath, line]);
    if (seen.has(place)) {
      return false;
    }
    seen.add(place);
    return true;
  });
}

/**
 * Reviews a larger change with one specialist per kind of problem, and then a lead that reads
 * the line each of their findings names and tries to prove it wrong (D-126, D-128).
 *
 * A specialist's pass ends in the same filter as the single reviewer's. The lead can only keep
 * or drop, by an identifier assigned here; a finding is published exactly as it left the filter,
 * and only if the lead kept it and was itself given its line. Anything else is counted.
 *
 * The passes run one after another within one budget. One that fails does not stop the others.
 * Never rejects because of the provider or its replies; see `AiReview.status`. "failed" means
 * that no specialist completed, or that there were candidates and the lead did not complete.
 */
export async function reviewWithSpecialists(options: DeepReviewOptions): Promise<DeepReview> {
  const { provider, context, openPass, thresholds, ruleFindings } = options;
  const { selected, omittedFileCount } = selectFiles(context.files);
  const base = { sentFileCount: selected.length, omittedFileCount };
  if (selected.length === 0) {
    return {
      ...base,
      status: "skipped",
      findings: [],
      suppressedFindingCount: 0,
      rejectedFindingCount: 0,
      usage: NO_USAGE,
      durationMs: 0,
      requestCount: 0,
      toolCallCount: 0,
      passes: [],
      checks: { candidates: 0, rejectedByLead: 0, unchecked: 0 },
    };
  }

  const now = options.now ?? Date.now;
  const budget = new ReviewBudget({ ...DEEP_REVIEW_LIMITS, ...options.limits }, now);
  const passes: PassReport[] = [];
  const found: ReviewFinding[] = [];
  let suppressedFindingCount = 0;
  let filteredCount = 0;

  for (const [index, specialist] of SPECIALISTS.entries()) {
    const passesLeft = DEEP_REVIEW_PASS_COUNT - index;
    const limits = budget.shareOf(passesLeft);
    // A specialist's first message carries the whole diff, so it is not begun on nothing.
    if (limits === undefined || limits.maxTokens === 0) {
      passes.push(notRun(specialist, "no-budget"));
      continue;
    }
    const review = await runReviewPass(
      {
        provider,
        context,
        ...openPass(specialist, passesLeft),
        limits,
        now,
        ...(thresholds === undefined ? {} : { thresholds }),
        ...(ruleFindings === undefined ? {} : { ruleFindings }),
      },
      SPECIALIST_SYSTEM_PROMPTS[specialist],
    );
    budget.add(review.usage);
    found.push(...review.findings);
    suppressedFindingCount += review.suppressedFindingCount;
    filteredCount += review.rejectedFindingCount;
    passes.push({
      pass: specialist,
      status: review.status === "completed" ? "completed" : "failed",
      ...(review.failureReason === undefined ? {} : { failureReason: review.failureReason }),
      ...(review.errorName === undefined ? {} : { errorName: review.errorName }),
      ...(review.stop === undefined ? {} : { stop: review.stop }),
      usage: review.usage,
      toolCallCount: review.toolCallCount,
      durationMs: review.durationMs,
    });
  }

  // Two findings on one line may be two problems, so the lead judges both; only exact repeats
  // are dropped before it. The identifiers are assigned here and mean nothing to a specialist.
  const candidates: readonly Candidate[] = sortFindings(dedupeFindings(found))
    .filter(isLocated)
    .map((finding, index) => ({ id: `c${index + 1}`, finding }));

  let lead: CheckResult = { report: notRun("lead", "not-needed"), verdicts: [] };
  if (candidates.length > 0) {
    const limits = budget.shareOf(1);
    lead =
      limits === undefined
        ? { report: notRun("lead", "no-budget"), verdicts: candidates.map(() => "unchecked") }
        : await runCheckPass({
            ...openPass("lead", 1),
            pass: "lead",
            provider,
            prompt: buildLeadPrompt(selected, candidates),
            candidates,
            limits,
            now,
          });
    budget.add(lead.report.usage);
  }

  const kept = candidates
    .filter((_candidate, index) => lead.verdicts[index] === "kept")
    .map(({ finding }) => finding);
  const findings = dedupePlaces(kept);
  const rejectedByLead = lead.verdicts.filter((verdict) => verdict === "rejected").length;
  const failure = failureOf(passes, lead.report);
  passes.push(lead.report);
  // A limit that cut any pass short may have cost a finding, so it is reported for the whole.
  const stop = passes.find((pass) => pass.stop !== undefined && pass.stop !== "answered")?.stop;
  return {
    ...base,
    ...(failure ?? { status: "completed", stop: stop ?? "answered" }),
    findings,
    suppressedFindingCount,
    // Dropped by the filter, naming no line, or repeating another finding.
    rejectedFindingCount:
      filteredCount + (found.length - candidates.length) + (kept.length - findings.length),
    usage: budget.usage,
    durationMs: budget.elapsedMs,
    requestCount: budget.usage.requests,
    toolCallCount: passes.reduce((total, pass) => total + pass.toolCallCount, 0),
    passes,
    checks: {
      candidates: candidates.length,
      rejectedByLead,
      unchecked: candidates.length - kept.length - rejectedByLead,
    },
  };
}

type Failure = Pick<ToolReview, "failureReason" | "errorName"> & { readonly status: "failed" };

/** Why the review as a whole has nothing to show for itself, if that is so. */
function failureOf(specialists: readonly PassReport[], lead: PassReport): Failure | undefined {
  const decisive = specialists.every((pass) => pass.status !== "completed")
    ? specialists.find((pass) => pass.status === "failed")
    : lead;
  if (decisive?.status === "completed" || decisive?.status === "not-needed") {
    return undefined;
  }
  return {
    status: "failed",
    // A pass that was never begun ran out of the review's time.
    failureReason: decisive?.failureReason ?? "timeout",
    ...(decisive?.errorName === undefined ? {} : { errorName: decisive.errorName }),
  };
}
