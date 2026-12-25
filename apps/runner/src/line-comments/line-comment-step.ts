import type { LineCommentClient } from "@pr-buddy/github-client";
import {
  createLocationValidator,
  sortFindings,
  type ChangedFile,
  type ReviewFinding,
} from "@pr-buddy/review-engine";
import { toEarlierFinding, type EarlierFinding } from "../earlier/earlier-finding.js";
import type { EarlierState } from "../earlier/earlier-state.js";
import type { EarlierOutcome } from "../earlier/reconcile.js";
import type { Feedback } from "../feedback/read-feedback.js";
import { hasStatus } from "../http-status.js";
import { MAX_LINE_COMMENT_CHANGES, MAX_LINE_COMMENT_FAILURES } from "../limits.js";
import { planLineComments, type LineCommentChange } from "./plan-line-comments.js";

const NOT_FOUND = 404;

/** What became of line comments in one run. Counts only: nothing a model wrote. */
export type LineCommentOutcome =
  /** The repository did not turn them on. GitHub was asked nothing. */
  | { readonly kind: "off" }
  /** GitHub refused the summary comment too, as for a fork. */
  | { readonly kind: "not-permitted" }
  /** The comments already there could not be listed completely, so none was touched or added. */
  | { readonly kind: "unknown" }
  | {
      readonly kind: "done";
      readonly posted: number;
      /** Left as they were: their suggestion is still open, or marked as not a problem. */
      readonly kept: number;
      /** Given the words of this review, at the same line. */
      readonly takenOver: number;
      readonly removed: number;
      /** Marked as closed instead of removed, because someone replied. */
      readonly closed: number;
      readonly failed: number;
      /** Changes left for the next run by a limit. */
      readonly postponed: number;
      /** New suggestions that were not tried: their line is not in the diff, or a limit. */
      readonly summaryOnly: number;
    };

export interface LineCommentInput {
  readonly client: LineCommentClient;
  /** `ai.lineComments` at the base commit. */
  readonly isEnabled: boolean;
  /** False when GitHub did not let this run write the summary comment. */
  readonly canWrite: boolean;
  readonly pullRequestNumber: number;
  readonly headSha: string;
  /** The files of the pull request with their diffs. */
  readonly files: readonly ChangedFile[];
  readonly earlier: EarlierOutcome;
  /** What people marked as not a problem, as this run read it before the review. */
  readonly feedback: Feedback;
  /** What the summary comment remembers for the next run. */
  readonly remembered: EarlierState | undefined;
}

async function apply(client: LineCommentClient, change: LineCommentChange): Promise<void> {
  try {
    if (change.kind === "delete") {
      await client.removeLineComment(change.commentId);
    } else {
      await client.editLineComment(change.commentId, change.body);
    }
  } catch (error) {
    // Someone removed it in the meantime, which is what was wanted, or cannot be helped.
    if (!hasStatus(error, NOT_FOUND)) {
      throw error;
    }
  }
}

/** Those of this run's suggestions that may be line comments. */
function selectCandidates(
  newFindings: readonly ReviewFinding[],
  files: readonly ChangedFile[],
  remembered: EarlierState | undefined,
): EarlierFinding[] {
  // GitHub refuses a comment on a line outside the diff, and with it the whole review.
  const validateLocation = createLocationValidator(files);
  // A comment for a suggestion that the next run does not know would be deleted by that run, and
  // could then be posted again.
  const rememberedIds = new Set(remembered?.findings.map(({ id }) => id));
  return sortFindings(newFindings)
    .filter((finding) => validateLocation(finding).removalReason === undefined)
    .map(toEarlierFinding)
    .filter((finding) => finding !== undefined)
    .filter(({ id }) => rememberedIds.has(id));
}

/**
 * Brings the runner's line comments in step with its AI suggestions, if the repository turned
 * them on. It runs after the summary comment was written, which already says everything, and it
 * never rejects: a failure is counted (D-040, D-143).
 */
export async function runLineCommentStep(input: LineCommentInput): Promise<LineCommentOutcome> {
  const { client, isEnabled, canWrite, pullRequestNumber, headSha, files, earlier } = input;
  if (!isEnabled) {
    return { kind: "off" };
  }
  if (!canWrite) {
    return { kind: "not-permitted" };
  }

  // GitHub did not give a complete list a moment ago. Without it, a comment with a reply that counts
  // could be edited or deleted.
  if (input.feedback.kind === "unreadable") {
    return { kind: "unknown" };
  }

  let plan;
  let candidateCount;
  try {
    const existing = await client.listOwnLineComments(pullRequestNumber);
    if (!existing.isComplete) {
      return { kind: "unknown" };
    }
    const candidates = selectCandidates(earlier.newFindings, files, input.remembered);
    const newIds = earlier.newFindings.map((finding) => toEarlierFinding(finding)?.id);
    candidateCount = candidates.length;
    plan = planLineComments({
      stillOpenIds: new Set(earlier.stillOpen.map(({ finding }) => finding.id)),
      closedIds: new Set([...earlier.noLongerReported, ...earlier.withdrawn].map(({ id }) => id)),
      newIds: new Set(newIds.filter((id) => id !== undefined)),
      dismissedIds: input.feedback.dismissedIds,
      candidates,
      existing: existing.comments,
    });
  } catch {
    // Nothing was posted or changed yet, so stopping here leaves every comment as it was.
    return { kind: "unknown" };
  }

  const counts = { "take-over": 0, delete: 0, close: 0 };
  let attempted = 0;
  let failedChanges = 0;
  for (const change of plan.changes.slice(0, MAX_LINE_COMMENT_CHANGES)) {
    // GitHub is refusing or not answering; the next run tries what is left.
    if (failedChanges >= MAX_LINE_COMMENT_FAILURES) {
      break;
    }
    attempted += 1;
    try {
      await apply(client, change);
      counts[change.kind] += 1;
    } catch {
      failedChanges += 1;
    }
  }

  let posted = plan.toPost.length;
  if (posted > 0) {
    try {
      await client.postLineComments(pullRequestNumber, headSha, plan.toPost);
    } catch {
      posted = 0;
    }
  }
  return {
    kind: "done",
    posted,
    kept: plan.keptCount,
    takenOver: counts["take-over"],
    removed: counts.delete,
    closed: counts.close,
    failed: failedChanges + plan.toPost.length - posted,
    postponed: plan.changes.length - attempted,
    summaryOnly: earlier.newFindings.length - candidateCount + plan.leftOutCount,
  };
}
