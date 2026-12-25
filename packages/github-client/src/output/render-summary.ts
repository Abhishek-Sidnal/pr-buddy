import { SEVERITIES, type ReviewFinding, type ReviewResult } from "@pr-buddy/review-engine";
import type { DependencyAdvisory } from "../api/dependency-review.js";
import { escapeMarkdown, inlineCode } from "./markdown.js";
import { countAdvisories, renderAdvisorySection } from "./render-advisories.js";
import {
  countAlerts,
  describeCodeScanning,
  renderCodeScanningSection,
  type CodeScanningSummary,
} from "./render-code-scanning.js";

/** Hidden in every summary so PR Buddy can find its own comment again. */
export const SUMMARY_MARKER = "<!-- pr-buddy:summary -->";

/** GitHub rejects comments above 65,536 characters; findings stop being added before that. */
const MAX_FINDINGS_LENGTH = 55_000;
const SHORT_SHA_LENGTH = 7;
const PERCENT = 100;
const LIST_FORMAT = new Intl.ListFormat("en-GB");

/** Facts about the review that are not findings but that a reader should know. */
export interface SummaryNotes {
  /** Files left out because their paths could not be handled safely. */
  readonly skippedFileCount: number;
  /** Files beyond the number that can be listed for one pull request. */
  readonly unlistedFileCount: number;
  /** Files reviewed without their diff because it exceeded a size limit. */
  readonly omittedPatchCount: number;
  /** Problems in the repository's configuration file; defaults were used instead. */
  readonly configurationIssues: readonly string[];
  /** Path of the configuration file, for the message about `configurationIssues`. */
  readonly configurationPath: string;
  /** Present when an AI model was asked about this pull request. */
  readonly ai?: AiSummary;
  /** Present when GitHub was asked about the dependencies this pull request adds or changes to. */
  readonly dependencies?: DependencySummary;
  /** Present when GitHub was asked for the code scanning alerts of this pull request. */
  readonly codeScanning?: CodeScanningSummary;
  /** Present when an earlier review of this pull request left AI suggestions. */
  readonly earlierAi?: EarlierAiSummary;
  /** Characters the caller will add to the comment. Less room is then given to findings. */
  readonly reservedLength?: number;
  /** Further notes from the caller. Fixed text only: it is published as it is. */
  readonly extraNotes?: readonly string[];
}

/** What GitHub's advisory data says. Shown apart from the rules' findings and never counted as one. */
export interface DependencySummary {
  /** True when GitHub gave no usable answer. */
  readonly isFailed: boolean;
  /** True when not every dependency change could be checked. */
  readonly isIncomplete: boolean;
  readonly advisories: readonly DependencyAdvisory[];
}

/** What an AI model contributed to a review. Its findings are shown apart from the rules'. */
export interface AiSummary {
  /** The service and model that were asked. Must not contain Markdown; shown as inline code. */
  readonly model: string;
  /** True when the model could not be reached or its reply could not be used. */
  readonly isFailed: boolean;
  /** Verified suggestions. Their text was written by the model and is rendered escaped. */
  readonly findings: readonly ReviewFinding[];
  /** Changed files that were not sent to the model. */
  readonly omittedFileCount: number;
  /**
   * What the model could read: the diff alone, as in the hosted service, or the repository's
   * checkout through read-only tools, as in runner mode. Defaults to the diff.
   */
  readonly source?: "diff" | "checkout";
  /** True when a limit ended the model's reading before it said it was done. */
  readonly isStoppedEarly?: boolean;
  /** What the review used, in one line of plain text. Absent when no request was made. */
  readonly usage?: string;
}

/**
 * What became of AI suggestions of earlier reviews of the same pull request. Used in runner mode
 * (docs/DESIGN-RUNNER.md, section 11). Their text comes from a model, or from a comment someone
 * may have edited, and is rendered escaped like any other.
 */
export interface EarlierAiSummary {
  /** Nothing has shown that these are resolved. Shown in full. */
  readonly stillOpen: readonly ReviewFinding[];
  /** The code changed, and a fresh look did not find them again, or their file is gone. */
  readonly noLongerReported: readonly ReviewFinding[];
  /** The code at their place did not change, and a fresh look did not confirm them. */
  readonly withdrawn: readonly ReviewFinding[];
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

function capitalize(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

function renderHeadline(result: ReviewResult, advisoryCount: number, alertCount: number): string {
  const commit = inlineCode(result.pullRequest.headSha.slice(0, SHORT_SHA_LENGTH));
  const { total, bySeverity } = result.summary;
  // Said here too: "No findings" alone above a list of advisories or alerts would mislead.
  const advisories =
    advisoryCount === 0
      ? ""
      : ` GitHub lists ${countAdvisories(advisoryCount)} for its dependencies, below.`;
  const alerts =
    alertCount === 0
      ? ""
      : ` GitHub code scanning has ${countAlerts(alertCount)} on lines of the diff, below.`;
  if (total === 0) {
    const ran = result.rules.filter((rule) => rule.status === "completed").length;
    return `**No findings** for commit ${commit}. ${capitalize(plural(ran, "check"))} ran.${advisories}${alerts}`;
  }
  const breakdown = [...SEVERITIES]
    .reverse()
    .filter((severity) => bySeverity[severity] > 0)
    .map((severity) => `${bySeverity[severity]} ${severity}`)
    .join(", ");
  return `**${plural(total, "finding")}** for commit ${commit}: ${breakdown}.${advisories}${alerts}`;
}

function renderFinding(finding: ReviewFinding): string {
  const lines = [
    `### ${capitalize(finding.severity)} · ${inlineCode(finding.ruleId)}`,
    "",
    escapeMarkdown(finding.message),
    "",
  ];
  if (finding.filePath !== undefined) {
    const line = finding.line === undefined ? "" : `, line ${finding.line}`;
    lines.push(`- **Location:** ${inlineCode(finding.filePath)}${line}`);
  }
  for (const evidence of finding.evidence) {
    lines.push(`- **${escapeMarkdown(evidence.label)}:** ${inlineCode(evidence.value)}`);
  }
  if (finding.suggestion !== undefined) {
    lines.push("", `**Suggested action:** ${escapeMarkdown(finding.suggestion)}`);
  }
  if (finding.confidence < 1) {
    const percent = Math.round(finding.confidence * PERCENT);
    lines.push("", `_Confidence ${percent}%: a signal to check, not a certainty._`);
  }
  return lines.join("\n");
}

function renderNotes(result: ReviewResult, notes: SummaryNotes): string[] {
  const lines: string[] = [];
  const failedRules = result.rules.filter((rule) => rule.status === "failed").length;
  if (failedRules > 0) {
    // Only the count is published: a rule's error text is for operators, not for the public.
    lines.push(`- ${capitalize(plural(failedRules, "check"))} could not run.`);
  }
  if (notes.skippedFileCount > 0) {
    lines.push(
      `- ${capitalize(plural(notes.skippedFileCount, "file"))} could not be reviewed because of an unusual path or format.`,
    );
  }
  if (notes.unlistedFileCount > 0) {
    lines.push(
      `- ${capitalize(plural(notes.unlistedFileCount, "file"))} beyond the first listed by GitHub ${notes.unlistedFileCount === 1 ? "was" : "were"} not reviewed.`,
    );
  }
  if (result.suppressedFindingCount > 0) {
    lines.push(
      `- ${capitalize(plural(result.suppressedFindingCount, "finding"))} below this repository's reporting thresholds ${result.suppressedFindingCount === 1 ? "is" : "are"} not shown.`,
    );
  }
  if (notes.omittedPatchCount > 0) {
    lines.push(
      `- The ${notes.omittedPatchCount === 1 ? "diff of 1 file was" : `diffs of ${notes.omittedPatchCount} files were`} too large to load, so only ${notes.omittedPatchCount === 1 ? "its name was" : "their names were"} checked.`,
    );
  }
  if (notes.ai?.isFailed === true) {
    // Why it failed is for operators: a provider's error can echo what it was sent.
    lines.push(
      notes.earlierAi === undefined
        ? "- The AI review could not be completed, so only the checks above ran."
        : "- The AI review could not be completed, so it has no new suggestions.",
    );
  }
  if (notes.ai !== undefined && !notes.ai.isFailed && notes.ai.omittedFileCount > 0) {
    lines.push(
      `- ${capitalize(plural(notes.ai.omittedFileCount, "file"))} ${notes.ai.omittedFileCount === 1 ? "was" : "were"} not sent to the AI model because of ${notes.ai.omittedFileCount === 1 ? "its" : "their"} type or size.`,
    );
  }
  if (notes.ai?.isStoppedEarly === true && !notes.ai.isFailed) {
    lines.push(
      "- The AI review reached a limit on how much it may read and stopped early, so it may have missed something.",
    );
  }
  if (notes.ai?.usage !== undefined) {
    lines.push(`- AI review usage: ${escapeMarkdown(notes.ai.usage)}`);
  }
  if (notes.dependencies?.isFailed === true) {
    // GitHub's reason is not repeated; the usual ones are the same for every pull request.
    lines.push(
      "- Dependencies could not be checked against GitHub's advisories. GitHub offers this for public repositories, and for private ones with GitHub Code Security or Advanced Security, when the dependency graph is on.",
    );
  } else if (notes.dependencies?.isIncomplete === true) {
    lines.push("- Not every dependency change could be checked against GitHub's advisories.");
  }
  if (notes.codeScanning !== undefined) {
    lines.push(...describeCodeScanning(notes.codeScanning).map((note) => `- ${note}`));
  }
  for (const note of notes.extraNotes ?? []) {
    lines.push(`- ${note}`);
  }
  if (notes.configurationIssues.length > 0) {
    lines.push(
      `- The configuration in ${inlineCode(notes.configurationPath)} is invalid, so default settings were used:`,
      ...notes.configurationIssues.map((issue) => `  - ${inlineCode(issue)}`),
    );
  }
  return lines;
}

/**
 * Adds findings to the comment until the length budget is used up, and says how many were left
 * out. Returns what remains of the budget.
 */
function appendFindings(
  sections: string[],
  findings: readonly ReviewFinding[],
  budget: number,
  noun: string,
): number {
  let remaining = budget;
  let shown = 0;
  for (const finding of findings) {
    const rendered = renderFinding(finding);
    if (rendered.length > remaining) {
      break;
    }
    sections.push(rendered);
    remaining -= rendered.length;
    shown += 1;
  }
  const hidden = findings.length - shown;
  if (hidden > 0) {
    sections.push(
      `_${capitalize(plural(hidden, `more ${noun}`))} not shown to keep this comment readable._`,
    );
  }
  return remaining;
}

/** One line for a suggestion that is not reported any more: where it was, and what it said. */
function renderClosed(finding: ReviewFinding): string {
  const line = finding.line === undefined ? "" : `, line ${finding.line}`;
  const place = finding.filePath === undefined ? "" : `${inlineCode(finding.filePath)}${line}: `;
  return `- ${place}${escapeMarkdown(finding.message)}`;
}

/** Adds a list of suggestions that are not reported any more, as far as the budget allows. */
function appendClosed(
  sections: string[],
  title: string,
  meaning: string,
  findings: readonly ReviewFinding[],
  budget: number,
): number {
  if (findings.length === 0) {
    return budget;
  }
  let remaining = budget;
  const lines: string[] = [];
  for (const line of findings.map(renderClosed)) {
    if (line.length > remaining) {
      break;
    }
    lines.push(line);
    remaining -= line.length;
  }
  const hidden = findings.length - lines.length;
  sections.push(
    `### ${title}`,
    `_${capitalize(plural(findings.length, "suggestion"))}. ${meaning}_`,
    ...(lines.length > 0 ? [lines.join("\n")] : []),
    ...(hidden > 0 ? [`_${hidden} more not shown to keep this comment readable._`] : []),
  );
  return remaining;
}

/** What became of the suggestions of earlier AI reviews. Says nothing when there were none. */
function appendEarlierAi(sections: string[], earlier: EarlierAiSummary, budget: number): void {
  const { stillOpen, noLongerReported, withdrawn } = earlier;
  if (stillOpen.length + noLongerReported.length + withdrawn.length === 0) {
    return;
  }
  sections.push("## AI suggestions from earlier reviews");
  let remaining = budget;
  if (stillOpen.length > 0) {
    sections.push(
      `_${capitalize(plural(stillOpen.length, "suggestion"))} still open: nothing has shown that ${stillOpen.length === 1 ? "it is" : "they are"} resolved. Written by an AI model and not verified: check each one before acting on it._`,
    );
    remaining = appendFindings(sections, stillOpen, remaining, "suggestion");
  }
  remaining = appendClosed(
    sections,
    "No longer reported",
    "The code at the place changed and an AI model that read it again did not confirm the problem, or the file is gone. That is not proof that a problem is fixed.",
    noLongerReported,
    remaining,
  );
  appendClosed(
    sections,
    "Withdrawn",
    "The code at the place did not change, but an AI model that read it again did not confirm the problem.",
    withdrawn,
    remaining,
  );
}

function renderFooter(
  { ai, earlierAi }: SummaryNotes,
  advisoryCount: number,
  alertCount: number,
): string {
  const hasAiSuggestions =
    (ai !== undefined && !ai.isFailed) || (earlierAi?.stillOpen.length ?? 0) > 0;
  const separate = [
    ...(advisoryCount > 0 ? ["GitHub's advisories"] : []),
    ...(alertCount > 0 ? ["GitHub's code scanning alerts"] : []),
    ...(hasAiSuggestions ? ["suggestions from an AI model"] : []),
  ];
  const scope =
    separate.length === 0
      ? "Deterministic checks only."
      : `Deterministic checks, with ${LIST_FORMAT.format(separate)} shown separately.`;
  return `<sub>${scope} PR Buddy does not approve, block or merge pull requests.</sub>`;
}

/**
 * Renders a review as the Markdown body of PR Buddy's summary comment. Text that a contributor
 * can influence, such as file names, is rendered so that it cannot create mentions, links or
 * HTML.
 */
export function renderReviewSummary(result: ReviewResult, notes: SummaryNotes): string {
  const advisories = notes.dependencies?.advisories ?? [];
  const alerts = notes.codeScanning?.alerts ?? [];
  const sections = [
    SUMMARY_MARKER,
    "## PR Buddy review",
    renderHeadline(result, advisories.length, alerts.length),
  ];

  // Room for what GitHub says, and for what the caller will add, is set aside first. GitHub's
  // sections are short and bounded, and a pull request must not be able to push them out by
  // causing many findings.
  const githubSections = [
    ...(advisories.length === 0 ? [] : [renderAdvisorySection(advisories)]),
    ...(alerts.length === 0 ? [] : [renderCodeScanningSection(alerts)]),
  ];
  const room = Math.max(
    0,
    MAX_FINDINGS_LENGTH - githubSections.join("").length - (notes.reservedLength ?? 0),
  );
  // The rules' findings come next, before any suggestion: they are the verified part.
  let remaining = appendFindings(sections, result.findings, room, "finding");
  sections.push(...githubSections);

  const { ai } = notes;
  if (ai !== undefined && ai.findings.length > 0) {
    sections.push(
      "## AI suggestions",
      `_${capitalize(plural(ai.findings.length, "suggestion"))} written by an AI model (${inlineCode(ai.model)}) from ${ai.source === "checkout" ? "this pull request and the files of the repository it read" : "this pull request's diff"}. They are not verified and may be wrong: check each one before acting on it._`,
    );
    remaining = appendFindings(sections, ai.findings, remaining, "suggestion");
  }
  if (notes.earlierAi !== undefined) {
    appendEarlierAi(sections, notes.earlierAi, remaining);
  }

  const noteLines = renderNotes(result, notes);
  if (noteLines.length > 0) {
    sections.push(["#### Notes", "", ...noteLines].join("\n"));
  }

  sections.push("---", renderFooter(notes, advisories.length, alerts.length));
  return sections.join("\n\n");
}
