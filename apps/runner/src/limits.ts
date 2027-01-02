/**
 * Fewer changed code lines than this, since the commit PR Buddy last reviewed, is a small
 * re-push. The rules still run on it, because they cost nothing; an AI review would not.
 */
export const MIN_REPUSH_CODE_LINES = 50;

/**
 * Files that are not code, for counting how much code a push changed. Matched with PR Buddy's
 * own glob matcher.
 */
export const DOCUMENTATION_PATTERNS = [
  "**/*.md",
  "**/*.mdx",
  "**/*.txt",
  "**/*.rst",
  "**/*.adoc",
  "docs/**",
  "LICENSE",
  "LICENSE.*",
] as const;

/** A longer event file is not read: the runner takes one number from it. */
export const MAX_EVENT_BYTES = 5 * 1_024 * 1_024;

/** Findings listed in the job summary. The comment on the pull request has its own limit. */
export const MAX_JOB_SUMMARY_FINDINGS = 50;

/*
 * The tools a model may use to read the checkout (docs/DESIGN-RUNNER.md, sections 8 and 13).
 * Lengths are in characters unless they say bytes.
 */

/** A longer path is not looked at. */
export const MAX_TOOL_PATH_LENGTH = 1_000;
/** A larger file is not read or searched: it is generated, a bundle or data. */
export const MAX_TOOL_FILE_BYTES = 1_024 * 1_024;
/** Lines one `read_file` call returns. */
export const MAX_READ_LINES = 400;
/** Characters kept from one line; a longer line, usually minified code, is cut. */
export const MAX_TOOL_LINE_LENGTH = 500;
/** What one tool call may return. */
export const MAX_TOOL_RESPONSE_LENGTH = 40_000;
/** What all tool calls of one review may return together. Reaching it stops the review. */
export const MAX_TOTAL_TOOL_OUTPUT_LENGTH = 400_000;

/** A shorter text matches too much to be useful. */
export const MIN_SEARCH_QUERY_LENGTH = 3;
export const MAX_SEARCH_QUERY_LENGTH = 200;
/** Matching lines one `search` call returns. */
export const MAX_SEARCH_MATCHES = 50;
/** Files one `search` call reads. */
export const MAX_SEARCH_FILES = 5_000;
/** Bytes one `search` call reads, over all files. */
export const MAX_SEARCH_BYTES = 64 * 1_024 * 1_024;
/** Folder entries one `search` call looks at, read or not. */
export const MAX_SEARCH_ENTRIES = 50_000;

/** Entries one `list_files` call returns. */
export const MAX_LIST_ENTRIES = 200;

/** `.git/HEAD` holds one commit ID or one reference; anything longer is not that file. */
export const MAX_HEAD_FILE_BYTES = 200;

/*
 * Which shape the AI review takes (docs/DESIGN-RUNNER.md, section 9). A change that reaches
 * either number gets specialists and a lead; a smaller one gets the single reviewer.
 */

/** Changed lines of code a model can be shown, added and removed. */
export const MIN_SPECIALIST_CODE_LINES = 200;
/** Changed files that hold such lines. */
export const MIN_SPECIALIST_CODE_FILES = 10;

/*
 * What an earlier review reported (docs/DESIGN-RUNNER.md, section 11). It is kept in PR Buddy's
 * own comment, so it is bounded both when it is written and when it is read back.
 */

/** Suggestions remembered for the next run, the most severe first. */
export const MAX_EARLIER_FINDINGS = 20;
/**
 * Pushes a suggestion may be shown for without a model having looked at it again. After that a
 * review that asks a model looks at it, and one that does not stops showing it.
 */
export const MAX_CARRIED_PUSHES = 10;
/** Characters of the hidden line that remembers them. A longer one is not written or read. */
export const MAX_EARLIER_STATE_LENGTH = 16_000;
/** The most that the count of suggestions that could not be remembered may say. */
export const MAX_UNKEPT_COUNT = 1_000;

/*
 * Comments on lines for AI suggestions (docs/DESIGN-RUNNER.md, section 11.2). What GitHub is
 * asked in one run is bounded by these and by the pages read in `github-client`.
 */

/** Line comments one run posts, the most severe first. They go out as one review. */
export const MAX_AI_LINE_COMMENTS = 10;
/** Of those, on one file. */
export const MAX_AI_LINE_COMMENTS_PER_FILE = 3;
/** Earlier line comments one run removes or edits, a request each. The rest wait for the next. */
export const MAX_LINE_COMMENT_CHANGES = 30;
/** After this many refused changes, a run tries no further ones. */
export const MAX_LINE_COMMENT_FAILURES = 3;

/*
 * What people say about AI suggestions (docs/DESIGN-RUNNER.md, section 11.3). The replies come
 * from the list of line comments, whose pages are bounded in `github-client`.
 */

/** Characters of a reply that can be the fixed phrase, white space around it included. */
export const MAX_DISMISSAL_REPLY_LENGTH = 100;
/** Replies judged on one pull request, the oldest first, of those whose author has a say. */
export const MAX_JUDGED_REPLIES = 200;
/** Suggestions that can be marked as not a problem on one pull request. */
export const MAX_DISMISSED_FINDINGS = 20;

/*
 * Reporting to a PR Buddy service (docs/DESIGN-RUNNER.md, section 16). The size of a report is
 * limited in `github-client`, beside its schema.
 */

/** A longer `report-url` is not an address of a service. */
export const MAX_REPORT_URL_LENGTH = 300;
/** How long GitHub has to give an identity token. */
export const IDENTITY_TOKEN_TIMEOUT_MS = 10_000;
/** A longer identity token is not used: the service would not read it. */
export const MAX_IDENTITY_TOKEN_LENGTH = 8 * 1_024;
/** How long a service has to answer a report. */
export const REPORT_TIMEOUT_MS = 10_000;
