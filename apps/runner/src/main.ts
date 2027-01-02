import { appendFileSync, readFileSync } from "node:fs";
import { createWorkflowRepositoryClient } from "@pr-buddy/github-client";
import { readEnvironment } from "./environment.js";
import { renderFailureSummary, renderJobSummary } from "./job-summary.js";
import { reviewAndReport } from "./report/review-and-report.js";
import { describeOutcome } from "./result-line.js";
import { ModeUnknownError } from "./run.js";

/**
 * Entry point of PR Buddy's GitHub Action. It is the only file here that reads the environment
 * or the file system. It prints one line about what happened, writes the job's summary, and
 * exits 0 unless the run itself failed.
 */

const FAILED = 1;

/** What went wrong, in fixed words. An error's own message could quote the pull request. */
function describeFailure(error: unknown): string {
  if (error instanceof ModeUnknownError) {
    return "The configuration at the pull request's base commit could not be read, so the review mode is unknown. PR Buddy does not review on a guess.";
  }
  const status =
    typeof error === "object" && error !== null && "status" in error ? error.status : undefined;
  const name = error instanceof Error ? error.name : "Error";
  return typeof status === "number"
    ? `GitHub answered ${String(status)} (${name}). Check that the workflow grants "pull-requests: write" and "contents: read".`
    : `The run stopped with ${name}.`;
}

const read = readEnvironment(process.env, (path) => readFileSync(path, "utf8"));
const summaryPath = read.ok ? read.environment.summaryPath : process.env["GITHUB_STEP_SUMMARY"];

function writeSummary(text: string): void {
  if (summaryPath === undefined || summaryPath === "") {
    return;
  }
  try {
    appendFileSync(summaryPath, text);
  } catch {
    process.stderr.write("The job summary could not be written.\n");
  }
}

if (!read.ok) {
  process.stderr.write(`${read.problem}\n`);
  writeSummary(renderFailureSummary(read.problem));
  process.exit(FAILED);
}

const {
  token,
  owner,
  repo,
  pullRequestNumber,
  ai,
  aiPrices,
  workspacePath,
  report: reportInputs,
} = read.environment;
try {
  const { outcome, report } = await reviewAndReport({
    review: {
      client: createWorkflowRepositoryClient({ token, owner, repo }),
      pullRequestNumber,
      ai: { inputs: ai, prices: aiPrices, workspacePath },
    },
    report: {
      inputs: reportInputs,
      fetch,
      writeOutput: (text) => {
        process.stdout.write(text);
      },
    },
    now: Date.now,
  });
  process.stdout.write(`${describeOutcome(outcome, report)}\n`);
  writeSummary(renderJobSummary(outcome, report));
} catch (error) {
  const reason = describeFailure(error);
  process.stderr.write(`${reason}\n`);
  writeSummary(renderFailureSummary(reason));
  process.exitCode = FAILED;
}
