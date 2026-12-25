import { describeUsage } from "@pr-buddy/ai-reviewer";
import type { AiOutcome } from "./ai-step.js";

type AskedOutcome = Extract<AiOutcome, { kind: "asked" }>;

/** What a review used, for the comment and the job summary alike. */
export function usageTextOf(ai: AskedOutcome): string | undefined {
  return describeUsage(ai.review.usage, ai.prices.kind === "given" ? ai.prices.prices : undefined);
}
