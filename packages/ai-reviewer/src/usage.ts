import { z } from "zod";
import { MAX_PRICE_PER_MILLION, TOKENS_PER_PRICE } from "./limits.js";

const countSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

/** Token counts as a provider reports them for one reply: both numbers, or none. */
export const tokenUsageSchema = z.object({ inputTokens: countSchema, outputTokens: countSchema });

export type AiUsage = Readonly<z.infer<typeof tokenUsageSchema>>;

/**
 * What a review asked of a model. Every number is counted here or read from the provider's
 * reply envelope, never from text a model wrote (D-124).
 */
export const aiReviewUsageSchema = z.object({
  /** Requests made to the model, failed ones included. */
  requests: countSchema,
  /** Requests for which no token count is known. `tokens` does not cover them. */
  unreportedRequests: countSchema,
  /** Summed over the other requests. Absent when none was counted: that is not zero. */
  tokens: tokenUsageSchema.optional(),
});

export type AiReviewUsage = Readonly<z.infer<typeof aiReviewUsageSchema>>;

/** The usage of a review that asked nothing. */
export const NO_USAGE: AiReviewUsage = { requests: 0, unreportedRequests: 0 };

const replyWithUsageSchema = z.object({ usage: tokenUsageSchema });

/**
 * The usage of one request, from whatever the provider returned. The reply itself may be
 * unusable and still say what it cost; with no reply, or no valid count, it is unreported.
 */
export function usageOfRequest(reply: unknown): AiReviewUsage {
  const parsed = replyWithUsageSchema.safeParse(reply);
  return parsed.success
    ? { requests: 1, unreportedRequests: 0, tokens: parsed.data.usage }
    : { requests: 1, unreportedRequests: 1 };
}

function addTokens(a: AiUsage | undefined, b: AiUsage | undefined): AiUsage | undefined {
  if (a === undefined || b === undefined) {
    return a ?? b;
  }
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
  };
}

/** Adds up two parts of a review: two requests, or two passes over the same pull request. */
export function addUsage(a: AiReviewUsage, b: AiReviewUsage): AiReviewUsage {
  const tokens = addTokens(a.tokens, b.tokens);
  return {
    requests: a.requests + b.requests,
    unreportedRequests: a.unreportedRequests + b.unreportedRequests,
    ...(tokens === undefined ? {} : { tokens }),
  };
}

/** A price as a person writes it: digits, and at most six decimals. No sign, unit or exponent. */
const priceSchema = z
  .string()
  .regex(/^\d{1,6}(?:\.\d{1,6})?$/, "must be a plain decimal number")
  .transform(Number)
  .pipe(z.number().max(MAX_PRICE_PER_MILLION));

/** What a million tokens cost, in whatever currency the person who supplied it means. */
export const aiPricesSchema = z.object({
  inputPerMillion: priceSchema,
  outputPerMillion: priceSchema,
});

export type AiPrices = Readonly<z.infer<typeof aiPricesSchema>>;

/** An estimate: it prices all input alike, though providers bill cached input differently. */
export function estimateCost(tokens: AiUsage, prices: AiPrices): number {
  return (
    (tokens.inputTokens * prices.inputPerMillion + tokens.outputTokens * prices.outputPerMillion) /
    TOKENS_PER_PRICE
  );
}

const COST_DECIMALS = 4;
const SMALLEST_SHOWN_COST = 10 ** -COST_DECIMALS;

function formatCost(cost: number): string {
  if (cost > 0 && cost < SMALLEST_SHOWN_COST) {
    return `less than ${SMALLEST_SHOWN_COST.toFixed(COST_DECIMALS)}`;
  }
  return cost.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: COST_DECIMALS,
  });
}

function requestCount(count: number): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? "request" : "requests"}`;
}

/**
 * Says in one line what a review used, in fixed words and numbers, as plain text. `undefined`
 * when no request was made. A cost appears only with prices and with tokens to apply them to.
 */
export function describeUsage(usage: AiReviewUsage, prices?: AiPrices): string | undefined {
  const { requests, unreportedRequests, tokens } = usage;
  if (requests === 0) {
    return undefined;
  }
  const asked = `${requestCount(requests)} to the AI model`;
  if (tokens === undefined) {
    return `${asked}; the provider reported no token counts.`;
  }
  const isPartial = unreportedRequests > 0;
  const missing = isPartial
    ? `, not counting ${requestCount(unreportedRequests)} without a reported count`
    : "";
  const cost =
    prices === undefined
      ? ""
      : ` Estimated cost${isPartial ? " of the counted tokens" : ""}: ${formatCost(estimateCost(tokens, prices))}, at the prices given in the workflow.`;
  return `${asked}: ${tokens.inputTokens.toLocaleString("en-US")} input and ${tokens.outputTokens.toLocaleString("en-US")} output tokens${missing}.${cost}`;
}
