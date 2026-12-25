import type {
  LineCommentClient,
  LineCommentReply,
  OwnLineCommentList,
  PullRequestSnapshot,
} from "@pr-buddy/github-client";
import { MAX_DISMISSED_FINDINGS, MAX_JUDGED_REPLIES } from "../limits.js";
import { readLineCommentId } from "../line-comments/line-comment-body.js";
import { isDismissal } from "./dismissal-phrase.js";

/** Who opened the pull request, as far as it decides whose replies count. */
export type PullRequestOrigin = Pick<PullRequestSnapshot, "isFromFork" | "authorId">;

/** What people said about AI suggestions. Fingerprints and facts only: never a reply or a name. */
export interface Feedback {
  /**
   * - "off": the repository has no AI line comments, so there is nothing to reply to.
   * - "read": the replies GitHub has now decide.
   * - "unreadable": they could not be read completely, so what the last run knew still holds.
   */
  readonly kind: "off" | "read" | "unreadable";
  /** The suggestions a person marked as not a problem, by fingerprint. */
  readonly dismissedIds: ReadonlySet<string>;
  /** There were more replies or more marked suggestions than are taken into account. */
  readonly isLimited: boolean;
}

/** How GitHub describes people the repository's owner gave a role. See D-145 for what each means. */
const TRUSTED_ASSOCIATIONS: ReadonlySet<string> = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

/** Whether the author of a reply may mark a suggestion as not a problem (D-145). */
function mayDismiss(reply: LineCommentReply, { isFromFork, authorId }: PullRequestOrigin): boolean {
  if (reply.authorType !== "User" || !TRUSTED_ASSOCIATIONS.has(reply.authorAssociation ?? "")) {
    return false;
  }
  // Whoever proposes a change from outside does not decide about suggestions on it, whatever role
  // they have. A branch of the repository itself can only be pushed with write access.
  return !isFromFork || (authorId !== undefined && reply.authorId !== authorId);
}

/** Decides which suggestions are marked, from a complete list of comments and replies. */
export function judgeReplies(
  { comments, replies }: Pick<OwnLineCommentList, "comments" | "replies">,
  origin: PullRequestOrigin,
): Feedback {
  const findingIdByComment = new Map<number, string>();
  for (const comment of comments) {
    const findingId = readLineCommentId(comment);
    if (findingId !== undefined) {
      findingIdByComment.set(comment.id, findingId);
    }
  }

  const dismissedIds = new Set<string>();
  let judgedCount = 0;
  for (const reply of replies) {
    const findingId = findingIdByComment.get(reply.inReplyTo);
    // Replies of people who have no say do not use up the limit.
    if (findingId === undefined || !mayDismiss(reply, origin)) {
      continue;
    }
    if (judgedCount >= MAX_JUDGED_REPLIES) {
      return { kind: "read", dismissedIds, isLimited: true };
    }
    judgedCount += 1;
    if (!isDismissal(reply.body) || dismissedIds.has(findingId)) {
      continue;
    }
    if (dismissedIds.size >= MAX_DISMISSED_FINDINGS) {
      return { kind: "read", dismissedIds, isLimited: true };
    }
    dismissedIds.add(findingId);
  }
  return { kind: "read", dismissedIds, isLimited: false };
}

export interface FeedbackInput {
  readonly client: Pick<LineCommentClient, "listOwnLineComments">;
  /** `ai.lineComments` at the base commit. */
  readonly isEnabled: boolean;
  readonly pullRequestNumber: number;
  readonly origin: PullRequestOrigin;
  /** What the summary comment says was marked when the last run read the replies. */
  readonly rememberedIds: readonly string[];
}

/**
 * Asks GitHub which suggestions people marked as not a problem. It is asked anew on every run, so
 * deleting the reply is all it takes to undo it (D-147). It never rejects.
 */
export async function readFeedback(input: FeedbackInput): Promise<Feedback> {
  const { client, isEnabled, pullRequestNumber, origin, rememberedIds } = input;
  if (!isEnabled) {
    return { kind: "off", dismissedIds: new Set(), isLimited: false };
  }
  try {
    const list = await client.listOwnLineComments(pullRequestNumber);
    if (list.isComplete) {
      return judgeReplies(list, origin);
    }
  } catch {
    // The same as an incomplete list: nothing new is known.
  }
  return { kind: "unreadable", dismissedIds: new Set(rememberedIds), isLimited: false };
}
