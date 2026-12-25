import type { CodeScanningReport } from "./code-scanning.js";
import type { DependencyComparison } from "./dependency-review.js";

/** Identifies one repository as seen by one installation of the app. */
export interface RepositoryTarget {
  readonly installationId: number;
  readonly owner: string;
  readonly repo: string;
}

/** The state of a pull request at the moment it was fetched. */
export interface PullRequestSnapshot {
  readonly number: number;
  readonly title: string;
  readonly body: string | null;
  readonly baseSha: string;
  readonly headSha: string;
  readonly state: "open" | "closed";
  readonly isDraft: boolean;
  /** Total files changed, which can exceed the number the API will list. */
  readonly changedFileCount: number;
  /** GitHub's number for who opened it. Absent when that account no longer exists. */
  readonly authorId?: number;
  /** True when the head branch is in another repository. GitHub gives such a run no secrets. */
  readonly isFromFork: boolean;
}

/** One changed file as GitHub reports it, before it is checked for the review engine. */
export interface PullRequestFile {
  readonly path: string;
  readonly previousPath?: string;
  /** GitHub's status string, for example "added", "renamed" or "changed". */
  readonly status: string;
  readonly additions: number;
  readonly deletions: number;
  readonly patch?: string;
  /** True when GitHub sent a patch that was not kept because of a size limit. */
  readonly patchOmitted?: boolean;
}

/** Bounds on what one listing of changed files may hold in memory. */
export interface FileListLimits {
  readonly maxFiles: number;
  /** A longer patch is not kept. */
  readonly maxPatchLength: number;
  /** Once kept patches reach this total, no further patch is kept. */
  readonly maxTotalPatchLength: number;
}

/** A comment on a line of a pull request. */
export interface ReviewComment {
  readonly id: number;
  readonly body: string;
}

/** A comment to place on a line of the file as it is after the change. */
export interface NewLineComment {
  readonly path: string;
  readonly line: number;
  readonly body: string;
}

/** One of PR Buddy's own comments on a pull request. */
export interface OwnComment {
  readonly id: number;
  readonly body: string;
}

/** How one file differs between two commits, the newer built on the older. */
export interface FileChange {
  /** Its path in the newer commit, or in the older one when it was removed. */
  readonly path: string;
  /** Its path in the older commit, when the file was renamed. */
  readonly previousPath?: string;
  /** True when the newer commit no longer has the file. */
  readonly isRemoved?: boolean;
  readonly additions: number;
  readonly deletions: number;
  /** Absent when GitHub sent none, as for a very large or binary file, or when it is too long. */
  readonly patch?: string;
}

export type FileLookup =
  | { readonly status: "found"; readonly text: string }
  | { readonly status: "missing" }
  | { readonly status: "too-large" };

/**
 * The GitHub operations PR Buddy needs for one repository. Application code depends on this
 * interface only, so every flow can be tested against an in-memory implementation.
 */
export interface RepositoryClient {
  getPullRequest(pullRequestNumber: number): Promise<PullRequestSnapshot>;
  /**
   * Lists changed files within `limits`. A file whose patch does not fit is still listed, with
   * `patchOmitted` set instead of the patch.
   */
  listPullRequestFiles(
    pullRequestNumber: number,
    limits: FileListLimits,
  ): Promise<PullRequestFile[]>;
  /** Reads a text file at a commit. Files larger than `maxBytes` are not downloaded. */
  getFileText(path: string, ref: string, maxBytes: number): Promise<FileLookup>;
  /** Finds the ID of a comment written by this identity whose body contains `marker`. */
  findOwnComment(pullRequestNumber: number, marker: string): Promise<number | undefined>;
  /** Finds a comment written by this identity whose body contains `marker`, with its text. */
  getOwnComment(pullRequestNumber: number, marker: string): Promise<OwnComment | undefined>;
  /**
   * Lists the files that differ between a commit and a later one built on it.
   * Resolves to `undefined` when that cannot be told: the older commit is gone, or the newer one
   * is not its descendant, as after a force-push, or the list may be incomplete.
   */
  compareCommits(baseSha: string, headSha: string): Promise<readonly FileChange[] | undefined>;
  /**
   * Asks GitHub which dependency versions that are new at `headSha` have a published advisory.
   * Needs read access to the repository's contents, which the GitHub App does not have: only
   * runner mode calls it (D-132). Rejects when GitHub gives no usable answer.
   */
  compareDependencies(baseSha: string, headSha: string): Promise<DependencyComparison>;
  /**
   * Asks GitHub which code scanning alerts are open on a pull request now, and which commit was
   * analysed. Needs read access to code scanning alerts, which the GitHub App does not have:
   * only runner mode calls it (D-139). Rejects when GitHub gives no usable answer.
   */
  listCodeScanningAlerts(pullRequestNumber: number, headSha: string): Promise<CodeScanningReport>;
  createComment(pullRequestNumber: number, body: string): Promise<void>;
  updateComment(commentId: number, body: string): Promise<void>;
  /** Lists the comments this app has placed on lines of the pull request. */
  listOwnReviewComments(pullRequestNumber: number): Promise<ReviewComment[]>;
  /** Posts line comments as one review, so that they send one notification. */
  createReviewWithComments(
    pullRequestNumber: number,
    commitId: string,
    comments: readonly NewLineComment[],
  ): Promise<void>;
  deleteReviewComment(commentId: number): Promise<void>;
}

export type RepositoryClientFactory = (target: RepositoryTarget) => RepositoryClient;
