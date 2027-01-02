import { inlineCode } from "@pr-buddy/github-client";
import type { ReportOutcome } from "./report-step.js";

/** What the job summary says about the report. Fixed text and a status; nothing was quoted. */
export function describeReport(report: ReportOutcome): string | undefined {
  switch (report.kind) {
    case "off":
      return undefined;
    case "invalid-address":
      return `The review was not reported to a service: ${inlineCode("report-url")} is not valid. It must be an ${inlineCode("https")} address with nothing after the host, such as ${inlineCode("https://pr-buddy.example.com")}.`;
    case "fork":
      return "The review was not reported to a service, because the pull request comes from a fork.";
    case "no-permission":
      return `The review was not reported to a service: the job may not ask GitHub for an identity token. Add ${inlineCode("id-token: write")} to the workflow's permissions.`;
    case "not-sendable":
      return report.problem === "too-large"
        ? "The review was not reported to a service: the report is larger than a service accepts."
        : "The review was not reported to a service: the report does not have the form a service accepts.";
    case "no-token":
      return `The review was not reported to a service: GitHub gave no usable identity token${report.httpStatus === undefined ? "" : ` and answered ${report.httpStatus}`}.`;
    case "accepted":
      return `The review was reported to the service at ${inlineCode("report-url")}.`;
    case "already-reported":
      return `The service at ${inlineCode("report-url")} already had a report of this run attempt, and kept that one.`;
    case "not-enabled":
      return `The review was not reported: reporting is not turned on for this repository at ${inlineCode("report-url")}. The service's operator and an owner of the installation must each turn it on.`;
    case "failed":
      return report.httpStatus === undefined
        ? `The report was not accepted: the service at ${inlineCode("report-url")} could not be reached, did not answer in time, or redirected the request.`
        : `The report was not accepted: the service at ${inlineCode("report-url")} answered ${report.httpStatus}.`;
  }
}

/** The same in a few words, for the line a run prints. */
export function summarizeReport(report: ReportOutcome): string | undefined {
  switch (report.kind) {
    case "off":
      return undefined;
    case "no-token":
    case "failed":
      return `report ${report.kind}${report.httpStatus === undefined ? "" : ` (${report.httpStatus})`}`;
    default:
      return `report ${report.kind}`;
  }
}
