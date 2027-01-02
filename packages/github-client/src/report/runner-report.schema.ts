import { findingSchema, pullRequestSchema } from "@pr-buddy/review-engine";
import { z } from "zod";

/** Where a service takes reports, below its public address. */
export const RUNNER_REPORT_PATH = "/runner/reports";
export const RUNNER_REPORT_VERSION = 1;
/** A report larger than this is not sent, and not read. */
export const MAX_RUNNER_REPORT_BYTES = 256 * 1_024;
export const MAX_RUNNER_REPORT_FINDINGS = 500;
export const MAX_RUNNER_REPORT_RULES = 100;
/** No review runs for longer than a day. */
const MAX_DURATION_MS = 86_400_000;
const MAX_COUNT = 1_000_000;

const countSchema = z.number().int().min(0).max(MAX_COUNT);
const tokenCountSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const durationSchema = z.number().int().min(0).max(MAX_DURATION_MS);

/**
 * A provider's or a model's name, as the AI reviewer allows it: the service stores and shows
 * it. The two packages do not know each other, so the rule is stated here as well.
 */
const labelSchema = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/);

/** The name of an error and never its message, as `errorNameOf` gives it. */
const errorNameSchema = z.string().regex(/^[A-Za-z][A-Za-z0-9]{0,63}$/);

const ruleVersionSchema = z
  .string()
  .min(1)
  .max(32)
  .regex(/^[0-9A-Za-z][0-9A-Za-z.+-]*$/);

/** What a run says about its AI review. Suggestions are counted; their text is never sent. */
export const runnerReportAiSchema = z
  .strictObject({
    provider: labelSchema,
    model: labelSchema,
    status: z.enum(["completed", "failed"]),
    failureReason: z.enum(["timeout", "provider-error", "invalid-response"]).optional(),
    errorName: errorNameSchema.optional(),
    findingCount: countSchema,
    suppressedFindingCount: countSchema,
    rejectedFindingCount: countSchema,
    sentFileCount: countSchema,
    omittedFileCount: countSchema,
    /** Requests to the model, and how many of them came back without a token count. */
    requestCount: countSchema,
    unreportedRequestCount: countSchema,
    inputTokens: tokenCountSchema.optional(),
    outputTokens: tokenCountSchema.optional(),
    durationMs: durationSchema,
  })
  .refine((ai) => (ai.status === "failed") === (ai.failureReason !== undefined), {
    error: "a failed review says why, and only a failed one does",
  })
  .refine((ai) => ai.errorName === undefined || ai.failureReason === "provider-error", {
    error: "only a provider's error has a name",
  })
  .refine((ai) => (ai.inputTokens === undefined) === (ai.outputTokens === undefined), {
    error: "tokens are given for input and output, or for neither",
  })
  .refine((ai) => ai.unreportedRequestCount <= ai.requestCount, {
    error: "no more requests can lack a count than were made",
  });

/**
 * What a run in runner mode tells a PR Buddy service about one review (DESIGN-RUNNER.md, section
 * 16). It has no field for the repository, the pull request or the run: the service takes those
 * from GitHub's identity token alone (D-159). It holds no file content, diff, title or AI
 * suggestion, and an unknown field makes it invalid (D-162).
 */
export const runnerReportSchema = z
  .strictObject({
    version: z.literal(RUNNER_REPORT_VERSION),
    headSha: pullRequestSchema.shape.headSha,
    baseSha: pullRequestSchema.shape.baseSha,
    startedAt: z.iso.datetime(),
    completedAt: z.iso.datetime(),
    comment: z.enum(["created", "updated", "none"]),
    skippedFileCount: countSchema,
    omittedPatchCount: countSchema,
    suppressedFindingCount: countSchema,
    /** The rules' findings, each as the engine validated it. */
    findings: z.array(findingSchema).max(MAX_RUNNER_REPORT_FINDINGS),
    rules: z
      .array(
        z.strictObject({
          ruleId: findingSchema.shape.ruleId,
          ruleVersion: ruleVersionSchema,
          status: z.enum(["completed", "disabled", "failed"]),
          findingCount: countSchema,
          durationMs: durationSchema,
        }),
      )
      .max(MAX_RUNNER_REPORT_RULES),
    ai: runnerReportAiSchema.optional(),
  })
  .refine((report) => Date.parse(report.completedAt) >= Date.parse(report.startedAt), {
    error: "a run does not end before it starts",
  });

export type RunnerReport = z.infer<typeof runnerReportSchema>;
export type RunnerReportAi = z.infer<typeof runnerReportAiSchema>;
