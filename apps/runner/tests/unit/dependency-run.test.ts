import type { DependencyAdvisory } from "@pr-buddy/github-client";
import { beforeEach, describe, expect, it } from "vitest";
import { renderJobSummary } from "../../src/job-summary.js";
import { runReview, type RunOutcome } from "../../src/run.js";
import { BASE_SHA, FakeRepository, HEAD_SHA, httpError } from "../helpers/fake-repository.js";

const ADVISORY: DependencyAdvisory = {
  ecosystem: "npm",
  name: "lodash",
  version: "4.17.20",
  manifest: "package-lock.json",
  ghsaId: "GHSA-35jh-r3h4-6jhm",
  severity: "high",
};
const LINK = "https://github.com/advisories/GHSA-35jh-r3h4-6jhm";

let repository: FakeRepository;
const run = (): Promise<RunOutcome> =>
  runReview({ client: repository.client, pullRequestNumber: 7 });
const comparisons = (): string[] =>
  repository.calls.filter((call) => call.startsWith("compareDependencies"));

beforeEach(() => {
  repository = new FakeRepository();
});

describe("a run that checks dependencies", () => {
  it("asks about the base and head commits, without being configured to", async () => {
    await run();

    expect(comparisons()).toEqual([`compareDependencies ${BASE_SHA}...${HEAD_SHA}`]);
  });

  it("comments on an otherwise clean pull request that adds a version with an advisory", async () => {
    repository.dependencies = { advisories: [ADVISORY], isIncomplete: true };

    const outcome = await run();

    expect(outcome).toMatchObject({ comment: "created", result: { findings: [] } });
    expect(repository.ownComments[0]?.body).toContain(LINK);
    const summary = renderJobSummary(outcome);
    expect(summary).toContain(LINK);
    expect(summary).toContain("Not every dependency change could be checked");
  });

  it("stays quiet on the pull request when nothing is listed", async () => {
    const outcome = await run();

    expect(outcome).toMatchObject({ comment: "none", dependencies: { kind: "checked" } });
    expect(renderJobSummary(outcome)).toContain("GitHub's advisory data lists nothing");
  });

  it("does not ask when the base commit switches the check off", async () => {
    repository.setConfiguration({ review: { mode: "runner" }, dependencies: { enabled: false } });
    repository.makeFinding();

    const outcome = await run();

    expect(comparisons()).toEqual([]);
    expect(repository.ownComments[0]?.body).not.toMatch(/advisor/);
    expect(renderJobSummary(outcome)).toContain("switches that off");
  });
});

describe("a dependency check that fails", () => {
  it.each([403, 404, 500])("leaves the review standing after a %d", async (status) => {
    repository.makeFinding();
    repository.failures.set("compareDependencies", httpError(status));

    const outcome = await run();
    const published = `${repository.ownComments[0]?.body ?? ""}${renderJobSummary(outcome)}`;

    expect(outcome).toMatchObject({ kind: "reviewed", comment: "created" });
    expect(published).toContain("- Dependencies could not be checked against GitHub's advisories.");
    expect(published).toContain(`GitHub answered ${String(status)}, `);
    expect(published).not.toContain("CANARY");
  });

  it("is not a reason to comment", async () => {
    repository.failures.set("compareDependencies", httpError(403));

    expect(await run()).toMatchObject({ kind: "reviewed", comment: "none" });
  });

  it("is named without a status when there was no answer", async () => {
    const error = new Error("MESSAGE-CANARY");
    error.name = "DependencyReviewTimeout";
    repository.failures.set("compareDependencies", error);

    const summary = renderJobSummary(await run());

    expect(summary).toContain("(` DependencyReviewTimeout `)");
    expect(summary).not.toContain("CANARY");
  });
});
