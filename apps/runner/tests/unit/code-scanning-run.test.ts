import type { CodeScanningAlert } from "@pr-buddy/github-client";
import { beforeEach, describe, expect, it } from "vitest";
import { renderJobSummary } from "../../src/job-summary.js";
import { runReview, type RunOutcome } from "../../src/run.js";
import { FakeRepository, HEAD_SHA, httpError } from "../helpers/fake-repository.js";

const LINK = "https://github.com/acme/widgets/security/code-scanning/5";
/** An alert for which GitHub states no place. */
const PLACELESS: CodeScanningAlert = {
  number: 5,
  url: LINK,
  toolName: "CodeQL",
  ruleId: "js/sql-injection",
  severity: "high",
};
const ALERT: CodeScanningAlert = { ...PLACELESS, path: "src/feature.ts", line: 3 };
const TOOLS = [{ name: "CodeQL", analysed: "reviewed-commit" as const }];

let repository: FakeRepository;
const run = (): Promise<RunOutcome> =>
  runReview({ client: repository.client, pullRequestNumber: 7 });
const requests = (): string[] =>
  repository.calls.filter((call) => call.startsWith("listCodeScanningAlerts"));

beforeEach(() => {
  repository = new FakeRepository();
  repository.setConfiguration({ review: { mode: "runner" }, codeScanning: { enabled: true } });
  const patch = "@@ -0,0 +1,3 @@\n+one\n+two\n+three";
  repository.files = repository.files.map((file) => ({ ...file, patch }));
});

describe("a run that asks for code scanning alerts", () => {
  it("does not ask unless the base commit switches it on", async () => {
    repository.setConfiguration({ review: { mode: "runner" } });
    repository.makeFinding();

    const outcome = await run();

    expect(requests()).toEqual([]);
    expect(repository.ownComments[0]?.body).not.toContain("ode scanning");
    expect(renderJobSummary(outcome)).toContain("GitHub code scanning was not asked for alerts");
  });

  it("asks once, about the reviewed commit, and comments on a clean pull request", async () => {
    repository.codeScanning = { tools: TOOLS, alerts: [ALERT], isIncomplete: false };

    const outcome = await run();

    expect(requests()).toEqual([`listCodeScanningAlerts 7 ${HEAD_SHA}`]);
    expect(outcome).toMatchObject({ comment: "created", result: { findings: [] } });
    expect(repository.ownComments[0]?.body).toContain(LINK);
    expect(renderJobSummary(outcome)).toContain(LINK);
  });

  it("says nothing about alerts that are not on a line of the diff, not even how many", async () => {
    repository.codeScanning = {
      tools: TOOLS,
      alerts: [
        { ...ALERT, path: "src/other.ts" },
        { ...ALERT, line: 4 },
        { ...PLACELESS, path: "src/feature.ts" },
        PLACELESS,
      ],
      isIncomplete: false,
    };

    const outcome = await run();

    expect(outcome).toMatchObject({ comment: "none" });
    const summary = renderJobSummary(outcome);
    expect(summary).not.toContain("outside the diff");
    expect(summary).not.toMatch(/\b4 open alerts\b/);
    expect(summary).not.toContain(LINK);
  });

  it("stays quiet on the pull request, but not in the job summary, without an analysis", async () => {
    const outcome = await run();

    expect(outcome).toMatchObject({ comment: "none", codeScanning: { kind: "checked" } });
    expect(renderJobSummary(outcome)).toContain("had no analysis of this pull request");
  });
});

describe("a request for alerts that fails", () => {
  it.each([403, 500])("leaves the review standing after a %d", async (status) => {
    repository.makeFinding();
    repository.failures.set("listCodeScanningAlerts", httpError(status));

    const outcome = await run();
    const comment = repository.ownComments[0]?.body ?? "";
    const summary = renderJobSummary(outcome);

    expect(outcome).toMatchObject({ kind: "reviewed", comment: "created" });
    expect(comment.match(/code scanning could not be asked/g)).toHaveLength(1);
    expect(summary).toContain(`GitHub answered ${String(status)}.`);
    expect(comment + summary).not.toContain("CANARY");
  });

  it("is no reason to comment, and is named without a status when there was no answer", async () => {
    const error = new Error("MESSAGE-CANARY");
    error.name = "CodeScanningTimeout";
    repository.failures.set("listCodeScanningAlerts", error);

    const outcome = await run();
    const summary = renderJobSummary(outcome);

    expect(outcome).toMatchObject({ kind: "reviewed", comment: "none" });
    expect(summary).toContain("The request ended with ` CodeScanningTimeout `.");
    expect(summary).not.toContain("CANARY");
  });
});
