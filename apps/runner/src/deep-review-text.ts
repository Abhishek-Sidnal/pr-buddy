import type { DeepReview, PassReport, ReviewPass, ToolReview } from "@pr-buddy/ai-reviewer";

/** Whether specialists and a lead made this review. A review that sent nothing had no passes. */
export function isDeepReview(review: ToolReview | DeepReview): review is DeepReview {
  return "passes" in review && review.passes.length > 0;
}

/** What each pass is for, in words that fit "the part that ...". */
const PASS_PURPOSES: Readonly<Record<ReviewPass, string>> = {
  defects: "looks for defects",
  security: "looks for security problems",
  lead: "checks the suggestions",
  recheck: "looks again at earlier suggestions",
};

function suggestions(count: number): string {
  return `${count} ${count === 1 ? "suggestion" : "suggestions"}`;
}

/** The passes of a review that came to nothing, in fixed words. */
export function unfinishedPassNotes(passes: readonly PassReport[]): readonly string[] {
  return passes
    .filter(({ status }) => status === "failed" || status === "no-budget")
    .map(
      ({ pass, status }) =>
        `The part of the AI review that ${PASS_PURPOSES[pass]} ${status === "failed" ? "could not be completed" : "did not run, because the limits of the review were used up"}.`,
    );
}

/**
 * What a reader of the comment or the job summary must know about how a larger review went:
 * who made it, what did not complete, and how many suggestions are not shown and why. Fixed
 * words and counts only. No text of a suggestion that was not published is ever here.
 */
export function deepReviewNotes({ passes, checks }: DeepReview): readonly string[] {
  const { candidates, rejectedByLead, unchecked } = checks;
  return [
    "This change was large enough for a review by two AI specialists, for defects and for security, and a lead that checks what they suggest against the code.",
    ...unfinishedPassNotes(passes),
    ...(rejectedByLead > 0
      ? [`The lead decided against ${suggestions(rejectedByLead)} of ${candidates}.`]
      : []),
    ...(unchecked > 0
      ? [
          `${suggestions(unchecked)} of ${candidates} could not be confirmed as checked by the lead, so ${unchecked === 1 ? "it is" : "they are"} not shown.`,
        ]
      : []),
  ];
}
