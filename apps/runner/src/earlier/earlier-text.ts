import { MAX_CARRIED_PUSHES } from "../limits.js";
import type { EarlierOutcome } from "./reconcile.js";

function suggestions(count: number): string {
  return `${count} earlier AI ${count === 1 ? "suggestion" : "suggestions"}`;
}

/**
 * What a reader must know about earlier suggestions that are not shown any more without anyone
 * having decided about them. Fixed words and counts only.
 */
export function earlierNotes({
  expiredCount,
  unkeptCount,
  isUnmatched,
}: EarlierOutcome): readonly string[] {
  const are = (count: number): string => (count === 1 ? "is" : "are");
  return [
    ...(isUnmatched
      ? [
          "An earlier AI review could not be matched to this commit, as after a force-push, so its suggestions are not shown.",
        ]
      : []),
    ...(expiredCount > 0
      ? [
          `${suggestions(expiredCount)} ${are(expiredCount)} not shown any more, because no AI model looked again in ${MAX_CARRIED_PUSHES} pushes. That says nothing about whether the problem is gone.`,
        ]
      : []),
    ...(unkeptCount > 0
      ? [
          `${suggestions(unkeptCount)} ${are(unkeptCount)} not shown any more: only a limited number that point at a line of their own can be carried from one push to the next.`,
        ]
      : []),
  ];
}

/** One line of counts for the job summary, or `undefined` when there was nothing earlier. */
export function describeEarlier(outcome: EarlierOutcome): string | undefined {
  const { stillOpen, noLongerReported, withdrawn } = outcome;
  if (stillOpen.length + noLongerReported.length + withdrawn.length === 0) {
    return undefined;
  }
  return `AI suggestions of earlier reviews: ${stillOpen.length} still open, ${noLongerReported.length} no longer reported, ${withdrawn.length} withdrawn. The comment on the pull request shows them.`;
}
