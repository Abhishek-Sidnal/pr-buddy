import type { Octokit } from "@octokit/rest";
import { z } from "zod";
import { createBoundedGet, UnusableAnswerError, type BoundedGet } from "./bounded-request.js";

/** Longest wait for all requests about one pull request together. */
export const CODE_SCANNING_TIMEOUT_MS = 10_000;
/** Bytes read over all requests about one pull request. */
export const MAX_CODE_SCANNING_RESPONSE_BYTES = 5 * 1_024 * 1_024;
/** Pages of alerts requested for one pull request; the newest alerts come first. */
export const MAX_ALERT_PAGES = 5;
/** Analysed commits looked up for one pull request; the others count as unknown. */
export const MAX_ANALYSED_COMMITS = 5;
const PAGE_SIZE = 100;
/** The start of the name of an error. */
const SUBJECT = "CodeScanning";
const NOT_FOUND = 404;

/** Text beyond these lengths is not a real name or path, and is not published cut off. */
const MAX_TOOL_NAME_LENGTH = 200;
const MAX_RULE_ID_LENGTH = 300;
const MAX_PATH_LENGTH = 1_000;
const MAX_CONFIGURATION_LENGTH = 2_000;

/**
 * GitHub's words for how severe an alert is, in the order alerts are listed. A security alert
 * has a level from `critical` to `low`; any other alert has its rule's `error`, `warning` or
 * `note`. The order between the two kinds is PR Buddy's. `unknown` is any other answer.
 */
export const ALERT_SEVERITIES = [
  "critical",
  "high",
  "error",
  "medium",
  "warning",
  "low",
  "note",
  "unknown",
] as const;

const toolSchema = z.object({ name: z.string().min(1).max(MAX_TOOL_NAME_LENGTH) });
const configurationSchema = z.string().max(MAX_CONFIGURATION_LENGTH).optional();

/** The parts of an analysis that are used. Its error is only looked at for being there. */
const analysisSchema = z.object({
  ref: z.string(),
  commit_sha: z.string().regex(/^[0-9a-f]{40,64}$/),
  tool: toolSchema,
  analysis_key: configurationSchema,
  category: configurationSchema,
  environment: configurationSchema,
  error: z.string().optional(),
});
type Analysis = z.infer<typeof analysisSchema>;

const alertStateSchema = z.enum(["open", "dismissed", "fixed"]);

/**
 * The parts of an alert that are used. Its message, descriptions, help and addresses are
 * third-party text, which can quote source code, and are left out on purpose.
 */
const alertSchema = z.object({
  number: z.number().int().positive(),
  state: alertStateSchema,
  rule: z.object({
    id: z.string().max(MAX_RULE_ID_LENGTH).nullish(),
    severity: z.enum(["error", "warning", "note"]).optional().catch(undefined),
    security_severity_level: z
      .enum(["critical", "high", "medium", "low"])
      .optional()
      .catch(undefined),
  }),
  tool: toolSchema,
  most_recent_instance: z.object({
    state: alertStateSchema.nullish(),
    location: z
      .object({
        path: z.string().min(1).max(MAX_PATH_LENGTH).optional(),
        start_line: z.number().int().positive().optional().catch(undefined),
      })
      .optional(),
  }),
});

const commitSchema = z.object({ parents: z.array(z.object({ sha: z.string() })) });
const pageSchema = z.array(z.unknown());

/** One alert that is open on the pull request's own reference. */
export interface CodeScanningAlert {
  readonly number: number;
  /** The alert's page, built from the repository's name and the number. */
  readonly url: string;
  readonly toolName: string;
  /** Empty when GitHub states no rule. */
  readonly ruleId: string;
  readonly severity: (typeof ALERT_SEVERITIES)[number];
  readonly path?: string;
  readonly line?: number;
}

/** A tool with an analysis of the pull request. */
export interface CodeScanningTool {
  readonly name: string;
  /**
   * What its newest analyses are of: the reviewed commit, alone or merged into the base branch;
   * for at least one of them another commit; or not known.
   */
  readonly analysed: "reviewed-commit" | "other-commit" | "unknown";
}

/** What code scanning has for a pull request at one moment. */
export interface CodeScanningReport {
  /** Empty when there is no analysis of the pull request: then nothing is known about alerts. */
  readonly tools: readonly CodeScanningTool[];
  /** Most severe first, each once. */
  readonly alerts: readonly CodeScanningAlert[];
  /** True when a limit was reached, or a part of the reply could not be used. */
  readonly isIncomplete: boolean;
}

export interface CodeScanningRequest {
  readonly owner: string;
  readonly repo: string;
  readonly pullRequestNumber: number;
  readonly headSha: string;
  /** Replaceable so tests do not wait. */
  readonly timeoutMs?: number;
}

const NO_ANALYSIS: CodeScanningReport = { tools: [], alerts: [], isIncomplete: false };

function parsePage(value: unknown): readonly unknown[] {
  const page = pageSchema.safeParse(value);
  if (!page.success) {
    throw new UnusableAnswerError(SUBJECT, "Unreadable");
  }
  return page.data;
}

/**
 * Whether a commit is the reviewed one: itself, or GitHub's merge of it into the base branch,
 * which is what a workflow run for a pull request normally analyses. That merge names the head
 * as its second parent; a later commit on the branch names it as its first, and is not it.
 */
async function classifyCommit(
  get: BoundedGet,
  { owner, repo, headSha }: CodeScanningRequest,
  commitSha: string,
): Promise<CodeScanningTool["analysed"]> {
  if (commitSha === headSha) {
    return "reviewed-commit";
  }
  try {
    const { value } = await get("GET /repos/{owner}/{repo}/git/commits/{commit_sha}", {
      owner,
      repo,
      commit_sha: commitSha,
    });
    const commit = commitSchema.safeParse(value);
    if (!commit.success) {
      return "unknown";
    }
    const { parents } = commit.data;
    return parents.length === 2 && parents[1]?.sha === headSha ? "reviewed-commit" : "other-commit";
  } catch {
    return "unknown";
  }
}

/** Says for each tool what its newest analyses are of. The least certain answer wins. */
async function describeTools(
  get: BoundedGet,
  request: CodeScanningRequest,
  analyses: readonly Analysis[],
): Promise<CodeScanningTool[]> {
  const commits = [...new Set(analyses.map((analysis) => analysis.commit_sha))];
  const classified = new Map<string, CodeScanningTool["analysed"]>();
  for (const sha of commits.slice(0, MAX_ANALYSED_COMMITS)) {
    classified.set(sha, await classifyCommit(get, request, sha));
  }
  const tools = new Map<string, CodeScanningTool>();
  for (const { tool, commit_sha: sha } of analyses) {
    const analysed = classified.get(sha) ?? "unknown";
    const before = tools.get(tool.name)?.analysed;
    const isWorse =
      before === undefined ||
      analysed === "other-commit" ||
      (analysed === "unknown" && before === "reviewed-commit");
    if (isWorse) {
      tools.set(tool.name, { name: tool.name, analysed });
    }
  }
  return [...tools.values()];
}

/** Keeps the newest analysis of each configuration. GitHub lists the newest first. */
function newestAnalyses(
  entries: readonly unknown[],
  pullRequestNumber: number,
): { analyses: Analysis[]; isIncomplete: boolean } {
  const refs = [`refs/pull/${pullRequestNumber}/merge`, `refs/pull/${pullRequestNumber}/head`];
  const newest = new Map<string, Analysis>();
  let isIncomplete = false;
  for (const entry of entries) {
    const parsed = analysisSchema.safeParse(entry);
    // An analysis under another reference is not one of this pull request.
    if (!parsed.success || !refs.includes(parsed.data.ref)) {
      isIncomplete = true;
      continue;
    }
    const { tool, analysis_key: key, category, environment, ref } = parsed.data;
    const configuration = JSON.stringify([tool.name, key, category, environment, ref]);
    if (!newest.has(configuration)) {
      newest.set(configuration, parsed.data);
      // GitHub reports a problem with this analysis. Its text is not repeated.
      isIncomplete ||= (parsed.data.error ?? "") !== "";
    }
  }
  return { analyses: [...newest.values()], isIncomplete };
}

/** Reads the open alerts of the given references. Rejects only if nothing could be read. */
async function readAlerts(
  get: BoundedGet,
  { owner, repo }: CodeScanningRequest,
  refs: readonly string[],
): Promise<Pick<CodeScanningReport, "alerts" | "isIncomplete">> {
  const found = new Map<number, CodeScanningAlert>();
  let isIncomplete = false;
  let pageCount = 0;

  function add(entry: unknown): void {
    const parsed = alertSchema.safeParse(entry);
    if (!parsed.success) {
      isIncomplete = true;
      return;
    }
    const { number, state, rule, tool, most_recent_instance: instance } = parsed.data;
    if (state !== "open" || (instance.state ?? "open") !== "open") {
      return;
    }
    const { path, start_line: line } = instance.location ?? {};
    found.set(number, {
      number,
      url: `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/security/code-scanning/${number}`,
      toolName: tool.name,
      ruleId: rule.id ?? "",
      severity: rule.security_severity_level ?? rule.severity ?? "unknown",
      ...(path === undefined ? {} : { path }),
      ...(line === undefined ? {} : { line }),
    });
  }

  for (const ref of refs) {
    let hasNext = true;
    for (let page = 1; hasNext; page += 1) {
      if (pageCount >= MAX_ALERT_PAGES) {
        isIncomplete = true;
        break;
      }
      try {
        const answer = await get("GET /repos/{owner}/{repo}/code-scanning/alerts", {
          owner,
          repo,
          ref,
          state: "open",
          per_page: PAGE_SIZE,
          page,
        });
        parsePage(answer.value).forEach(add);
        hasNext = answer.hasNext;
      } catch (error) {
        if (pageCount === 0) {
          throw error;
        }
        isIncomplete = true;
        break;
      }
      pageCount += 1;
    }
  }
  const rank = (alert: CodeScanningAlert): number => ALERT_SEVERITIES.indexOf(alert.severity);
  return {
    // Sorting is stable, so within a severity GitHub's own order is kept.
    alerts: [...found.values()].sort((a, b) => rank(a) - rank(b)),
    isIncomplete,
  };
}

/**
 * Asks GitHub what code scanning has for a pull request now: which tools analysed it, whether
 * they analysed the reviewed commit, and the alerts open on it. It does not wait for a scanner.
 * One try, within one time limit. An alert is not said to be new: the API does not tell.
 *
 * Rejects when GitHub refuses, is too slow, or answers something unusable.
 */
export async function listCodeScanningAlerts(
  octokit: Octokit,
  request: CodeScanningRequest,
): Promise<CodeScanningReport> {
  const { owner, repo, pullRequestNumber } = request;
  const get = createBoundedGet(octokit, {
    subject: SUBJECT,
    timeoutMs: request.timeoutMs ?? CODE_SCANNING_TIMEOUT_MS,
    maxBytes: MAX_CODE_SCANNING_RESPONSE_BYTES,
  });

  let entries: readonly unknown[];
  try {
    const { value } = await get("GET /repos/{owner}/{repo}/code-scanning/analyses", {
      owner,
      repo,
      pr: pullRequestNumber,
      per_page: PAGE_SIZE,
    });
    entries = parsePage(value);
  } catch (error) {
    // GitHub answers 404 "no analysis found" for a repository that has none.
    if (error instanceof Error && "status" in error && error.status === NOT_FOUND) {
      return NO_ANALYSIS;
    }
    throw error;
  }
  if (entries.length === 0) {
    return NO_ANALYSIS;
  }
  const newest = newestAnalyses(entries, pullRequestNumber);
  if (newest.analyses.length === 0) {
    // There are analyses, and none can be read. That must not look like having none.
    throw new UnusableAnswerError(SUBJECT, "Unreadable");
  }

  const refs = [...new Set(newest.analyses.map((analysis) => analysis.ref))];
  const alerts = await readAlerts(get, request, refs);
  return {
    // Last, so that a slow lookup of commits cannot cost the alerts.
    tools: await describeTools(get, request, newest.analyses),
    alerts: alerts.alerts,
    isIncomplete: newest.isIncomplete || alerts.isIncomplete,
  };
}
