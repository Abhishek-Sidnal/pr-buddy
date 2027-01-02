import { runnerReportSchema, type RunnerReport } from "@pr-buddy/github-client";

/** How long before its arrival a reported run may have started. */
export const MAX_REPORT_AGE_MS = 24 * 60 * 60 * 1_000;
/** How far the runner's clock may be ahead of ours. */
export const MAX_REPORT_LEAD_MS = 5 * 60 * 1_000;
/** The largest value of the database's `integer`. */
const MAX_INTEGER = 2_147_483_647;

/** PostgreSQL stores neither a NUL character nor half of a surrogate pair. */
function isStorableText(text: string): boolean {
  return !text.includes("\0") && !/\p{Surrogate}/u.test(text);
}

function isTimely(report: RunnerReport, now: number): boolean {
  return [report.startedAt, report.completedAt].every((time) => {
    const at = Date.parse(time);
    return at >= now - MAX_REPORT_AGE_MS && at <= now + MAX_REPORT_LEAD_MS;
  });
}

/**
 * The engine never produces a review that fails these; a report made by something else can. The
 * database would refuse it, and that would look like a fault of the service.
 */
function isStorable(report: RunnerReport): boolean {
  const ruleIds = new Set(report.rules.map((rule) => rule.ruleId));
  return (
    ruleIds.size === report.rules.length &&
    report.findings.every(
      (finding) =>
        (finding.line === undefined ||
          (finding.filePath !== undefined && finding.line <= MAX_INTEGER)) &&
        [
          finding.message,
          finding.filePath ?? "",
          finding.suggestion ?? "",
          ...finding.evidence.flatMap(({ label, value }) => [label, value]),
        ].every(isStorableText),
    )
  );
}

/** The report in a request's body, or `undefined` if it is not one this service accepts. */
export function parseAcceptableReport(body: unknown, now: number): RunnerReport | undefined {
  const parsed = runnerReportSchema.safeParse(body);
  return parsed.success && isTimely(parsed.data, now) && isStorable(parsed.data)
    ? parsed.data
    : undefined;
}
