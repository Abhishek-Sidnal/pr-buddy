import {
  MAX_RUNNER_REPORT_BYTES,
  RUNNER_REPORT_VERSION,
  runnerReportSchema,
} from "@pr-buddy/github-client";
import type { AiOutcome } from "../ai-step.js";
import type { RunOutcome } from "../run.js";

type ReviewedOutcome = Extract<RunOutcome, { kind: "reviewed" }>;

/** When a run started and ended, in milliseconds since 1970. */
export interface RunTimes {
  readonly startedAt: number;
  readonly completedAt: number;
}

export type BuiltReport =
  /** `body` is the report as JSON, valid by the schema the service checks it with. */
  | { readonly ok: true; readonly body: string }
  | { readonly ok: false; readonly problem: "invalid" | "too-large" };

/**
 * The AI review in names and numbers, or nothing when no model was asked. Suggestions are
 * counted here and never looked into (D-162). The numbers are those of the whole review,
 * whatever number of passes it had.
 */
function describeAi(ai: AiOutcome): unknown {
  if (ai.kind === "skipped" || ai.review.status === "skipped") {
    return undefined;
  }
  const { review } = ai;
  const { requests, unreportedRequests, tokens } = review.usage;
  return {
    provider: ai.providerName,
    model: ai.modelName,
    status: review.status,
    failureReason: review.failureReason,
    errorName: review.errorName,
    findingCount: review.findings.length,
    suppressedFindingCount: review.suppressedFindingCount,
    rejectedFindingCount: review.rejectedFindingCount,
    sentFileCount: review.sentFileCount,
    omittedFileCount: review.omittedFileCount,
    requestCount: requests,
    unreportedRequestCount: unreportedRequests,
    inputTokens: tokens?.inputTokens,
    outputTokens: tokens?.outputTokens,
    durationMs: review.durationMs,
  };
}

/**
 * Builds what a service is told about one finished review (DESIGN-RUNNER.md, section 16.4).
 * Every field is named here, so that nothing new in a run's outcome reaches a service unnoticed.
 */
export function buildReport(outcome: ReviewedOutcome, times: RunTimes): BuiltReport {
  const { result } = outcome;
  const parsed = runnerReportSchema.safeParse({
    version: RUNNER_REPORT_VERSION,
    headSha: result.pullRequest.headSha,
    baseSha: result.pullRequest.baseSha,
    startedAt: new Date(times.startedAt).toISOString(),
    // A clock that was set back during the run must not make the report invalid.
    completedAt: new Date(Math.max(times.startedAt, times.completedAt)).toISOString(),
    comment: outcome.comment,
    skippedFileCount: outcome.skippedFileCount,
    omittedPatchCount: outcome.omittedPatchCount,
    suppressedFindingCount: result.suppressedFindingCount,
    findings: result.findings,
    // Without `error`: it can hold a rule's own message, which is for logs only.
    rules: result.rules.map(({ ruleId, ruleVersion, status, findingCount, durationMs }) => ({
      ruleId,
      ruleVersion,
      status,
      findingCount,
      durationMs,
    })),
    ai: describeAi(outcome.ai),
  });
  if (!parsed.success) {
    return { ok: false, problem: "invalid" };
  }
  const body = JSON.stringify(parsed.data);
  return Buffer.byteLength(body) > MAX_RUNNER_REPORT_BYTES
    ? { ok: false, problem: "too-large" }
    : { ok: true, body };
}
