import type { CodeScanningAlert, CodeScanningReport } from "../api/code-scanning.js";
import { renderBoundedList, severityLabel } from "./bounded-list.js";
import { inlineCode } from "./markdown.js";

/** Tools named in one sentence; the rest are counted. */
export const MAX_NAMED_TOOLS = 5;

/** What code scanning had for a pull request. Shown apart from the rules' findings. */
export interface CodeScanningSummary extends CodeScanningReport {
  /** True when GitHub gave no usable answer. */
  readonly isFailed: boolean;
  /** Open alerts that are not listed, because they are not on a line of the diff that was read. */
  readonly otherAlertCount: number;
}

export function countAlerts(count: number): string {
  return `${count} open ${count === 1 ? "alert" : "alerts"}`;
}

function renderAlert(alert: CodeScanningAlert): string {
  const rule = alert.ruleId === "" ? "(rule not stated)" : inlineCode(alert.ruleId);
  const line = alert.line === undefined ? "" : `, line ${alert.line}`;
  const place = alert.path === undefined ? "" : `, in ${inlineCode(alert.path)}${line}`;
  return `- ${severityLabel(alert.severity)} · ${rule} from ${inlineCode(alert.toolName)}, open${place}: [alert ${alert.number}](${alert.url})`;
}

/**
 * Renders alerts as a section of their own, saying whose statement they are. Tool names, rule
 * identifiers and paths are third-party text and are shown as code; an alert's message never
 * is. The length is bounded for any input.
 */
export function renderCodeScanningSection(alerts: readonly CodeScanningAlert[]): string {
  return [
    "## Code scanning alerts",
    `_GitHub code scanning has ${countAlerts(alerts.length)} on lines of this pull request's diff. They come from the tools named below, not from a PR Buddy rule or an AI model. An alert may be older than this pull request._`,
    ...renderBoundedList(alerts, renderAlert, "alert", "alerts"),
  ].join("\n\n");
}

function nameTools(names: readonly string[]): string {
  const named = names.slice(0, MAX_NAMED_TOOLS).map(inlineCode).join(", ");
  const hidden = names.length - MAX_NAMED_TOOLS;
  return hidden > 0 ? `${named} and ${hidden} more` : named;
}

/**
 * What a reader must know to judge the alerts, or their absence: whether there was an analysis
 * at all, of which commit, and what is missing. One sentence or two per entry, in fixed words.
 */
export function describeCodeScanning(summary: CodeScanningSummary): string[] {
  if (summary.isFailed) {
    // GitHub's reason is not repeated; the usual ones are the same for every pull request.
    return [
      "GitHub code scanning could not be asked for alerts. The workflow needs the permission `security-events: read`, and a private repository needs GitHub Code Security or Advanced Security.",
    ];
  }
  if (summary.tools.length === 0) {
    return [
      "GitHub code scanning had no analysis of this pull request when PR Buddy asked, so nothing is known about alerts. A scanner may not have finished: PR Buddy does not wait for it.",
    ];
  }
  const toolsWith = (analysed: string): string[] =>
    summary.tools.filter((tool) => tool.analysed === analysed).map((tool) => tool.name);
  const current = toolsWith("reviewed-commit");
  const other = toolsWith("other-commit");
  const unknown = toolsWith("unknown");
  const { otherAlertCount } = summary;
  return [
    `GitHub code scanning was asked once, during this review. Results that arrive later are not included.${current.length === 0 ? "" : ` Analysis of the reviewed commit: ${nameTools(current)}.`}`,
    ...(other.length === 0
      ? []
      : [
          `Code scanning had an analysis of a different commit than the one reviewed, so its alerts may be out of date: ${nameTools(other)}.`,
        ]),
    ...(unknown.length === 0
      ? []
      : [`It could not be told which commit code scanning analysed: ${nameTools(unknown)}.`]),
    ...(summary.alerts.length === 0
      ? [
          "Those analyses have no open alert on the lines of the diff PR Buddy read. That does not mean the change has no problems.",
        ]
      : []),
    ...(otherAlertCount === 0
      ? []
      : [
          `Code scanning has ${countAlerts(otherAlertCount)} outside the diff PR Buddy read, not listed here.`,
        ]),
    ...(summary.isIncomplete ? ["Not everything code scanning has could be read."] : []),
  ];
}
