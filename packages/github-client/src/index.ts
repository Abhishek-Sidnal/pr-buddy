export { signWebhookBody, verifyWebhookSignature } from "./webhook/verify-signature.js";
export {
  parsePullRequestEvent,
  REVIEWABLE_ACTIONS,
  type ParsedPullRequestEvent,
  type ReviewableAction,
  type ReviewTrigger,
} from "./webhook/pull-request-event.js";
export { parseInstallationEvent, type InstallationChange } from "./webhook/installation-event.js";

export type {
  FileChange,
  FileListLimits,
  FileLookup,
  NewLineComment,
  OwnComment,
  PullRequestFile,
  PullRequestSnapshot,
  RepositoryClient,
  RepositoryClientFactory,
  RepositoryTarget,
  ReviewComment,
} from "./api/repository-client.js";
export {
  createRepositoryClientFactory,
  createWorkflowRepositoryClient,
  type GitHubAppCredentials,
  type OctokitClientOptions,
  type WorkflowClientOptions,
  type WorkflowRepositoryClient,
} from "./api/octokit-client.js";
export type {
  CodeScanningAlert,
  CodeScanningReport,
  CodeScanningTool,
} from "./api/code-scanning.js";
export type {
  LineCommentClient,
  LineCommentReply,
  OwnLineComment,
  OwnLineCommentList,
} from "./api/line-comments.js";
export type { DependencyAdvisory, DependencyComparison } from "./api/dependency-review.js";
export {
  DEFAULT_RETRY,
  isRateLimitError,
  isTransientHttpError,
  withRetry,
  type RetryOptions,
} from "./api/retry.js";

export {
  REVIEW_FILE_LIMITS,
  toReviewContext,
  type MappedPullRequest,
  type ReviewContextInput,
} from "./mapping/to-review-context.js";

export {
  renderReviewSummary,
  SUMMARY_MARKER,
  type AiSummary,
  type DependencySummary,
  type EarlierAiSummary,
  type SummaryNotes,
} from "./output/render-summary.js";
export {
  publishReviewSummary,
  type PublishAction,
  type PublishOptions,
} from "./output/publish-summary.js";
export { renderAdvisorySection } from "./output/render-advisories.js";
export {
  describeCodeScanning,
  renderCodeScanningSection,
  type CodeScanningSummary,
} from "./output/render-code-scanning.js";
export { escapeMarkdown, inlineCode } from "./output/markdown.js";
export {
  fingerprintOf,
  MAX_INLINE_COMMENTS,
  planInlineComments,
  publishInlineComments,
  renderInlineComment,
  type InlineCommentPlan,
  type InlinePublishResult,
} from "./output/inline-comments.js";

export {
  createUserAuthClient,
  SignInError,
  type AccessibleInstallation,
  type GitHubUser,
  type OwnerCheckOutcome,
  type SignInFailure,
  type UserAccess,
  type UserAuthClient,
  type UserAuthClientOptions,
} from "./oauth/user-auth-client.js";

export {
  MAX_RUNNER_REPORT_BYTES,
  MAX_RUNNER_REPORT_FINDINGS,
  MAX_RUNNER_REPORT_RULES,
  RUNNER_REPORT_PATH,
  RUNNER_REPORT_VERSION,
  runnerReportAiSchema,
  runnerReportSchema,
  type RunnerReport,
  type RunnerReportAi,
} from "./report/runner-report.schema.js";
