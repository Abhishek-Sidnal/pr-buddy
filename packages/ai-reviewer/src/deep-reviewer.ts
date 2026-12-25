import {
  dedupeFindings,
  sortFindings,
  type ReportThresholds,
  type ReviewContext,
  type ReviewFinding,
} from "@pr-buddy/review-engine";
import type { AiFailureReason } from "./ai-reviewer.js";
import {
  DEEP_REVIEW_TIMEOUT_MS,
  MAX_DEEP_REVIEW_REQUESTS,
  MAX_DEEP_REVIEW_TOKENS,
  MAX_TOOL_STEP_OUTPUT_TOKENS,
} from "./limits.js";
import { parseDecisions } from "./output/parse-decisions.js";
import type { ReadEvidence } from "./output/to-findings.js";
import { buildLeadPrompt, type Candidate } from "./prompt/build-lead-prompt.js";
import {
  SPECIALIST_SYSTEM_PROMPTS,
  SPECIALISTS,
  type Specialist,
} from "./prompt/build-tool-prompt.js";
import { selectFiles } from "./prompt/select-files.js";
import type { AiToolProvider } from "./provider.js";
import { runToolLoop, type ToolLoopLimits, type ToolLoopStop } from "./tool-loop.js";
import { runReviewPass, type ToolReview } from "./tool-reviewer.js";
import type { AiTool } from "./tool.js";
import { addUsage, NO_USAGE, type AiReviewUsage } from "./usage.js";

/** What bounds a review by several passes. Each is a ceiling for all of them together (D-127). */
export interface DeepReviewLimits {
  /** Requests to the model, every closing request included. At least one per pass. */
  readonly maxRequests: number;
  /** Input and output tokens, as the provider reports them. */
  readonly maxTokens: number;
  readonly maxStepOutputTokens: number;
  /** Wall-clock time, in milliseconds. */
  readonly timeoutMs: number;
}

export const DEEP_REVIEW_LIMITS: DeepReviewLimits = {
  maxRequests: MAX_DEEP_REVIEW_REQUESTS,
  maxTokens: MAX_DEEP_REVIEW_TOKENS,
  maxStepOutputTokens: MAX_TOOL_STEP_OUTPUT_TOKENS,
  timeoutMs: DEEP_REVIEW_TIMEOUT_MS,
};

/** One conversation of the larger review. */
export type ReviewPass = Specialist | "lead";

/** What one pass reads with. No pass sees another's: each has a record of its own. */
export interface PassTools {
  readonly tools: readonly AiTool[];
  /** Empty at the start. What this pass alone was given. */
  readonly evidence: ReadEvidence;
  /** True ends the pass's reading, as when its share of tool output is used up. */
  readonly shouldStop?: () => boolean;
}

/**
 * What became of one pass.
 * - "not-needed": the lead had nothing to check.
 * - "no-budget": what the earlier passes used left nothing for this one, so it was not asked.
 */
export type PassStatus = "completed" | "failed" | "not-needed" | "no-budget";

export interface PassReport {
  readonly pass: ReviewPass;
  readonly status: PassStatus;
  /** Present when failed. */
  readonly failureReason?: AiFailureReason;
  readonly errorName?: string;
  /** Present when completed. */
  readonly stop?: ToolLoopStop;
  readonly usage: AiReviewUsage;
  readonly toolCallCount: number;
  readonly durationMs: number;
}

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

const PASS_COUNT = SPECIALISTS.length + 1;

/** Shares one review's limits between its passes, which run one after another. */
class ReviewBudget {
  readonly #limits: DeepReviewLimits;
  readonly #now: () => number;
  readonly #startedAt: number;
  usage: AiReviewUsage = NO_USAGE;

  constructor(limits: DeepReviewLimits, now: () => number) {
    this.#limits = limits;
    this.#now = now;
    this.#startedAt = now();
  }

  get elapsedMs(): number {
    return Math.max(0, Math.round(this.#now() - this.#startedAt));
  }

  /**
   * An equal share of what is left for the passes still to run, or `undefined` when time is up.
   * `maxTokens` can come out at zero: the loop then allows one step and the answer.
   */
  shareOf(passesLeft: number): ToolLoopLimits | undefined {
    const share = (left: number): number => Math.floor(Math.max(0, left) / passesLeft);
    const { tokens } = this.usage;
    const usedTokens = tokens === undefined ? 0 : tokens.inputTokens + tokens.outputTokens;
    const requests = share(this.#limits.maxRequests - this.usage.requests);
    const timeoutMs = share(this.#limits.timeoutMs - this.elapsedMs);
    if (requests < 1 || timeoutMs < 1) {
      return undefined;
    }
    return {
      // The loop's own limit does not count the closing request; this budget does.
      maxSteps: requests - 1,
      maxTokens: share(this.#limits.maxTokens - usedTokens),
      maxStepOutputTokens: this.#limits.maxStepOutputTokens,
      timeoutMs,
    };
  }
}

function notRun(pass: ReviewPass, status: "not-needed" | "no-budget"): PassReport {
  return { pass, status, usage: NO_USAGE, toolCallCount: 0, durationMs: 0 };
}

type LocatedFinding = Candidate["finding"];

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

/** What the lead's pass came to. `kept` holds candidates as they were, never the lead's text. */
interface LeadResult {
  readonly report: PassReport;
  readonly kept: readonly LocatedFinding[];
  readonly rejected: number;
}

async function runLead(
  provider: AiToolProvider,
  prompt: ReturnType<typeof buildLeadPrompt>,
  candidates: readonly Candidate[],
  { tools, evidence, shouldStop }: PassTools,
  limits: ToolLoopLimits,
  now: () => number,
): Promise<LeadResult> {
  const loop = await runToolLoop({
    provider,
    ...prompt,
    tools,
    limits,
    now,
    ...(shouldStop === undefined ? {} : { shouldStop }),
  });
  const counts = {
    pass: "lead" as const,
    usage: loop.usage,
    toolCallCount: loop.toolCallCount,
    durationMs: loop.durationMs,
  };
  const failed = (failureReason: AiFailureReason, errorName?: string): LeadResult => ({
    report: {
      ...counts,
      status: "failed",
      failureReason,
      ...(errorName === undefined ? {} : { errorName }),
    },
    kept: [],
    rejected: 0,
  });
  if (loop.status === "failed") {
    return failed(loop.failureReason, loop.errorName);
  }
  const decisions = parseDecisions(loop.text, new Set(candidates.map(({ id }) => id)));
  if (decisions === undefined) {
    return failed("invalid-response");
  }

  const kept: LocatedFinding[] = [];
  let rejected = 0;
  for (const { id, finding } of candidates) {
    // The lead saying that it looked is not evidence: its own record decides (D-099).
    if (!evidence.hasLine(finding.filePath, finding.line)) {
      continue;
    }
    const decision = decisions.get(id);
    if (decision === "keep") {
      kept.push(finding);
    } else if (decision === "drop") {
      rejected += 1;
    }
  }
  return { report: { ...counts, status: "completed", stop: loop.stop }, kept, rejected };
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
    const passesLeft = PASS_COUNT - index;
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
    budget.usage = addUsage(budget.usage, review.usage);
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

  let lead: LeadResult = { report: notRun("lead", "not-needed"), kept: [], rejected: 0 };
  if (candidates.length > 0) {
    const limits = budget.shareOf(1);
    lead =
      limits === undefined
        ? { ...lead, report: notRun("lead", "no-budget") }
        : await runLead(
            provider,
            buildLeadPrompt(selected, candidates),
            candidates,
            openPass("lead", 1),
            limits,
            now,
          );
    budget.usage = addUsage(budget.usage, lead.report.usage);
  }

  const findings = dedupePlaces(lead.kept);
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
      filteredCount + (found.length - candidates.length) + (lead.kept.length - findings.length),
    usage: budget.usage,
    durationMs: budget.elapsedMs,
    requestCount: budget.usage.requests,
    toolCallCount: passes.reduce((total, pass) => total + pass.toolCallCount, 0),
    passes,
    checks: {
      candidates: candidates.length,
      rejectedByLead: lead.rejected,
      unchecked: candidates.length - lead.kept.length - lead.rejected,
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
