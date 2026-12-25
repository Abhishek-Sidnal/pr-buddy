import type { ReactNode } from "react";
import { Link } from "react-router";
import { api } from "../api/client.js";
import type { RepositoryList } from "../api/schemas.js";
import { EmptyState, Loaded, PageHeader, StatusBadge, Timestamp } from "../components/common.js";
import { DataTable, type Column } from "../components/data-table.js";
import { useResource } from "../use-resource.js";

const COLUMNS: readonly Column<RepositoryList["repositories"][number]>[] = [
  {
    header: "Repository",
    stacked: "lead",
    cell: (repository) => (
      <Link className="mono" to={`/repositories/${repository.id}`}>
        {repository.owner}/{repository.name}
      </Link>
    ),
  },
  { header: "Reviews", isNumber: true, cell: (repository) => repository.reviewCount },
  {
    header: "Last reviewed",
    cell: ({ lastReviewedAt }) =>
      lastReviewedAt === null ? "—" : <Timestamp iso={lastReviewedAt} />,
  },
  {
    header: "Last outcome",
    stacked: "aside",
    cell: ({ lastStatus }) => (lastStatus === null ? "—" : <StatusBadge status={lastStatus} />),
  },
];

export function RepositoriesPage(): ReactNode {
  const { resource, reload } = useResource((signal) => api.repositories(signal), "repositories");
  return (
    <>
      <PageHeader
        title="Repositories"
        description="Repositories PR Buddy has reviewed, among those GitHub says you can access."
      />
      <Loaded
        resource={resource}
        loadingLabel="Loading repositories…"
        shape="table"
        onRetry={reload}
      >
        {({ repositories }) =>
          repositories.length === 0 ? (
            <EmptyState title="No reviewed repositories yet">
              <p>
                A repository appears here after PR Buddy reviews its first pull request. Which
                repositories the app can see is chosen on GitHub, in the app&apos;s installation
                settings; how a repository is reviewed is set in its{" "}
                <code>.github/pr-buddy.json</code> file.
              </p>
            </EmptyState>
          ) : (
            <DataTable
              caption="Reviewed repositories"
              columns={COLUMNS}
              rows={repositories}
              rowKey={(repository) => repository.id}
            />
          )
        }
      </Loaded>
    </>
  );
}
