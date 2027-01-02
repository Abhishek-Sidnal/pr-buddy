import { describe, expect, it } from "vitest";
import type { ReviewFinding } from "@pr-buddy/review-engine";
import {
  MAX_RUNNER_REPORT_FINDINGS,
  runnerReportSchema,
  type RunnerReport,
} from "../../src/report/runner-report.schema.js";

const SHA = "a".repeat(40);

const finding: ReviewFinding = {
  ruleId: "debug-statements",
  severity: "low",
  confidence: 0.9,
  message: "A debug statement was added.",
  evidence: [{ label: "Statement", value: "console.log" }],
  filePath: "src/a.ts",
  line: 3,
};

function report(overrides: Record<string, unknown> = {}): unknown {
  const valid: RunnerReport = {
    version: 1,
    headSha: SHA,
    baseSha: "b".repeat(40),
    startedAt: "2027-01-02T10:00:00.000Z",
    completedAt: "2027-01-02T10:00:42.000Z",
    comment: "created",
    skippedFileCount: 0,
    omittedPatchCount: 0,
    suppressedFindingCount: 1,
    findings: [finding],
    rules: [
      {
        ruleId: "debug-statements",
        ruleVersion: "1.0.0",
        status: "completed",
        findingCount: 1,
        durationMs: 2,
      },
    ],
    ai: {
      provider: "anthropic",
      model: "claude-test",
      status: "completed",
      findingCount: 2,
      suppressedFindingCount: 0,
      rejectedFindingCount: 1,
      sentFileCount: 3,
      omittedFileCount: 0,
      requestCount: 4,
      unreportedRequestCount: 0,
      inputTokens: 1_200,
      outputTokens: 300,
      durationMs: 9_000,
    },
  };
  return { ...valid, ...overrides };
}

const ai = (overrides: Record<string, unknown>): unknown => {
  const base = report() as { ai: Record<string, unknown> };
  return report({ ai: { ...base.ai, ...overrides } });
};

describe("the report of a run in runner mode", () => {
  it("accepts a review with findings and an AI review", () => {
    expect(runnerReportSchema.safeParse(report()).success).toBe(true);
  });

  it("accepts a review in which no model was asked", () => {
    expect(runnerReportSchema.safeParse(report({ ai: undefined })).success).toBe(true);
  });

  it("accepts a failed AI review that says why", () => {
    const failed = ai({
      status: "failed",
      failureReason: "provider-error",
      errorName: "ProviderHttp429",
      inputTokens: undefined,
      outputTokens: undefined,
    });

    expect(runnerReportSchema.safeParse(failed).success).toBe(true);
  });

  it.each([
    ["the repository", { repositoryId: 1 }],
    ["the pull request", { pullRequestNumber: 7 }],
    ["the run", { runId: 99 }],
    ["an installation", { installationId: 5 }],
    ["a title", { title: "Fix the bug" }],
  ])("has no field for %s", (_what, extra) => {
    expect(runnerReportSchema.safeParse(report(extra)).success).toBe(false);
  });

  it("has no place for an AI suggestion's text", () => {
    expect(runnerReportSchema.safeParse(ai({ findings: [finding] })).success).toBe(false);
    expect(runnerReportSchema.safeParse(ai({ text: "SUGGESTION" })).success).toBe(false);
  });

  it("takes a finding only as the engine allows it", () => {
    const withPatch = report({ findings: [{ ...finding, patch: "+ secret" }] });
    const withoutRule = report({ findings: [{ ...finding, ruleId: "Not A Rule" }] });

    expect(runnerReportSchema.safeParse(withPatch).success).toBe(false);
    expect(runnerReportSchema.safeParse(withoutRule).success).toBe(false);
  });

  it.each([
    ["another version", { version: 2 }],
    ["a short commit", { headSha: "abc1234" }],
    ["a time that is not one", { startedAt: "yesterday" }],
    ["an end before the start", { completedAt: "2027-01-02T09:59:59.000Z" }],
    ["a comment that could not be written", { comment: "not-permitted" }],
    ["a negative count", { skippedFileCount: -1 }],
    ["a count that is not whole", { suppressedFindingCount: 1.5 }],
    [
      "more findings than a report may hold",
      { findings: Array.from({ length: MAX_RUNNER_REPORT_FINDINGS + 1 }, () => finding) },
    ],
    ["a rule without a version", { rules: [{ ruleId: "debug-statements", status: "completed" }] }],
  ])("refuses %s", (_what, overrides) => {
    expect(runnerReportSchema.safeParse(report(overrides)).success).toBe(false);
  });

  it.each([
    ["a failure without a reason", { status: "failed" }],
    ["a reason without a failure", { failureReason: "timeout" }],
    ["an error's name where the provider did not fail", { errorName: "TypeError" }],
    [
      "an error's message for its name",
      { status: "failed", failureReason: "provider-error", errorName: "The key sk-1 is wrong" },
    ],
    ["input tokens alone", { outputTokens: undefined }],
    ["more requests without a count than requests", { unreportedRequestCount: 5 }],
    ["a provider's name with markup in it", { provider: "<b>x</b>" }],
    ["a skipped review", { status: "skipped" }],
  ])("refuses an AI review with %s", (_what, overrides) => {
    expect(runnerReportSchema.safeParse(ai(overrides)).success).toBe(false);
  });
});
