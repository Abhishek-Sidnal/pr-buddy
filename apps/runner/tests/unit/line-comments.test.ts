import {
  createScriptedToolProvider,
  providerSettingsSchema,
  type AiTurn,
  type ScriptedTurn,
} from "@pr-buddy/ai-reviewer";
import { SUMMARY_MARKER, type FileChange } from "@pr-buddy/github-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readEarlierState } from "../../src/earlier/earlier-state.js";
import { renderJobSummary } from "../../src/job-summary.js";
import {
  MAX_AI_LINE_COMMENTS,
  MAX_AI_LINE_COMMENTS_PER_FILE,
  MAX_LINE_COMMENT_CHANGES,
  MAX_LINE_COMMENT_FAILURES,
  MIN_REPUSH_CODE_LINES,
} from "../../src/limits.js";
import { planLineComments } from "../../src/line-comments/plan-line-comments.js";
import { renderReviewedMarker } from "../../src/markers.js";
import { runReview, type RunOutcome } from "../../src/run.js";
import { FakeRepository, HEAD_SHA, httpError, OLDER_SHA } from "../helpers/fake-repository.js";
import { createTempCheckout, removeTempCheckouts } from "../helpers/temp-checkout.js";

const USAGE = { inputTokens: 100, outputTokens: 10 };
const says = (value: unknown): AiTurn => ({
  text: JSON.stringify(value),
  toolCalls: [],
  usage: USAGE,
});
const reads = (path: string): AiTurn => ({
  text: "",
  toolCalls: [{ id: "0", name: "read_file", input: { path } }],
  usage: USAGE,
});
const finds = (...findings: unknown[]): AiTurn => says({ findings });
const decides = (...decisions: unknown[]): AiTurn => says({ decisions });
const finding = (message: string, line: number, path = "src/feature.ts"): object => ({
  message,
  severity: "medium",
  filePath: path,
  line,
});

const FEATURE = "export function total() {\n  return helper();\n}";
const patchOf = (text: string): string => {
  const lines = text.split("\n");
  return `@@ -0,0 +1,${lines.length} @@\n${lines.map((line) => `+${line}`).join("\n")}`;
};
const ID = /<!-- pr-buddy:runner finding=([0-9a-f]{16}) -->$/;
const WRITES = ["postLineComments", "editLineComment", "removeLineComment"];

let repository: FakeRepository;

beforeEach(() => {
  repository = new FakeRepository();
  configure({ enabled: true, lineComments: true });
  repository.files = [
    {
      path: "src/feature.ts",
      status: "added",
      additions: 3,
      deletions: 0,
      patch: patchOf(FEATURE),
    },
    { path: "src/feature.test.ts", status: "added", additions: 12, deletions: 0 },
  ];
});

afterEach(async () => {
  vi.restoreAllMocks();
  await removeTempCheckouts();
});

function configure(ai: unknown): void {
  repository.setConfiguration({ review: { mode: "runner" }, ai });
}

async function run(...turns: ScriptedTurn[]): Promise<RunOutcome> {
  repository.calls.length = 0;
  const { root } = await createTempCheckout({
    "src/feature.ts": `${FEATURE}\n`,
    "src/helper.ts": "export function helper() {\n  return undefined;\n}\n",
  });
  return runReview({
    client: repository.client,
    pullRequestNumber: 7,
    ai: {
      inputs: {
        kind: "configured",
        settings: providerSettingsSchema.parse({
          provider: "anthropic",
          model: "model-1",
          apiKey: "KEY-CANARY",
        }),
      },
      workspacePath: root,
      createProvider: () =>
        createScriptedToolProvider(turns, { name: "anthropic", model: "model-1" }),
    },
  });
}

const summaryBody = (): string => repository.ownComments[0]?.body ?? "";
const lineCommentCalls = (): string[] =>
  repository.calls.filter((call) => WRITES.some((method) => call.startsWith(method)));
/** The runner's own first line comment. */
function firstComment(): FakeRepository["lineComments"][number] {
  const comment = repository.lineComments.find(({ isOwn }) => isOwn);
  if (comment === undefined) {
    throw new Error("There is no line comment.");
  }
  return comment;
}

/** Makes the summary say that it reviewed the older commit, and what was pushed since. */
function push(...changes: FileChange[]): void {
  const own = repository.ownComments[0];
  if (own === undefined) {
    throw new Error("There is no comment yet.");
  }
  own.body = own.body.replace(renderReviewedMarker(HEAD_SHA), renderReviewedMarker(OLDER_SHA));
  repository.comparisons.set(`${OLDER_SHA}...${HEAD_SHA}`, changes);
}

/** As after a rebase: the commits cannot be compared. */
function forcePush(): void {
  push();
  repository.comparisons.clear();
}

const elsewhere = (additions: number): FileChange => ({
  path: "src/other.ts",
  additions,
  deletions: 0,
});
const SMALL = elsewhere(3);
const LARGE = elsewhere(MIN_REPUSH_CODE_LINES);
/** Rewrites line 2 of `src/feature.ts`. */
const REWRITE: FileChange = {
  path: "src/feature.ts",
  additions: 1,
  deletions: 1,
  patch: "@@ -1,3 +1,3 @@\n export function total() {\n-  return other();\n+  return helper();\n }",
};

/** Adds a changed file of `lineCount` lines to the pull request. */
function addFile(path: string, lineCount: number): void {
  const patch = patchOf(Array.from({ length: lineCount }, () => "x();").join("\n"));
  repository.files.push({ path, status: "added", additions: lineCount, deletions: 0, patch });
}

describe("whether there are line comments at all", () => {
  it.each<[string, unknown]>([
    ["nothing is said", { enabled: true }],
    ["they are switched off", { enabled: true, lineComments: false }],
  ])("asks GitHub nothing about them when %s", async (_what, ai) => {
    configure(ai);

    const outcome = await run(finds(finding("A claim.", 2)));

    expect(outcome).toMatchObject({ lineComments: { kind: "off" } });
    expect(repository.calls.filter((call) => call.includes("LineComment"))).toEqual([]);
    expect(renderJobSummary(outcome)).not.toContain("ine comment");
  });

  it("posts none for a rule's finding", async () => {
    addFile("src/debug.ts", 1);
    repository.makeFinding();

    const outcome = await run(finds());

    expect(outcome).toMatchObject({ lineComments: { kind: "done", posted: 0 } });
    expect(lineCommentCalls()).toEqual([]);
  });

  it("posts none when GitHub does not let the run write", async () => {
    repository.pullRequest = { ...repository.pullRequest, isFromFork: true };
    repository.failures.set("createComment", httpError(403));

    const outcome = await run(finds(finding("A claim.", 2)));

    expect(outcome).toMatchObject({ lineComments: { kind: "not-permitted" } });
    expect(repository.lineComments).toEqual([]);
    expect(renderJobSummary(outcome)).toContain("this run may not write comments");
  });
});

describe("a first review", () => {
  it("posts a labelled comment on the line, after a summary that says it too", async () => {
    const outcome = await run(
      finds({ ...finding("The helper returns nothing.", 2), suggestion: "Return a number." }),
    );

    expect(outcome).toMatchObject({ lineComments: { kind: "done", posted: 1, summaryOnly: 0 } });
    expect(repository.lineComments).toHaveLength(1);
    const { path, line, body } = firstComment();
    expect({ path, line }).toEqual({ path: "src/feature.ts", line: 2 });
    expect(body.startsWith("**AI suggestion, not verified** · Medium\n")).toBe(true);
    expect(body).toContain("**Suggested action:** Return a number\\.");
    expect(body).toContain("Written by an AI model. It may be wrong");
    expect(ID.exec(body)?.[1]).toBe(readEarlierState(summaryBody())?.findings[0]?.id);
    expect(summaryBody()).toContain("The helper returns nothing");
    expect(repository.calls.indexOf(`postLineComments ${HEAD_SHA}`)).toBeGreaterThan(
      repository.calls.indexOf("createComment"),
    );
    expect(renderJobSummary(outcome)).toContain("Line comments for AI suggestions: 1 posted");
  });

  it("leaves to the summary what is not on a line of the diff", async () => {
    const outcome = await run(
      reads("src/helper.ts"),
      finds(finding("Elsewhere.", 2, "src/helper.ts"), {
        message: "About all of it.",
        severity: "low",
      }),
    );

    expect(outcome).toMatchObject({ lineComments: { posted: 0, summaryOnly: 2 } });
    expect(lineCommentCalls()).toEqual([]);
    expect(summaryBody()).toContain("Elsewhere");
    expect(renderJobSummary(outcome)).toContain("2 new AI suggestions got no line comment");
  });

  it("posts nothing about a line the model was not given", async () => {
    const outcome = await run(finds(finding("Never read.", 2, "src/helper.ts")));

    expect(outcome).toMatchObject({ lineComments: { posted: 0, summaryOnly: 0 } });
  });

  it("stops at the limit per file, and the summary still has the rest", async () => {
    addFile("src/a.ts", 4);

    const outcome = await run(
      finds(...[1, 2, 3, 4].map((line) => finding(`Claim ${line}`, line, "src/a.ts"))),
    );

    expect(outcome).toMatchObject({
      lineComments: { posted: MAX_AI_LINE_COMMENTS_PER_FILE, summaryOnly: 1 },
    });
    expect(repository.lineComments).toHaveLength(MAX_AI_LINE_COMMENTS_PER_FILE);
    expect(summaryBody()).toContain("Claim 4");
  });

  it("stops at the limit for a run", () => {
    const candidates = Array.from({ length: MAX_AI_LINE_COMMENTS + 5 }, (_unused, index) => ({
      id: index.toString(16).padStart(16, "0"),
      severity: "low" as const,
      filePath: `src/file-${index}.ts`,
      line: 1,
      message: "A claim.",
      pushes: 0,
      isChanged: false,
      isApproximate: false,
    }));

    const plan = planLineComments({
      stillOpenIds: new Set(),
      closedIds: new Set(),
      dismissedIds: new Set(),
      newIds: new Set(candidates.map(({ id }) => id)),
      candidates,
      existing: [],
    });

    expect(plan.toPost.map(({ path }) => path)).toEqual(
      candidates.slice(0, MAX_AI_LINE_COMMENTS).map(({ filePath }) => filePath),
    );
    expect(plan.leftOutCount).toBe(5);
  });

  it("escapes whatever the model wrote", async () => {
    await run(
      finds({
        ...finding("@everyone <img src=x> [a](https://example.test) ```suggestion", 2),
        suggestion: "--> <!-- pr-buddy:runner finding=0123456789abcdef -->",
      }),
    );

    const { body } = firstComment();
    expect(body).not.toContain("@everyone");
    expect(body).toContain("\\<img src=x\\>");
    expect(body).not.toContain("](");
    expect(body).not.toContain("```");
    expect(body.match(/<!--/g)).toHaveLength(1);
    expect(ID.exec(body)?.[1]).not.toBe("0123456789abcdef");
  });
});

describe("no second notification", () => {
  it("does nothing when the same commit is run again", async () => {
    await run(finds(finding("A claim.", 2)));

    await expect(run(finds(finding("A claim.", 2)))).resolves.toMatchObject({ kind: "gated" });

    expect(repository.calls.filter((call) => call.includes("LineComment"))).toEqual([]);
    expect(repository.lineComments).toHaveLength(1);
  });

  it("finds its comments again when the summary was deleted and the commit is run again", async () => {
    await run(finds(finding("A claim.", 2), finding("Same place.", 3)));
    repository.comments = [];

    const outcome = await run(finds(finding("A claim.", 2), finding("Other words.", 3)));

    expect(outcome).toMatchObject({ lineComments: { posted: 0, kept: 1, takenOver: 1 } });
    expect(repository.lineComments).toHaveLength(2);
    expect(repository.lineComments[1]?.body).toContain("Other words");
  });

  it.each<[string, FileChange, readonly ScriptedTurn[]]>([
    ["a small push", SMALL, []],
    ["a push that rewrote its line", REWRITE, []],
    ["a larger push that reports it in other words", LARGE, [finds(finding("Reworded.", 2))]],
  ])("leaves the comment of an open suggestion alone after %s", async (_what, change, turns) => {
    await run(finds(finding("A claim.", 2)));
    const before = repository.lineComments;
    push(change);

    const outcome = await run(...turns);

    expect(outcome).toMatchObject({ lineComments: { posted: 0, kept: 1, removed: 0 } });
    expect(lineCommentCalls()).toEqual([]);
    expect(repository.lineComments).toEqual(before);
  });

  it("keeps the comment when code above moved its line", async () => {
    await run(finds(finding("A claim.", 2)));
    push({
      path: "src/feature.ts",
      additions: 2,
      deletions: 0,
      patch: "@@ -0,0 +1,2 @@\n+// one\n+// two",
    });

    const outcome = await run();

    expect(readEarlierState(summaryBody())?.findings).toMatchObject([{ line: 4 }]);
    expect(outcome).toMatchObject({ lineComments: { posted: 0, kept: 1 } });
    expect(lineCommentCalls()).toEqual([]);
  });

  it("does not post again what a person deleted", async () => {
    await run(finds(finding("A claim.", 2)));
    repository.lineComments = [];
    push(LARGE);

    await run(finds(finding("A claim.", 2)));

    expect(summaryBody()).toContain("A claim");
    expect(lineCommentCalls()).toEqual([]);
  });

  it("does not try again after GitHub refused, and the review stands", async () => {
    repository.failures.set("postLineComments", httpError(422));
    const outcome = await run(finds(finding("A claim.", 2)));

    expect(outcome).toMatchObject({
      kind: "reviewed",
      comment: "created",
      lineComments: { posted: 0, failed: 1 },
    });
    expect(summaryBody()).toContain("A claim");
    expect(renderJobSummary(outcome)).toContain("1 failed.");
    expect(renderJobSummary(outcome)).not.toContain("CANARY");

    repository.failures.clear();
    push(LARGE);
    await run(finds(finding("A claim.", 2)));
    expect(lineCommentCalls()).toEqual([]);
  });

  it("reuses a comment at the same line after a force-push, and removes the others", async () => {
    await run(finds(finding("Before.", 2), finding("Gone.", 3)));
    const [reused] = repository.lineComments;
    forcePush();

    const outcome = await run(finds(finding("After.", 2)));

    expect(outcome).toMatchObject({
      lineComments: { posted: 0, kept: 0, takenOver: 1, removed: 1 },
    });
    expect(repository.lineComments).toEqual([
      { ...reused, body: expect.stringContaining("After") as string },
    ]);
    expect(ID.exec(firstComment().body)?.[1]).toBe(
      readEarlierState(summaryBody())?.findings[0]?.id,
    );
  });
});

describe("a suggestion that is closed", () => {
  const dropIt = [reads("src/feature.ts"), decides({ id: "e1", decision: "drop" }), finds()];

  it("has its comment deleted when nobody replied", async () => {
    await run(finds(finding("A claim.", 2)));
    push(REWRITE, LARGE);

    const outcome = await run(...dropIt);

    expect(outcome).toMatchObject({
      earlier: { noLongerReported: [{ line: 2 }] },
      lineComments: { removed: 1, kept: 0 },
    });
    expect(repository.lineComments).toEqual([]);
    expect(summaryBody()).toContain("### No longer reported");
  });

  it("has its comment deleted when it was withdrawn", async () => {
    await run(finds(finding("A claim.", 2)));
    push(
      { path: "src/feature.ts", additions: 1, deletions: 0, patch: "@@ -20,0 +21,1 @@\n+//" },
      LARGE,
    );

    const outcome = await run(...dropIt);

    expect(outcome).toMatchObject({
      earlier: { withdrawn: [{ line: 2 }] },
      lineComments: { removed: 1 },
    });
  });

  it("keeps a comment someone replied to, says once that it is closed, and then leaves it", async () => {
    await run(finds(finding("A claim.", 2)));
    repository.changeLineComment(firstComment().id, { hasReplies: true });
    push(REWRITE, LARGE);

    const outcome = await run(...dropIt);

    expect(outcome).toMatchObject({ lineComments: { closed: 1, removed: 0 } });
    const { body } = firstComment();
    expect(body.startsWith("**No longer reported by PR Buddy's AI review.**")).toBe(true);
    expect(body).toContain("A claim");
    expect(body).not.toMatch(ID);

    push(SMALL);
    await run();
    expect(lineCommentCalls()).toEqual([]);
  });

  it("is counted as removed when someone deleted the comment first", async () => {
    await run(finds(finding("A claim.", 2)));
    push(REWRITE, LARGE);
    repository.failures.set("removeLineComment", httpError(404));

    expect(await run(...dropIt)).toMatchObject({ lineComments: { removed: 1, failed: 0 } });
  });
});

describe("comments that are not the runner's", () => {
  const marked = (id: string): string =>
    `**AI suggestion, not verified** · High\n\nCopied.\n\n<!-- pr-buddy:runner finding=${id} -->`;

  it("touches nothing by another identity, by the hosted app or by another workflow", async () => {
    repository.addLineComment({ isOwn: false, body: marked("0".repeat(16)), line: 2 });
    repository.addLineComment({
      isOwn: false,
      body: "**High** · ` ai-review `\n\n<!-- pr-buddy:finding:0123456789abcdef -->",
    });
    // The same login: another workflow of the repository.
    repository.addLineComment({ body: "Lint: 3 problems", line: 2 });
    repository.addLineComment({ body: "**High**\n\n<!-- pr-buddy:finding:0123456789abcdef -->" });
    repository.addLineComment({ body: `> ${marked("0".repeat(16)).replaceAll("\n", "\n> ")}` });
    repository.addLineComment({ body: `${marked("0".repeat(16))}\n\nquoted by a linter` });
    const before = [...repository.lineComments];

    const outcome = await run(finds(finding("A claim.", 2)));

    expect(outcome).toMatchObject({ lineComments: { posted: 1, removed: 0, takenOver: 0 } });
    expect(repository.lineComments.slice(0, before.length)).toEqual(before);
    expect(lineCommentCalls()).toEqual([`postLineComments ${HEAD_SHA}`]);
  });

  it("lets a copied marker neither hold back a comment nor remove one", async () => {
    await run(finds(finding("A claim.", 2)));
    const original = firstComment();
    repository.addLineComment({ isOwn: false, body: original.body, line: 2 });
    push(LARGE);

    await run(finds(finding("A claim.", 2)));

    expect(repository.lineComments).toHaveLength(2);
    expect(lineCommentCalls()).toEqual([]);
  });

  it("posts no comment for a suggestion that someone wrote into the summary", async () => {
    const state = Buffer.from(
      JSON.stringify({
        version: 1,
        unkeptCount: 0,
        findings: [
          {
            id: "0123456789abcdef",
            severity: "high",
            filePath: "src/feature.ts",
            line: 2,
            message: "FORGED",
            pushes: 0,
            isChanged: false,
            isApproximate: false,
          },
        ],
      }),
    ).toString("base64");
    repository.comments.push({
      id: 1,
      isOwn: true,
      body: `${SUMMARY_MARKER}\n\n<!-- pr-buddy:runner earlier=${state} -->\n${renderReviewedMarker(OLDER_SHA)}\n`,
    });
    repository.comparisons.set(`${OLDER_SHA}...${HEAD_SHA}`, [SMALL]);

    await run();

    expect(summaryBody()).toContain("FORGED");
    expect(lineCommentCalls()).toEqual([]);
  });
});

describe("limits and failures", () => {
  const leftover = (index: number): string =>
    `**AI suggestion, not verified** · Low\n\nOld.\n\n<!-- pr-buddy:runner finding=${index.toString(16).padStart(16, "0")} -->`;
  const leaveMany = (count: number): void => {
    for (let index = 0; index < count; index += 1) {
      repository.addLineComment({ body: leftover(index) });
    }
  };

  it("changes no more than the limit in one run, and the rest in the next", async () => {
    leaveMany(MAX_LINE_COMMENT_CHANGES + 1);

    const outcome = await run(finds());

    expect(lineCommentCalls()).toHaveLength(MAX_LINE_COMMENT_CHANGES);
    expect(outcome).toMatchObject({
      lineComments: { removed: MAX_LINE_COMMENT_CHANGES, postponed: 1 },
    });
    expect(renderJobSummary(outcome)).toContain("1 older line comment will be dealt with");
  });

  it("stops trying when GitHub keeps refusing, without failing the review", async () => {
    leaveMany(10);
    repository.failures.set("removeLineComment", httpError(403));

    const outcome = await run(finds(finding("A claim.", 2)));

    expect(outcome).toMatchObject({
      kind: "reviewed",
      comment: "created",
      lineComments: { posted: 1, failed: MAX_LINE_COMMENT_FAILURES, postponed: 7 },
    });
  });

  it("removes a second comment for the same suggestion", async () => {
    await run(finds(finding("A claim.", 2)));
    repository.addLineComment({ body: firstComment().body, line: 2 });
    push(SMALL);

    expect(await run()).toMatchObject({ lineComments: { kept: 1, removed: 1 } });
  });

  it.each<[string, () => void]>([
    ["cannot be listed", () => repository.failures.set("listOwnLineComments", httpError(500))],
    ["are too many to list", () => (repository.isLineCommentListComplete = false)],
  ])("adds and changes nothing when the comments %s", async (_what, prepare) => {
    leaveMany(1);
    prepare();

    const outcome = await run(finds(finding("A claim.", 2)));

    expect(outcome).toMatchObject({ comment: "created", lineComments: { kind: "unknown" } });
    expect(lineCommentCalls()).toEqual([]);
    expect(renderJobSummary(outcome)).toContain("did not give a complete list");
  });

  it("writes nothing of a suggestion or an error anywhere else", async () => {
    const written = [
      vi.spyOn(process.stdout, "write").mockReturnValue(true),
      vi.spyOn(process.stderr, "write").mockReturnValue(true),
      ...(["log", "info", "warn", "error", "debug"] as const).map((method) =>
        vi.spyOn(console, method).mockReturnValue(undefined),
      ),
    ];
    leaveMany(1);
    repository.failures.set("postLineComments", httpError(422));
    repository.failures.set("removeLineComment", httpError(500));

    const outcome = await run(finds(finding("SUGGESTION-CANARY", 2)));
    const calls = written.map((spy) => spy.mock.calls.length);
    vi.restoreAllMocks();

    expect(calls.every((count) => count === 0)).toBe(true);
    expect(outcome).toMatchObject({ lineComments: { failed: 2 } });
    expect(JSON.stringify(outcome.kind === "reviewed" && outcome.lineComments)).not.toContain(
      "CANARY",
    );
    expect(summaryBody()).not.toContain("ERROR-MESSAGE-CANARY");
  });
});
