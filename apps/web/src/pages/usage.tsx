import type { ReactNode } from "react";
import { Link } from "react-router";
import { api } from "../api/client.js";
import type { ReviewSource, Usage, UsageFigures } from "../api/schemas.js";
import { EmptyState, Figure, Figures, Loaded, PageHeader } from "../components/common.js";
import { DataTable, type Column } from "../components/data-table.js";
import { formatCount, formatDay, plural } from "../format.js";
import { useResource } from "../use-resource.js";

const SOURCE_LABELS: Readonly<Record<ReviewSource, string>> = {
  hosted: "This service",
  runner: "Runner",
};

const SOURCE_TITLES: Readonly<Record<ReviewSource, string>> = {
  hosted: "Reviews made by this service",
  runner: "Reviews reported by runners",
};

/** Requests are missing where the service did not count them, tokens where no provider did. */
const NOT_RECORDED = "Not recorded";
const NOT_REPORTED = "Not reported";

/** A missing number is said in words: it is not zero. */
function countOr(count: number | null, missing: string): string {
  return count === null ? missing : formatCount(count);
}

function describeRequests(figures: UsageFigures): string {
  const requests = countOr(figures.requestCount, NOT_RECORDED);
  return figures.requestCount === null || figures.unrecordedReviewCount === 0
    ? requests
    : `${requests}, not recorded for ${plural(figures.unrecordedReviewCount, "review")}`;
}

/** The columns every table ends with, after the one that names its rows. */
const FIGURE_COLUMNS: readonly Column<UsageFigures>[] = [
  { header: "Made by", stacked: "aside", cell: ({ source }) => SOURCE_LABELS[source] },
  {
    header: "AI reviews",
    isNumber: true,
    cell: ({ aiReviewCount }) => formatCount(aiReviewCount),
  },
  { header: "Requests", isNumber: true, cell: describeRequests },
  {
    header: "No token count",
    isNumber: true,
    cell: ({ unreportedRequestCount }) => countOr(unreportedRequestCount, NOT_RECORDED),
  },
  {
    header: "Input tokens",
    isNumber: true,
    cell: ({ inputTokens }) => countOr(inputTokens, NOT_REPORTED),
  },
  {
    header: "Output tokens",
    isNumber: true,
    cell: ({ outputTokens }) => countOr(outputTokens, NOT_REPORTED),
  },
];

const DAY_COLUMNS: readonly Column<Usage["byDay"][number]>[] = [
  {
    header: "Day",
    isRowHeader: true,
    stacked: "lead",
    cell: ({ day }) => <time dateTime={day}>{formatDay(day)}</time>,
  },
  ...FIGURE_COLUMNS,
];

const REPOSITORY_COLUMNS: readonly Column<Usage["byRepository"][number]>[] = [
  {
    header: "Repository",
    isRowHeader: true,
    stacked: "lead",
    cell: ({ repository }) => (
      <Link className="mono" to={`/repositories/${repository.id}`}>
        {repository.owner}/{repository.name}
      </Link>
    ),
  },
  ...FIGURE_COLUMNS,
];

const MODEL_COLUMNS: readonly Column<Usage["byModel"][number]>[] = [
  {
    header: "Model",
    isRowHeader: true,
    stacked: "lead",
    cell: ({ provider, model }) => (
      <span className="mono">
        {provider}/{model}
      </span>
    ),
  },
  ...FIGURE_COLUMNS,
];

function Totals(props: { readonly figures: UsageFigures }): ReactNode {
  const { figures } = props;
  const headingId = `usage-${figures.source}-heading`;
  return (
    <section aria-labelledby={headingId} className="stack">
      <h2 id={headingId}>{SOURCE_TITLES[figures.source]}</h2>
      <Figures hasLongValues>
        <Figure label="AI reviews" value={formatCount(figures.aiReviewCount)} />
        <Figure label="Requests" value={countOr(figures.requestCount, NOT_RECORDED)} />
        <Figure
          label="No token count"
          value={countOr(figures.unreportedRequestCount, NOT_RECORDED)}
        />
        <Figure label="Input tokens" value={countOr(figures.inputTokens, NOT_REPORTED)} />
        <Figure label="Output tokens" value={countOr(figures.outputTokens, NOT_REPORTED)} />
      </Figures>
      {figures.unrecordedReviewCount === 0 ? null : (
        <p className="hint">
          The number of requests was not recorded for{" "}
          {plural(figures.unrecordedReviewCount, "review")}, so the requests shown do not cover{" "}
          {figures.unrecordedReviewCount === 1 ? "it" : "them"}.
        </p>
      )}
    </section>
  );
}

function RowLimit(props: { readonly shown: number; readonly maxRows: number }): ReactNode {
  return props.shown < props.maxRows ? null : (
    <p className="hint">At most {props.maxRows} rows are shown, those with the most tokens.</p>
  );
}

function UsageContent(props: { readonly usage: Usage }): ReactNode {
  const { usage } = props;
  const period = `the last ${plural(usage.days, "day")}`;
  if (usage.totals.length === 0) {
    return (
      <EmptyState title={`No AI reviews in ${period}`}>
        <p>
          A review counts here when an AI model was asked. That needs an AI provider and a
          repository that opted in with <code>.github/pr-buddy.json</code>. Reviews by the fixed
          rules alone are in the <Link to="/history">review history</Link>.
        </p>
      </EmptyState>
    );
  }
  return (
    <>
      <p className="hint">
        These figures cover {period}. Tokens are what the AI providers reported; requests that came
        back without a token count are counted and their tokens are not known. PR Buddy knows no
        prices, so it shows no cost. A runner&apos;s figures are what its run reported: this service
        has not checked them.
      </p>

      {usage.totals.map((figures) => (
        <Totals key={figures.source} figures={figures} />
      ))}

      <section aria-labelledby="usage-days-heading" className="stack">
        <h2 id="usage-days-heading">By day</h2>
        <DataTable
          caption="AI usage by day, newest first"
          columns={DAY_COLUMNS}
          rows={usage.byDay}
          rowKey={({ day, source }) => `${day} ${source}`}
        />
        <p className="hint">Days are in UTC. A day without an AI review is not listed.</p>
      </section>

      <section aria-labelledby="usage-repositories-heading" className="stack">
        <h2 id="usage-repositories-heading">By repository</h2>
        <DataTable
          caption="AI usage by repository, most tokens first"
          columns={REPOSITORY_COLUMNS}
          rows={usage.byRepository}
          rowKey={({ repository, source }) => `${repository.id} ${source}`}
        />
        <RowLimit shown={usage.byRepository.length} maxRows={usage.maxRows} />
      </section>

      <section aria-labelledby="usage-models-heading" className="stack">
        <h2 id="usage-models-heading">By model</h2>
        <DataTable
          caption="AI usage by model, most tokens first"
          columns={MODEL_COLUMNS}
          rows={usage.byModel}
          rowKey={({ provider, model, source }) => `${provider} ${model} ${source}`}
        />
        <RowLimit shown={usage.byModel.length} maxRows={usage.maxRows} />
      </section>
    </>
  );
}

/** What AI reviews used: requests and tokens, never an amount of money (D-164). */
export function UsagePage(): ReactNode {
  const { resource, reload } = useResource((signal) => api.usage(signal), "usage");
  return (
    <>
      <PageHeader
        title="Usage"
        description="What AI reviews used in the repositories you can access."
      />
      <Loaded
        resource={resource}
        loadingLabel="Loading the usage…"
        shape="figures"
        onRetry={reload}
      >
        {(usage) => <UsageContent usage={usage} />}
      </Loaded>
    </>
  );
}
