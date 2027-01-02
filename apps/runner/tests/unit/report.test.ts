import {
  createScriptedToolProvider,
  providerSettingsSchema,
  type AiTurn,
  type ScriptedTurn,
} from "@pr-buddy/ai-reviewer";
import {
  MAX_RUNNER_REPORT_BYTES,
  RUNNER_REPORT_PATH,
  runnerReportSchema,
  type RunnerReport,
} from "@pr-buddy/github-client";
import type { ReviewFinding } from "@pr-buddy/review-engine";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AiDependencies } from "../../src/ai-step.js";
import { readReportInputs, type ReportInputs } from "../../src/environment.js";
import { renderJobSummary } from "../../src/job-summary.js";
import {
  IDENTITY_TOKEN_TIMEOUT_MS,
  MAX_IDENTITY_TOKEN_LENGTH,
  REPORT_TIMEOUT_MS,
} from "../../src/limits.js";
import { buildReport } from "../../src/report/build-report.js";
import { runReportStep, type ReportOutcome } from "../../src/report/report-step.js";
import { reviewAndReport, type ReportedRun } from "../../src/report/review-and-report.js";
import { describeOutcome } from "../../src/result-line.js";
import { runReview, type RunOutcome } from "../../src/run.js";
import {
  FakeReportService,
  IDENTITY,
  IDENTITY_TOKEN,
  SERVICE,
  type FakeAnswer,
} from "../helpers/fake-report-service.js";
import { BASE_SHA, FakeRepository, HEAD_SHA, httpError } from "../helpers/fake-repository.js";
import { createTempCheckout, removeTempCheckouts } from "../helpers/temp-checkout.js";

const STARTED = Date.UTC(2027, 0, 2, 10, 0, 0);
const ENDED = STARTED + 42_000;
const TIMES = { startedAt: STARTED, completedAt: ENDED };
const CONFIGURED: ReportInputs = {
  kind: "configured",
  serviceOrigin: SERVICE,
  identity: IDENTITY,
};

let repository: FakeRepository;
let service: FakeReportService;

beforeEach(() => {
  repository = new FakeRepository();
  repository.makeFinding();
  service = new FakeReportService();
});

afterEach(async () => {
  vi.useRealTimers();
  await removeTempCheckouts();
});

function run(
  inputs: ReportInputs = CONFIGURED,
  ai?: AiDependencies,
  times: readonly number[] = [STARTED, ENDED],
): Promise<ReportedRun> {
  const clock = [...times];
  return reviewAndReport({
    review: {
      client: repository.client,
      pullRequestNumber: 7,
      ...(ai === undefined ? {} : { ai }),
    },
    report: { inputs, fetch: service.fetch, writeOutput: service.writeOutput },
    now: () => clock.shift() ?? ENDED,
  });
}

const sentReport = (): RunnerReport => runnerReportSchema.parse(JSON.parse(service.reportText));

type Reviewed = Extract<RunOutcome, { kind: "reviewed" }>;

async function reviewedOutcome(): Promise<Reviewed> {
  const outcome = await runReview({ client: repository.client, pullRequestNumber: 7 });
  if (outcome.kind !== "reviewed") {
    throw new Error(`The run did not review: ${outcome.kind}`);
  }
  return outcome;
}

/** The reporting step alone, over a review that has finished. */
const reportOn = (outcome: RunOutcome): Promise<ReportOutcome> =>
  runReportStep(
    { inputs: CONFIGURED, fetch: service.fetch, writeOutput: service.writeOutput },
    outcome,
    TIMES,
  );

describe("the address and the permission", () => {
  const GITHUB = {
    ACTIONS_ID_TOKEN_REQUEST_URL: IDENTITY.url,
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: IDENTITY.token,
  };

  it("are read from the input and from what GitHub sets", () => {
    expect(readReportInputs({ ...GITHUB, "INPUT_REPORT-URL": `${SERVICE}/` })).toEqual(CONFIGURED);
  });

  it.each([
    ["HTTPS://PR-Buddy.Example.Test", SERVICE],
    [`${SERVICE}:8443`, `${SERVICE}:8443`],
    [`${SERVICE}:443`, SERVICE],
  ])("normalise %s to an origin", (address, serviceOrigin) => {
    expect(readReportInputs({ "INPUT_REPORT-URL": address })).toEqual({
      kind: "configured",
      serviceOrigin,
      identity: undefined,
    });
  });

  it.each([undefined, ""])("mean no reporting when the input is %j", (address) => {
    expect(readReportInputs({ ...GITHUB, "INPUT_REPORT-URL": address })).toEqual({ kind: "none" });
  });

  it.each([
    "http://pr-buddy.example.test",
    "pr-buddy.example.test",
    "https://",
    `${SERVICE}/path`,
    `${SERVICE}/?`,
    `${SERVICE}/?a=CANARY`,
    `${SERVICE}/#`,
    "https://user:CANARY@pr-buddy.example.test",
    "file:///etc/passwd",
    `https://${"a.".repeat(200)}test`,
  ])("are refused without keeping the value: %s", (address) => {
    expect(readReportInputs({ ...GITHUB, "INPUT_REPORT-URL": address })).toEqual({
      kind: "invalid",
    });
  });

  it.each(Object.keys(GITHUB))("need GitHub's %s", (name) => {
    expect(readReportInputs({ ...GITHUB, [name]: "", "INPUT_REPORT-URL": SERVICE })).toMatchObject({
      kind: "configured",
      identity: undefined,
    });
  });
});

describe("a report that is sent", () => {
  it("goes to the service once, after the comment, with a token made out to it", async () => {
    repository.beforeCall = (method) => service.log.push(method);

    const { report } = await run();

    expect(report).toEqual({ kind: "accepted" });
    expect(service.log.slice(service.log.indexOf("createComment"))).toEqual([
      "createComment",
      `GET ${IDENTITY.url}&audience=https%3A%2F%2Fpr-buddy.example.test`,
      `::add-mask::${IDENTITY_TOKEN}\n`,
      `POST ${SERVICE}${RUNNER_REPORT_PATH}`,
    ]);
    const [identity, sent] = service.sent;
    expect(identity?.init).toMatchObject({
      headers: { authorization: `bearer ${IDENTITY.token}` },
      redirect: "error",
    });
    expect(sent?.init).toMatchObject({
      method: "POST",
      redirect: "error",
      headers: {
        authorization: `Bearer ${IDENTITY_TOKEN}`,
        "content-type": "application/json",
      },
    });
  });

  it("says what was reviewed, when, and what the rules found", async () => {
    const { outcome } = await run();

    const report = sentReport();
    expect(report).toMatchObject({
      version: 1,
      headSha: HEAD_SHA,
      baseSha: BASE_SHA,
      startedAt: "2027-01-02T10:00:00.000Z",
      completedAt: "2027-01-02T10:00:42.000Z",
      comment: "created",
      findings: [{ ruleId: "pr-description" }],
    });
    expect(report).not.toHaveProperty("ai");
    expect(outcome.kind === "reviewed" && outcome.result.rules.length).toBe(report.rules.length);
  });

  it("is sent for a clean pull request that needed no comment", async () => {
    repository = new FakeRepository();

    expect((await run()).report).toEqual({ kind: "accepted" });
    expect(sentReport()).toMatchObject({ comment: "none", findings: [] });
  });

  it("stays valid when the clock is set back during the run", async () => {
    await run(CONFIGURED, undefined, [ENDED, STARTED]);

    expect(sentReport().completedAt).toBe(sentReport().startedAt);
  });

  it("leaves out a failed rule's error", async () => {
    const outcome = await reviewedOutcome();
    const [first] = outcome.result.rules;
    if (first === undefined) {
      throw new Error("There is no rule.");
    }

    const built = buildReport(
      {
        ...outcome,
        result: {
          ...outcome.result,
          rules: [{ ...first, status: "failed", error: "RULE-ERROR-CANARY" }],
        },
      },
      TIMES,
    );

    expect(built.ok && built.body).toContain('"status":"failed"');
    expect(JSON.stringify(built)).not.toContain("CANARY");
  });
});

describe("what a run says about its report", () => {
  const redirected = (): Error => new TypeError("fetch failed: REDIRECT-CANARY");

  it.each<[string, () => FakeAnswer, ReportOutcome, string, string]>([
    [
      "201",
      () => new Response(null, { status: 201 }),
      { kind: "accepted" },
      "accepted",
      "The review was reported",
    ],
    [
      "404",
      () => new Response("BODY-CANARY", { status: 404 }),
      { kind: "not-enabled" },
      "not-enabled",
      "reporting is not turned on for this repository",
    ],
    [
      "409",
      () => new Response("BODY-CANARY", { status: 409 }),
      { kind: "already-reported" },
      "already-reported",
      "already had a report of this run attempt",
    ],
    [
      "401",
      () => new Response("BODY-CANARY", { status: 401 }),
      { kind: "failed", httpStatus: 401 },
      "failed (401)",
      "was not accepted: the service at ` report-url ` answered 401.",
    ],
    [
      "500",
      () => new Response("BODY-CANARY", { status: 500 }),
      { kind: "failed", httpStatus: 500 },
      "failed (500)",
      "answered 500.",
    ],
    [
      "200, which is not the answer to a report",
      () => new Response("BODY-CANARY"),
      { kind: "failed", httpStatus: 200 },
      "failed (200)",
      "answered 200.",
    ],
    ["a redirect", redirected, { kind: "failed" }, "failed", "was not accepted: "],
    [
      "no connection",
      () => new TypeError("NETWORK-CANARY"),
      { kind: "failed" },
      "failed",
      "could not be reached",
    ],
  ])("after %s", async (_answer, answer, expected, line, text) => {
    service.service = answer;

    const { outcome, report } = await run();

    expect(report).toEqual(expected);
    expect(service.sent).toHaveLength(2);
    const summary = renderJobSummary(outcome, report);
    expect(summary).toContain(text);
    const printed = describeOutcome(outcome, report);
    expect(printed.endsWith(`; report ${line}.`)).toBe(true);
    for (const output of [summary, printed, JSON.stringify(report)]) {
      expect(output).not.toMatch(/(BODY|TOKEN|REDIRECT|NETWORK)-CANARY/);
    }
  });

  it("never reads the service's answer", async () => {
    const answer = new Response("BODY-CANARY", { status: 500 });
    const reads = (["text", "json", "arrayBuffer", "blob"] as const).map((method) =>
      vi.spyOn(answer, method),
    );
    service.service = () => answer;

    await run();

    expect(reads.every((read) => read.mock.calls.length === 0)).toBe(true);
  });

  it("when the service does not answer in time", async () => {
    const outcome = await reviewedOutcome();
    service.service = () => "never";
    vi.useFakeTimers();

    const pending = reportOn(outcome);
    await vi.advanceTimersByTimeAsync(REPORT_TIMEOUT_MS);

    expect(await pending).toEqual({ kind: "failed" });
    expect(service.sent[1]?.init.signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("when GitHub does not give a token in time", async () => {
    const outcome = await reviewedOutcome();
    service.identity = () => "never";
    vi.useFakeTimers();

    const pending = reportOn(outcome);
    await vi.advanceTimersByTimeAsync(IDENTITY_TOKEN_TIMEOUT_MS);

    expect(await pending).toEqual({ kind: "no-token" });
    expect(service.sent).toHaveLength(1);
  });

  it.each<[string, () => FakeAnswer, ReportOutcome]>([
    [
      "refuses",
      () => new Response("BODY-CANARY", { status: 403 }),
      { kind: "no-token", httpStatus: 403 },
    ],
    ["cannot be reached", () => new TypeError("NETWORK-CANARY"), { kind: "no-token" }],
    ["sends no JSON", () => new Response("BODY-CANARY"), { kind: "no-token" }],
    ["sends no token", () => Response.json({ other: "BODY-CANARY" }), { kind: "no-token" }],
    ["sends an empty token", () => Response.json({ value: "" }), { kind: "no-token" }],
    [
      "sends an endless token",
      () => Response.json({ value: "a".repeat(MAX_IDENTITY_TOKEN_LENGTH + 1) }),
      { kind: "no-token" },
    ],
    [
      "sends a second line",
      () => Response.json({ value: "a\n::error::BODY-CANARY" }),
      { kind: "no-token" },
    ],
  ])("when GitHub %s, and sends the service nothing", async (_what, answer, expected) => {
    service.identity = answer;

    const { outcome, report } = await run();

    expect(report).toEqual(expected);
    expect(service.log.filter((entry) => !entry.startsWith("GET "))).toEqual([]);
    const summary = renderJobSummary(outcome, report);
    expect(summary).toContain("GitHub gave no usable identity token");
    expect(`${summary}${describeOutcome(outcome, report)}`).not.toMatch(/(BODY|NETWORK)-CANARY/);
  });

  it.each(["http://identity.example.test/token?v=1", "not an address"])(
    "sends the job's own credential nowhere but to an https address: %s",
    async (url) => {
      const { report } = await run({
        ...CONFIGURED,
        identity: { ...IDENTITY, url },
      });

      expect(report).toEqual({ kind: "no-token" });
      expect(service.sent).toEqual([]);
    },
  );

  it("when the address is not valid", async () => {
    const { outcome, report } = await run({ kind: "invalid" });

    expect(report).toEqual({ kind: "invalid-address" });
    expect(service.sent).toEqual([]);
    expect(renderJobSummary(outcome, report)).toContain("` report-url ` is not valid");
    expect(describeOutcome(outcome, report)).toContain("; report invalid-address.");
  });

  it("when the job may not ask for a token", async () => {
    const { outcome, report } = await run({ ...CONFIGURED, identity: undefined });

    expect(report).toEqual({ kind: "no-permission" });
    expect(service.sent).toEqual([]);
    expect(renderJobSummary(outcome, report)).toContain("Add ` id-token: write `");
  });

  it("is nothing when the workflow names no service", async () => {
    const { outcome, report } = await run({ kind: "none" });

    expect(report).toEqual({ kind: "off" });
    expect(service.log).toEqual([]);
    expect(renderJobSummary(outcome, report)).toBe(renderJobSummary(outcome));
    expect(renderJobSummary(outcome, report)).not.toContain("report-url");
    expect(describeOutcome(outcome, report)).toMatch(/no AI review \(not-enabled\)\.$/);
  });
});

describe("a run that does not report", () => {
  it.each<[string, () => void, RunOutcome["kind"], string]>([
    [
      "another mode",
      () => {
        repository.setConfiguration({});
      },
      "not-runner",
      "Nothing done: the base commit does not select runner mode.",
    ],
    [
      "a draft",
      () => {
        repository.pullRequest = { ...repository.pullRequest, isDraft: true };
      },
      "gated",
      "Nothing done: draft.",
    ],
    [
      "a newer commit",
      () => {
        repository.beforeCall = (method, count) => {
          if (method === "getPullRequest" && count === 2) {
            repository.pullRequest = { ...repository.pullRequest, headSha: "d".repeat(40) };
          }
        };
      },
      "superseded",
      "Not published: a newer commit arrived.",
    ],
  ])("because of %s says nothing about it", async (_why, arrange, kind, line) => {
    arrange();

    const { outcome, report } = await run();

    expect(outcome.kind).toBe(kind);
    expect(report).toEqual({ kind: "off" });
    expect(service.log).toEqual([]);
    expect(describeOutcome(outcome, report)).toBe(line);
    expect(renderJobSummary(outcome, report)).toBe(renderJobSummary(outcome));
  });

  it("is a fork's whose comment was refused", async () => {
    repository.pullRequest = { ...repository.pullRequest, isFromFork: true };
    repository.failures.set("createComment", httpError(403));

    const { outcome, report } = await run();

    expect(report).toEqual({ kind: "fork" });
    expect(service.log).toEqual([]);
    expect(renderJobSummary(outcome, report)).toContain(
      "because the pull request comes from a fork",
    );
  });

  it("is a fork's that needed no comment, and the permission is not blamed", async () => {
    repository = new FakeRepository();
    repository.pullRequest = { ...repository.pullRequest, isFromFork: true };

    const { outcome, report } = await run({ ...CONFIGURED, identity: undefined });

    expect(report).toEqual({ kind: "fork" });
    expect(renderJobSummary(outcome, report)).not.toContain("id-token");
  });

  it("is one that failed: the error is the review's own", async () => {
    repository.failures.set("createComment", httpError(500));

    await expect(run()).rejects.toMatchObject({ status: 500 });
    expect(service.log).toEqual([]);
  });
});

describe("a report that cannot be sent", () => {
  const withFindings = (outcome: Reviewed, findings: readonly ReviewFinding[]): Reviewed => ({
    ...outcome,
    result: { ...outcome.result, findings },
  });
  const finding = (message: string): ReviewFinding => ({
    ruleId: "pr-description",
    severity: "low",
    confidence: 1,
    message,
    evidence: [{ label: "L", value: "V" }],
  });

  it.each<[string, readonly ReviewFinding[], string]>([
    // Multi-byte text: the limit is in bytes.
    [
      "too-large",
      Array.from({ length: 400 }, () => finding("é".repeat(400))),
      "larger than a service accepts",
    ],
    ["invalid", [finding("")], "does not have the form a service accepts"],
  ])("is %s: nobody is asked for anything, and it is said", async (problem, findings, text) => {
    const outcome = withFindings(await reviewedOutcome(), findings);

    const report = await reportOn(outcome);

    expect(report).toEqual({ kind: "not-sendable", problem });
    expect(service.log).toEqual([]);
    expect(renderJobSummary(outcome, report)).toContain(text);
    expect(describeOutcome(outcome, report)).toContain("; report not-sendable.");
  });

  it("is measured against the service's own limit", () => {
    expect(400 * 400 * 2).toBeGreaterThan(MAX_RUNNER_REPORT_BYTES);
  });
});

describe("a failure of reporting", () => {
  it("leaves the review's outcome and comments as they were", async () => {
    const expected = await reviewedOutcome();
    const comments = repository.comments.map(({ body }) => body);

    for (const arrange of [
      () => {
        service.identity = () => new Error("CANARY");
      },
      () => {
        service.identity = () => Response.json({ value: IDENTITY_TOKEN });
        service.service = () => new Error("CANARY");
      },
    ]) {
      arrange();
      repository.comments = [];
      const { outcome } = await run();
      expect(repository.comments.map(({ body }) => body)).toEqual(comments);
      expect(outcome).toMatchObject({
        kind: "reviewed",
        comment: expected.comment,
        result: { findings: expected.result.findings },
      });
    }
  });

  it("is an outcome even when something unforeseen throws", async () => {
    const outcome = await reviewedOutcome();
    const broken = (): never => {
      throw new Error(`CANARY ${IDENTITY_TOKEN}`);
    };

    const report = await runReportStep(
      { inputs: CONFIGURED, fetch: service.fetch, writeOutput: broken },
      outcome,
      TIMES,
    );

    // The token could not be masked, so it was not used.
    expect(report).toEqual({ kind: "failed" });
    expect(service.sent).toHaveLength(1);
  });

  it("puts the token nowhere but in the mask and the request", async () => {
    const written = [
      vi.spyOn(process.stdout, "write").mockReturnValue(true),
      vi.spyOn(process.stderr, "write").mockReturnValue(true),
      ...(["log", "info", "warn", "error", "debug"] as const).map((method) =>
        vi.spyOn(console, method).mockReturnValue(undefined),
      ),
    ];
    service.service = () => new Error(`refused ${IDENTITY_TOKEN}`);

    const { outcome, report } = await run();
    const calls = written.map((spy) => spy.mock.calls.length);
    vi.restoreAllMocks();

    expect(calls.every((count) => count === 0)).toBe(true);
    expect(service.log.filter((entry) => entry.includes(IDENTITY_TOKEN))).toEqual([
      `::add-mask::${IDENTITY_TOKEN}\n`,
    ]);
    for (const text of [
      renderJobSummary(outcome, report),
      describeOutcome(outcome, report),
      JSON.stringify({ outcome, report }),
      service.reportText,
      ...repository.comments.map(({ body }) => body),
    ]) {
      expect(text).not.toMatch(/(IDENTITY|REQUEST)-TOKEN-CANARY/);
    }
  });
});

describe("what a report says about the AI review", () => {
  const USAGE = { inputTokens: 1_000, outputTokens: 100 };
  const says = (value: unknown): AiTurn => ({
    text: JSON.stringify(value),
    toolCalls: [],
    usage: USAGE,
  });
  const suggestion = (line: number): unknown => ({
    message: `SUGGESTION-CANARY ${String(line)}`,
    suggestion: "ADVICE-CANARY",
    severity: "medium",
    filePath: "src/feature.ts",
    line,
  });

  async function runWithAi(
    turns: readonly ScriptedTurn[],
    { lineCount = 3, model = "model-1" } = {},
  ): Promise<ReportedRun> {
    const lines = Array.from(
      { length: lineCount },
      (_unused, index) => `const v${String(index)} = "PATCH-CANARY";`,
    );
    repository.setConfiguration({ review: { mode: "runner" }, ai: { enabled: true } });
    repository.pullRequest = {
      ...repository.pullRequest,
      body: "BODY-CANARY",
      changedFileCount: 1,
    };
    repository.files = [
      {
        path: "src/feature.ts",
        status: "added",
        additions: lineCount,
        deletions: 0,
        patch: `@@ -0,0 +1,${String(lineCount)} @@\n${lines.map((line) => `+${line}`).join("\n")}`,
      },
    ];
    const { root } = await createTempCheckout({ "src/feature.ts": `${lines.join("\n")}\n` });
    return run(CONFIGURED, {
      inputs: {
        kind: "configured",
        settings: providerSettingsSchema.parse({
          provider: "anthropic",
          model,
          apiKey: "KEY-CANARY",
        }),
      },
      workspacePath: root,
      createProvider: () => createScriptedToolProvider(turns, { name: "anthropic", model }),
    });
  }

  it("is counts and names, and no text of a model, a file or the pull request", async () => {
    const { outcome } = await runWithAi([says({ findings: [suggestion(1), suggestion(99)] })]);

    expect(JSON.stringify(outcome)).toContain("SUGGESTION-CANARY");
    expect(sentReport().ai).toMatchObject({
      provider: "anthropic",
      model: "model-1",
      status: "completed",
      findingCount: 1,
      suppressedFindingCount: 0,
      rejectedFindingCount: 1,
      sentFileCount: 1,
      omittedFileCount: 0,
      requestCount: 1,
      unreportedRequestCount: 0,
      inputTokens: 1_000,
      outputTokens: 100,
    });
    expect(service.reportText).not.toContain("CANARY");
    expect(sentReport().findings.map(({ ruleId }) => ruleId)).not.toContain("ai-review");
  });

  it("keeps a model's name whole when it has slashes", async () => {
    await runWithAi([says({ findings: [] })], { model: "org/models/model-1" });

    expect(sentReport().ai).toMatchObject({ provider: "anthropic", model: "org/models/model-1" });
  });

  it("adds up specialists and a lead", async () => {
    await runWithAi(
      [
        says({ findings: [suggestion(5)] }),
        { text: JSON.stringify({ findings: [] }), toolCalls: [] },
        {
          text: "",
          toolCalls: [{ id: "1", name: "read_file", input: { path: "src/feature.ts" } }],
          usage: USAGE,
        },
        says({ decisions: [{ id: "c1", decision: "keep" }] }),
      ],
      { lineCount: 200 },
    );

    expect(sentReport().ai).toMatchObject({
      status: "completed",
      findingCount: 1,
      requestCount: 4,
      unreportedRequestCount: 1,
      inputTokens: 3_000,
      outputTokens: 300,
    });
    expect(service.reportText).not.toContain("CANARY");
  });

  it("says why it failed, by the error's name alone, and gives no tokens it does not know", async () => {
    const { report } = await runWithAi([
      () =>
        Promise.reject(Object.assign(new Error("PROVIDER-CANARY"), { name: "ProviderHttp429" })),
    ]);

    expect(report).toEqual({ kind: "accepted" });
    const { ai } = sentReport();
    expect(ai).toMatchObject({
      status: "failed",
      failureReason: "provider-error",
      errorName: "ProviderHttp429",
      findingCount: 0,
      requestCount: 1,
      unreportedRequestCount: 1,
    });
    expect(ai).not.toHaveProperty("inputTokens");
    expect(service.reportText).not.toContain("CANARY");
  });

  it("is absent when nothing could be sent to the model", async () => {
    const outcome = await reviewedOutcome();
    const nothing = { requests: 0, unreportedRequests: 0 };

    const built = buildReport(
      {
        ...outcome,
        ai: {
          kind: "asked",
          model: "anthropic/model-1",
          providerName: "anthropic",
          modelName: "model-1",
          review: {
            status: "skipped",
            findings: [],
            suppressedFindingCount: 0,
            rejectedFindingCount: 0,
            sentFileCount: 0,
            omittedFileCount: 1,
            usage: nothing,
            durationMs: 0,
            requestCount: 0,
            toolCallCount: 0,
          },
          readFileCount: 0,
          readLineCount: 0,
          prices: { kind: "none" },
        },
      },
      TIMES,
    );

    expect(built.ok && JSON.parse(built.body)).not.toHaveProperty("ai");
  });
});
