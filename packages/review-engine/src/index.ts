export {
  createReviewEngine,
  type ConfiguredRule,
  type ReviewEngine,
  type ReviewEngineOptions,
} from "./engine/review-engine.js";
export type {
  Diagnostic,
  DiagnosticCode,
  ReviewResult,
  ReviewSummary,
  RuleExecution,
  RuleExecutionStatus,
} from "./engine/result.js";

export { defineRule, type ReviewRule, type RuleOutput } from "./rules/rule.js";
export { RuleRegistry } from "./rules/rule-registry.js";
export { builtinRules, createBuiltinRegistry } from "./rules/builtin.js";
export { prDescriptionRule } from "./rules/pr-description.rule.js";
export { maxChangedFilesRule } from "./rules/max-changed-files.rule.js";
export { missingTestChangesRule } from "./rules/missing-test-changes.rule.js";
export { maxChangedLinesRule } from "./rules/max-changed-lines.rule.js";
export { debugStatementsRule } from "./rules/debug-statements.rule.js";
export {
  CREDENTIAL_FILE_PATTERNS,
  CREDENTIAL_TEMPLATE_PATTERNS,
  credentialFilesRule,
} from "./rules/credential-files.rule.js";
export { hardcodedSecretsRule } from "./rules/hardcoded-secrets.rule.js";
export { sensitiveFileChangesRule } from "./rules/sensitive-file-changes.rule.js";
export { workflowRisksRule } from "./rules/workflow-risks.rule.js";

export { parseReviewContext } from "./context/parse-context.js";
export {
  changedFileSchema,
  FILE_STATUSES,
  pullRequestSchema,
  reviewContextSchema,
  type ChangedFile,
  type FileStatus,
  type PullRequest,
  type ReviewContext,
} from "./context/context.schema.js";

export {
  engineConfigSchema,
  reportSettingsSchema,
  ruleSettingsSchema,
  type EngineConfig,
  type RuleSettings,
} from "./config/config.schema.js";

export {
  evidenceSchema,
  findingDraftSchema,
  findingSchema,
  type Evidence,
  type ReviewFinding,
  type RuleFindingDraft,
} from "./findings/finding.schema.js";
export { compareSeverity, SEVERITIES, severitySchema, type Severity } from "./findings/severity.js";

export {
  getAddedLines,
  getVisibleLines,
  parsePatch,
  type AddedLine,
  type PatchHunk,
  type VisibleLine,
} from "./diff/parse-patch.js";
export {
  createLocationValidator,
  type LocationCheck,
  type LocationValidator,
} from "./findings/finding-location.js";
export { dedupeFindings, sortFindings } from "./findings/finding-order.js";
export { createPathMatcher, type PathMatcher } from "./utils/glob.js";
export { LOCKFILE_PATTERNS } from "./rules/file-patterns.js";
export { addedLinesOf, hasContentChanges } from "./context/changed-file.js";
export type { ReportThresholds } from "./config/resolve-config.js";

export {
  MAX_BODY_LENGTH,
  MAX_FILES,
  MAX_PATCH_LENGTH,
  MAX_TITLE_LENGTH,
  MAX_TOTAL_PATCH_LENGTH,
} from "./limits.js";

export {
  ConfigurationError,
  InvalidContextError,
  PrBuddyError,
  RuleDefinitionError,
  type ErrorCode,
} from "./errors.js";
