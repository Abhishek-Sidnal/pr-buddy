import type { Express } from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { migrate } from "../../src/database/migrate.js";
import { createPostgresSessionStore } from "../../src/modules/auth/postgres-session-store.js";
import type { SessionStore } from "../../src/modules/auth/session-store.js";
import { createInMemoryDeliveryStore } from "../../src/modules/github/delivery-store.js";
import {
  MAX_USAGE_ROWS,
  USAGE_DAYS,
  type Usage,
  type UsageFigures,
} from "../../src/modules/history/history-store.js";
import { createPostgresHistoryStore } from "../../src/modules/history/postgres-history-store.js";
import { createReviewQueue } from "../../src/modules/reviews/review-queue.js";
import { createReviewService } from "../../src/modules/reviews/review.service.js";
import { FakeGitHub } from "../helpers/fake-github.js";
import { createRecordingLogger } from "../helpers/recording-logger.js";
import { createTestDatabase, type TestDatabase } from "../helpers/test-database.js";

const PUBLIC_URL = "http://localhost:3000";
const OURS = 1001;
const THEIRS = 9009;
const WIDGETS = 2002;
const GADGETS = 2003;
const SECRETS = 3003;

let test: TestDatabase;
let sessions: SessionStore;
let app: Express;

interface Seed {
  readonly repositoryId?: number;
  readonly source?: "hosted" | "runner";
  readonly daysAgo?: number;
  readonly provider?: string;
  readonly model?: string;
  readonly status?: "completed" | "skipped" | "failed";
  readonly requests?: number | null;
  readonly unreported?: number | null;
  readonly tokens?: readonly [input: number, output: number] | null;
}

/** The start of a UTC day, so that the day a review falls on is known. */
function dayStart(daysAgo: number): Date {
  const date = new Date();
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() - daysAgo);
  return date;
}
const dayOf = (daysAgo: number): string => dayStart(daysAgo).toISOString().slice(0, 10);

/** Stores one AI review, with a finding whose text and file must never reach the answer. */
async function seed(options: Seed = {}): Promise<void> {
  const { requests = 1, unreported = 0, tokens = [100, 10], status = "completed" } = options;
  const startedAt = dayStart(options.daysAgo ?? 0);
  const inserted = await test.database.query<{ id: string }>(
    `INSERT INTO reviews (repository_id, pull_request_number, status, comment_action, source, started_at,
                          completed_at, finding_count)
     VALUES ($1, 7, 'completed', 'created', $2, $3, $3, 1) RETURNING id`,
    [options.repositoryId ?? WIDGETS, options.source ?? "hosted", startedAt],
  );
  const id = inserted.rows[0]?.id ?? "";
  await test.database.query(
    `INSERT INTO findings (review_id, position, rule_id, severity, confidence, message, file_path,
                           evidence)
     VALUES ($1, 0, 'RULE-CANARY', 'low', 1, 'MESSAGE-CANARY', 'src/FILE-CANARY.ts', '[]')`,
    [id],
  );
  await test.database.query(
    `INSERT INTO ai_reviews (review_id, provider, model, status, failure_reason, error_name,
                             duration_ms, request_count, unreported_request_count, input_tokens,
                             output_tokens)
     VALUES ($1, $2, $3, $4, $5, $6, 5, $7, $8, $9, $10)`,
    [
      id,
      options.provider ?? "anthropic",
      options.model ?? "model-a",
      status,
      status === "failed" ? "provider-error" : null,
      status === "failed" ? "ErrorNameCanary" : null,
      requests,
      unreported,
      tokens?.[0] ?? null,
      tokens?.[1] ?? null,
    ],
  );
}

async function signIn(installationIds: readonly number[]): Promise<string> {
  const token = await sessions.create({
    userId: 1,
    login: "octocat",
    installationIds,
    installations: installationIds.map((id) => ({ id, account: `account-${id}`, isOwner: false })),
  });
  return `prbuddy_session=${token}`;
}

async function usageFor(installationIds: readonly number[] = [OURS]): Promise<Usage> {
  const response = await request(app)
    .get("/api/usage")
    .set("Cookie", await signIn(installationIds));
  expect(response.status).toBe(200);
  return response.body as Usage;
}

function figures(
  source: "hosted" | "runner",
  reviews: number,
  requests: number | null,
  input: number | null,
  output: number | null,
  rest: Partial<UsageFigures> = {},
): UsageFigures {
  return {
    source,
    aiReviewCount: reviews,
    unrecordedReviewCount: 0,
    requestCount: requests,
    unreportedRequestCount: requests === null ? null : 0,
    inputTokens: input,
    outputTokens: output,
    ...rest,
  };
}

beforeAll(async () => {
  test = await createTestDatabase();
  await migrate(test.database);
  sessions = createPostgresSessionStore(test.database);
  const logger = createRecordingLogger();
  app = createApp({
    webhookSecret: "0123456789abcdef-webhook-secret",
    deliveryStore: createInMemoryDeliveryStore(),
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
      webRoot: ".",
      authRateLimit: 1_000,
      apiRateLimit: 1_000,
    },
  });
});

afterAll(async () => {
  await test.destroy();
});

beforeEach(async () => {
  await test.database.query("TRUNCATE repositories, sessions CASCADE");
  await test.database.query(
    `INSERT INTO repositories (id, installation_id, owner, name)
     VALUES ($1, $4, 'acme', 'widgets'), ($2, $4, 'acme', 'gadgets'), ($3, $5, 'rival', 'secrets')`,
    [WIDGETS, GADGETS, SECRETS, OURS, THEIRS],
  );
});

describe("GET /api/usage", () => {
  it("needs a session", async () => {
    expect((await request(app).get("/api/usage")).status).toBe(401);
  });

  it("adds up by source, day, repository and model", async () => {
    await seed({ tokens: [100, 10] });
    await seed({ tokens: [200, 20], requests: 1 });
    await seed({ repositoryId: GADGETS, daysAgo: 2, tokens: [5, 1], provider: "openai" });
    await seed({ source: "runner", requests: 9, unreported: 2, tokens: [5_000, 400] });
    await seed({ source: "runner", daysAgo: 2, requests: 4, tokens: [1_000, 50], model: "b" });

    const usage = await usageFor();

    expect(usage).toEqual({
      days: USAGE_DAYS,
      maxRows: MAX_USAGE_ROWS,
      totals: [
        figures("hosted", 3, 3, 305, 31),
        figures("runner", 2, 13, 6_000, 450, { unreportedRequestCount: 2 }),
      ],
      byDay: [
        { day: dayOf(0), ...figures("hosted", 2, 2, 300, 30) },
        { day: dayOf(0), ...figures("runner", 1, 9, 5_000, 400, { unreportedRequestCount: 2 }) },
        { day: dayOf(2), ...figures("hosted", 1, 1, 5, 1) },
        { day: dayOf(2), ...figures("runner", 1, 4, 1_000, 50) },
      ],
      // The most tokens first.
      byRepository: [
        {
          repository: { id: WIDGETS, owner: "acme", name: "widgets" },
          ...figures("runner", 2, 13, 6_000, 450, { unreportedRequestCount: 2 }),
        },
        {
          repository: { id: WIDGETS, owner: "acme", name: "widgets" },
          ...figures("hosted", 2, 2, 300, 30),
        },
        {
          repository: { id: GADGETS, owner: "acme", name: "gadgets" },
          ...figures("hosted", 1, 1, 5, 1),
        },
      ],
      byModel: [
        {
          provider: "anthropic",
          model: "model-a",
          ...figures("runner", 1, 9, 5_000, 400, { unreportedRequestCount: 2 }),
        },
        { provider: "anthropic", model: "b", ...figures("runner", 1, 4, 1_000, 50) },
        { provider: "anthropic", model: "model-a", ...figures("hosted", 2, 2, 300, 30) },
        { provider: "openai", model: "model-a", ...figures("hosted", 1, 1, 5, 1) },
      ],
    });
  });

  it("counts only the installations of the session", async () => {
    await seed({ tokens: [100, 10] });
    await seed({ repositoryId: SECRETS, tokens: [7, 3], provider: "rival-ai" });

    const ours = await usageFor([OURS]);
    const theirs = await usageFor([THEIRS]);
    const both = await usageFor([OURS, THEIRS]);
    const none = await usageFor([]);

    expect(ours.totals).toEqual([figures("hosted", 1, 1, 100, 10)]);
    expect(JSON.stringify(ours)).not.toContain("rival");
    expect(JSON.stringify(ours)).not.toContain(String(SECRETS));
    expect(theirs.totals).toEqual([figures("hosted", 1, 1, 7, 3)]);
    expect(JSON.stringify(theirs)).not.toContain("acme");
    expect(both.totals).toEqual([figures("hosted", 2, 2, 107, 13)]);
    expect(both.byRepository).toHaveLength(2);
    expect(none).toMatchObject({ totals: [], byDay: [], byRepository: [], byModel: [] });
  });

  it("leaves out what is older than the period", async () => {
    await seed({ daysAgo: USAGE_DAYS - 1, tokens: [1, 1] });
    await seed({ daysAgo: USAGE_DAYS + 1, tokens: [1_000, 1_000] });

    const usage = await usageFor();

    expect(usage.totals).toEqual([figures("hosted", 1, 1, 1, 1)]);
    expect(usage.byDay.map(({ day }) => day)).toEqual([dayOf(USAGE_DAYS - 1)]);
  });

  it("says how many reviews have no recorded request count, and does not add them as zero", async () => {
    await seed({ daysAgo: 1, requests: null, unreported: null, tokens: null });
    await seed({ requests: null, unreported: null, tokens: [50, 5] });
    await seed({ requests: 3, unreported: 3, tokens: null });

    const usage = await usageFor();

    expect(usage.totals).toEqual([
      figures("hosted", 3, 3, 50, 5, { unrecordedReviewCount: 2, unreportedRequestCount: 3 }),
    ]);
    expect(usage.byDay[1]).toEqual({
      day: dayOf(1),
      ...figures("hosted", 1, null, null, null, { unrecordedReviewCount: 1 }),
    });
  });

  it("counts a failed review that asked a model, and none that asked nothing", async () => {
    await seed({ status: "failed", unreported: 1, tokens: null });
    await seed({ status: "failed", requests: 0, tokens: null, provider: "installation-key" });
    await seed({ status: "skipped", requests: 0, tokens: null });
    await seed({ status: "skipped", requests: null, unreported: null, tokens: null });

    expect((await usageFor()).totals).toEqual([
      figures("hosted", 1, 1, null, null, { unreportedRequestCount: 1 }),
    ]);
  });

  it("lists a limited number of repositories and models, and still totals all of them", async () => {
    const count = MAX_USAGE_ROWS + 3;
    await test.database.query(
      `INSERT INTO repositories (id, installation_id, owner, name)
       SELECT 5000 + n, $1, 'acme', 'repository-' || n FROM generate_series(1, $2::int) n`,
      [OURS, count],
    );
    for (let n = 1; n <= count; n += 1) {
      await seed({ repositoryId: 5_000 + n, model: `model-${n}`, tokens: [n, 0] });
    }

    const usage = await usageFor();

    expect(usage.byRepository).toHaveLength(MAX_USAGE_ROWS);
    expect(usage.byModel).toHaveLength(MAX_USAGE_ROWS);
    expect(usage.byRepository[0]?.repository.name).toBe(`repository-${count}`);
    expect(usage.byModel[0]?.model).toBe(`model-${count}`);
    expect(usage.totals[0]?.aiReviewCount).toBe(count);
  });

  it("keeps a sum of absurd reports to a number JavaScript can hold", async () => {
    await seed({ source: "runner", tokens: [Number.MAX_SAFE_INTEGER, 1] });
    await seed({ source: "runner", tokens: [Number.MAX_SAFE_INTEGER, 1] });

    expect((await usageFor()).totals[0]).toMatchObject({
      inputTokens: Number.MAX_SAFE_INTEGER,
      outputTokens: 2,
    });
  });

  it("holds no finding, file, pull request or error name, and no amount of money", async () => {
    await seed();
    await seed({ status: "failed" });

    const text = JSON.stringify(await usageFor());

    expect(text).not.toMatch(/canary/i);
    expect(text).not.toMatch(/pullRequest|cost|price|amount/i);
  });
});
