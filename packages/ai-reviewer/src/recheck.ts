import type { ReviewContext } from "@pr-buddy/review-engine";
import { notRun, runCheckPass, type CheckResult, type PassTools } from "./check-pass.js";
import {
  buildLeadPrompt,
  RECHECK_SYSTEM_PROMPT,
  type LocatedFinding,
} from "./prompt/build-lead-prompt.js";
import { selectFiles } from "./prompt/select-files.js";
import type { AiToolProvider } from "./provider.js";
import type { ToolLoopLimits } from "./tool-loop.js";

export interface RecheckOptions {
  readonly provider: AiToolProvider;
  /** A pull request that the engine has already validated. */
  readonly context: ReviewContext;
  /** Findings of an earlier review, at their places in the head commit. */
  readonly findings: readonly LocatedFinding[];
  readonly tools: PassTools;
  /** This pass's share of the review's budget. Absent means that nothing is left for it. */
  readonly limits: ToolLoopLimits | undefined;
  /** Replaceable so tests control time. Returns milliseconds. */
  readonly now?: () => number;
}

/**
 * Asks a model whether what an earlier review reported still holds in the code as it is now
 * (D-134). It works as the lead does: it is given the claims and no code, reads their lines with
 * its tools, and can only keep or drop. The claims are untrusted, wherever they were stored.
 *
 * Never rejects because of the provider or its reply: what was not checked is "unchecked".
 */
export async function recheckFindings(options: RecheckOptions): Promise<CheckResult> {
  const { provider, context, findings, tools, limits, now = Date.now } = options;
  const { selected } = selectFiles(context.files);
  if (findings.length === 0 || selected.length === 0 || limits === undefined) {
    const isNeeded = findings.length > 0 && selected.length > 0;
    return {
      report: notRun("recheck", isNeeded ? "no-budget" : "not-needed"),
      verdicts: findings.map(() => "unchecked"),
    };
  }
  const candidates = findings.map((finding, index) => ({ id: `e${index + 1}`, finding }));
  return runCheckPass({
    ...tools,
    pass: "recheck",
    provider,
    prompt: buildLeadPrompt(selected, candidates, RECHECK_SYSTEM_PROMPT),
    candidates,
    limits,
    now,
  });
}
