import { z } from "zod";
import { visibleLinesOf } from "../context/changed-file.js";
import type { ChangedFile } from "../context/context.schema.js";
import type { RuleFindingDraft } from "../findings/finding.schema.js";
import type { Severity } from "../findings/severity.js";
import {
  MAX_WORKFLOW_RISKS_LISTED,
  MAX_WORKFLOW_RISKS_PER_FILE,
  MAX_WORKFLOW_STEP_LINES,
} from "../limits.js";
import { createPathMatcher, globListSchema } from "../utils/glob.js";
import { pluralize } from "../utils/text.js";
import { ACTION_FILE_PATTERNS, WORKFLOW_FILE_PATTERNS } from "./file-patterns.js";
import { defineRule, type RuleOutput } from "./rule.js";
import {
  readWorkflowLines,
  scalarOf,
  splitKey,
  visibleStepAround,
  type WorkflowLine,
} from "./workflow-lines.js";

const WORKFLOW_CHECKS = [
  "privileged-trigger",
  "script-injection",
  "write-permission",
  "pull-request-checkout",
  "unpinned-reference",
  "inherited-secrets",
] as const;

/** Confidence of the finding that counts what was not listed; it covers every check. */
const UNLISTED_CONFIDENCE = 0.5;

const optionsSchema = z.strictObject({
  /** Checks that are switched off. */
  disabledChecks: z
    .array(z.enum(WORKFLOW_CHECKS))
    .max(WORKFLOW_CHECKS.length)
    .default(() => []),
  /** Workflow and action files that are not checked. */
  exclude: globListSchema.default(() => []),
  /** Risks reported one by one; further ones are counted in a single finding. */
  maxFindings: z.number().int().min(1).max(MAX_WORKFLOW_RISKS_LISTED).default(20),
});

/** What a check found on a line. Every string is fixed here: none is copied from the file. */
interface Risk {
  readonly severity: Severity;
  readonly confidence: number;
  readonly message: string;
  readonly label: string;
  readonly value: string;
  readonly suggestion: string;
}

type Check = (lines: readonly WorkflowLine[], index: number, line: WorkflowLine) => Risk | null;

// --- privileged-trigger ---------------------------------------------------------------------

const PRIVILEGED_TRIGGERS: ReadonlyMap<string, Severity> = new Map([
  ["pull_request_target", "high"],
  // GitHub recommends this one for separating a privileged workflow, so it is not alarming alone.
  ["workflow_run", "medium"],
]);

function triggerOn(line: WorkflowLine): string | undefined {
  if (line.key !== undefined && PRIVILEGED_TRIGGERS.has(line.key)) {
    return line.key;
  }
  if (line.key === undefined) {
    const item = scalarOf(line.value);
    return line.isListItem && PRIVILEGED_TRIGGERS.has(item) ? item : undefined;
  }
  if (line.key !== "on" || line.column !== 0) {
    return undefined;
  }
  // `on: push`, `on: [push, workflow_run]` and `on: { workflow_run: ... }`.
  const words = new Set(line.value.split(" #", 1).join("").split(/\W/));
  return [...PRIVILEGED_TRIGGERS.keys()].find((trigger) => words.has(trigger));
}

const checkTrigger: Check = (_lines, _index, line) => {
  const trigger = line.place === "structure" ? triggerOn(line) : undefined;
  if (trigger === undefined) {
    return null;
  }
  return {
    severity: PRIVILEGED_TRIGGERS.get(trigger) ?? "high",
    confidence: 0.8,
    message: `This line adds the ${trigger} trigger, which can run with secrets and a write token for a pull request from a fork.`,
    label: "Trigger",
    value: trigger,
    suggestion:
      "Use the pull_request trigger if it is enough. Otherwise do not check out, build or run code from the pull request in this workflow, and treat its artifacts as untrusted.",
  };
};

// --- write-permission -----------------------------------------------------------------------

/** Scopes of the workflow token that can be set to `write`. */
const WRITE_SCOPES: ReadonlySet<string> = new Set([
  "actions",
  "artifact-metadata",
  "attestations",
  "checks",
  "code-quality",
  "contents",
  "copilot-requests",
  "deployments",
  "discussions",
  "id-token",
  "issues",
  "packages",
  "pages",
  "pull-requests",
  "security-events",
  "statuses",
]);

/** Known scopes that a line sets to `write`, on its own or as `permissions: { ... }`. */
function writeScopesOn(line: WorkflowLine): string[] {
  const pairs =
    line.key === "permissions" && line.value.startsWith("{")
      ? line.value.split(/[{},]/).map((part) => splitKey(part.trim()))
      : [line.key === undefined ? undefined : { key: line.key, value: line.value }];
  const scopes = pairs.flatMap((pair) =>
    pair !== undefined && WRITE_SCOPES.has(pair.key) && scalarOf(pair.value) === "write"
      ? [pair.key]
      : [],
  );
  return [...new Set(scopes)];
}

const checkPermissions: Check = (_lines, _index, line) => {
  if (line.place !== "structure") {
    return null;
  }
  if (line.key === "permissions" && scalarOf(line.value) === "write-all") {
    return {
      severity: "high",
      confidence: 0.9,
      message: "This line gives the workflow token write access to every scope.",
      label: "Permission",
      value: "write-all",
      suggestion:
        "Start from contents: read and add only the scopes a job needs, on that job alone.",
    };
  }
  const scopes = writeScopesOn(line);
  if (scopes.length === 0) {
    return null;
  }
  return {
    severity: "low",
    confidence: 0.8,
    message: `This line gives the workflow token write access to ${scopes.join(", ")}.`,
    label: "Write access",
    value: scopes.join(", "),
    suggestion:
      "Check that the job needs it, and set it on that job rather than on the whole workflow.",
  };
};

// --- unpinned-reference ---------------------------------------------------------------------

const FULL_COMMIT_SHA = /^[0-9a-f]{40}$/i;
const IMAGE_DIGEST = /@sha256:[0-9a-f]{64}$/i;
const IMAGE_PREFIX = "docker://";

/** Names what a `uses:` value refers to if it can change later, or `undefined`. */
function movableReference(target: string): "action" | "reusable workflow" | "image" | undefined {
  if (target.startsWith(IMAGE_PREFIX)) {
    return IMAGE_DIGEST.test(target) ? undefined : "image";
  }
  const at = target.lastIndexOf("@");
  // Without a repository and a reference it is local (`./`, `$/`) or not valid.
  if (at === -1 || !target.slice(0, at).includes("/") || /^[.$]/.test(target)) {
    return undefined;
  }
  if (FULL_COMMIT_SHA.test(target.slice(at + 1))) {
    return undefined;
  }
  return target.includes("/.github/workflows/") ? "reusable workflow" : "action";
}

const checkReference: Check = (_lines, _index, line) => {
  const kind =
    line.place === "structure" && line.key === "uses"
      ? movableReference(scalarOf(line.value))
      : undefined;
  if (kind === undefined) {
    return null;
  }
  const pin = kind === "image" ? "sha256 digest" : "full commit SHA";
  return {
    severity: "medium",
    confidence: 0.9,
    message: `This line uses ${kind === "reusable workflow" ? "a" : "an"} ${kind} without a ${pin}, so what runs can change without a change here.`,
    label: "Reference",
    value: `${kind} without a ${pin}`,
    suggestion: `Pin it to a ${pin} and keep the version in a comment, so that a moved tag or branch cannot replace it.`,
  };
};

// --- script-injection -----------------------------------------------------------------------

/**
 * Values of an event that a person without write access can choose. Each expression is anchored
 * and made of literals and single segments, so it reads a property path once.
 */
const UNTRUSTED_VALUES: readonly (readonly [RegExp, string])[] = [
  [/^github\.event\.pull_request\.title$/, "pull request title"],
  [/^github\.event\.pull_request\.body$/, "pull request description"],
  [/^github\.head_ref$/, "pull request branch name"],
  [/^github\.event\.pull_request\.head\.(?:ref|label)$/, "pull request branch name"],
  [/^github\.event\.pull_request\.head\.repo\.default_branch$/, "fork's default branch name"],
  [/^github\.event\.issue\.title$/, "issue title"],
  [/^github\.event\.issue\.body$/, "issue description"],
  [/^github\.event\.discussion\.title$/, "discussion title"],
  [/^github\.event\.discussion\.body$/, "discussion text"],
  [/^github\.event\.comment\.body$/, "comment text"],
  [/^github\.event\.review\.body$/, "review text"],
  [/^github\.event\.pages\.[^.]+\.page_name$/, "wiki page name"],
  [/^github\.event\.workflow_run\.head_branch$/, "branch name of the triggering run"],
  [/^github\.event\.(?:workflow_run\.)?head_commit\.message$/, "commit message"],
  [/^github\.event\.commits\.[^.]+\.message$/, "commit message"],
  [/^github\.event\.(?:workflow_run\.)?head_commit\.author\.(?:name|email)$/, "commit author"],
  [/^github\.event\.commits\.[^.]+\.author\.(?:name|email)$/, "commit author"],
  [/^github(?:\.event)?$/, "whole event"],
];

const PROPERTY_PATH = /[a-z_][\w.*-]*/g;
/** After one of these, or before a comparison, only true or false reaches the script. */
const BOOLEAN_BEFORE = ["contains(", "startswith(", "endswith(", "==", "!="];

/** Names the first untrusted value that an expression would put in the text, if any. */
function untrustedValueIn(expression: string): string | undefined {
  // Contexts ignore case and may be written as github.event['issue'].title or commits[0].
  const normalized = expression
    .toLowerCase()
    .replace(/\s/g, "")
    .replace(/\[['"]?([\w*-]+)['"]?\]/g, ".$1");
  for (const match of normalized.matchAll(PROPERTY_PATH)) {
    const label = UNTRUSTED_VALUES.find(([pattern]) => pattern.test(match[0]))?.[1];
    if (label === undefined) {
      continue;
    }
    const before = normalized.slice(0, match.index);
    const after = normalized.slice(match.index + match[0].length);
    const isCompared =
      after.startsWith("==") ||
      after.startsWith("!=") ||
      BOOLEAN_BEFORE.some((prefix) => before.endsWith(prefix));
    if (!isCompared) {
      return label;
    }
  }
  return undefined;
}

/** Names the first untrusted value in the `${{ }}` expressions of a line, if any. */
function untrustedValueOn(text: string): string | undefined {
  let start = text.indexOf("${{");
  while (start !== -1) {
    const end = text.indexOf("}}", start);
    if (end === -1) {
      return undefined;
    }
    const label = untrustedValueIn(text.slice(start + 3, end));
    if (label !== undefined) {
      return label;
    }
    start = text.indexOf("${{", end);
  }
  return undefined;
}

const checkScript: Check = (_lines, _index, line) => {
  const isInScript =
    line.place === "script" ||
    (line.place === "structure" && (line.key === "run" || line.key === "script"));
  if (!isInScript && line.place !== "unknown") {
    return null;
  }
  const label = untrustedValueOn(line.text);
  if (label === undefined) {
    return null;
  }
  return {
    severity: "high",
    confidence: isInScript ? 0.8 : 0.5,
    message: isInScript
      ? `This line puts untrusted text (${label}) directly into a script.`
      : `This line puts untrusted text (${label}) into what may be a script; the start of the block is not in the diff.`,
    label: "Untrusted value",
    value: label,
    suggestion:
      "Set the value as an environment variable of the step and use the quoted variable in the script. GitHub inserts an expression before the script runs, so its text can become commands.",
  };
};

// --- inherited-secrets ----------------------------------------------------------------------

const checkSecrets: Check = (_lines, _index, line) =>
  line.place === "structure" && line.key === "secrets" && scalarOf(line.value) === "inherit"
    ? {
        severity: "medium",
        confidence: 0.9,
        message: "This line passes every secret of this workflow to the workflow it calls.",
        label: "Secrets",
        value: "inherit",
        suggestion: "Pass only the secrets that the called workflow needs, by name.",
      }
    : null;

// --- pull-request-checkout ------------------------------------------------------------------

const PULL_REQUEST_HEAD =
  /\$\{\{\s?(?:github\.head_ref|github\.event\.pull_request\.head\.(?:ref|sha))\s?\}\}/i;
const CHECKOUT_ACTION = "actions/checkout@";

const checkCheckout: Check = (lines, index, line) => {
  if (line.place !== "structure") {
    return null;
  }
  if (line.key === "allow-unsafe-pr-checkout" && scalarOf(line.value) === "true") {
    return {
      severity: "high",
      confidence: 0.9,
      message:
        "This line lets the checkout action fetch code from a fork in a workflow that has secrets and a write token.",
      label: "Setting",
      value: "allow-unsafe-pr-checkout",
      suggestion:
        "Remove it unless nothing from the checked-out code is built, installed or run in this workflow.",
    };
  }
  if (line.key !== "ref" || !PULL_REQUEST_HEAD.test(line.value)) {
    return null;
  }

  const step = visibleStepAround(lines, index, MAX_WORKFLOW_STEP_LINES);
  const isCheckout = step.some(
    ({ key, value }) => key === "uses" && scalarOf(value).toLowerCase().startsWith(CHECKOUT_ACTION),
  );
  const dropsCredentials = step.some(
    ({ key, value }) => key === "persist-credentials" && scalarOf(value) === "false",
  );
  if (!isCheckout || dropsCredentials) {
    return null;
  }
  return {
    severity: "medium",
    confidence: 0.6,
    message:
      "This line checks out the head of the pull request, and the diff does not show persist-credentials: false on that step.",
    label: "Checkout",
    value: "pull request head, credentials not shown as dropped",
    suggestion:
      "Set persist-credentials: false on the checkout step, so that code from the pull request cannot use the workflow's token.",
  };
};

// --------------------------------------------------------------------------------------------

type CheckName = (typeof WORKFLOW_CHECKS)[number];

const CHECKS: Readonly<Record<CheckName, { run: Check; workflowsOnly: boolean }>> = {
  "privileged-trigger": { run: checkTrigger, workflowsOnly: true },
  "script-injection": { run: checkScript, workflowsOnly: false },
  "write-permission": { run: checkPermissions, workflowsOnly: true },
  "pull-request-checkout": { run: checkCheckout, workflowsOnly: false },
  "unpinned-reference": { run: checkReference, workflowsOnly: false },
  "inherited-secrets": { run: checkSecrets, workflowsOnly: true },
};

interface FileRisks {
  readonly found: RuleFindingDraft[];
  /** The severity of each risk beyond the limit per check and file. */
  readonly unlisted: Map<Severity, number>;
}

function risksIn(file: ChangedFile, checks: readonly Check[]): FileRisks {
  const lines = readWorkflowLines(visibleLinesOf(file));
  const found: RuleFindingDraft[] = [];
  const unlisted = new Map<Severity, number>();

  for (const check of checks) {
    // Kept per severity, so that many mild risks cannot use up the places of a serious one.
    const kept = new Map<Severity, number>();
    lines.forEach((line, index) => {
      const risk = line.isAdded ? check(lines, index, line) : null;
      if (risk === null) {
        return;
      }
      const { label, value, severity, ...details } = risk;
      const count = kept.get(severity) ?? 0;
      if (count >= MAX_WORKFLOW_RISKS_PER_FILE) {
        unlisted.set(severity, (unlisted.get(severity) ?? 0) + 1);
        return;
      }
      kept.set(severity, count + 1);
      found.push({
        ...details,
        severity,
        // The line itself is not quoted: findings are stored and published, source is not.
        evidence: [{ label, value }],
        filePath: file.path,
        line: line.line,
      });
    });
  }
  return { found, unlisted };
}

/** Most severe first. The checks only use these three. */
const SEVERITY_ORDER: readonly Severity[] = ["high", "medium", "low"];

export const workflowRisksRule = defineRule({
  id: "workflow-risks",
  version: "1.0.0",
  description:
    "Reports risky settings on lines added to GitHub Actions workflows and actions, such as privileged triggers, write permissions, unpinned actions and untrusted text in scripts.",
  defaultSeverity: "medium",
  optionsSchema,
  run(context, options): RuleOutput {
    const isWorkflow = createPathMatcher(WORKFLOW_FILE_PATTERNS);
    const isAction = createPathMatcher(ACTION_FILE_PATTERNS);
    const isExcluded = createPathMatcher(options.exclude);
    const enabled = WORKFLOW_CHECKS.filter((name) => !options.disabledChecks.includes(name)).map(
      (name) => CHECKS[name],
    );
    const forWorkflows = enabled.map((check) => check.run);
    const forActions = enabled.filter((check) => !check.workflowsOnly).map((check) => check.run);

    const found: RuleFindingDraft[] = [];
    const unlisted = new Map<Severity, number>();
    for (const file of context.files) {
      const inWorkflow = isWorkflow(file.path);
      if ((!inWorkflow && !isAction(file.path)) || isExcluded(file.path)) {
        continue;
      }
      const risks = risksIn(file, inWorkflow ? forWorkflows : forActions);
      found.push(...risks.found);
      for (const [severity, count] of risks.unlisted) {
        unlisted.set(severity, (unlisted.get(severity) ?? 0) + count);
      }
    }

    const ordered = SEVERITY_ORDER.flatMap((severity) =>
      found.filter((finding) => finding.severity === severity),
    );
    const listed = ordered.slice(0, options.maxFindings);
    for (const { severity } of ordered.slice(options.maxFindings)) {
      if (severity !== undefined) {
        unlisted.set(severity, (unlisted.get(severity) ?? 0) + 1);
      }
    }

    const mostSevere = SEVERITY_ORDER.find((severity) => unlisted.has(severity));
    if (mostSevere === undefined) {
      return listed;
    }
    const count = [...unlisted.values()].reduce((total, part) => total + part, 0);
    return [
      ...listed,
      {
        severity: mostSevere,
        confidence: UNLISTED_CONFIDENCE,
        message: `${pluralize(count, "more risky workflow setting")} ${count === 1 ? "was" : "were"} added and ${count === 1 ? "is" : "are"} not listed one by one.`,
        evidence: [
          { label: "Listed individually", value: String(listed.length) },
          { label: "Not listed", value: String(count) },
        ],
      },
    ];
  },
});
