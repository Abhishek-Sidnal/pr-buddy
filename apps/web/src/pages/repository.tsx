import type { ReactNode } from "react";
import { useParams } from "react-router";
import { api } from "../api/client.js";
import { ButtonLink } from "../components/button.js";
import { Breadcrumb, Loaded, PageHeader } from "../components/common.js";
import { Icon } from "../components/icon.js";
import { ReviewList } from "../components/review-table.js";
import { repositoryUrl } from "../github-links.js";
import { useResource } from "../use-resource.js";
import { NoReviewsYet } from "./overview.js";

export function RepositoryPage(): ReactNode {
  const repositoryId = useParams()["repositoryId"] ?? "";
  const { resource, reload } = useResource(
    (signal) => api.reviews(repositoryId, undefined, signal),
    `repository:${repositoryId}`,
  );
  return (
    <>
      <Breadcrumb items={[{ to: "/repositories", label: "Repositories" }]} />
      <Loaded resource={resource} loadingLabel="Loading reviews…" shape="table" onRetry={reload}>
        {(page) => {
          const url = repositoryUrl(page.repository);
          return (
            <>
              <PageHeader
                title={`${page.repository.owner}/${page.repository.name}`}
                isIdentifier
                description="Every review of this repository's pull requests, newest first."
                {...(url === undefined
                  ? {}
                  : {
                      action: (
                        <ButtonLink variant="secondary" href={url} isExternal>
                          Open on GitHub <Icon name="external" />
                        </ButtonLink>
                      ),
                    })}
              />
              <ReviewList
                key={repositoryId}
                firstPage={page}
                loadOlder={(cursor) => api.reviews(repositoryId, cursor)}
                showRepository={false}
                caption={`Reviews of ${page.repository.owner}/${page.repository.name}`}
                empty={<NoReviewsYet />}
              />
            </>
          );
        }}
      </Loaded>
    </>
  );
}
