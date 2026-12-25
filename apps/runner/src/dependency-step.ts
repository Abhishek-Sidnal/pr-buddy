import type {
  DependencyAdvisory,
  PullRequestSnapshot,
  RepositoryClient,
} from "@pr-buddy/github-client";
import { describeRequestFailure, type RequestFailure } from "./request-failure.js";

/** What came of asking GitHub about the dependencies a pull request adds or changes to. */
export type DependencyOutcome =
  /** The configuration at the base commit switches the check off. */
  | { readonly kind: "disabled" }
  /** No answer that could be used. The error is named and never quoted. */
  | ({ readonly kind: "failed" } & RequestFailure)
  | {
      readonly kind: "checked";
      readonly advisories: readonly DependencyAdvisory[];
      /** True when not every change could be checked. */
      readonly isIncomplete: boolean;
    };

/** Asks GitHub, if the repository has the check on. Never rejects: the review stands without it. */
export async function runDependencyStep(
  client: RepositoryClient,
  isEnabled: boolean,
  pullRequest: Pick<PullRequestSnapshot, "baseSha" | "headSha">,
): Promise<DependencyOutcome> {
  if (!isEnabled) {
    return { kind: "disabled" };
  }
  try {
    const comparison = await client.compareDependencies(pullRequest.baseSha, pullRequest.headSha);
    return { kind: "checked", ...comparison };
  } catch (error) {
    return { kind: "failed", ...describeRequestFailure(error) };
  }
}
