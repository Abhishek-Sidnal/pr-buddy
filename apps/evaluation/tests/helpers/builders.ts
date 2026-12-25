import { parseReviewContext, type ReviewFinding } from "@pr-buddy/review-engine";
import type { EvaluationCase, Label } from "../../src/case.schema.js";

/** The folder of the workspace, with the real cases and the recorded baseline. */
export const WORKSPACE_ROOT = new URL("../..", import.meta.url);

export function buildLabel(overrides: Partial<Label> = {}): Label {
  return {
    category: "off-by-one",
    severity: "medium",
    summary: "LABEL-SUMMARY-CANARY",
    places: [{ path: "src/a.ts", startLine: 10, endLine: 12 }],
    ...overrides,
  };
}

export function buildCase(overrides: Partial<EvaluationCase> = {}): EvaluationCase {
  const sha = "a".repeat(40);
  return {
    id: "case-1",
    category: "off-by-one",
    labels: [buildLabel()],
    context: parseReviewContext({
      pullRequest: { number: 1, title: "A change", body: "Why.", baseSha: sha, headSha: sha },
      files: [],
    }),
    files: new Map(),
    ...overrides,
  };
}

/** A finding at a place. Leave out `line`, or both, for one about a file or the pull request. */
export function buildFinding(filePath?: string, line?: number, ruleId = "a-rule"): ReviewFinding {
  return {
    ruleId,
    severity: "low",
    confidence: 1,
    message: "FINDING-TEXT-CANARY",
    evidence: [{ label: "Fact", value: "FINDING-EVIDENCE-CANARY" }],
    ...(filePath === undefined ? {} : { filePath }),
    ...(line === undefined ? {} : { line }),
  };
}
