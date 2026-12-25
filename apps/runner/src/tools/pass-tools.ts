import type { DeepReviewOptions, PassTools } from "@pr-buddy/ai-reviewer";
import { MAX_TOTAL_TOOL_OUTPUT_LENGTH } from "../limits.js";
import { createCheckoutTools } from "./checkout-tools.js";
import type { Checkout } from "./checkout.js";
import { createReadRecord, type ReadRecord } from "./read-record.js";
import { createOutputBudget, type OutputBudget } from "./tool-context.js";

export interface PassToolbox {
  readonly openPass: DeepReviewOptions["openPass"];
  /** The same, for a pass that is not one of the larger review. */
  readonly openShare: (passesLeft: number) => PassTools;
  /** Everything the passes were given, together. For the job summary, never as evidence. */
  readonly total: ReadRecord;
}

/**
 * Gives each pass of a review the same three tools with a read record of its own, so that what
 * one pass read is never evidence for another (D-128). The limit on tool output stays one limit
 * for the whole review: a pass gets an equal share of what the earlier ones left (D-127).
 */
export function createPassToolbox(
  checkout: Checkout,
  outputLimit: number = MAX_TOTAL_TOOL_OUTPUT_LENGTH,
): PassToolbox {
  const total = createReadRecord();
  const budgets: OutputBudget[] = [];
  const openShare = (passesLeft: number): PassTools => {
    const used = budgets.reduce((sum, { usedLength }) => sum + usedLength, 0);
    const budget = createOutputBudget(Math.floor((outputLimit - used) / passesLeft));
    budgets.push(budget);
    const record = createReadRecord(total);
    return {
      tools: createCheckoutTools({ checkout, record, budget }),
      evidence: record,
      shouldStop: () => budget.isExhausted,
    };
  };
  return { total, openShare, openPass: (_pass, passesLeft) => openShare(passesLeft) };
}
