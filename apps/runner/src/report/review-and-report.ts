import { runReview, type RunDependencies, type RunOutcome } from "../run.js";
import { runReportStep, type ReportDependencies, type ReportOutcome } from "./report-step.js";

export interface ReviewAndReportDependencies {
  readonly review: RunDependencies;
  readonly report: ReportDependencies;
  /** The time in milliseconds since 1970. */
  readonly now: () => number;
}

export interface ReportedRun {
  readonly outcome: RunOutcome;
  readonly report: ReportOutcome;
}

/**
 * One whole run: the review, with every comment it writes, and only then the report about it.
 * The report is given the finished outcome, so it cannot change it. Rejects only as `runReview`
 * does, and then nothing is reported.
 */
export async function reviewAndReport(
  dependencies: ReviewAndReportDependencies,
): Promise<ReportedRun> {
  const { now } = dependencies;
  const startedAt = now();
  const outcome = await runReview(dependencies.review);
  const times = { startedAt, completedAt: now() };
  return { outcome, report: await runReportStep(dependencies.report, outcome, times) };
}
