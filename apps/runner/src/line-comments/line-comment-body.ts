import { AI_CONFIDENCE } from "@pr-buddy/ai-reviewer";
import { escapeMarkdown, type OwnLineComment } from "@pr-buddy/github-client";
import type { EarlierFinding } from "../earlier/earlier-finding.js";
import { DISMISSAL_PHRASE } from "../feedback/dismissal-phrase.js";

const PERCENT = 100;

/** Every line comment starts with this, so that nobody takes it for a rule's finding. */
const HEADING = "**AI suggestion, not verified**";
const WARNING = `_Written by an AI model. It may be wrong: check it before acting on it. Confidence ${Math.round(AI_CONFIDENCE * PERCENT)}%._`;
const HOW_TO_DISMISS = `_Not a problem? An owner, member or collaborator of this repository can reply with exactly \`${DISMISSAL_PHRASE}\`. It counts from the next review on._`;
const CLOSED_NOTE =
  "**No longer reported by PR Buddy's AI review.** That is not proof that it was fixed, or that it was wrong. The comment stays because someone replied to it.";

/**
 * The marker names the suggestion by the fingerprint of its first report (D-135). It is not the
 * hosted app's marker, so neither ever takes the other's comment for its own.
 */
const OPEN_MARKER = /^<!-- pr-buddy:runner finding=([0-9a-f]{16}) -->$/;
const openMarker = (id: string): string => `<!-- pr-buddy:runner finding=${id} -->`;
const closedMarker = (id: string): string => `<!-- pr-buddy:runner closed=${id} -->`;

/** A suggestion as a comment on its line. The model's words are escaped, all others are fixed. */
export function renderLineComment(finding: EarlierFinding): string {
  const severity = finding.severity.charAt(0).toUpperCase() + finding.severity.slice(1);
  return [
    `${HEADING} · ${severity}`,
    escapeMarkdown(finding.message),
    ...(finding.suggestion === undefined
      ? []
      : [`**Suggested action:** ${escapeMarkdown(finding.suggestion)}`]),
    WARNING,
    HOW_TO_DISMISS,
    openMarker(finding.id),
  ].join("\n\n");
}

/**
 * The suggestion a comment stands for, or `undefined` if it is not one of the runner's open line
 * comments. The marker counts only as the whole last line of a comment that starts as the
 * runner's do: another workflow, which writes under the same name, may quote one.
 */
export function readLineCommentId({ body }: Pick<OwnLineComment, "body">): string | undefined {
  if (!body.startsWith(HEADING)) {
    return undefined;
  }
  return OPEN_MARKER.exec(body.trimEnd().split("\n").at(-1) ?? "")?.[1];
}

/** The text for a comment that is closed but kept: what was said stays, under a fixed note. */
export function renderClosedLineComment(body: string, id: string): string {
  const said = body.trimEnd().split("\n").slice(0, -1).join("\n").trimEnd();
  return [CLOSED_NOTE, said, closedMarker(id)].join("\n\n");
}
