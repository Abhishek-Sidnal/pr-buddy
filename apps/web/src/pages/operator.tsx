import type { ReactNode } from "react";
import { api } from "../api/client.js";
import type { OperatorOverview, OutcomeCounts } from "../api/schemas.js";
import { Button } from "../components/button.js";
import {
  EmptyState,
  Figure,
  Figures,
  Loaded,
  PageHeader,
  Timestamp,
} from "../components/common.js";
import { DataTable, type Column } from "../components/data-table.js";
import { useResource } from "../use-resource.js";

interface OutcomeRow {
  readonly period: string;
  readonly counts: OutcomeCounts;
}

const OUTCOME_COLUMNS: readonly Column<OutcomeRow>[] = [
  { header: "Period", isRowHeader: true, stacked: "lead", cell: ({ period }) => period },
  {
    header: "All",
    isNumber: true,
    cell: ({ counts }) => counts.completed + counts.skipped + counts.failed,
  },
  { header: "Completed", isNumber: true, cell: ({ counts }) => counts.completed },
  { header: "Skipped", isNumber: true, cell: ({ counts }) => counts.skipped },
  { header: "Failed", isNumber: true, cell: ({ counts }) => counts.failed },
];

function Outcomes(props: { readonly overview: OperatorOverview }): ReactNode {
  const { reviews, aiReviews } = props.overview;
  return (
    <DataTable
      caption="Reviews by outcome"
      columns={OUTCOME_COLUMNS}
      rows={[
        { period: "Reviews, last 24 hours", counts: reviews.day },
        { period: "Reviews, last 7 days", counts: reviews.week },
        { period: "Reviews, last 30 days", counts: reviews.month },
        { period: "AI reviews, last 30 days", counts: aiReviews },
      ]}
      rowKey={(row) => row.period}
    />
  );
}

const INSTALLATION_COLUMNS: readonly Column<OperatorOverview["installations"][number]>[] = [
  {
    header: "Account",
    isRowHeader: true,
    stacked: "lead",
    cell: ({ account, installationId }) => (
      <>
        <span className="mono">{account}</span> <span className="count">{installationId}</span>
      </>
    ),
  },
  { header: "Repositories", isNumber: true, cell: ({ repositoryCount }) => repositoryCount },
  { header: "Reviews, 30 days", isNumber: true, cell: ({ reviewCount }) => reviewCount },
  { header: "Failed, 30 days", isNumber: true, cell: ({ failedCount }) => failedCount },
  {
    header: "Last review",
    cell: ({ lastReviewAt }) =>
      lastReviewAt === null ? "Never" : <Timestamp iso={lastReviewAt} />,
  },
  { header: "Own AI key", cell: ({ aiProvider }) => aiProvider ?? "None" },
];

function Installations(props: {
  readonly installations: OperatorOverview["installations"];
}): ReactNode {
  return props.installations.length === 0 ? (
    <EmptyState title="No installation has been reviewed yet">
      <p>An installation appears here after the first review of one of its repositories.</p>
    </EmptyState>
  ) : (
    <DataTable
      caption="Installations, most recently active first"
      columns={INSTALLATION_COLUMNS}
      rows={props.installations}
      rowKey={(installation) => installation.installationId}
    />
  );
}

/**
 * How much the service is used and how often it fails, for the people who run it. The API
 * sends account names and counts only; nothing a customer would call their work is here.
 */
export function OperatorPage(): ReactNode {
  const { resource, reload } = useResource((signal) => api.operatorOverview(signal), "operator");
  return (
    <>
      <PageHeader
        title="Service"
        description="Use and failures across every installation. Only people this deployment lists as its operators can open this page."
        action={
          <Button variant="secondary" onClick={reload}>
            Refresh
          </Button>
        }
      />
      <Loaded
        resource={resource}
        loadingLabel="Loading the service's figures…"
        shape="figures"
        onRetry={reload}
      >
        {(overview) => (
          <>
            <section aria-labelledby="service-totals-heading" className="stack">
              <h2 id="service-totals-heading">Totals</h2>
              <Figures>
                <Figure label="Installations reviewed" value={overview.totals.installations} />
                <Figure label="Repositories reviewed" value={overview.totals.repositories} />
                <Figure label="People signed in" value={overview.totals.people} />
                <Figure
                  label="Stored AI keys"
                  value={overview.keysByProvider.reduce((sum, entry) => sum + entry.count, 0)}
                />
              </Figures>
              {overview.keysByProvider.length === 0 ? null : (
                <p className="hint">
                  Keys by provider:{" "}
                  {overview.keysByProvider
                    .map((entry) => `${entry.provider} ${entry.count}`)
                    .join(", ")}
                  .
                </p>
              )}
            </section>

            <section aria-labelledby="service-now-heading" className="stack">
              <h2 id="service-now-heading">Right now</h2>
              <Figures>
                <Figure label="Reviews running" value={overview.queue.running} />
                <Figure label="Reviews waiting" value={overview.queue.waiting} />
                <Figure label="Requested, not finished" value={overview.pending.count} />
              </Figures>
              <p className="hint">
                {overview.pending.oldestRequestedAt === null ? (
                  "No review is waiting to be finished."
                ) : (
                  <>
                    The oldest unfinished request is from{" "}
                    <Timestamp iso={overview.pending.oldestRequestedAt} />. One that stays for long
                    is failing again and again.
                  </>
                )}{" "}
                Figures as of <Timestamp iso={overview.generatedAt} />.
              </p>
            </section>

            <section aria-labelledby="service-outcomes-heading" className="stack">
              <h2 id="service-outcomes-heading">Outcomes</h2>
              <Outcomes overview={overview} />
            </section>

            <section aria-labelledby="service-installations-heading" className="stack">
              <h2 id="service-installations-heading">Installations</h2>
              <Installations installations={overview.installations} />
              <p className="hint">
                The hundred most recently active. Repository names, pull requests and findings are
                not shown here, by design.
              </p>
            </section>
          </>
        )}
      </Loaded>
    </>
  );
}
