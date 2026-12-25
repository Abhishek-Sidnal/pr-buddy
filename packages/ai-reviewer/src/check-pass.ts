import type { AiFailureReason } from "./ai-reviewer.js";
import { parseDecisions } from "./output/parse-decisions.js";
import type { ReadEvidence } from "./output/to-findings.js";
import type { Candidate } from "./prompt/build-lead-prompt.js";
import type { Prompt } from "./prompt/build-prompt.js";
import type { Specialist } from "./prompt/build-tool-prompt.js";
import type { AiToolProvider } from "./provider.js";
import { runToolLoop, type ToolLoopLimits, type ToolLoopStop } from "./tool-loop.js";
import type { AiTool } from "./tool.js";
import { NO_USAGE, type AiReviewUsage } from "./usage.js";

/**
 * One conversation of a review that has several. "recheck" looks again at what an earlier review
 * reported, and may come before a review of either shape.
 */
export type ReviewPass = Specialist | "lead" | "recheck";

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
 * - "not-needed": there was nothing to check.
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

/** The report of a pass that made no request. */
export function notRun(pass: ReviewPass, status: "not-needed" | "no-budget"): PassReport {
  return { pass, status, usage: NO_USAGE, toolCallCount: 0, durationMs: 0 };
}

/**
 * What a checking pass came to about one candidate.
 * - "kept", "rejected": it was given the candidate's line, and decided.
 * - "unchecked": it gave no decision, was not given the line, or did not complete.
 */
export type CheckVerdict = "kept" | "rejected" | "unchecked";

export interface CheckResult {
  readonly report: PassReport;
  /** One for each candidate, in the same order. Never any text of the model. */
  readonly verdicts: readonly CheckVerdict[];
}

export interface CheckPassOptions extends PassTools {
  readonly pass: "lead" | "recheck";
  readonly provider: AiToolProvider;
  readonly prompt: Prompt;
  readonly candidates: readonly Candidate[];
  readonly limits: ToolLoopLimits;
  readonly now: () => number;
}

/**
 * One conversation in which a model reads the line of each candidate and decides about it. It
 * can only keep or drop, by identifier, and only a line in this pass's own record counts: the
 * model saying that it looked is not evidence (D-099, D-128).
 */
export async function runCheckPass(options: CheckPassOptions): Promise<CheckResult> {
  const { pass, provider, prompt, candidates, tools, evidence, shouldStop, limits, now } = options;
  const loop = await runToolLoop({
    provider,
    ...prompt,
    tools,
    limits,
    now,
    ...(shouldStop === undefined ? {} : { shouldStop }),
  });
  const counts = {
    pass,
    usage: loop.usage,
    toolCallCount: loop.toolCallCount,
    durationMs: loop.durationMs,
  };
  const failed = (failureReason: AiFailureReason, errorName?: string): CheckResult => ({
    report: {
      ...counts,
      status: "failed",
      failureReason,
      ...(errorName === undefined ? {} : { errorName }),
    },
    verdicts: candidates.map(() => "unchecked"),
  });
  if (loop.status === "failed") {
    return failed(loop.failureReason, loop.errorName);
  }
  const decisions = parseDecisions(loop.text, new Set(candidates.map(({ id }) => id)));
  if (decisions === undefined) {
    return failed("invalid-response");
  }
  return {
    report: { ...counts, status: "completed", stop: loop.stop },
    verdicts: candidates.map(({ id, finding }) => {
      const decision = decisions.get(id);
      if (decision === undefined || !evidence.hasLine(finding.filePath, finding.line)) {
        return "unchecked";
      }
      return decision === "keep" ? "kept" : "rejected";
    }),
  };
}
