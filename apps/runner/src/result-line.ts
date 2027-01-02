import type { ReportOutcome } from "./report/report-step.js";
import { summarizeReport } from "./report/report-text.js";
import type { RunOutcome } from "./run.js";

/** What a run did, as the one line it prints. Fixed words and numbers only. */
export function describeOutcome(outcome: RunOutcome, report: ReportOutcome): string {
  switch (outcome.kind) {
    case "not-runner":
      return "Nothing done: the base commit does not select runner mode.";
    case "gated":
      return `Nothing done: ${outcome.gate}.`;
    case "superseded":
      return "Not published: a newer commit arrived.";
    case "reviewed": {
      const asked =
        outcome.ai.kind === "asked"
          ? `AI review ${outcome.ai.review.status}`
          : `no AI review (${outcome.ai.reason})`;
      const reported = summarizeReport(report);
      return `Reviewed: ${String(outcome.result.findings.length)} finding(s); comment ${outcome.comment}; dependencies ${outcome.dependencies.kind}; code scanning ${outcome.codeScanning.kind}; ${asked}${reported === undefined ? "" : `; ${reported}`}.`;
    }
  }
}
