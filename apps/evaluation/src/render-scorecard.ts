import type { CaseScore, Report, Scorecard, Tally } from "./scorecard.schema.js";

const NONE = "—";

function row(cells: readonly (string | number)[]): string {
  return `| ${cells.join(" | ")} |`;
}

/** The first column is text and the others are numbers. */
function table(header: readonly string[], rows: readonly (readonly (string | number)[])[]): string {
  const rule = header.map((_name, index) => (index === 0 ? "---" : "---:"));
  return [row(header), row(rule), ...rows.map(row)].join("\n");
}

function tallyCells(tally: Tally): (string | number)[] {
  return [
    tally.cases,
    tally.problems,
    tally.found,
    tally.missed,
    tally.unmatched,
    tally.unmatchedWithoutLine,
    tally.cleanCases === 0 ? NONE : `${tally.cleanCasesReported} of ${tally.cleanCases}`,
  ];
}

function describeReport({ ruleId, path, line }: Report): string {
  const place = path === undefined ? "the pull request" : `\`${path}\``;
  return `${ruleId} at ${place}${line === undefined ? "" : `:${line}`}`;
}

function describeReports(reports: readonly Report[]): string {
  return reports.length === 0 ? NONE : reports.map(describeReport).join("; ");
}

function caseCells(score: CaseScore): (string | number)[] {
  const found = score.labels.filter((label) => label.isFound).length;
  return [
    score.id,
    score.labels.length === 0 ? NONE : `${found} of ${score.labels.length}`,
    describeReports(score.matched),
    describeReports(score.unmatched),
  ];
}

function sum(values: readonly (number | undefined)[]): number {
  return values.reduce<number>((total, value) => total + (value ?? 0), 0);
}

function renderAi(scorecard: Scorecard): string[] {
  const reviews = scorecard.cases.flatMap(({ id, ai }) => (ai === undefined ? [] : [{ id, ai }]));
  if (reviews.length === 0) {
    return [];
  }
  const incomplete = reviews.filter(({ ai }) => ai.status !== "completed").length;
  const unreported = reviews.filter(({ ai }) => ai.inputTokens === undefined).length;
  const rows = reviews.map(({ id, ai }) => [
    id,
    [ai.status, ai.ending, ai.errorName].filter((word) => word !== undefined).join(", "),
    ai.requestCount,
    ai.toolCallCount,
    ai.inputTokens ?? NONE,
    ai.outputTokens ?? NONE,
    ai.rejectedCount,
  ]);
  const total = [
    "**Total**",
    `${reviews.length - incomplete} of ${reviews.length} completed`,
    sum(reviews.map(({ ai }) => ai.requestCount)),
    sum(reviews.map(({ ai }) => ai.toolCallCount)),
    sum(reviews.map(({ ai }) => ai.inputTokens)),
    sum(reviews.map(({ ai }) => ai.outputTokens)),
    sum(reviews.map(({ ai }) => ai.rejectedCount)),
  ];
  const header = [
    "Case",
    "AI review",
    "Requests",
    "Tool calls",
    "Input tokens",
    "Output tokens",
    "Dropped suggestions",
  ];
  return [
    "## AI reviews",
    ...(incomplete === 0
      ? []
      : [
          `**Incomplete run:** ${incomplete} of ${reviews.length} AI reviews did not complete. Their problems count as missed, so this score cannot be compared with a complete one.`,
        ]),
    ...(unreported === 0
      ? []
      : [`The provider reported no tokens for ${unreported} case(s); the total leaves them out.`]),
    table(header, [...rows, total]),
  ];
}

/** Writes a scorecard as Markdown. It holds places and counts, and no text of a finding. */
export function renderScorecard(scorecard: Scorecard): string {
  const { total, model, lineTolerance } = scorecard;
  const share = total.problems === 0 ? 0 : Math.round((total.found / total.problems) * 100);
  const reviewer = model === undefined ? "rules only" : `rules and AI reviewer (${model})`;
  return `${[
    `# Evaluation: ${reviewer}`,
    `Found ${total.found} of ${total.problems} problems (${share}%). ${total.unmatched} report(s) match no known problem. A report matches within ${lineTolerance} lines. See docs/EVALUATION.md for what this does and does not show.`,
    table(
      [
        "Category",
        "Cases",
        "Problems",
        "Found",
        "Missed",
        "Unmatched reports",
        "… about no line",
        "Clean and reported",
      ],
      [
        ...scorecard.categories.map((entry) => [entry.category, ...tallyCells(entry)]),
        ["**Total**", ...tallyCells(total)],
      ],
    ),
    "## Cases",
    table(
      ["Case", "Found", "Matching reports", "Unmatched reports"],
      scorecard.cases.map(caseCells),
    ),
    ...renderAi(scorecard),
  ].join("\n\n")}\n`;
}
