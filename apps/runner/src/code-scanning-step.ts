import type {
  CodeScanningAlert,
  CodeScanningSummary,
  PullRequestSnapshot,
  RepositoryClient,
} from "@pr-buddy/github-client";
import { getVisibleLines, type ChangedFile } from "@pr-buddy/review-engine";
import { describeRequestFailure, type RequestFailure } from "./request-failure.js";

/** What came of asking GitHub for the pull request's code scanning alerts. */
export type CodeScanningOutcome =
  /** The configuration at the base commit does not switch this on. */
  | { readonly kind: "disabled" }
  | {
      readonly kind: "failed";
      readonly failure: RequestFailure;
      readonly summary: CodeScanningSummary;
    }
  | { readonly kind: "checked"; readonly summary: CodeScanningSummary };

const NOTHING_KNOWN: CodeScanningSummary = {
  isFailed: true,
  isIncomplete: false,
  tools: [],
  alerts: [],
  otherAlertCount: 0,
};

/** Whether an alert is on an added or context line of the diff, as GitHub's annotations are. */
function createDiffCheck(files: readonly ChangedFile[]): (alert: CodeScanningAlert) => boolean {
  const linesByPath = new Map<string, ReadonlySet<number>>();
  return ({ path, line }) => {
    if (path === undefined || line === undefined) {
      return false;
    }
    let lines = linesByPath.get(path);
    if (lines === undefined) {
      const patch = files.find((file) => file.path === path)?.patch ?? "";
      lines = new Set(getVisibleLines(patch).map((visible) => visible.line));
      linesByPath.set(path, lines);
    }
    return lines.has(line);
  };
}

/**
 * Asks GitHub, if the repository has this on, and keeps the alerts on lines of the diff. The others
 * are counted: they are unlikely to be about this change, and on a public repository their places
 * are not for everyone to see (D-138). Never rejects: the review stands without it.
 */
export async function runCodeScanningStep(
  client: RepositoryClient,
  isEnabled: boolean,
  pullRequest: Pick<PullRequestSnapshot, "number" | "headSha">,
  files: readonly ChangedFile[],
): Promise<CodeScanningOutcome> {
  if (!isEnabled) {
    return { kind: "disabled" };
  }
  try {
    const report = await client.listCodeScanningAlerts(pullRequest.number, pullRequest.headSha);
    const isInDiff = createDiffCheck(files);
    const alerts = report.alerts.filter(isInDiff);
    const otherAlertCount = report.alerts.length - alerts.length;
    return { kind: "checked", summary: { ...report, isFailed: false, alerts, otherAlertCount } };
  } catch (error) {
    return { kind: "failed", failure: describeRequestFailure(error), summary: NOTHING_KNOWN };
  }
}
