import type {
  CodeScanningReport,
  DependencyComparison,
  FileChange,
  FileLookup,
  PullRequestFile,
  PullRequestSnapshot,
  LineCommentReply,
  OwnLineComment,
  WorkflowRepositoryClient,
} from "@pr-buddy/github-client";

export const BASE_SHA = "a".repeat(40);
export const HEAD_SHA = "b".repeat(40);
export const OLDER_SHA = "c".repeat(40);
export const NEWER_SHA = "d".repeat(40);

interface StoredComment {
  id: number;
  body: string;
  /** Whether the workflow's own identity wrote it. */
  isOwn: boolean;
}

interface StoredLineComment extends OwnLineComment {
  /** Whether the workflow's own identity wrote it. */
  isOwn: boolean;
}

/** An error shaped like the ones the GitHub client throws for HTTP failures. */
export function httpError(status: number): Error {
  return Object.assign(new Error(`HTTP ${String(status)} ERROR-MESSAGE-CANARY`), { status });
}

/**
 * An in-memory repository with one pull request, seen through a workflow's token. Tests set its
 * fields to describe a scenario and read them afterwards to see what the runner did.
 */
export class FakeRepository {
  pullRequest: PullRequestSnapshot = {
    number: 7,
    title: "TITLE-CANARY",
    body: "Adds a feature, explains why it is needed and describes how it was tested.",
    baseSha: BASE_SHA,
    headSha: HEAD_SHA,
    state: "open",
    isDraft: false,
    changedFileCount: 2,
    isFromFork: false,
  };

  files: PullRequestFile[] = [
    { path: "src/feature.ts", status: "added", additions: 10, deletions: 0 },
    { path: "src/feature.test.ts", status: "added", additions: 12, deletions: 0 },
  ];

  /** The configuration file at the base commit. */
  configuration: FileLookup = {
    status: "found",
    text: JSON.stringify({ review: { mode: "runner" } }),
  };

  comments: StoredComment[] = [];
  lineComments: StoredLineComment[] = [];
  /** Replies to line comments, the oldest first. */
  replies: LineCommentReply[] = [];
  /** Set to false for a pull request with more line comments than are read. */
  isLineCommentListComplete = true;
  readonly comparisons = new Map<string, readonly FileChange[]>();
  /** What GitHub says about the pull request's dependencies. */
  dependencies: DependencyComparison = { advisories: [], isIncomplete: false };
  /** What GitHub code scanning has for the pull request. */
  codeScanning: CodeScanningReport = { tools: [], alerts: [], isIncomplete: false };
  /** Every call, in order, as "method" or "method argument". */
  readonly calls: string[] = [];
  /** Makes a method fail: the error is thrown each time it is called. */
  readonly failures = new Map<keyof WorkflowRepositoryClient, Error>();
  /** Runs before a call returns, to change the scenario mid-run. */
  beforeCall: (method: keyof WorkflowRepositoryClient, callNumber: number) => void = () =>
    undefined;

  #counts = new Map<string, number>();
  #lastLineCommentId = 100;

  #enter(method: keyof WorkflowRepositoryClient, detail?: string): void {
    this.calls.push(detail === undefined ? method : `${method} ${detail}`);
    const count = (this.#counts.get(method) ?? 0) + 1;
    this.#counts.set(method, count);
    this.beforeCall(method, count);
    const failure = this.failures.get(method);
    if (failure !== undefined) {
      throw failure;
    }
  }

  setConfiguration(config: unknown): void {
    this.configuration = { status: "found", text: JSON.stringify(config) };
  }

  /** A pull request with nothing for the rules to report. */
  makeClean(): void {
    this.files = [
      { path: "src/feature.ts", status: "added", additions: 10, deletions: 0 },
      { path: "src/feature.test.ts", status: "added", additions: 12, deletions: 0 },
    ];
  }

  /** A pull request without a description: one finding. */
  makeFinding(): void {
    this.pullRequest = { ...this.pullRequest, body: null };
  }

  addLineComment(comment: Partial<StoredLineComment>): number {
    this.#lastLineCommentId += 1;
    const id = this.#lastLineCommentId;
    this.lineComments.push({
      path: "src/feature.ts",
      body: "",
      hasReplies: false,
      isOwn: true,
      ...comment,
      id,
    });
    return id;
  }

  /** A reply by someone with a role in the repository, unless told otherwise. */
  reply(inReplyTo: number, body: string, author: Partial<LineCommentReply> = {}): void {
    this.replies.push({
      inReplyTo,
      body,
      authorId: 501,
      authorType: "User",
      authorAssociation: "MEMBER",
      ...author,
    });
  }

  changeLineComment(id: number, change: Partial<StoredLineComment>): void {
    this.lineComments = this.lineComments.map((comment) =>
      comment.id === id ? { ...comment, ...change } : comment,
    );
  }

  get ownComments(): StoredComment[] {
    return this.comments.filter((comment) => comment.isOwn);
  }

  readonly client: WorkflowRepositoryClient = {
    getPullRequest: () => {
      this.#enter("getPullRequest");
      return Promise.resolve(this.pullRequest);
    },
    listPullRequestFiles: (_number, limits) => {
      this.#enter("listPullRequestFiles");
      return Promise.resolve(this.files.slice(0, limits.maxFiles));
    },
    getFileText: (path, ref) => {
      this.#enter("getFileText", `${path}@${ref}`);
      return Promise.resolve(this.configuration);
    },
    findOwnComment: (_number, marker) => {
      this.#enter("findOwnComment");
      return Promise.resolve(
        this.comments.find((comment) => comment.isOwn && comment.body.includes(marker))?.id,
      );
    },
    getOwnComment: (_number, marker) => {
      this.#enter("getOwnComment");
      const own = this.comments.find((comment) => comment.isOwn && comment.body.includes(marker));
      return Promise.resolve(own === undefined ? undefined : { id: own.id, body: own.body });
    },
    compareCommits: (baseSha, headSha) => {
      this.#enter("compareCommits", `${baseSha}...${headSha}`);
      return Promise.resolve(this.comparisons.get(`${baseSha}...${headSha}`));
    },
    compareDependencies: (baseSha, headSha) => {
      this.#enter("compareDependencies", `${baseSha}...${headSha}`);
      return Promise.resolve(this.dependencies);
    },
    listCodeScanningAlerts: (number, headSha) => {
      this.#enter("listCodeScanningAlerts", `${String(number)} ${headSha}`);
      return Promise.resolve(this.codeScanning);
    },
    createComment: (_number, body) => {
      this.#enter("createComment");
      this.comments.push({ id: this.comments.length + 1, body, isOwn: true });
      return Promise.resolve();
    },
    updateComment: (commentId, body) => {
      this.#enter("updateComment");
      const comment = this.comments.find((candidate) => candidate.id === commentId);
      if (!comment?.isOwn) {
        return Promise.reject(httpError(404));
      }
      comment.body = body;
      return Promise.resolve();
    },
    listOwnReviewComments: () => {
      this.#enter("listOwnReviewComments");
      return Promise.resolve([]);
    },
    createReviewWithComments: () => {
      this.#enter("createReviewWithComments");
      return Promise.resolve();
    },
    deleteReviewComment: () => {
      this.#enter("deleteReviewComment");
      return Promise.resolve();
    },
    listOwnLineComments: () => {
      this.#enter("listOwnLineComments");
      const own = this.lineComments.filter(({ isOwn }) => isOwn);
      return Promise.resolve({
        comments: own.map((comment) => ({
          ...comment,
          hasReplies:
            comment.hasReplies || this.replies.some(({ inReplyTo }) => inReplyTo === comment.id),
        })),
        replies: this.replies.filter(({ inReplyTo }) => own.some(({ id }) => id === inReplyTo)),
        isComplete: this.isLineCommentListComplete,
      });
    },
    postLineComments: (_number, commitId, comments) => {
      this.#enter("postLineComments", commitId);
      for (const comment of comments) {
        this.addLineComment(comment);
      }
      return Promise.resolve();
    },
    editLineComment: (commentId, body) => {
      this.#enter("editLineComment", String(commentId));
      this.changeLineComment(commentId, { body });
      return Promise.resolve();
    },
    removeLineComment: (commentId) => {
      this.#enter("removeLineComment", String(commentId));
      this.lineComments = this.lineComments.filter(({ id }) => id !== commentId);
      return Promise.resolve();
    },
  };
}
