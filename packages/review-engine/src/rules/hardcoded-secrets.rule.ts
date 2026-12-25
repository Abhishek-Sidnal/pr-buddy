import { z } from "zod";
import { addedLinesOf } from "../context/changed-file.js";
import type { ChangedFile } from "../context/context.schema.js";
import type { RuleFindingDraft } from "../findings/finding.schema.js";
import {
  MAX_SECRET_FINDINGS,
  MAX_SECRET_FINDINGS_PER_FILE,
  MAX_SECRET_SCAN_LINE_LENGTH,
} from "../limits.js";
import { createPathMatcher, globListSchema } from "../utils/glob.js";
import { pluralize } from "../utils/text.js";
import { CREDENTIAL_TEMPLATE_PATTERNS } from "./credential-files.rule.js";
import { LOCKFILE_PATTERNS, TEST_FILE_PATTERNS } from "./file-patterns.js";
import { defineRule, type RuleOutput } from "./rule.js";
import { assignsCredential } from "./secret-assignments.js";
import { findKnownSecrets, type SecretMatch } from "./secret-formats.js";

/** An assignment rests on a name and the look of a value, not on a known format. */
const ASSIGNMENT: SecretMatch = { kind: "credential assignment", confidence: 0.5 };

/** Where invented passwords are normal. Known formats are checked in these files too. */
const ASSIGNMENT_EXCLUDE_PATTERNS: readonly string[] = [
  ...TEST_FILE_PATTERNS,
  "**/{test_*,*_test,*_spec}.*",
  "**/{spec,fixtures,__fixtures__,__mocks__,testdata}/**",
  "**/*.{md,mdx,markdown,rst,adoc,txt}",
  ...LOCKFILE_PATTERNS,
  ...CREDENTIAL_TEMPLATE_PATTERNS,
];

/** Files in which a value is written without quotes. */
const UNQUOTED_VALUE_PATTERNS: readonly string[] = [
  "**/.env",
  "**/.env.*",
  "**/*.{env,yml,yaml,properties,ini,cfg,conf}",
];

const optionsSchema = z.strictObject({
  /** Files that are not checked at all. */
  exclude: globListSchema.default(() => []),
  /** Whether values assigned to names such as `password` are checked. Known formats always are. */
  checkAssignments: z.boolean().default(true),
  /** Files in which assignments are not checked. */
  assignmentExclude: globListSchema.default(() => [...ASSIGNMENT_EXCLUDE_PATTERNS]),
  /** Findings listed one by one; further ones are counted in a single finding. */
  maxFindings: z.number().int().min(1).max(MAX_SECRET_FINDINGS).default(10),
});

interface LocatedMatch extends SecretMatch {
  readonly filePath: string;
  readonly line: number;
}

/** Most certain first. The sort is stable, so equal ones stay in the order of the diff. */
function byConfidence(matches: readonly LocatedMatch[]): LocatedMatch[] {
  return [...matches].sort((a, b) => b.confidence - a.confidence);
}

function toFinding(match: LocatedMatch): RuleFindingDraft {
  const isAssignment = match.kind === ASSIGNMENT.kind;
  return {
    ...(isAssignment ? { severity: "medium" as const } : {}),
    confidence: match.confidence,
    // Only the kind is named: a finding is stored and published, and must not repeat the value.
    message: isAssignment
      ? "This line looks like it assigns a literal credential to a name such as password or token."
      : `This line looks like it contains a credential: ${match.kind}.`,
    evidence: [{ label: "Looks like", value: match.kind }],
    filePath: match.filePath,
    line: match.line,
    suggestion:
      "If it is real, remove it and replace it with a new one at its provider: the old value stays in the branch's history after the line is deleted. Read it from the environment or a secret store instead.",
  };
}

export const hardcodedSecretsRule = defineRule({
  id: "hardcoded-secrets",
  version: "1.0.0",
  description:
    "Reports text on added lines that looks like a credential, such as an access token or a private key, without repeating it.",
  defaultSeverity: "high",
  optionsSchema,
  run(context, options): RuleOutput {
    const isExcluded = createPathMatcher(options.exclude);
    const isAssignmentExcluded = createPathMatcher(options.assignmentExclude);
    const hasUnquotedValues = createPathMatcher(UNQUOTED_VALUE_PATTERNS);

    const matchesIn = (file: ChangedFile): LocatedMatch[] => {
      const checksAssignments = options.checkAssignments && !isAssignmentExcluded(file.path);
      const allowUnquoted = hasUnquotedValues(file.path);
      return addedLinesOf(file).flatMap(({ line, text }) => {
        const scanned = text.slice(0, MAX_SECRET_SCAN_LINE_LENGTH);
        const known = findKnownSecrets(scanned);
        const found =
          known.length === 0 && checksAssignments && assignsCredential(scanned, allowUnquoted)
            ? [ASSIGNMENT]
            : known;
        return found.map((match) => ({ ...match, filePath: file.path, line }));
      });
    };

    const candidates: LocatedMatch[] = [];
    let total = 0;
    let lowestConfidence = 1;
    for (const file of context.files) {
      if (isExcluded(file.path)) {
        continue;
      }
      const matches = byConfidence(matchesIn(file));
      total += matches.length;
      lowestConfidence = Math.min(lowestConfidence, matches.at(-1)?.confidence ?? 1);
      candidates.push(...matches.slice(0, MAX_SECRET_FINDINGS_PER_FILE));
    }

    const listed = byConfidence(candidates).slice(0, options.maxFindings);
    const findings = listed.map(toFinding);
    const unlisted = total - listed.length;
    if (unlisted > 0) {
      findings.push({
        confidence: lowestConfidence,
        message: `${pluralize(unlisted, "more possible credential")} ${unlisted === 1 ? "was" : "were"} added and ${unlisted === 1 ? "is" : "are"} not listed one by one.`,
        evidence: [
          { label: "Listed individually", value: String(listed.length) },
          { label: "Not listed", value: String(unlisted) },
        ],
      });
    }
    return findings;
  },
});
