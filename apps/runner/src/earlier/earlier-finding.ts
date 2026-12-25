import {
  AI_CONFIDENCE,
  AI_RULE_ID,
  MAX_AI_MESSAGE_LENGTH,
  MAX_AI_SUGGESTION_LENGTH,
  type LocatedFinding,
} from "@pr-buddy/ai-reviewer";
import { fingerprintOf } from "@pr-buddy/github-client";
import { findingSchema, type ReviewFinding } from "@pr-buddy/review-engine";
import { z } from "zod";
import { MAX_CARRIED_PUSHES } from "../limits.js";

const textSchema = (maxLength: number) =>
  z
    .string()
    .max(maxLength)
    .transform((text) => text.replace(/\s+/g, " ").trim())
    .pipe(z.string().min(1));

/** What names a suggestion for as long as its pull request is open: see `fingerprintOf`. */
export const findingIdSchema = z.string().regex(/^[0-9a-f]{16}$/);

/**
 * An AI suggestion of an earlier review, as PR Buddy's comment remembers it. Whatever is read
 * back is untrusted: people with write access to the repository can edit the comment. So there
 * is no field here for a rule, a confidence or evidence, and no severity above "high".
 */
export const earlierFindingSchema = z.strictObject({
  /**
   * The fingerprint it had when it was first reported, a hash of its place and wording. It stays
   * the same when the line moves, so it names the finding for as long as it is open.
   */
  id: findingIdSchema,
  severity: z.enum(["low", "medium", "high"]),
  filePath: findingSchema.shape.filePath.unwrap(),
  /** In the commit the comment says was reviewed. */
  line: findingSchema.shape.line.unwrap(),
  message: textSchema(MAX_AI_MESSAGE_LENGTH),
  suggestion: textSchema(MAX_AI_SUGGESTION_LENGTH).optional(),
  /** Reviewed pushes since a model last reported or confirmed it. */
  pushes: z.number().int().min(0).max(MAX_CARRIED_PUSHES),
  /** The code at its place changed since then. */
  isChanged: z.boolean(),
  /** Its line was rewritten, so `line` is where it used to be. */
  isApproximate: z.boolean(),
});

export type EarlierFinding = Readonly<z.infer<typeof earlierFindingSchema>>;

/** Remembers a suggestion of this review, or `undefined` if it names no line to follow. */
export function toEarlierFinding(finding: ReviewFinding): EarlierFinding | undefined {
  const { filePath, line, severity, message, suggestion } = finding;
  if (filePath === undefined || line === undefined) {
    return undefined;
  }
  const parsed = earlierFindingSchema.safeParse({
    id: fingerprintOf({ ...finding, filePath, line }),
    severity,
    filePath,
    line,
    message,
    ...(suggestion === undefined ? {} : { suggestion }),
    pushes: 0,
    isChanged: false,
    isApproximate: false,
  });
  return parsed.success ? parsed.data : undefined;
}

const BASIS = { label: "Basis", value: "AI model suggestion of an earlier review, not verified" };
const APPROXIMATE = {
  label: "Line",
  value: "approximate: the code it was reported on has been rewritten",
};

/** A finding to show or to check. Everything but its place and its words is set here. */
export function toReviewFinding(earlier: EarlierFinding, status?: string): LocatedFinding {
  return {
    ruleId: AI_RULE_ID,
    severity: earlier.severity,
    confidence: AI_CONFIDENCE,
    message: earlier.message,
    filePath: earlier.filePath,
    line: earlier.line,
    evidence: [
      BASIS,
      ...(status === undefined ? [] : [{ label: "Status", value: status }]),
      ...(earlier.isApproximate ? [APPROXIMATE] : []),
    ],
    ...(earlier.suggestion === undefined ? {} : { suggestion: earlier.suggestion }),
  };
}

/** Whether two findings name the same file and line, which makes them the same one (D-135). */
export function isSamePlace(
  a: { readonly filePath?: string | undefined; readonly line?: number | undefined },
  b: { readonly filePath: string; readonly line: number },
): boolean {
  return a.filePath === b.filePath && a.line === b.line;
}
