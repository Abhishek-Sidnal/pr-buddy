import type { Octokit } from "@octokit/rest";
import { z } from "zod";
import type { NewLineComment } from "./repository-client.js";

/** Longest wait for one request about line comments. */
export const LINE_COMMENT_TIMEOUT_MS = 10_000;
/** Pages of a pull request's line comments that are read. With more, the list is incomplete. */
export const MAX_LINE_COMMENT_PAGES = 10;
const PAGE_SIZE = 100;

/** A comment on a line that this identity wrote itself, not as a reply. */
export interface OwnLineComment {
  readonly id: number;
  readonly body: string;
  readonly path: string;
  /** Where GitHub shows it now. Absent once the line it was left on is no longer in the diff. */
  readonly line?: number;
  /** Someone, whoever it is, replied to it. */
  readonly hasReplies: boolean;
}

/** A reply to a line comment, whoever wrote it. What it says is untrusted. */
export interface LineCommentReply {
  /** The comment that started the thread. GitHub has no replies to replies. */
  readonly inReplyTo: number;
  readonly body: string;
  /** Absent when the account no longer exists. */
  readonly authorId?: number;
  /** GitHub's word for the kind of account, such as "User" or "Bot". */
  readonly authorType?: string;
  /** GitHub's word for what the author is to the repository now, such as "MEMBER" or "NONE". */
  readonly authorAssociation?: string;
}

export interface OwnLineCommentList {
  readonly comments: readonly OwnLineComment[];
  /** The replies to those comments, the oldest first. */
  readonly replies: readonly LineCommentReply[];
  /** False when not every comment of the pull request could be read, so one may be missing. */
  readonly isComplete: boolean;
}

/**
 * What runner mode does with comments on lines. The hosted service has no such client, and keeps
 * to the methods of `RepositoryClient`. Nothing here is retried: line comments are an addition,
 * and posting again after an unclear failure could notify people twice (D-143).
 */
export interface LineCommentClient {
  listOwnLineComments(pullRequestNumber: number): Promise<OwnLineCommentList>;
  /** Posts all of them as one review, or none. */
  postLineComments(
    pullRequestNumber: number,
    commitId: string,
    comments: readonly NewLineComment[],
  ): Promise<void>;
  editLineComment(commentId: number, body: string): Promise<void>;
  removeLineComment(commentId: number): Promise<void>;
}

/** The parts of GitHub's reply that are used. */
const commentSchema = z.object({
  id: z.number().int(),
  body: z.string(),
  path: z.string(),
  line: z.number().int().positive().nullish(),
  in_reply_to_id: z.number().int().nullish(),
  user: z
    .object({ login: z.string(), id: z.number().int().nullish(), type: z.string().nullish() })
    .nullish(),
  author_association: z.string().nullish(),
});

function toReply(
  { body, user, author_association: association }: z.infer<typeof commentSchema>,
  inReplyTo: number,
): LineCommentReply {
  return {
    inReplyTo,
    body,
    ...(typeof user?.id === "number" ? { authorId: user.id } : {}),
    ...(typeof user?.type === "string" ? { authorType: user.type } : {}),
    ...(typeof association === "string" ? { authorAssociation: association } : {}),
  };
}

/** Creates the line comment operations for one repository, for comments written as `login`. */
export function createLineCommentClient(
  octokit: Octokit,
  repository: { readonly owner: string; readonly repo: string },
  login: string,
): LineCommentClient {
  const limited = (): { signal: AbortSignal } => ({
    signal: AbortSignal.timeout(LINE_COMMENT_TIMEOUT_MS),
  });

  return {
    async listOwnLineComments(pullRequestNumber) {
      const own: z.infer<typeof commentSchema>[] = [];
      const replies: LineCommentReply[] = [];
      let isComplete = false;
      let isReadable = true;
      for (let page = 1; page <= MAX_LINE_COMMENT_PAGES && !isComplete; page += 1) {
        const { data } = await octokit.rest.pulls.listReviewComments({
          ...repository,
          pull_number: pullRequestNumber,
          per_page: PAGE_SIZE,
          page,
          request: limited(),
        });
        for (const raw of data) {
          const parsed = commentSchema.safeParse(raw);
          if (!parsed.success) {
            isReadable = false;
          } else if (typeof parsed.data.in_reply_to_id === "number") {
            replies.push(toReply(parsed.data, parsed.data.in_reply_to_id));
          } else if (parsed.data.user?.login === login) {
            own.push(parsed.data);
          }
        }
        isComplete = data.length < PAGE_SIZE;
      }
      const ownIds = new Set(own.map(({ id }) => id));
      const repliedTo = new Set(replies.map(({ inReplyTo }) => inReplyTo));
      return {
        comments: own.map(({ id, body, path, line }) => ({
          id,
          body,
          path,
          ...(typeof line === "number" ? { line } : {}),
          hasReplies: repliedTo.has(id),
        })),
        replies: replies.filter(({ inReplyTo }) => ownIds.has(inReplyTo)),
        isComplete: isComplete && isReadable,
      };
    },

    async postLineComments(pullRequestNumber, commitId, comments) {
      await octokit.rest.pulls.createReview({
        ...repository,
        pull_number: pullRequestNumber,
        commit_id: commitId,
        event: "COMMENT",
        comments: comments.map((comment) => ({ ...comment, side: "RIGHT" })),
        request: limited(),
      });
    },

    async editLineComment(commentId, body) {
      await octokit.rest.pulls.updateReviewComment({
        ...repository,
        comment_id: commentId,
        body,
        request: limited(),
      });
    },

    async removeLineComment(commentId) {
      await octokit.rest.pulls.deleteReviewComment({
        ...repository,
        comment_id: commentId,
        request: limited(),
      });
    },
  };
}
