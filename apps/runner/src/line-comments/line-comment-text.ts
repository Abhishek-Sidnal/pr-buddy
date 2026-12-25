import type { LineCommentOutcome } from "./line-comment-step.js";

function count(number: number, singular: string): string {
  return `${number} ${singular}${number === 1 ? "" : "s"}`;
}

/** Lines for the job summary: fixed words and counts. None when the repository did not ask. */
export function describeLineComments(outcome: LineCommentOutcome): readonly string[] {
  switch (outcome.kind) {
    case "off":
      return [];
    case "not-permitted":
      return ["No AI suggestion was posted as a line comment: this run may not write comments."];
    case "unknown":
      return [
        "Line comments for AI suggestions were left as they are, and none was added: GitHub did not give a complete list of the comments already there.",
      ];
    case "done":
      return [
        `Line comments for AI suggestions: ${outcome.posted} posted, ${outcome.kept} kept, ${outcome.takenOver} reused with new words, ${outcome.removed} removed, ${outcome.closed} marked as closed because someone replied, ${outcome.failed} failed.`,
        ...(outcome.failed > 0
          ? [
              "The summary comment is complete without them. A comment that could not be posted is not tried again; a removal is.",
            ]
          : []),
        ...(outcome.summaryOnly > 0
          ? [
              `${count(outcome.summaryOnly, "new AI suggestion")} got no line comment: the line is not part of the diff, or a limit was reached.`,
            ]
          : []),
        ...(outcome.postponed > 0
          ? [`${count(outcome.postponed, "older line comment")} will be dealt with by a later run.`]
          : []),
      ];
  }
}
