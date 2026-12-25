import { describe, expect, it } from "vitest";
import { createReviewEngine } from "../../../src/index.js";
import { workflowRisksRule } from "../../../src/rules/workflow-risks.rule.js";
import { buildContext, buildFile, runRuleWith, type FileInput } from "../../helpers/builders.js";

const WORKFLOW = ".github/workflows/ci.yml";
const SHA = "0123456789abcdef0123456789abcdef01234567";
const TITLE = "${{ github.event.pull_request.title }}";

/** A file whose diff shows the given lines; those that start with a space are unchanged. */
function diffOf(path: string, start: number, ...lines: string[]): FileInput {
  const additions = lines.filter((line) => line.startsWith("+")).length;
  const unchanged = lines.length - additions;
  return buildFile({
    path,
    additions,
    deletions: 0,
    patch: [`@@ -${start},${unchanged} +${start},${lines.length} @@`, ...lines].join("\n"),
  });
}

const added = (path: string, ...lines: string[]): FileInput =>
  diffOf(path, 1, ...lines.map((line) => `+${line}`));

const run = (files: FileInput[], options?: unknown): ReturnType<typeof runRuleWith> =>
  runRuleWith(workflowRisksRule, buildContext({ files }), options);

const runLines = (...lines: string[]): ReturnType<typeof runRuleWith> =>
  run([added(WORKFLOW, ...lines)]);

/** The first evidence value of each finding: the fixed words that say what was found. */
async function valuesFor(...lines: string[]): Promise<(string | undefined)[]> {
  return (await runLines(...lines)).map((finding) => finding.evidence[0]?.value);
}

describe("workflow-risks: privileged-trigger", () => {
  it.each([
    ["a key", "  pull_request_target:", "pull_request_target", "high"],
    ["a list item", "  - pull_request_target", "pull_request_target", "high"],
    ["a single value", "on: pull_request_target # why", "pull_request_target", "high"],
    ["a flow list", "on: [push, pull_request_target]", "pull_request_target", "high"],
    ["a flow map", '"on": { workflow_run: { workflows: [CI] } }', "workflow_run", "medium"],
    ["workflow_run", "  workflow_run:", "workflow_run", "medium"],
  ])("reports %s", async (_name, line, trigger, severity) => {
    await expect(runLines(line)).resolves.toEqual([
      {
        severity,
        confidence: 0.8,
        message: `This line adds the ${trigger} trigger, which can run with secrets and a write token for a pull request from a fork.`,
        evidence: [{ label: "Trigger", value: trigger }],
        filePath: WORKFLOW,
        line: 1,
        suggestion: expect.any(String) as string,
      },
    ]);
  });

  it.each([
    "on: pull_request",
    "on: [push, pull_request] # not pull_request_target",
    "# on: pull_request_target",
    "  if: github.event_name == 'pull_request_target'",
    "    on: pull_request_target",
    "name: pull_request_target",
    "on:",
  ])("does not report %s", async (line) => {
    await expect(runLines(line)).resolves.toEqual([]);
  });
});

describe("workflow-risks: write-permission", () => {
  it("reports write access to everything as high", async () => {
    const [finding] = await runLines("permissions: write-all");

    expect(finding).toMatchObject({
      severity: "high",
      confidence: 0.9,
      message: "This line gives the workflow token write access to every scope.",
    });
  });

  it.each([
    ["  contents: write", "contents"],
    ["  id-token: 'write' # for OIDC", "id-token"],
    ["permissions: { contents: write, issues: read, packages: write }", "contents, packages"],
  ])("names the scopes of %s", async (line, scopes) => {
    const [finding] = await runLines(line);

    expect(finding).toMatchObject({
      severity: "low",
      evidence: [{ label: "Write access", value: scopes }],
    });
  });

  it.each([
    "permissions: read-all",
    "permissions: {}",
    "permissions:",
    "  contents: read",
    "  mode: write",
    "  contents: write-ish",
  ])("does not report %s", async (line) => {
    await expect(runLines(line)).resolves.toEqual([]);
  });
});

describe("workflow-risks: unpinned-reference", () => {
  it.each([
    ["      - uses: actions/checkout@v7", "action without a full commit SHA"],
    ["        uses: 'some/action/path@main'", "action without a full commit SHA"],
    ["      - uses: some/action@0123456", "action without a full commit SHA"],
    [
      "    uses: some/repo/.github/workflows/build.yml@v1",
      "reusable workflow without a full commit SHA",
    ],
    ["      - uses: docker://alpine:3.8", "image without a sha256 digest"],
  ])("reports %s", async (line, value) => {
    const [finding] = await runLines(line);

    expect(finding).toMatchObject({ severity: "medium", confidence: 0.9 });
    expect(finding?.evidence).toEqual([{ label: "Reference", value }]);
  });

  it.each([
    `      - uses: actions/checkout@${SHA} # v7.0.1`,
    `      - uses: "actions/checkout@${SHA}"`,
    "      - uses: ./.github/actions/setup",
    "      - uses: ./packages/a@b/setup",
    "      - uses: $/.github/actions/setup",
    `      - uses: docker://alpine@sha256:${"a".repeat(64)}`,
    "      - uses: some/action",
    "      - uses: name@v1",
    "      - uses:",
    "      - uses: 'unclosed/quote@v1",
    "      # - uses: some/action@v1",
  ])("does not report %s", async (line) => {
    await expect(runLines(line)).resolves.toEqual([]);
  });
});

describe("workflow-risks: script-injection", () => {
  it("reports untrusted text on a run line", async () => {
    await expect(runLines(`      - run: echo "${TITLE}"`)).resolves.toEqual([
      {
        severity: "high",
        confidence: 0.8,
        message: "This line puts untrusted text (pull request title) directly into a script.",
        evidence: [{ label: "Untrusted value", value: "pull request title" }],
        filePath: WORKFLOW,
        line: 1,
        suggestion: expect.stringContaining("environment variable") as string,
      },
    ]);
  });

  it.each([
    ["github.event.pull_request.body", "pull request description"],
    ["github.head_ref", "pull request branch name"],
    ["github.event.pull_request.head.ref", "pull request branch name"],
    ["github.event.pull_request.head.label", "pull request branch name"],
    ["github.event.pull_request.head.repo.default_branch", "fork's default branch name"],
    ["github.event.issue.title", "issue title"],
    ["github.event.issue.body", "issue description"],
    ["github.event.comment.body", "comment text"],
    ["github.event.review.body", "review text"],
    ["github.event.discussion.title", "discussion title"],
    ["github.event.discussion.body", "discussion text"],
    ["github.event.head_commit.message", "commit message"],
    ["github.event.commits[0].message", "commit message"],
    ["github.event.commits.*.author.email", "commit author"],
    ["github.event.workflow_run.head_commit.author.name", "commit author"],
    ["github.event.workflow_run.head_branch", "branch name of the triggering run"],
    ["github.event.pages[0].page_name", "wiki page name"],
    ["GitHub.Event['issue']['title']", "issue title"],
    ["github.ref == 'x' && github.head_ref", "pull request branch name"],
    ["toJSON(github.event)", "whole event"],
  ])("recognises %s", async (expression, label) => {
    await expect(valuesFor(`run: echo \${{ github.sha }} \${{ ${expression} }}`)).resolves.toEqual([
      label,
    ]);
  });

  it.each([
    "run: echo ${{ github.sha }}",
    "run: echo ${{ github.event.pull_request.number }}",
    "run: echo ${{ github.head_ref == 'main' }}",
    "run: echo ${{ 'main' != github.head_ref }}",
    "run: echo ${{ contains(github.event.issue.title, 'bug') }}",
    "run: echo ${{ github.head_ref",
    "run: echo github.head_ref",
    `  TITLE: ${TITLE}`,
    `  if: ${TITLE}`,
    `  - ${TITLE}`,
    `# ${TITLE}`,
  ])("does not report %s", async (line) => {
    await expect(runLines(line)).resolves.toEqual([]);
  });

  it("follows a script over several lines and stops at its end", async () => {
    const findings = await runLines(
      "      - run: |",
      "          echo start",
      "",
      `          # ${TITLE}`,
      `          title: ${TITLE}`,
      "        env:",
      `          TITLE: ${TITLE}`,
      "      - uses: ./local",
      "        with:",
      "          script: >-",
      `            log('${TITLE}')`,
    );

    expect(findings.map(({ line, confidence }) => [line, confidence])).toEqual([
      [4, 0.8],
      [5, 0.8],
      [11, 0.8],
    ]);
  });

  it("uses unchanged lines to see that an added line is in a script", async () => {
    const file = diffOf(
      WORKFLOW,
      20,
      "       - run: |",
      "           make",
      `+          x ${TITLE}`,
    );

    await expect(run([file])).resolves.toEqual([
      expect.objectContaining({ line: 22, confidence: 0.8 }),
    ]);
  });

  it("reports nothing for an unchanged line", async () => {
    const file = diffOf(WORKFLOW, 1, ` run: echo ${TITLE}`, "+name: CI");

    await expect(run([file])).resolves.toEqual([]);
  });

  it("is less certain, and says so, when the start of the block is not in the diff", async () => {
    const file = diffOf(WORKFLOW, 40, "           make", `+          echo "${TITLE}"`);

    await expect(run([file])).resolves.toEqual([
      expect.objectContaining({
        confidence: 0.5,
        message:
          "This line puts untrusted text (pull request title) into what may be a script; the start of the block is not in the diff.",
      }),
    ]);
  });

  it("does not carry a block over a gap in the diff", async () => {
    const patch = `@@ -1,0 +1,1 @@\n+  body: |\n@@ -30,0 +31,1 @@\n+    echo ${TITLE}`;
    const file = buildFile({ path: WORKFLOW, additions: 2, deletions: 0, patch });

    await expect(run([file])).resolves.toEqual([expect.objectContaining({ confidence: 0.5 })]);
  });

  it("does not report text of another block, whatever it looks like", async () => {
    await expect(
      runLines(
        "    body: |",
        `      Thanks for ${TITLE}`,
        "      uses: some/action@v1",
        "      permissions: write-all",
        "      secrets: inherit",
        "      pull_request_target:",
        "      ref: ${{ github.head_ref }}",
        "    list:",
        "      - >",
        `        ${TITLE} again`,
      ),
    ).resolves.toEqual([]);
  });
});

describe("workflow-risks: inherited-secrets", () => {
  it("reports secrets: inherit", async () => {
    await expect(runLines("    secrets: inherit")).resolves.toEqual([
      expect.objectContaining({ severity: "medium", confidence: 0.9 }),
    ]);
  });

  it.each(["    secrets:", "      token: inherit"])("does not report %s", async (line) => {
    await expect(runLines(line)).resolves.toEqual([]);
  });
});

describe("workflow-risks: pull-request-checkout", () => {
  const checkout = `      - uses: actions/checkout@${SHA}`;
  const ref = "          ref: ${{ github.event.pull_request.head.sha }}";

  it("reports a checkout of the head that does not drop its credentials", async () => {
    await expect(
      runLines(
        checkout,
        "        with:",
        ref,
        "      - uses: ./x",
        "        with:",
        "          persist-credentials: false",
      ),
    ).resolves.toEqual([expect.objectContaining({ severity: "medium", confidence: 0.6, line: 3 })]);
  });

  it.each([
    [
      "credentials dropped after it",
      [checkout, "  with:", ref, "          persist-credentials: false"],
    ],
    ["credentials dropped before it", [checkout, "          persist-credentials: false", ref]],
    ["another action", ["      - uses: ./x", "        with:", ref]],
    ["no visible step", [ref]],
    ["another ref", [checkout, "        with:", "          ref: main"]],
  ])("does not report %s", async (_name, lines) => {
    await expect(runLines(...lines)).resolves.toEqual([]);
  });

  it("does not look for the step across a gap in the diff", async () => {
    const patch = `@@ -1,0 +1,1 @@\n+${checkout}\n@@ -30,0 +31,1 @@\n+${ref}\n@@ -50,0 +52,1 @@\n+name: x`;
    const file = buildFile({ path: WORKFLOW, additions: 3, deletions: 0, patch });

    await expect(run([file])).resolves.toEqual([]);
  });

  it("looks for the step only a bounded distance away", async () => {
    const filler = Array.from({ length: 60 }, () => "          fetch-depth: 1");

    await expect(runLines(checkout, ...filler, ref)).resolves.toEqual([]);
    await expect(runLines(checkout, ref, ...filler)).resolves.toHaveLength(1);
  });

  it("reports the setting that allows a fork's code to be checked out", async () => {
    await expect(runLines("          allow-unsafe-pr-checkout: true")).resolves.toEqual([
      expect.objectContaining({ severity: "high", confidence: 0.9 }),
    ]);
    await expect(runLines("          allow-unsafe-pr-checkout: false")).resolves.toEqual([]);
  });
});

describe("workflow-risks: files, limits and options", () => {
  const unpinned = "      - uses: some/action@v1";

  it.each([".github/workflows/a.yaml", "action.yml", "tools/setup/action.yaml"])(
    "checks %s",
    async (path) => {
      await expect(run([added(path, unpinned)])).resolves.toHaveLength(1);
    },
  );

  it.each(["ci.yml", ".github/workflows/old/ci.yml", ".github/workflows/README.md", "action.ts"])(
    "does not check %s",
    async (path) => {
      await expect(run([added(path, unpinned)])).resolves.toEqual([]);
    },
  );

  it("checks an action definition only for what it can contain", async () => {
    const file = added(
      "action.yml",
      "  workflow_run:",
      "  contents: write",
      "  secrets: inherit",
      `  run: echo ${TITLE}`,
    );

    await expect(run([file])).resolves.toEqual([expect.objectContaining({ line: 4 })]);
  });

  it("reports nothing for a removed file, a file without a patch or an empty diff", async () => {
    const files = [
      { ...added(WORKFLOW, unpinned), status: "removed" as const },
      buildFile({ path: "action.yml" }),
    ];

    await expect(run(files)).resolves.toEqual([]);
    await expect(run([])).resolves.toEqual([]);
  });

  it("never copies text from the file into a finding", async () => {
    const findings = await runLines(
      "on: [pull_request_target, CANARY]",
      "permissions: { contents: write, CANARY: write }",
      "  - uses: CANARY/CANARY@CANARY # CANARY",
      `  - run: CANARY ${TITLE} \${{ github.CANARY }}`,
      "    secrets: inherit # CANARY",
      "    allow-unsafe-pr-checkout: true # CANARY",
      `CANARY ${TITLE}`,
    );

    expect(findings).toHaveLength(7);
    expect(JSON.stringify(findings)).not.toContain("CANARY");
  });

  it("states a confidence below 1 on every finding", async () => {
    const findings = await run(
      [added(WORKFLOW, "permissions: write-all", ...Array.from({ length: 5 }, () => unpinned))],
      { maxFindings: 2 },
    );

    expect(findings).toHaveLength(3);
    expect(findings.every(({ confidence }) => (confidence ?? 1) < 1)).toBe(true);
  });

  it("lists the most severe first and counts the rest", async () => {
    const file = added(
      WORKFLOW,
      ...Array.from({ length: 12 }, () => unpinned),
      "permissions: write-all",
    );

    const findings = await run([file], { maxFindings: 3 });

    expect(findings.map(({ line }) => line)).toEqual([13, 1, 2, undefined]);
    expect(findings.at(-1)).toEqual({
      severity: "medium",
      confidence: 0.5,
      message: "10 more risky workflow settings were added and are not listed one by one.",
      evidence: [
        { label: "Listed individually", value: "3" },
        { label: "Not listed", value: "10" },
      ],
    });
  });

  it("lists at most ten of one kind for one file, so that others are listed too", async () => {
    const files = [
      added(WORKFLOW, ...Array.from({ length: 11 }, () => unpinned)),
      added("action.yml", unpinned),
    ];

    const findings = await run(files);

    expect(findings.filter(({ filePath }) => filePath === WORKFLOW)).toHaveLength(10);
    expect(findings.filter(({ filePath }) => filePath === "action.yml")).toHaveLength(1);
    expect(findings.at(-1)?.message).toBe(
      "1 more risky workflow setting was added and is not listed one by one.",
    );
  });

  it("switches off single checks and ignores excluded files", async () => {
    const file = added(WORKFLOW, unpinned, "  contents: write");

    const findings = await run([file], { disabledChecks: ["unpinned-reference"] });
    expect(findings.map(({ line }) => line)).toEqual([2]);
    await expect(run([file], { exclude: [".github/workflows/c*.yml"] })).resolves.toEqual([]);
  });

  it.each([
    { disabledChecks: ["other"] },
    { disabledChecks: "unpinned-reference" },
    { exclude: "x" },
    { exclude: ["{a"] },
    { maxFindings: 0 },
    { maxFindings: 51 },
    { patterns: [] },
  ])("rejects the options %j", (options) => {
    expect(workflowRisksRule.optionsSchema.safeParse(options).success).toBe(false);
  });

  it("reads the start of a very long line and never half a word", async () => {
    const padding = "x".repeat(2_000);

    await expect(runLines(`${unpinned} # ${padding}`)).resolves.toHaveLength(1);
    await expect(runLines(`  - uses: a/${padding}@v1`, padding)).resolves.toEqual([]);
  });

  it("handles hostile lines quickly", async () => {
    const pieces = [
      "${{",
      "${{ github.head_ref==",
      "[",
      "- ",
      " ",
      "['a",
      "a:",
      "'",
      "github.event.",
      "{,",
    ];
    const long = pieces.map((piece) => `run: ${piece.repeat(90_000 / piece.length)}`);
    const many = Array.from({ length: 900 }, () => `run: ${"${{[ github.a }}".repeat(60)}`);
    const refs = Array.from({ length: 5_000 }, () => "  ref: ${{ github.head_ref }}");
    const startedAt = performance.now();

    await run([
      added(WORKFLOW, ...long),
      added("action.yml", ...many),
      added("a/action.yml", ...refs),
    ]);

    expect(performance.now() - startedAt).toBeLessThan(2_000);
  });

  it("says something else than sensitive-file-changes about the same edit", async () => {
    const result = await createReviewEngine().review(
      buildContext({ files: [added(WORKFLOW, unpinned)] }),
    );

    expect(result.diagnostics).toEqual([]);
    expect(result.findings.map(({ ruleId, line }) => [ruleId, line])).toEqual([
      ["sensitive-file-changes", undefined],
      ["workflow-risks", 1],
    ]);
  });
});
