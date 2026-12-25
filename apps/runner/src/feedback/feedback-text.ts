import type { Feedback } from "./read-feedback.js";

/**
 * What the summary comment and the job summary say about suggestions that people marked as not a
 * problem. Fixed words and counts only: not which suggestion, not who, and not what they wrote.
 */
export function feedbackNotes(
  { kind, dismissedIds, isLimited }: Feedback,
  /** Suggestions of this run that were left out because they repeat a marked one. */
  repeatedCount: number,
): readonly string[] {
  const count = dismissedIds.size;
  const isOne = count === 1;
  return [
    ...(count > 0
      ? [
          `${count} AI ${isOne ? "suggestion was" : "suggestions were"} marked as not a problem, in a reply by an owner, member or collaborator of this repository. ${isOne ? "It is" : "They are"} not listed as open and not checked again. That is a person's judgement; PR Buddy did not verify it.`,
        ]
      : []),
    ...(repeatedCount > 0
      ? [
          `This review reported ${repeatedCount} of what was marked as not a problem again. ${repeatedCount === 1 ? "It is" : "They are"} counted here and not listed.`,
        ]
      : []),
    ...(isLimited
      ? [
          "There are more replies or marked suggestions than PR Buddy takes into account, so some suggestions may still be listed as open.",
        ]
      : []),
    ...(kind === "unreadable"
      ? [
          "Replies to PR Buddy's line comments could not be read completely. A suggestion marked as not a problem since the last review may still be listed as open.",
        ]
      : []),
  ];
}
