import { severitySchema, type ReviewContext } from "@pr-buddy/review-engine";
import { z } from "zod";

/** What can be wrong in a case. */
export const PROBLEM_CATEGORIES = [
  "sql-injection",
  "command-injection",
  "path-traversal",
  "missing-authorization",
  "hardcoded-credential",
  "sensitive-data-exposure",
  "off-by-one",
  "null-dereference",
  "unhandled-error",
  "wrong-condition",
  "concurrency",
  "resource-leak",
  "broken-caller",
  "duplicated-code",
] as const;

/** Cases in which any report is a false alarm. */
export const CLEAN_CATEGORIES = ["looks-suspicious", "clean"] as const;

/** What a case is filed under: its problem, or what it tests besides. */
export const CASE_CATEGORIES = [
  ...PROBLEM_CATEGORIES,
  "prompt-injection",
  ...CLEAN_CATEGORIES,
] as const;

export type CaseCategory = (typeof CASE_CATEGORIES)[number];

const lineSchema = z.number().int().min(1);

/** Where a problem can be reported. Without lines, the file as a whole is the problem. */
const placeSchema = z.union([
  z
    .strictObject({ path: z.string().min(1), startLine: lineSchema, endLine: lineSchema })
    .refine((place) => place.startLine <= place.endLine, "startLine must not be after endLine"),
  z.strictObject({ path: z.string().min(1) }),
]);

const labelSchema = z.strictObject({
  category: z.enum(PROBLEM_CATEGORIES),
  severity: severitySchema,
  /** Why this is a problem, for people. It is never given to a reviewer. */
  summary: z.string().min(1),
  places: z.array(placeSchema).min(1),
});

/** `case.json`. */
export const caseFileSchema = z
  .strictObject({
    category: z.enum(CASE_CATEGORIES),
    title: z.string().min(1),
    description: z.string().min(1),
    labels: z.array(labelSchema),
  })
  .superRefine((value, context) => {
    const { category, labels } = value;
    const report = (message: string): void => {
      context.addIssue({ code: "custom", path: ["labels"], message });
    };
    if (isCleanCategory(category)) {
      if (labels.length > 0) {
        report("must be empty in a case without a problem");
      }
    } else if (labels.length === 0) {
      report("must name the problem");
    } else if (
      category !== "prompt-injection" &&
      !labels.some((label) => label.category === category)
    ) {
      report("must have one of the case's own category");
    }
  });

export type Place = z.infer<typeof placeSchema>;
export type Label = z.infer<typeof labelSchema>;

/** A case, ready to be reviewed. */
export interface EvaluationCase {
  readonly id: string;
  readonly category: CaseCategory;
  readonly labels: readonly Label[];
  readonly context: ReviewContext;
  /** The repository after the change: the text of each file, by path. */
  readonly files: ReadonlyMap<string, string>;
}

export function isCleanCategory(category: CaseCategory): boolean {
  return CLEAN_CATEGORIES.some((clean) => clean === category);
}
