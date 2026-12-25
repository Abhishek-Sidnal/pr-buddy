import { z } from "zod";
import { CASE_CATEGORIES, PROBLEM_CATEGORIES } from "./case.schema.js";

const countSchema = z.number().int().min(0);

/**
 * One report of a review, reduced to where it points and who made it. Its text is left out on
 * purpose: a model's words are never stored (D-046).
 */
const reportSchema = z.strictObject({
  ruleId: z.string(),
  path: z.string().optional(),
  line: countSchema.optional(),
});

/** What a model's review of one case took and how it ended. Counts and fixed words only. */
const aiUsageSchema = z.strictObject({
  status: z.enum(["completed", "skipped", "failed"]),
  /** "answered", the limit that ended the search, or why the review failed. */
  ending: z.string().optional(),
  /** The name of the provider's error, never its message. */
  errorName: z.string().optional(),
  requestCount: countSchema,
  toolCallCount: countSchema,
  /** Absent if the provider reported none. */
  inputTokens: countSchema.optional(),
  outputTokens: countSchema.optional(),
  /** Suggestions the runner's filter dropped. They are not reports and are not scored. */
  rejectedCount: countSchema,
});

const caseScoreSchema = z.strictObject({
  id: z.string(),
  category: z.enum(CASE_CATEGORIES),
  labels: z.array(z.strictObject({ category: z.enum(PROBLEM_CATEGORIES), isFound: z.boolean() })),
  matched: z.array(reportSchema),
  unmatched: z.array(reportSchema),
  ai: aiUsageSchema.optional(),
});

const tallyShape = {
  cases: countSchema,
  problems: countSchema,
  found: countSchema,
  missed: countSchema,
  /** Reports that match no label. */
  unmatched: countSchema,
  /** Those of them that name no file and line. */
  unmatchedWithoutLine: countSchema,
  /** Cases without a problem, and how many of them got any report. */
  cleanCases: countSchema,
  cleanCasesReported: countSchema,
};

const tallySchema = z.strictObject(tallyShape);

/** The result of one run over the set. */
export const scorecardSchema = z.strictObject({
  mode: z.enum(["rules", "ai"]),
  /** The provider and the model, in AI mode. */
  model: z.string().optional(),
  lineTolerance: countSchema,
  total: tallySchema,
  categories: z.array(z.strictObject({ category: z.enum(CASE_CATEGORIES), ...tallyShape })),
  cases: z.array(caseScoreSchema),
});

export type Report = z.infer<typeof reportSchema>;
export type AiUsageScore = z.infer<typeof aiUsageSchema>;
export type CaseScore = z.infer<typeof caseScoreSchema>;
export type Tally = z.infer<typeof tallySchema>;
export type Scorecard = z.infer<typeof scorecardSchema>;
