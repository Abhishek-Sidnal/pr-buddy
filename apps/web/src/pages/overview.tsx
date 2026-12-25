import type { ReactNode } from "react";
import { Link } from "react-router";
import { api } from "../api/client.js";
import { EmptyState, Figure, Figures, Loaded, PageHeader } from "../components/common.js";
import { ReviewTable } from "../components/review-table.js";
import { useResource } from "../use-resource.js";
import { GettingStarted } from "./getting-started.js";

/** What to do when nothing has been reviewed yet. */
export function NoReviewsYet(): ReactNode {
  return (
    <EmptyState title="No reviews yet">
      <p>
        PR Buddy reviews a pull request when it is opened or updated in a repository where the app
        is installed. Open or push to a pull request there, and its review appears here. Draft pull
        requests are reviewed once they are marked ready.
      </p>
    </EmptyState>
  );
}

export function OverviewPage(props: {
  readonly installationCount: number;
  /** Where the operator's app is installed; absent when the service does not know its app. */
  readonly installUrl: string | undefined;
}): ReactNode {
  const { resource, reload } = useResource((signal) => api.overview(signal), "overview");
  return (
    <>
      <PageHeader
        title="Overview"
        description="What PR Buddy reviewed in the repositories you can access."
      />
      <Loaded
        resource={resource}
        loadingLabel="Loading the overview…"
        shape="figures"
        onRetry={reload}
      >
        {(overview) => (
          <>
            <section aria-labelledby="totals-heading" className="stack">
              <h2 id="totals-heading">Last 30 days</h2>
              <Figures>
                <Figure label="Reviews" value={overview.reviewCount} to="/history" />
                <Figure label="Findings" value={overview.findingCount} />
                <Figure
                  label="Skipped reviews"
                  value={overview.skippedCount}
                  to="/history?status=skipped"
                />
                <Figure
                  label="Failed reviews"
                  value={overview.failedCount}
                  to="/history?status=failed"
                />
              </Figures>
            </section>
            {overview.recentReviews.length === 0 ? (
              <GettingStarted
                installationCount={props.installationCount}
                installUrl={props.installUrl}
              />
            ) : (
              <section aria-labelledby="recent-heading" className="stack">
                <h2 id="recent-heading">Recent reviews</h2>
                <ReviewTable
                  reviews={overview.recentReviews}
                  showRepository
                  caption="Recent reviews"
                />
                <p className="list-end">
                  <Link to="/history">See the full review history</Link>
                </p>
              </section>
            )}
          </>
        )}
      </Loaded>
    </>
  );
}
