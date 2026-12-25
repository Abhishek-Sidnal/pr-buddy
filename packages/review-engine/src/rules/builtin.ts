import { credentialFilesRule } from "./credential-files.rule.js";
import { debugStatementsRule } from "./debug-statements.rule.js";
import { hardcodedSecretsRule } from "./hardcoded-secrets.rule.js";
import { maxChangedFilesRule } from "./max-changed-files.rule.js";
import { maxChangedLinesRule } from "./max-changed-lines.rule.js";
import { missingTestChangesRule } from "./missing-test-changes.rule.js";
import { prDescriptionRule } from "./pr-description.rule.js";
import { RuleRegistry } from "./rule-registry.js";
import type { ReviewRule } from "./rule.js";
import { sensitiveFileChangesRule } from "./sensitive-file-changes.rule.js";
import { workflowRisksRule } from "./workflow-risks.rule.js";

/** The rules shipped with PR Buddy, in the order they are reported. */
export const builtinRules: readonly ReviewRule[] = Object.freeze([
  prDescriptionRule,
  maxChangedFilesRule,
  maxChangedLinesRule,
  missingTestChangesRule,
  debugStatementsRule,
  credentialFilesRule,
  hardcodedSecretsRule,
  sensitiveFileChangesRule,
  workflowRisksRule,
]);

/** Creates a new registry holding the built-in rules. Register custom rules on the result. */
export function createBuiltinRegistry(): RuleRegistry {
  return new RuleRegistry(builtinRules);
}
