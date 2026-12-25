import type { NewLineComment, OwnLineComment } from "@pr-buddy/github-client";
import type { EarlierFinding } from "../earlier/earlier-finding.js";
import { MAX_AI_LINE_COMMENTS, MAX_AI_LINE_COMMENTS_PER_FILE } from "../limits.js";
import {
  readLineCommentId,
  renderClosedLineComment,
  renderLineComment,
} from "./line-comment-body.js";

export interface LineCommentPlanInput {
  /** Suggestions that earlier reviews reported and that are still open, by fingerprint. */
  readonly stillOpenIds: ReadonlySet<string>;
  /** Suggestions this run decided about: no longer reported, or withdrawn. */
  readonly closedIds: ReadonlySet<string>;
  /** Suggestions a person marked as not a problem. Their comments, and the replies, stay. */
  readonly dismissedIds: ReadonlySet<string>;
  /** Suggestions first reported by this run that may be line comments, most severe first. */
  readonly candidates: readonly EarlierFinding[];
  /** Every suggestion first reported by this run, by fingerprint. */
  readonly newIds: ReadonlySet<string>;
  /** The line comments of the workflow's own identity. */
  readonly existing: readonly OwnLineComment[];
}

/** One change to a comment the runner wrote earlier. */
export type LineCommentChange =
  /** The comment now stands for a suggestion of this run at the same line. */
  | { readonly kind: "take-over"; readonly commentId: number; readonly body: string }
  /** Nobody replied, so the comment is deleted. */
  | { readonly kind: "delete"; readonly commentId: number }
  /** Someone replied, so the comment stays and says that it is closed. */
  | { readonly kind: "close"; readonly commentId: number; readonly body: string };

export interface LineCommentPlan {
  readonly toPost: readonly NewLineComment[];
  readonly changes: readonly LineCommentChange[];
  /** Suggestions, open or marked as not a problem, whose comment is left exactly as it is. */
  readonly keptCount: number;
  /** Candidates that get no comment, because a limit was reached or it would be the second. */
  readonly leftOutCount: number;
}

type RunnerComment = OwnLineComment & { readonly findingId: string };

/**
 * Decides what happens to line comments (D-141, D-142). A suggestion gets a comment only in the
 * run that first reports it, so nothing is ever posted a second time: not after its line moved,
 * not after someone deleted the comment, not after a failure. A comment stays for as long as its
 * suggestion is open. Comments that are not the runner's are not even looked at further.
 */
export function planLineComments(input: LineCommentPlanInput): LineCommentPlan {
  const { stillOpenIds, closedIds, dismissedIds, candidates, newIds, existing } = input;
  const kept = new Set<string>();
  const leftovers: RunnerComment[] = [];
  for (const comment of existing) {
    const findingId = readLineCommentId(comment);
    if (findingId === undefined) {
      continue;
    }
    // Editing or deleting one would lose the marker or the thread that says so (D-146).
    if (dismissedIds.has(findingId)) {
      kept.add(findingId);
      continue;
    }
    if ((stillOpenIds.has(findingId) || newIds.has(findingId)) && !kept.has(findingId)) {
      kept.add(findingId);
    } else {
      leftovers.push({ ...comment, findingId });
    }
  }

  const changes: LineCommentChange[] = [];
  const toPost: NewLineComment[] = [];
  const countByFile = new Map<string, number>();
  let leftOutCount = 0;
  for (const finding of candidates) {
    if (kept.has(finding.id)) {
      continue;
    }
    if (stillOpenIds.has(finding.id)) {
      leftOutCount += 1;
      continue;
    }
    // After a force-push the runner has lost track of its suggestions. A comment that sits where
    // this run reports a problem is reused, because editing one notifies nobody.
    const reusable = leftovers.findIndex(
      (comment) =>
        !closedIds.has(comment.findingId) &&
        !kept.has(comment.findingId) &&
        comment.path === finding.filePath &&
        comment.line === finding.line,
    );
    const [reused] = reusable === -1 ? [] : leftovers.splice(reusable, 1);
    if (reused !== undefined) {
      changes.push({
        kind: "take-over",
        commentId: reused.id,
        body: renderLineComment(finding),
      });
      continue;
    }
    const inFile = countByFile.get(finding.filePath) ?? 0;
    if (toPost.length < MAX_AI_LINE_COMMENTS && inFile < MAX_AI_LINE_COMMENTS_PER_FILE) {
      countByFile.set(finding.filePath, inFile + 1);
      toPost.push({
        path: finding.filePath,
        line: finding.line,
        body: renderLineComment(finding),
      });
    } else {
      leftOutCount += 1;
    }
  }

  for (const { id, body, findingId, hasReplies } of leftovers) {
    changes.push(
      hasReplies
        ? { kind: "close", commentId: id, body: renderClosedLineComment(body, findingId) }
        : { kind: "delete", commentId: id },
    );
  }
  return { toPost, changes, keptCount: kept.size, leftOutCount };
}
