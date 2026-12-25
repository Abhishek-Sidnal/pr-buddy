import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { EvaluationCase } from "./case.schema.js";
import { readProviderEnvironment } from "./environment.js";
import { evaluateAi, type AiEvaluationOptions } from "./evaluate-ai.js";
import { evaluateRules } from "./evaluate-rules.js";
import { loadCases } from "./load-cases.js";
import { renderScorecard } from "./render-scorecard.js";
import type { CaseScore, Scorecard } from "./scorecard.schema.js";

export const USAGE = [
  "Usage:",
  "  evaluate     [--json <path>] [--update-baseline]",
  "  evaluate:ai  [--json <path>] [--case <id>]...",
  "",
].join("\n");

const SUCCESS = 0;
const FAILED = 1;
const WRONG_USE = 2;

export interface CommandDependencies {
  readonly variables: Readonly<Record<string, string | undefined>>;
  /** The folder of this workspace, which holds `cases` and `baseline`. */
  readonly root: string;
  readonly writeOutput: (text: string) => void;
  /** For progress and problems, so that the output can be redirected to a file. */
  readonly writeError: (text: string) => void;
  /** Replaces the real providers; used by tests. */
  readonly createProvider?: AiEvaluationOptions["createProvider"];
}

export function renderJson(scorecard: Scorecard): string {
  return `${JSON.stringify(scorecard, null, 2)}\n`;
}

async function writeText(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}

interface ParsedCommand {
  readonly mode: string;
  readonly values: {
    readonly json?: string | undefined;
    readonly case?: string[] | undefined;
    readonly "update-baseline"?: boolean | undefined;
  };
}

function parseCommand(args: readonly string[]): ParsedCommand | undefined {
  try {
    const { values, positionals } = parseArgs({
      args: [...args],
      allowPositionals: true,
      options: {
        json: { type: "string" },
        case: { type: "string", multiple: true },
        "update-baseline": { type: "boolean" },
      },
    });
    return { mode: positionals.join(" "), values };
  } catch {
    return undefined;
  }
}

function describeProgress({ id, ai }: CaseScore): string {
  const tokens = (ai?.inputTokens ?? 0) + (ai?.outputTokens ?? 0);
  return `${id}: ${ai?.status ?? "done"}, ${tokens} tokens\n`;
}

/** Runs one evaluation and returns the exit code. The only output is what `docs/EVALUATION.md` lists. */
export async function runCommand(
  args: readonly string[],
  dependencies: CommandDependencies,
): Promise<number> {
  const { root, writeOutput, writeError } = dependencies;
  const command = parseCommand(args);
  const wantsBaseline = command?.values["update-baseline"] === true;
  const wantedIds = command?.values.case ?? [];
  const isRules = command?.mode === "rules" && wantedIds.length === 0;
  const isAi = command?.mode === "ai" && !wantsBaseline;
  if (command === undefined || (!isRules && !isAi)) {
    writeError(USAGE);
    return WRONG_USE;
  }

  let cases: readonly EvaluationCase[] = await loadCases(join(root, "cases"));
  let scorecard: Scorecard;
  if (isRules) {
    scorecard = await evaluateRules(cases);
  } else {
    if (wantedIds.length > 0) {
      const unknown = wantedIds.filter((id) => !cases.some((candidate) => candidate.id === id));
      if (unknown.length > 0) {
        writeError(`No such case: ${unknown.join(", ")}\n`);
        return WRONG_USE;
      }
      cases = cases.filter((candidate) => wantedIds.includes(candidate.id));
    }
    const environment = readProviderEnvironment(dependencies.variables);
    if (!environment.ok) {
      writeError(`${environment.problem}\n`);
      return WRONG_USE;
    }
    scorecard = await evaluateAi(cases, {
      settings: environment.settings,
      onCase: (score) => {
        writeError(describeProgress(score));
      },
      ...(dependencies.createProvider === undefined
        ? {}
        : { createProvider: dependencies.createProvider }),
    });
  }

  const table = renderScorecard(scorecard);
  writeOutput(table);
  if (command.values.json !== undefined) {
    await writeText(resolve(root, command.values.json), renderJson(scorecard));
  }
  if (wantsBaseline) {
    await writeText(join(root, "baseline", "rules.md"), table);
    await writeText(join(root, "baseline", "rules.json"), renderJson(scorecard));
  }
  return scorecard.cases.some(({ ai }) => ai !== undefined && ai.status !== "completed")
    ? FAILED
    : SUCCESS;
}
