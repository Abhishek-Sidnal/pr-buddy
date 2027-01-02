import type { Queryable } from "../../database/database.js";
import { toBigintArrayLiteral } from "../auth/postgres-session-store.js";
import type { ReviewSource } from "../reviews/review-store.js";
import { MAX_USAGE_ROWS, USAGE_DAYS, type Usage, type UsageFigures } from "./history-store.js";

/**
 * A sum held to what JavaScript can hold. A run may report any token count up to that, and one
 * absurd report must not make the page unreadable. Not `LEAST`, which skips a NULL and would
 * turn a number nobody recorded into the largest there is.
 */
function boundedSum(column: "a.input_tokens" | "a.output_tokens"): string {
  const limit = String(Number.MAX_SAFE_INTEGER);
  return `CASE WHEN sum(${column}) > ${limit} THEN ${limit} ELSE sum(${column}) END`;
}

/**
 * What every usage query adds up. A sum is NULL when no review in it recorded the number, which
 * is not zero.
 */
const FIGURES = `
  r.source,
  count(*) AS ai_review_count,
  count(*) FILTER (WHERE a.request_count IS NULL) AS unrecorded_review_count,
  sum(a.request_count) AS request_count,
  sum(a.unreported_request_count) AS unreported_request_count,
  ${boundedSum("a.input_tokens")} AS input_tokens,
  ${boundedSum("a.output_tokens")} AS output_tokens`;

/**
 * The reviews a usage query may read: of the given installations (`$1`), within the last days
 * (`$2`), and only those in which a model was asked. A review that sent nothing has a row too.
 */
const COUNTED_REVIEWS = `
  FROM ai_reviews a
  JOIN reviews r ON r.id = a.review_id
  JOIN repositories p ON p.id = r.repository_id
  WHERE p.installation_id = ANY($1::bigint[])
    AND r.started_at >= now() - make_interval(days => $2)
    AND (a.request_count > 0 OR (a.request_count IS NULL AND a.status <> 'skipped'))`;

const MOST_TOKENS_FIRST = `sum(a.input_tokens) + sum(a.output_tokens) DESC NULLS LAST, count(*) DESC`;

/** PostgreSQL returns counts and sums as text. */
interface FiguresRow {
  readonly source: ReviewSource;
  readonly ai_review_count: string;
  readonly unrecorded_review_count: string;
  readonly request_count: string | null;
  readonly unreported_request_count: string | null;
  readonly input_tokens: string | null;
  readonly output_tokens: string | null;
}

const toNumber = (value: string | null): number | null => (value === null ? null : Number(value));

function toFigures(row: FiguresRow): UsageFigures {
  return {
    source: row.source,
    aiReviewCount: Number(row.ai_review_count),
    unrecordedReviewCount: Number(row.unrecorded_review_count),
    requestCount: toNumber(row.request_count),
    unreportedRequestCount: toNumber(row.unreported_request_count),
    inputTokens: toNumber(row.input_tokens),
    outputTokens: toNumber(row.output_tokens),
  };
}

/** Adds up what AI reviews used, for the given installations only. */
export async function readUsage(
  database: Queryable,
  installationIds: readonly number[],
): Promise<Usage> {
  const period = [toBigintArrayLiteral(installationIds), USAGE_DAYS];

  const totals = await database.query<FiguresRow>(
    `SELECT ${FIGURES} ${COUNTED_REVIEWS} GROUP BY r.source ORDER BY r.source`,
    period,
  );
  const byDay = await database.query<FiguresRow & { day: string }>(
    `SELECT to_char(r.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, ${FIGURES}
     ${COUNTED_REVIEWS}
     GROUP BY day, r.source
     ORDER BY day DESC, r.source`,
    period,
  );
  const byRepository = await database.query<
    FiguresRow & { id: string; owner: string; name: string }
  >(
    `SELECT p.id, p.owner, p.name, ${FIGURES}
     ${COUNTED_REVIEWS}
     GROUP BY p.id, r.source
     ORDER BY ${MOST_TOKENS_FIRST}, p.id, r.source
     LIMIT $3`,
    [...period, MAX_USAGE_ROWS],
  );
  const byModel = await database.query<FiguresRow & { provider: string; model: string }>(
    `SELECT a.provider, a.model, ${FIGURES}
     ${COUNTED_REVIEWS}
     GROUP BY a.provider, a.model, r.source
     ORDER BY ${MOST_TOKENS_FIRST}, a.provider, a.model, r.source
     LIMIT $3`,
    [...period, MAX_USAGE_ROWS],
  );

  return {
    days: USAGE_DAYS,
    maxRows: MAX_USAGE_ROWS,
    totals: totals.rows.map(toFigures),
    byDay: byDay.rows.map((row) => ({ day: row.day, ...toFigures(row) })),
    byRepository: byRepository.rows.map((row) => ({
      repository: { id: Number(row.id), owner: row.owner, name: row.name },
      ...toFigures(row),
    })),
    byModel: byModel.rows.map((row) => ({
      provider: row.provider,
      model: row.model,
      ...toFigures(row),
    })),
  };
}
