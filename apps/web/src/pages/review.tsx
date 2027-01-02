import { useEffect, useId, useState, type MouseEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { api } from "../api/client.js";
import type {
  AiReview,
  Finding,
  ReviewDetails,
  ReviewSource,
  RuleExecution,
} from "../api/schemas.js";
import { Button, ButtonLink } from "../components/button.js";
import {
  Breadcrumb,
  Disclosure,
  EmptyState,
  ExternalLink,
  isKnownSeverity,
  Loaded,
  Notice,
  PageHeader,
  SEVERITIES,
  SeverityBadge,
  SourceLabel,
  StatusBadge,
  Timestamp,
} from "../components/common.js";
import { DataTable, type Column } from "../components/data-table.js";
import { Icon } from "../components/icon.js";
import { formatCount, formatDuration, formatPercent, plural, shortCommit } from "../format.js";
import { commitUrl, pullRequestUrl } from "../github-links.js";
import { usePresence } from "../use-presence.js";
import { useResource } from "../use-resource.js";

const SKIP_EXPLANATIONS: Readonly<Record<string, string>> = {
  draft: "The pull request was a draft. It is reviewed when it is marked ready for review.",
  closed: "The pull request was closed or merged before it could be reviewed.",
  stale:
    "A newer commit arrived while this review ran, so its result was not published. That commit has its own review.",
  runner:
    "This repository selects runner mode: a GitHub Action reviews its pull requests in its own CI, so the service did not. The result is on the pull request. If its workflow reports to this service, it is also here, as a review of its own marked as reported by a runner.",
};

const COMMENT_ACTIONS: Readonly<Record<string, string>> = {
  created: "A summary comment was posted on the pull request.",
  updated: "The summary comment on the pull request was updated.",
  none: "There was nothing to report, so no comment was posted.",
};

/** Says who made a review that this service did not make, and what that means for the rest. */
function RunnerNotice(): ReactNode {
  return (
    <Notice tone="info" title="Reported by a runner">
      <p>
        A run in this repository&apos;s own CI made this review and reported it. This service did
        not make it and has not checked it: the findings, counts and times are as the run reported
        them. AI suggestions are counted and never stored, so none can be listed here.
      </p>
    </Notice>
  );
}

/** What happened, in a sentence, with what to do about it where something can be done. */
function OutcomeNotice(props: { readonly review: ReviewDetails }): ReactNode {
  const { review } = props;
  if (review.status === "failed") {
    const status = review.errorStatus === null ? "" : `, HTTP ${review.errorStatus}`;
    return (
      <Notice tone="danger" title="This review did not finish">
        <p>
          Reason recorded: <code>{review.errorName ?? "unknown error"}</code>
          {status}.
        </p>
        <p>
          Running it again is safe: PR Buddy keeps one comment per pull request and updates it. A
          new push starts a review, and the failed webhook delivery can be redelivered from the
          app&apos;s settings on GitHub.
        </p>
      </Notice>
    );
  }
  if (review.status === "skipped") {
    return (
      <Notice tone="info" title="This review was skipped">
        <p>
          {SKIP_EXPLANATIONS[review.skipReason ?? ""] ??
            `Reason recorded: ${review.skipReason ?? "none"}.`}
        </p>
      </Notice>
    );
  }
  return null;
}

function countBySeverity(findings: readonly Finding[], severity: string): number {
  return findings.filter((finding) => finding.severity === severity).length;
}

/** How many of one kind were found. A count of none is quieter than a count of some. */
function FactCount(props: { readonly label: ReactNode; readonly count: number }): ReactNode {
  return (
    <div>
      <dt>{props.label}</dt>
      <dd className={props.count === 0 ? "fact-count is-none" : "fact-count"}>{props.count}</dd>
    </div>
  );
}

/**
 * The facts of the review: what was reviewed, how it went, and how much was found. Counts come
 * from the stored findings; nothing here is estimated.
 */
function ReviewFacts(props: { readonly review: ReviewDetails }): ReactNode {
  const { review } = props;
  const { repository } = review;
  return (
    <section aria-label="Summary" className="review-facts">
      <dl className="fact-grid">
        <div className="fact-wide">
          <dt>Repository</dt>
          <dd className="mono">
            <Link to={`/repositories/${repository.id}`}>
              {repository.owner}/{repository.name}
            </Link>
          </dd>
        </div>
        <div>
          <dt>Pull request</dt>
          <dd className="mono">
            <ExternalLink href={pullRequestUrl(repository, review.pullRequestNumber)}>
              #{review.pullRequestNumber}
            </ExternalLink>
          </dd>
        </div>
        <div>
          <dt>Commit</dt>
          <dd>
            {review.headSha === null ? (
              "Not known: the review failed before the pull request was read."
            ) : (
              <ExternalLink href={commitUrl(repository, review.headSha)}>
                <code>{shortCommit(review.headSha)}</code>
              </ExternalLink>
            )}
          </dd>
        </div>
        <div>
          <dt>Outcome</dt>
          <dd>
            <StatusBadge status={review.status} />
          </dd>
        </div>
        <div>
          <dt>Time taken</dt>
          <dd>{formatDuration(review.durationMs)}</dd>
        </div>
      </dl>
      {review.status === "completed" || review.aiReview !== null ? (
        <dl className="count-list">
          {review.status === "completed"
            ? SEVERITIES.map((severity) => (
                <FactCount
                  key={severity}
                  label={<SeverityBadge severity={severity} />}
                  count={countBySeverity(review.findings, severity)}
                />
              ))
            : null}
          {review.aiReview === null ? null : (
            <FactCount label="AI suggestions" count={review.aiReview.findingCount} />
          )}
        </dl>
      ) : null}
      {review.status === "completed" ? (
        <ul className="summary-notes">
          <li>{COMMENT_ACTIONS[review.commentAction ?? ""] ?? "The review completed."}</li>
          {review.suppressedFindingCount > 0 ? (
            <li>
              {plural(review.suppressedFindingCount, "finding")} below this repository&apos;s
              reporting thresholds {review.suppressedFindingCount === 1 ? "is" : "are"} not shown.
            </li>
          ) : null}
          {review.skippedFileCount > 0 ? (
            <li>
              {plural(review.skippedFileCount, "file")} could not be reviewed because of an unusual
              path or format.
            </li>
          ) : null}
          {review.omittedPatchCount > 0 ? (
            <li>
              {plural(review.omittedPatchCount, "diff")}{" "}
              {review.omittedPatchCount === 1 ? "was" : "were"} too large to load; those files were
              checked by name only.
            </li>
          ) : null}
        </ul>
      ) : null}
    </section>
  );
}

function describeLocation(finding: Finding): string | undefined {
  if (finding.filePath === null) {
    return undefined;
  }
  return finding.line === null ? finding.filePath : `${finding.filePath}:${finding.line}`;
}

/** The value of `?finding=` that means that no finding is open. */
const NONE_OPEN = "none";

/** One finding: a row that opens to its explanation. The address keeps which one is open. */
function FindingRow(props: {
  readonly finding: Finding;
  readonly number: number;
  readonly isOpen: boolean;
}): ReactNode {
  const { finding, number, isOpen } = props;
  const navigate = useNavigate();
  const isDrawn = usePresence(isOpen);
  const panelId = useId();

  const closeInstead = (event: MouseEvent): void => {
    // The link leads to this finding, so that it can be copied; once open, pressing it closes.
    if (isOpen && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      void navigate(`?finding=${NONE_OPEN}`, { replace: true, preventScrollReset: true });
    }
  };

  return (
    <li>
      <Link
        className="finding-row"
        to={`?finding=${number}`}
        replace
        preventScrollReset
        aria-expanded={isOpen}
        aria-controls={panelId}
        aria-current={isOpen ? "true" : undefined}
        onClick={closeInstead}
      >
        <Icon name="chevron" />
        <code>{finding.ruleId}</code>
        <span className="finding-message">{finding.message}</span>
        {finding.filePath === null ? null : (
          <span className="finding-path">{describeLocation(finding)}</span>
        )}
      </Link>
      <div id={panelId} className="finding-panel" aria-hidden={!isOpen} inert={!isOpen}>
        <div className="finding-clip">{isDrawn ? <FindingDetail finding={finding} /> : null}</div>
      </div>
    </li>
  );
}

/** The findings, most severe first, grouped by severity. */
function FindingList(props: {
  readonly findings: readonly Finding[];
  readonly open: number | undefined;
}): ReactNode {
  const groups = [...SEVERITIES, "other"] as const;
  return (
    <div className="finding-list">
      {groups.map((group) => {
        const entries = props.findings
          .map((finding, index) => ({ finding, index }))
          .filter(({ finding }) =>
            group === "other" ? !isKnownSeverity(finding.severity) : finding.severity === group,
          );
        if (entries.length === 0) {
          return null;
        }
        return (
          <div key={group} className="finding-group">
            <h3>
              {group === "other" ? "Other" : <SeverityBadge severity={group} />}
              <span className="count">{entries.length}</span>
            </h3>
            <ul>
              {entries.map(({ finding, index }) => (
                <FindingRow
                  key={index}
                  finding={finding}
                  number={index + 1}
                  isOpen={index === props.open}
                />
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

type CopyState = "idle" | "copied" | "failed";

const COPY_LABELS: Readonly<Record<CopyState, string>> = {
  idle: "Copy path",
  copied: "Path copied",
  failed: "Could not copy",
};

/** How long the button says what happened before it offers to copy again. */
const COPY_STATUS_MS = 1_500;

function CopyPathButton(props: { readonly path: string }): ReactNode {
  const [state, setState] = useState<CopyState>("idle");
  useEffect(() => {
    if (state === "idle") {
      return undefined;
    }
    const timer = setTimeout(() => {
      setState("idle");
    }, COPY_STATUS_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [state]);

  const copy = (): void => {
    navigator.clipboard.writeText(props.path).then(
      () => {
        setState("copied");
      },
      () => {
        setState("failed");
      },
    );
  };
  return (
    <Button variant="quiet" onClick={copy}>
      <Icon name={state === "copied" ? "check" : "copy"} />
      <span aria-live="polite">{COPY_LABELS[state]}</span>
    </Button>
  );
}

function FindingDetail(props: { readonly finding: Finding }): ReactNode {
  const { finding } = props;
  return (
    <article className="finding-detail" aria-label="Selected finding">
      {/* The open row shows the rule and the message, so here they are for screen readers. */}
      <p className="finding-meta">
        <SeverityBadge severity={finding.severity} />
        <code className="visually-hidden">{finding.ruleId}</code>
        <SourceLabel source="rule" />
      </p>
      <h4 className="visually-hidden">{finding.message}</h4>

      <dl className="facts">
        <div>
          <dt>Location</dt>
          <dd className="finding-place">
            {finding.filePath === null ? (
              "The pull request as a whole"
            ) : (
              <>
                <span>
                  <code>{finding.filePath}</code>
                  {finding.line === null ? "" : `, line ${finding.line}`}
                </span>
                <CopyPathButton path={finding.filePath} />
              </>
            )}
          </dd>
        </div>
        {finding.evidence.map((evidence, index) => (
          <div key={index}>
            <dt>{evidence.label}</dt>
            <dd>
              <code>{evidence.value}</code>
            </dd>
          </div>
        ))}
        {finding.suggestion === null ? null : (
          <div>
            <dt>Suggested action</dt>
            <dd>{finding.suggestion}</dd>
          </div>
        )}
        {finding.confidence < 1 ? (
          <div>
            <dt>Confidence</dt>
            <dd>{formatPercent(finding.confidence)}: a signal to check, not a certainty.</dd>
          </div>
        ) : null}
      </dl>
      <p className="hint">
        PR Buddy stores no source code, so the line itself is not shown here. Open the pull request
        on GitHub to see it.
      </p>
    </article>
  );
}

function Findings(props: { readonly findings: readonly Finding[] }): ReactNode {
  const { findings } = props;
  const [search] = useSearchParams();
  // The address counts from 1; anything that is not a finding of this review opens the first.
  const asked = search.get("finding");
  const requested = Number(asked) - 1;
  const first = findings[requested] === undefined ? 0 : requested;

  return (
    <section aria-labelledby="findings-heading" className="stack">
      <h2 id="findings-heading">
        Findings from deterministic rules <span className="count">{findings.length}</span>
      </h2>
      {findings.length === 0 ? (
        <EmptyState title="No findings from the enabled checks." />
      ) : (
        <FindingList findings={findings} open={asked === NONE_OPEN ? undefined : first} />
      )}
    </section>
  );
}

function AiSection(props: {
  readonly aiReview: AiReview;
  readonly source: ReviewSource;
}): ReactNode {
  const { aiReview } = props;
  const isReported = props.source === "runner";
  return (
    <section aria-labelledby="ai-heading" className="ai-section">
      <h2 id="ai-heading">
        AI suggestions <SourceLabel source="ai" />
      </h2>
      {aiReview.status === "failed" ? (
        <p>
          The AI review could not be completed ({aiReview.failureReason ?? "no reason recorded"}).
          The deterministic checks above were not affected.
        </p>
      ) : isReported ? (
        <p>
          The run reported {plural(aiReview.findingCount, "suggestion")} from a language model. A
          report holds their number and not their text. Read them in PR Buddy&apos;s comment on
          GitHub, and check each one before acting on it.
        </p>
      ) : (
        <p>
          {plural(aiReview.findingCount, "suggestion")} from a language model{" "}
          {aiReview.findingCount === 1 ? "was" : "were"} published on the pull request. Their text
          is not stored here, because a model that has read the code may quote it. Read them in PR
          Buddy&apos;s comment on GitHub, and check each one before acting on it.
        </p>
      )}
      <dl className="facts">
        <div>
          <dt>Model</dt>
          <dd>
            <code>
              {aiReview.provider}/{aiReview.model}
            </code>
          </dd>
        </div>
        <div>
          <dt>Suggestions rejected</dt>
          <dd>
            {aiReview.rejectedFindingCount} (
            {isReported
              ? "dropped by the run's own checks"
              : "malformed, or pointing outside the diff"}
            )
          </dd>
        </div>
        <div>
          <dt>Files sent</dt>
          <dd>
            {aiReview.sentFileCount}, {aiReview.omittedFileCount} left out
          </dd>
        </div>
        {aiReview.inputTokens === null || aiReview.outputTokens === null ? null : (
          <div>
            <dt>Tokens</dt>
            <dd>
              {formatCount(aiReview.inputTokens)} in, {formatCount(aiReview.outputTokens)} out
            </dd>
          </div>
        )}
        <div>
          <dt>Time</dt>
          <dd>{formatDuration(aiReview.durationMs)}</dd>
        </div>
      </dl>
    </section>
  );
}

const RULE_COLUMNS: readonly Column<RuleExecution>[] = [
  { header: "Rule", stacked: "lead", cell: (rule) => <code>{rule.ruleId}</code> },
  { header: "Version", cell: (rule) => rule.ruleVersion },
  { header: "Result", stacked: "aside", cell: (rule) => rule.status },
  { header: "Findings", isNumber: true, cell: (rule) => rule.findingCount },
  { header: "Time", isNumber: true, cell: (rule) => formatDuration(rule.durationMs) },
];

function RuleTable(props: { readonly rules: readonly RuleExecution[] }): ReactNode {
  return (
    <Disclosure title={`Rules that ran (${props.rules.length})`}>
      <DataTable
        caption="Rules that ran in this review"
        columns={RULE_COLUMNS}
        rows={props.rules}
        rowKey={(rule) => rule.ruleId}
      />
    </Disclosure>
  );
}

function ReviewContent(props: { readonly review: ReviewDetails }): ReactNode {
  const { review } = props;
  const { repository } = review;
  const pullRequest = pullRequestUrl(repository, review.pullRequestNumber);
  return (
    <>
      <Breadcrumb
        items={[
          { to: "/repositories", label: "Repositories" },
          {
            to: `/repositories/${repository.id}`,
            label: `${repository.owner}/${repository.name}`,
          },
        ]}
      />
      <PageHeader
        title={`Pull request #${review.pullRequestNumber}`}
        description={
          <>
            Reviewed <Timestamp iso={review.startedAt} />.
          </>
        }
        {...(pullRequest === undefined
          ? {}
          : {
              action: (
                <ButtonLink variant="primary" href={pullRequest} isExternal>
                  Open on GitHub <Icon name="external" />
                </ButtonLink>
              ),
            })}
      />

      {review.newerReviewId === null ? null : (
        <Notice tone="warning" title="This review is out of date">
          <p>
            A newer commit of this pull request has been reviewed since.{" "}
            <Link to={`/reviews/${review.newerReviewId}`}>View the latest review</Link>
          </p>
        </Notice>
      )}
      {review.source === "runner" ? <RunnerNotice /> : null}
      <OutcomeNotice review={review} />

      <div className="review-layout">
        <ReviewFacts review={review} />
        {review.status === "completed" || review.aiReview !== null || review.rules.length > 0 ? (
          <div className="review-main">
            {review.status === "completed" ? <Findings findings={review.findings} /> : null}
            {review.aiReview === null ? null : (
              <AiSection aiReview={review.aiReview} source={review.source} />
            )}
            {review.rules.length === 0 ? null : <RuleTable rules={review.rules} />}
          </div>
        ) : null}
      </div>
    </>
  );
}

export function ReviewPage(): ReactNode {
  const reviewId = useParams()["reviewId"] ?? "";
  const { resource, reload } = useResource(
    (signal) => api.review(reviewId, signal),
    `review:${reviewId}`,
  );
  return (
    <Loaded resource={resource} loadingLabel="Loading the review…" shape="review" onRetry={reload}>
      {(review) => <ReviewContent review={review} />}
    </Loaded>
  );
}
