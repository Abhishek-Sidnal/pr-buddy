import { gzipSync } from "node:zlib";
import { MAX_RUNNER_REPORT_BYTES, type RunnerReport } from "@pr-buddy/github-client";
import type { Express } from "express";
import request, { type Response as TestResponse } from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { migrate } from "../../src/database/migrate.js";
import { createPostgresSessionStore } from "../../src/modules/auth/postgres-session-store.js";
import type { SessionStore } from "../../src/modules/auth/session-store.js";
import { createInMemoryDeliveryStore } from "../../src/modules/github/delivery-store.js";
import { createPostgresInstallationStore } from "../../src/modules/github/installation-store.js";
import { createPostgresHistoryStore } from "../../src/modules/history/postgres-history-store.js";
import { deleteExpiredData } from "../../src/modules/reviews/retention.js";
import { createReviewQueue } from "../../src/modules/reviews/review-queue.js";
import { createReviewService } from "../../src/modules/reviews/review.service.js";
import { createGitHubKeySource } from "../../src/modules/runner-reports/key-source.js";
import {
  createPostgresRunnerReportStore,
  type RunnerReportStore,
} from "../../src/modules/runner-reports/runner-report-store.js";
import { BASE_SHA, FakeGitHub, HEAD_SHA } from "../helpers/fake-github.js";
import {
  buildClaims,
  createFakeKeyServer,
  createSigningKey,
  signToken,
  toJwk,
  type Claims,
} from "../helpers/identity-tokens.js";
import { createRecordingLogger, type RecordingLogger } from "../helpers/recording-logger.js";
import { createTestDatabase, type TestDatabase } from "../helpers/test-database.js";

const PUBLIC_URL = "http://localhost:3000";
const USER_ID = 42;
const SECOND_MS = 1_000;
const HOUR_MS = 60 * 60 * SECOND_MS;

/** Two tenants. Both allow reports unless a test says otherwise. */
const OURS = { installationId: 1001, repositoryId: 2002, owner: "acme", name: "widgets" };
const THEIRS = { installationId: 9009, repositoryId: 3003, owner: "rival", name: "secrets" };

const github = createSigningKey("github-1");
const attacker = createSigningKey("attacker");

const TABLES = ["reviews", "findings", "rule_executions", "ai_reviews", "runner_reports"] as const;

let test: TestDatabase;
let logger: RecordingLogger;
let sessions: SessionStore;
let store: RunnerReportStore;
let app: Express;

function buildApp(options: { withReports?: boolean; rateLimit?: number } = {}): Express {
  return createApp({
    webhookSecret: "0123456789abcdef-webhook-secret",
    deliveryStore: createInMemoryDeliveryStore(),
    installationStore: createPostgresInstallationStore(test.database),
    reviewQueue: createReviewQueue({ concurrency: 1, maxWaiting: 1, onError: () => undefined }),
    reviewService: createReviewService({ clientFactory: new FakeGitHub().clientFactory, logger }),
    logger,
    trustProxy: 0,
    webhookRateLimit: 1_000,
    dashboard: {
      authClient: { authorizeUrl: () => "", signIn: () => Promise.reject(new Error("unused")) },
      sessionStore: sessions,
      historyStore: createPostgresHistoryStore(test.database),
      publicUrl: PUBLIC_URL,
      webRoot: "/nonexistent",
      authRateLimit: 1_000,
      apiRateLimit: 1_000,
      ...(options.withReports === false
        ? {}
        : {
            runnerReports: {
              runnerReportStore: store,
              keySource: createGitHubKeySource({
                logger,
                fetch: createFakeKeyServer([toJwk(github)]).fetch,
              }),
              rateLimit: options.rateLimit ?? 1_000,
            },
          }),
    },
  });
}

const ago = (milliseconds: number): string => new Date(Date.now() - milliseconds).toISOString();

function buildReport(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const report: RunnerReport = {
    version: 1,
    headSha: HEAD_SHA,
    baseSha: BASE_SHA,
    startedAt: ago(60 * SECOND_MS),
    completedAt: ago(10 * SECOND_MS),
    comment: "updated",
    skippedFileCount: 1,
    omittedPatchCount: 2,
    suppressedFindingCount: 3,
    findings: [
      {
        ruleId: "debug-statements",
        severity: "low",
        confidence: 0.9,
        message: "A debug statement was added. MESSAGE-CANARY",
        evidence: [{ label: "Statement", value: "console.log" }],
        filePath: "src/FILE-CANARY.ts",
        line: 3,
        suggestion: "Remove it.",
      },
      {
        ruleId: "missing-description",
        severity: "medium",
        confidence: 1,
        message: "The pull request has no description.",
        evidence: [{ label: "Description", value: "empty" }],
      },
    ],
    rules: [
      {
        ruleId: "debug-statements",
        ruleVersion: "1.2.0",
        status: "completed",
        findingCount: 1,
        durationMs: 2,
      },
      {
        ruleId: "missing-description",
        ruleVersion: "1.0.0",
        status: "completed",
        findingCount: 1,
        durationMs: 1,
      },
    ],
    ai: {
      provider: "anthropic",
      model: "claude-test",
      status: "completed",
      findingCount: 2,
      suppressedFindingCount: 1,
      rejectedFindingCount: 4,
      sentFileCount: 5,
      omittedFileCount: 6,
      requestCount: 7,
      unreportedRequestCount: 1,
      inputTokens: 5_000_000_000,
      outputTokens: 300,
      durationMs: 9_000,
    },
  };
  return { ...report, ...overrides };
}

const tokenFor = (overrides: Claims = {}): string =>
  signToken(github, buildClaims(PUBLIC_URL, Date.now(), overrides));

const claimsOf = (tenant: typeof OURS): Claims => ({
  repository_id: String(tenant.repositoryId),
  repository: `${tenant.owner}/${tenant.name}`,
  repository_owner: tenant.owner,
});

interface SendOptions {
  token?: string | null;
  target?: Express;
}

function send(body: unknown = buildReport(), options: SendOptions = {}): Promise<TestResponse> {
  const call = request(options.target ?? app).post("/runner/reports");
  const token = options.token === undefined ? tokenFor() : options.token;
  if (token !== null) {
    void call.set("Authorization", `Bearer ${token}`);
  }
  return call.send(body as object);
}

/** Sends bytes as they are, under a given content type. */
function sendRaw(text: string, contentType: string, token = tokenFor()): Promise<TestResponse> {
  return request(app)
    .post("/runner/reports")
    .set("Authorization", `Bearer ${token}`)
    .set("Content-Type", contentType)
    .send(text);
}

const rows = async (sql: string): Promise<Record<string, unknown>[]> =>
  (await test.database.query(sql)).rows;

async function counts(): Promise<number[]> {
  const result: number[] = [];
  for (const table of TABLES) {
    result.push(Number((await rows(`SELECT count(*) AS n FROM ${table}`))[0]?.["n"]));
  }
  return result;
}
const NOTHING = TABLES.map(() => 0);

async function signInAs(
  installations: readonly { id: number; isOwner: boolean }[],
): Promise<string> {
  const token = await sessions.create({
    userId: USER_ID,
    login: "octocat",
    installationIds: installations.map(({ id }) => id),
    installations: installations.map(({ id, isOwner }) => ({
      id,
      account: `account-${id}`,
      isOwner,
    })),
  });
  return `prbuddy_session=${token}`;
}

beforeAll(async () => {
  test = await createTestDatabase();
  await migrate(test.database);
});

afterAll(async () => {
  await test.destroy();
});

beforeEach(async () => {
  await test.database.query(
    "TRUNCATE repositories, sessions, installation_settings, audit_events CASCADE",
  );
  for (const tenant of [OURS, THEIRS]) {
    await test.database.query(
      "INSERT INTO repositories (id, installation_id, owner, name) VALUES ($1, $2, $3, $4)",
      [tenant.repositoryId, tenant.installationId, tenant.owner, tenant.name],
    );
    await test.database.query(
      "INSERT INTO installation_settings (installation_id, runner_reports) VALUES ($1, true)",
      [tenant.installationId],
    );
  }
  logger = createRecordingLogger();
  sessions = createPostgresSessionStore(test.database);
  store = createPostgresRunnerReportStore(test.database);
  app = buildApp();
});

describe("a report of a run", () => {
  it("is stored as a review of the repository, pull request and run its token names", async () => {
    const report = buildReport();

    const response = await send(report);

    expect(response.status).toBe(201);
    expect(response.body).toEqual({ status: "stored" });
    expect(await rows("SELECT * FROM reviews")).toEqual([
      expect.objectContaining({
        repository_id: "2002",
        pull_request_number: 7,
        head_sha: HEAD_SHA,
        base_sha: BASE_SHA,
        source: "runner",
        status: "completed",
        comment_action: "updated",
        finding_count: 2,
        suppressed_finding_count: 3,
        skipped_file_count: 1,
        omitted_patch_count: 2,
        started_at: new Date(report["startedAt"] as string),
        completed_at: new Date(report["completedAt"] as string),
      }),
    ]);
    expect(await rows("SELECT repository_id, run_id, run_attempt FROM runner_reports")).toEqual([
      { repository_id: "2002", run_id: "987654321", run_attempt: 1 },
    ]);
    expect(await rows("SELECT rule_id, file_path, line FROM findings ORDER BY position")).toEqual([
      { rule_id: "debug-statements", file_path: "src/FILE-CANARY.ts", line: 3 },
      { rule_id: "missing-description", file_path: null, line: null },
    ]);
    expect(
      await rows("SELECT rule_id, rule_version FROM rule_executions ORDER BY rule_id"),
    ).toEqual([
      { rule_id: "debug-statements", rule_version: "1.2.0" },
      { rule_id: "missing-description", rule_version: "1.0.0" },
    ]);
    expect(await rows("SELECT * FROM ai_reviews")).toEqual([
      expect.objectContaining({
        provider: "anthropic",
        model: "claude-test",
        finding_count: 2,
        rejected_finding_count: 4,
        request_count: 7,
        unreported_request_count: 1,
        input_tokens: "5000000000",
        output_tokens: "300",
      }),
    ]);
  });

  it("is stored without an AI review when no model was asked, and with a failed one", async () => {
    await send(buildReport({ ai: undefined }));
    expect((await counts())[3]).toBe(0);

    const ai = {
      ...(buildReport()["ai"] as object),
      status: "failed",
      failureReason: "provider-error",
      errorName: "ProviderHttp429",
      inputTokens: undefined,
      outputTokens: undefined,
    };
    const failed = await send(buildReport({ ai }), { token: tokenFor({ run_attempt: "2" }) });

    expect(failed.status).toBe(201);
    expect(await rows("SELECT failure_reason, error_name, input_tokens FROM ai_reviews")).toEqual([
      { failure_reason: "provider-error", error_name: "ProviderHttp429", input_tokens: null },
    ]);
  });

  it("stores a confidence too small for the column as zero", async () => {
    const [finding] = buildReport()["findings"] as object[];

    const response = await send(buildReport({ findings: [{ ...finding, confidence: 1e-300 }] }));

    expect(response.status).toBe(201);
    expect(await rows("SELECT confidence FROM findings")).toEqual([{ confidence: 0 }]);
  });

  it("is shown to its own installation as a runner's, in lists and on its own page", async () => {
    await send();
    const cookie = await signInAs([{ id: OURS.installationId, isOwner: false }]);

    const list = await request(app).get("/api/reviews").set("Cookie", cookie);
    const [review] = (list.body as { reviews: { id: string; source: string }[] }).reviews;
    const details = await request(app)
      .get(`/api/reviews/${review?.id ?? ""}`)
      .set("Cookie", cookie);

    expect(review?.source).toBe("runner");
    expect(details.body).toMatchObject({ source: "runner", findingCount: 2, aiFindingCount: 2 });
  });

  it("is logged by identifiers and outcome only", async () => {
    const token = tokenFor();

    await send(buildReport(), { token });
    await send(buildReport(), { token });
    await send(buildReport({ title: "TITLE-CANARY" }), { token });

    const fields = { repositoryId: 2002, runId: 987654321, runAttempt: 1 };
    expect(logger.entries).toEqual(
      ["stored", "duplicate", "invalid"].map((outcome) => ({
        level: "info",
        message: "Runner report answered",
        fields: { ...fields, outcome },
      })),
    );
    for (const canary of [token, token.split(".")[2] ?? "", "CANARY", "acme", "widgets"]) {
      expect(logger.text()).not.toContain(canary);
    }
  });
});

describe("a replayed report", () => {
  it("is refused when the same token and body are sent again, and changes nothing", async () => {
    const token = tokenFor();
    const body = buildReport();
    await send(body, { token });
    const before = await counts();

    const replay = await send(body, { token });

    expect(replay.status).toBe(409);
    expect(replay.body).toEqual({ error: "already_reported" });
    expect(await counts()).toEqual(before);
  });

  it("is refused when the same token brings another body, and the first stays", async () => {
    const token = tokenFor();
    await send(buildReport(), { token });
    const before = await rows("SELECT * FROM reviews");

    const replay = await send(buildReport({ findings: [], comment: "none" }), { token });

    expect(replay.status).toBe(409);
    expect(await rows("SELECT * FROM reviews")).toEqual(before);
  });

  it("is refused under a new token for the same attempt of the same run", async () => {
    await send();

    expect((await send(buildReport(), { token: tokenFor({ jti: "another" }) })).status).toBe(409);
  });

  it("is stored once when ten arrive at the same moment", async () => {
    const token = tokenFor();

    const answers = await Promise.all(
      Array.from({ length: 10 }, () => send(buildReport(), { token })),
    );

    expect(answers.map((answer) => answer.status).sort()).toEqual([
      201,
      ...Array.from({ length: 9 }, () => 409),
    ]);
    expect(await counts()).toEqual([1, 2, 2, 1, 1]);
  });

  it("does not stop another attempt, another run or another repository", async () => {
    await send();

    for (const claims of [{ run_attempt: "2" }, { run_id: "987654322" }, claimsOf(THEIRS)]) {
      expect((await send(buildReport(), { token: tokenFor(claims) })).status).toBe(201);
    }
  });
});

describe("a forged report", () => {
  it.each<[string, () => string | null]>([
    ["no token", () => null],
    ["a garbage token", () => "garbage"],
    [
      "a token signed by someone else",
      () => signToken(attacker, buildClaims(PUBLIC_URL, Date.now()), { kid: github.keyId }),
    ],
    [
      "a token for another service",
      () => signToken(github, buildClaims("https://other.example", Date.now())),
    ],
    ["a token of a push", () => tokenFor({ event_name: "push", ref: "refs/heads/main" })],
  ])("is refused with %s, without a look at its body", async (_what, token) => {
    const valid = await send(buildReport(), { token: token() });
    const invalid = await send({ nonsense: true }, { token: token() });
    const huge = await send({ filler: "x".repeat(MAX_RUNNER_REPORT_BYTES) }, { token: token() });

    for (const response of [valid, invalid, huge]) {
      expect(response.status).toBe(401);
      expect(response.body).toEqual({ error: "unauthenticated" });
    }
    expect(await counts()).toEqual(NOTHING);
  });

  it("is refused when its token comes under another scheme", async () => {
    const response = await request(app)
      .post("/runner/reports")
      .set("Authorization", `Basic ${tokenFor()}`)
      .send(buildReport());

    expect(response.status).toBe(401);
  });

  it("logs which check failed, and nothing of the token", async () => {
    await send(buildReport(), { token: "TOKEN-CANARY" });

    expect(logger.entries).toEqual([
      {
        level: "info",
        message: "Runner report refused: its token was not accepted",
        fields: { outcome: "unauthenticated", reason: "malformed" },
      },
    ]);
  });
});

describe("a report that reaches for another account", () => {
  it.each<[string, Record<string, unknown>]>([
    ["repositoryId", { repositoryId: THEIRS.repositoryId }],
    ["repository_id", { repository_id: String(THEIRS.repositoryId) }],
    ["repository", { repository: { id: 3003, owner: "rival", name: "secrets" } }],
    ["owner", { owner: "rival" }],
    ["installationId", { installationId: THEIRS.installationId }],
    ["pullRequestNumber", { pullRequestNumber: 1 }],
    ["runId", { runId: 1 }],
    ["source", { source: "hosted" }],
  ])("cannot name one in its body: %s", async (_field, extra) => {
    expect((await send(buildReport(extra))).status).toBe(422);
    expect(await counts()).toEqual(NOTHING);
  });

  it("is stored under the token's repository, never another", async () => {
    await send();

    expect(await rows("SELECT DISTINCT repository_id FROM reviews")).toEqual([
      { repository_id: String(OURS.repositoryId) },
    ]);
  });

  it.each<[string, Claims]>([
    ["their ID with our name", { repository_id: String(THEIRS.repositoryId) }],
    ["our ID with their name", { repository: "rival/secrets", repository_owner: "rival" }],
    ["our ID with another name, as after a rename", { repository: "acme/renamed" }],
    [
      "our ID with another owner, as after a transfer",
      {
        repository: "newco/widgets",
        repository_owner: "newco",
      },
    ],
    ["our name in other letters", { repository: "acme/Widgets" }],
    ["a repository the service never saw", { repository_id: "777" }],
  ])("is answered 404 for a token with %s", async (_what, claims) => {
    const response = await send(buildReport(), { token: tokenFor(claims) });

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "not_found" });
    expect(await counts()).toEqual(NOTHING);
  });

  it("is answered the same 404 when its installation has reporting off, or never chose", async () => {
    await store.setEnabled(OURS.installationId, false, USER_ID);
    const off = await send();
    await test.database.query("DELETE FROM installation_settings WHERE installation_id = $1", [
      OURS.installationId,
    ]);
    const never = await send();

    for (const response of [off, never]) {
      expect(response.status).toBe(404);
      expect(response.body).toEqual({ error: "not_found" });
    }
    expect(await counts()).toEqual(NOTHING);
  });

  it("cannot be read by a session of another installation", async () => {
    await send();
    const [review] = await rows("SELECT id FROM reviews");
    const cookie = await signInAs([{ id: THEIRS.installationId, isOwner: true }]);
    const get = (path: string): Promise<TestResponse> =>
      request(app).get(path).set("Cookie", cookie);

    expect((await get(`/api/reviews/${String(review?.["id"])}`)).status).toBe(404);
    expect((await get(`/api/repositories/${OURS.repositoryId}/reviews`)).status).toBe(404);
    expect((await get("/api/reviews")).body).toEqual({ reviews: [], nextCursor: null });
    expect((await get("/api/overview")).body).toMatchObject({ reviewCount: 0, recentReviews: [] });
  });
});

describe("a body that cannot be a report", () => {
  it("is answered 413 above 256 KB", async () => {
    const response = await send({ filler: "x".repeat(MAX_RUNNER_REPORT_BYTES) });

    expect(response.status).toBe(413);
    expect(response.body).toEqual({ error: "payload_too_large" });
    expect(logger.text()).toContain("too-large");
  });

  it.each([
    ["another content type", JSON.stringify({ a: 1 }), "text/plain"],
    ["a form", "a=1", "application/x-www-form-urlencoded"],
    ["text that is not JSON", "{ BODY-CANARY", "application/json"],
    ["a character set that is not Unicode", "{}", "application/json; charset=latin1"],
  ])("is answered 415 for %s", async (_what, text, contentType) => {
    const response = await sendRaw(text, contentType);

    expect(response.status).toBe(415);
    expect(response.body).toEqual({ error: "unsupported_media_type" });
    expect(logger.text()).not.toContain("BODY-CANARY");
  });

  it("is answered 415 when there is none", async () => {
    const response = await request(app)
      .post("/runner/reports")
      .set("Authorization", `Bearer ${tokenFor()}`);

    expect(response.status).toBe(415);
  });

  it("is not inflated", async () => {
    const response = await request(app)
      .post("/runner/reports")
      .set("Authorization", `Bearer ${tokenFor()}`)
      .set("Content-Type", "application/json")
      .set("Content-Encoding", "gzip")
      .serialize((value: unknown) => value as string)
      .send(gzipSync(JSON.stringify(buildReport())));

    expect(response.status).toBe(415);
  });

  const withFinding = (extra: object): Record<string, unknown> => {
    const [finding] = buildReport()["findings"] as object[];
    return { findings: [{ ...finding, ...extra }] };
  };
  const [rule] = buildReport()["rules"] as object[];
  const ai = buildReport()["ai"] as object;

  it.each<[string, () => unknown]>([
    ["an unknown field", () => buildReport({ title: "T" })],
    [
      "the text of AI suggestions",
      () => buildReport({ ai: { ...ai, suggestions: [{ message: "SUGGESTION" }] } }),
    ],
    ["a diff on a finding", () => buildReport(withFinding({ patch: "+x" }))],
    ["JSON that is not an object", () => [1]],
    ["a start more than a day ago", () => buildReport({ startedAt: ago(24 * HOUR_MS + 5_000) })],
    [
      "an end more than five minutes ahead",
      () => buildReport({ completedAt: ago(-(5 * 60 * SECOND_MS + 5_000)) }),
    ],
    ["an end before its start", () => buildReport({ completedAt: ago(HOUR_MS) })],
    ["a rule listed twice", () => buildReport({ rules: [rule, rule] })],
    ["a line without a file", () => buildReport(withFinding({ filePath: undefined }))],
    ["a line too large to store", () => buildReport(withFinding({ line: 2_147_483_648 }))],
    ["a NUL character in a message", () => buildReport(withFinding({ message: "a\0b" }))],
    [
      "half a surrogate pair in evidence",
      () => buildReport(withFinding({ evidence: [{ label: "L", value: "\ud800" }] })),
    ],
  ])("is answered 422 for %s", async (_what, body) => {
    const response = await send(body());

    expect(response.status).toBe(422);
    expect(response.body).toEqual({ error: "invalid_report" });
    expect(await counts()).toEqual(NOTHING);
  });

  it("is accepted at the edges of the time it may cover", async () => {
    const response = await send(
      buildReport({
        startedAt: ago(24 * HOUR_MS - 30 * SECOND_MS),
        completedAt: ago(-4 * 60 * SECOND_MS),
      }),
    );

    expect(response.status).toBe(201);
  });
});

describe("the endpoint", () => {
  it("answers 429 once an address has sent too many, before it looks at a token", async () => {
    const limited = buildApp({ rateLimit: 2 });
    await send(buildReport(), { target: limited, token: "garbage" });
    await send(buildReport(), { target: limited, token: "garbage" });

    const response = await send(buildReport(), { target: limited });

    expect(response.status).toBe(429);
    expect(response.body).toEqual({ error: "rate_limited" });
    expect(await counts()).toEqual(NOTHING);
  });

  it("does not exist when the feature is off, and neither do its settings", async () => {
    const off = buildApp({ withReports: false });
    const cookie = await signInAs([{ id: OURS.installationId, isOwner: true }]);

    const report = await send(buildReport(), { target: off });
    const list = await request(off).get("/api/runner-reports").set("Cookie", cookie);
    const put = await request(off)
      .put(`/api/installations/${OURS.installationId}/runner-reports`)
      .set("Cookie", cookie)
      .set("Origin", PUBLIC_URL)
      .set("X-PR-Buddy-Request", "1")
      .send({ enabled: true });

    for (const response of [report, list, put]) {
      expect(response.status).toBe(404);
      expect(response.body).toEqual({ error: "not_found" });
    }
    expect(await counts()).toEqual(NOTHING);
  });

  it("answers 500 and says nothing when the database fails", async () => {
    store = {
      ...store,
      save: () => Promise.reject(new Error("the database is away")),
    };

    const response = await send(buildReport(), { target: buildApp() });

    expect(response.status).toBe(500);
    expect(response.body).toEqual({ error: "internal_error" });
  });
});

describe("the owner's switch", () => {
  const MEMBER_ONLY = 1002;

  interface PutOptions {
    cookie?: string;
    origin?: string | null;
    header?: string | null;
  }

  let owner: string;

  function put(
    installationId: number | string,
    body: unknown,
    options: PutOptions = {},
  ): Promise<TestResponse> {
    const call = request(app)
      .put(`/api/installations/${installationId}/runner-reports`)
      .set("Cookie", options.cookie ?? owner);
    const origin = options.origin === undefined ? PUBLIC_URL : options.origin;
    if (origin !== null) {
      void call.set("Origin", origin);
    }
    const header = options.header === undefined ? "1" : options.header;
    if (header !== null) {
      void call.set("X-PR-Buddy-Request", header);
    }
    return call.send(body as object);
  }

  const settings = (): Promise<Record<string, unknown>[]> =>
    rows(
      "SELECT installation_id, runner_reports FROM installation_settings ORDER BY installation_id",
    );
  const audit = (): Promise<Record<string, unknown>[]> =>
    rows("SELECT installation_id, user_id, action FROM audit_events ORDER BY id");

  beforeEach(async () => {
    await test.database.query("TRUNCATE installation_settings");
    await store.setEnabled(THEIRS.installationId, true, 1);
    await test.database.query("TRUNCATE audit_events");
    owner = await signInAs([
      { id: OURS.installationId, isOwner: true },
      { id: MEMBER_ONLY, isOwner: false },
    ]);
  });

  it("is off at first, and lists only the session's installations", async () => {
    const response = await request(app).get("/api/runner-reports").set("Cookie", owner);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      installations: [
        { installationId: 1001, account: "account-1001", enabled: false, canChange: true },
        { installationId: 1002, account: "account-1002", enabled: false, canChange: false },
      ],
    });
  });

  it("lets reports in when it is turned on, and keeps them out again when it is off", async () => {
    expect((await send()).status).toBe(404);

    const on = await put(OURS.installationId, { enabled: true });
    expect(on.status).toBe(200);
    expect(on.body).toEqual({
      installationId: 1001,
      account: "account-1001",
      enabled: true,
      canChange: true,
    });
    expect((await send()).status).toBe(201);

    expect((await put(OURS.installationId, { enabled: false })).body).toMatchObject({
      enabled: false,
    });
    expect((await send(buildReport(), { token: tokenFor({ run_id: "5" }) })).status).toBe(404);
  });

  it("writes each change to the audit table, and only changes", async () => {
    for (const enabled of [false, true, true, false, false, true]) {
      await put(OURS.installationId, { enabled });
    }

    const row = { installation_id: "1001", user_id: String(USER_ID) };
    expect(await audit()).toEqual([
      { ...row, action: "runner-reports-enabled" },
      { ...row, action: "runner-reports-disabled" },
      { ...row, action: "runner-reports-enabled" },
    ]);
    expect(logger.entries[0]).toEqual({
      level: "info",
      message: "Runner reports setting saved",
      fields: { installationId: 1001, userId: USER_ID, enabled: false },
    });
  });

  it.each<[string, () => Promise<TestResponse>, number, string]>([
    ["someone who is not an owner", () => put(MEMBER_ONLY, { enabled: true }), 403, "not_owner"],
    [
      "an installation the session does not hold",
      () => put(THEIRS.installationId, { enabled: false }),
      404,
      "not_found",
    ],
    ["an installation that does not exist", () => put(5, { enabled: true }), 404, "not_found"],
    ["something that is not an ID", () => put("x", { enabled: true }), 404, "not_found"],
    ["no Origin", () => put(1001, { enabled: true }, { origin: null }), 403, "forbidden"],
    [
      "another site's Origin",
      () => put(1001, { enabled: true }, { origin: "https://attacker.example" }),
      403,
      "forbidden",
    ],
    ["no request header", () => put(1001, { enabled: true }, { header: null }), 403, "forbidden"],
    ["no session", () => put(1001, { enabled: true }, { cookie: "" }), 401, "unauthenticated"],
    ["text for the value", () => put(1001, { enabled: "true" }), 400, "invalid_input"],
    ["an unknown field", () => put(1001, { enabled: true, all: true }), 400, "invalid_input"],
    ["an empty body", () => put(1001, {}), 400, "invalid_input"],
    [
      "a body above 16 KB",
      () => put(1001, { enabled: true, x: "x".repeat(16 * 1_024) }),
      413,
      "payload_too_large",
    ],
  ])("refuses %s, and changes nothing", async (_what, attempt, status, error) => {
    const response = await attempt();

    expect(response.status).toBe(status);
    expect(response.body).toEqual({ error });
    expect(await settings()).toEqual([{ installation_id: "9009", runner_reports: true }]);
    expect(await audit()).toEqual([]);
  });

  it("is not readable without a session", async () => {
    expect((await request(app).get("/api/runner-reports")).status).toBe(401);
  });
});

describe("what removes a stored report", () => {
  it("goes with its installation, and so does the switch; others stay", async () => {
    await send();
    await send(buildReport(), { token: tokenFor(claimsOf(THEIRS)) });

    await createPostgresInstallationStore(test.database).apply({
      kind: "removed",
      installationId: OURS.installationId,
    });

    expect(await rows("SELECT installation_id FROM installation_settings")).toEqual([
      { installation_id: String(THEIRS.installationId) },
    ]);
    expect(await rows("SELECT repository_id FROM runner_reports")).toEqual([
      { repository_id: String(THEIRS.repositoryId) },
    ]);
    expect((await send(buildReport(), { token: tokenFor({ run_id: "5" }) })).status).toBe(404);
  });

  it.each<["suspended" | "repositories-removed"]>([["suspended"], ["repositories-removed"]])(
    "keeps the switch when the installation is only changed: %s",
    async (kind) => {
      await createPostgresInstallationStore(test.database).apply(
        kind === "suspended"
          ? { kind, installationId: OURS.installationId }
          : { kind, installationId: OURS.installationId, repositoryIds: [OURS.repositoryId] },
      );

      expect(await rows("SELECT installation_id FROM installation_settings")).toHaveLength(2);
    },
  );

  it("is deleted after the retention period, like a hosted review", async () => {
    await send();
    await test.database.query(
      "UPDATE reviews SET started_at = now() - interval '40 days', completed_at = now() - interval '40 days'",
    );

    await deleteExpiredData(test.database, { retentionDays: 30 });

    expect(await counts()).toEqual(NOTHING);
  });
});
