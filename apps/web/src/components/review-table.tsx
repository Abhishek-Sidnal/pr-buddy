import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { ApiError } from "../api/client.js";
import type { ReviewListing, ReviewSummary } from "../api/schemas.js";
import { shortCommit } from "../format.js";
import { commitUrl, pullRequestUrl } from "../github-links.js";
import { Button } from "./button.js";
import { ErrorState, ExternalLink, RunnerLabel, StatusBadge, Timestamp } from "./common.js";
import { DataTable, type Column } from "./data-table.js";

const SKIP_REASONS: Readonly<Record<string, string>> = {
  draft: "Draft",
  closed: "Closed",
  stale: "Superseded by a newer commit",
  runner: "Reviewed in the repository's own CI",
};

function describeFindings(review: ReviewSummary): string {
  if (review.status === "skipped") {
    return SKIP_REASONS[review.skipReason ?? ""] ?? review.skipReason ?? "—";
  }
  if (review.status === "failed") {
    return "—";
  }
  const ai = review.aiFindingCount === null ? "" : ` + ${review.aiFindingCount} AI`;
  return `${review.findingCount}${ai}`;
}

const REPOSITORY_COLUMN: Column<ReviewSummary> = {
  header: "Repository",
  cell: ({ repository }) => (
    <Link className="mono" to={`/repositories/${repository.id}`}>
      {repository.owner}/{repository.name}
    </Link>
  ),
};

function reviewColumns(showRepository: boolean): readonly Column<ReviewSummary>[] {
  return [
    {
      header: "Reviewed",
      stacked: "lead",
      cell: (review) => (
        <>
          <Link to={`/reviews/${review.id}`}>
            <Timestamp iso={review.startedAt} />
          </Link>
          {review.source === "runner" ? <RunnerLabel /> : null}
        </>
      ),
    },
    ...(showRepository ? [REPOSITORY_COLUMN] : []),
    {
      header: "PR",
      cell: (review) => (
        <ExternalLink href={pullRequestUrl(review.repository, review.pullRequestNumber)}>
          <code>#{review.pullRequestNumber}</code>
        </ExternalLink>
      ),
    },
    {
      header: "Commit",
      cell: (review) =>
        review.headSha === null ? (
          "—"
        ) : (
          <ExternalLink href={commitUrl(review.repository, review.headSha)}>
            <code>{shortCommit(review.headSha)}</code>
          </ExternalLink>
        ),
    },
    {
      header: "Outcome",
      stacked: "aside",
      cell: (review) => <StatusBadge status={review.status} />,
    },
    { header: "Findings", cell: describeFindings },
  ];
}

/** A list of reviews. The repository column is left out on a page about one repository. */
export function ReviewTable(props: {
  readonly reviews: readonly ReviewSummary[];
  readonly showRepository: boolean;
  readonly caption: string;
}): ReactNode {
  return (
    <DataTable
      caption={props.caption}
      columns={reviewColumns(props.showRepository)}
      rows={props.reviews}
      rowKey={(review) => review.id}
    />
  );
}

/**
 * A review table that grows: older pages are added below the first as they are asked for. Give
 * it a `key` that changes with the list it shows, so a new list starts afresh.
 */
export function ReviewList(props: {
  readonly firstPage: ReviewListing;
  readonly loadOlder: (cursor: string) => Promise<ReviewListing>;
  readonly showRepository: boolean;
  readonly caption: string;
  /** Shown instead of the table when there is nothing to list. */
  readonly empty: ReactNode;
}): ReactNode {
  const [older, setOlder] = useState<readonly ReviewSummary[]>([]);
  const [cursor, setCursor] = useState(props.firstPage.nextCursor);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<ApiError>();

  async function loadMore(from: string): Promise<void> {
    setIsLoading(true);
    setError(undefined);
    try {
      const page = await props.loadOlder(from);
      setOlder((current) => [...current, ...page.reviews]);
      setCursor(page.nextCursor);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught : new ApiError("failed"));
    } finally {
      setIsLoading(false);
    }
  }

  const reviews = [...props.firstPage.reviews, ...older];
  if (reviews.length === 0) {
    return props.empty;
  }
  return (
    <div className="review-list">
      <ReviewTable
        reviews={reviews}
        showRepository={props.showRepository}
        caption={props.caption}
      />
      {error === undefined ? null : <ErrorState error={error} />}
      {cursor === null ? (
        <p className="list-end">
          {reviews.length === 1 ? "1 review" : `${reviews.length} reviews`}, all shown.
        </p>
      ) : (
        <Button
          variant="secondary"
          isBusy={isLoading}
          busyLabel="Loading older reviews…"
          onClick={() => void loadMore(cursor)}
        >
          Show older reviews
        </Button>
      )}
    </div>
  );
}
