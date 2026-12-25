import {
  createScriptedToolProvider,
  providerSettingsSchema,
  type AiTurn,
  type ScriptedToolProvider,
  type ScriptedTurn,
} from "@pr-buddy/ai-reviewer";
import type { FileChange, LineCommentReply, OwnLineComment } from "@pr-buddy/github-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  readEarlierState,
  renderEarlierState,
  type EarlierState,
} from "../../src/earlier/earlier-state.js";
import { DISMISSAL_PHRASE, isDismissal } from "../../src/feedback/dismissal-phrase.js";
import { feedbackNotes } from "../../src/feedback/feedback-text.js";
import { judgeReplies } from "../../src/feedback/read-feedback.js";
import { renderJobSummary } from "../../src/job-summary.js";
import {
  MAX_DISMISSAL_REPLY_LENGTH,
  MAX_DISMISSED_FINDINGS,
  MAX_EARLIER_FINDINGS,
  MAX_JUDGED_REPLIES,
  MIN_REPUSH_CODE_LINES,
} from "../../src/limits.js";
import { renderReviewedMarker } from "../../src/markers.js";
import { runReview, type RunOutcome } from "../../src/run.js";
import { FakeRepository, HEAD_SHA, httpError, OLDER_SHA } from "../helpers/fake-repository.js";
import { createTempCheckout, removeTempCheckouts } from "../helpers/temp-checkout.js";

const says = (value: unknown): AiTurn => ({
  text: JSON.stringify(value),
  toolCalls: [],
  usage: { inputTokens: 100, outputTokens: 10 },
});
const reads = (path: string): AiTurn => ({
  text: "",
  toolCalls: [{ id: "0", name: "read_file", input: { path } }],
  usage: { inputTokens: 100, outputTokens: 10 },
});
const finds = (...findings: unknown[]): AiTurn => says({ findings });
const finding = (message: string, line: number): object => ({
  message,
  severity: "medium",
  filePath: "src/feature.ts",
  line,
});

const FEATURE = "export function total() {\n  return helper();\n}";
const MARKED = "marked as not a problem";
const UNREADABLE = "could not be read completely";

let repository: FakeRepository;
let provider: ScriptedToolProvider;

beforeEach(() => {
  repository = new FakeRepository();
  configure({ enabled: true, lineComments: true });
  repository.pullRequest = { ...repository.pullRequest, authorId: 900 };
  repository.files = [
    {
      path: "src/feature.ts",
      status: "added",
      additions: 3,
      deletions: 0,
      patch: `@@ -0,0 +1,3 @@\n${FEATURE.split("\n")
        .map((line) => `+${line}`)
        .join("\n")}`,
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

type Reviewed = Extract<RunOutcome, { kind: "reviewed" }>;

async function run(...turns: ScriptedTurn[]): Promise<Reviewed> {
  repository.calls.length = 0;
  const { root } = await createTempCheckout({ "src/feature.ts": `${FEATURE}\n` });
  provider = createScriptedToolProvider(turns, { name: "anthropic", model: "model-1" });
  const outcome = await runReview({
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
      createProvider: () => provider,
    },
  });
  if (outcome.kind !== "reviewed") {
    throw new Error(`The run was ${outcome.kind}.`);
  }
  return outcome;
}

const summaryBody = (): string => repository.ownComments[0]?.body ?? "";
const state = (): EarlierState | undefined => readEarlierState(summaryBody());
const writes = (): string[] =>
  repository.calls.filter((call) => /^(post|edit|remove)LineComment/.test(call));

/** The ID of the runner's line comment that holds a text. */
function commentAbout(text: string): number {
  const comment = repository.lineComments.find(({ body }) => body.includes(text));
  if (comment === undefined) {
    throw new Error("There is no such line comment.");
  }
  return comment.id;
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
/** Touches the file far below both suggestions, so that a model would look at them again. */
const TOUCH: FileChange = {
  path: "src/feature.ts",
  additions: 1,
  deletions: 0,
  patch: "@@ -20,0 +21,1 @@\n+//",
};

/** A first review with one suggestion, which someone then answers. */
async function reviewThenReply(
  body: string = DISMISSAL_PHRASE,
  author: Partial<LineCommentReply> = {},
): Promise<void> {
  await run(finds(finding("A claim.", 2)));
  repository.reply(commentAbout("A claim"), body, author);
}

describe("the phrase", () => {
  it.each([
    ["exactly", DISMISSAL_PHRASE],
    ["with other letter case", "PR-Buddy: Not a problem"],
    ["with white space around it", `\r\n  ${DISMISSAL_PHRASE}\t\n`],
  ])("counts %s", (_how, reply) => {
    expect(isDismissal(reply)).toBe(true);
  });

  it.each([
    ["nothing", ""],
    ["the words without the prefix", "not a problem"],
    ["more words after it", `${DISMISSAL_PHRASE}, we checked`],
    ["more words before it", `I think this is ${DISMISSAL_PHRASE}`],
    ["a line of its own in a longer reply", `Checked.\n${DISMISSAL_PHRASE}\nThanks`],
    ["a full stop", `${DISMISSAL_PHRASE}.`],
    ["a quoted line", `> ${DISMISSAL_PHRASE}`],
    ["a quote with an answer", `> ${DISMISSAL_PHRASE}\n\nNo, it is one.`],
    ["code", `\`${DISMISSAL_PHRASE}\``],
    ["other white space inside", "pr-buddy:  not a problem"],
    ["a hidden character", `pr-buddy: not a\u200b problem`],
    ["too much white space", `${DISMISSAL_PHRASE}${" ".repeat(MAX_DISMISSAL_REPLY_LENGTH)}`],
  ])("does not count with %s", (_what, reply) => {
    expect(isDismissal(reply)).toBe(false);
  });

  it("is explained in the line comment, which does not count as a reply itself", async () => {
    await run(finds(finding("A claim.", 2)));

    expect(repository.lineComments[0]?.body).toContain(`\`${DISMISSAL_PHRASE}\``);
    push(SMALL);
    expect(await run()).toMatchObject({ earlier: { stillOpen: [{}], dismissed: [] } });
  });
});

describe("a suggestion marked as not a problem", () => {
  it("leaves the open ones and is counted, in the summary and in the job summary", async () => {
    await reviewThenReply();
    push(SMALL);

    const outcome = await run();

    expect(outcome).toMatchObject({
      earlier: { stillOpen: [], noLongerReported: [], withdrawn: [], dismissed: [{ line: 2 }] },
      feedback: { kind: "read", isLimited: false },
      lineComments: { kind: "done", kept: 1, closed: 0, removed: 0 },
    });
    for (const text of [summaryBody(), renderJobSummary(outcome)]) {
      expect(text).toContain(`1 AI suggestion was ${MARKED}`);
      expect(text).toContain("PR Buddy did not verify it");
      expect(text).not.toContain("A claim");
      expect(text).not.toMatch(/fixed|### Withdrawn|### No longer/);
    }
    expect(writes()).toEqual([]);
  });

  it("is not given to a model again, while an open one in the same file is", async () => {
    await run(finds(finding("MARKED-CLAIM", 2), finding("OPEN-CLAIM", 3)));
    repository.reply(commentAbout("MARKED"), DISMISSAL_PHRASE);
    push(TOUCH, LARGE);

    await run(
      reads("src/feature.ts"),
      says({ decisions: [{ id: "e1", decision: "keep" }] }),
      finds(),
    );

    const given = JSON.stringify(provider.turnRequests);
    expect(given).toContain("OPEN-CLAIM");
    expect(given).not.toContain("MARKED-CLAIM");
    expect(given.toLowerCase()).not.toContain(DISMISSAL_PHRASE);
  });

  it("causes no look at all when it was the only one", async () => {
    await reviewThenReply();
    push(TOUCH, LARGE);

    const { ai } = await run(finds());

    expect(provider.turnRequests).toHaveLength(1);
    expect(ai).not.toHaveProperty("recheck");
  });

  it.each([
    ["in the same words", "A claim."],
    ["in other words", "Something else entirely."],
  ])("is counted, not listed, when a review reports its place again %s", async (_how, words) => {
    await reviewThenReply();
    push(LARGE);

    const outcome = await run(finds(finding(words, 2), finding("Another one.", 1)));

    expect(outcome.earlier).toMatchObject({
      newFindings: [{ line: 1 }],
      repeatedDismissed: [{ line: 2 }],
      stillOpen: [],
    });
    for (const text of [summaryBody(), renderJobSummary(outcome)]) {
      expect(text).toContain("This review reported 1 of what was marked");
      expect(text).toContain("Another one");
      expect(text).not.toContain(words.slice(0, -1));
    }
    expect(repository.lineComments).toHaveLength(2);
  });

  it("is followed when its line moves", async () => {
    await reviewThenReply();
    push(
      { path: "src/feature.ts", additions: 1, deletions: 0, patch: "@@ -0,0 +1,1 @@\n+// one" },
      LARGE,
    );

    const outcome = await run(finds(finding("The moved line.", 3)));

    expect(outcome.earlier).toMatchObject({ newFindings: [], repeatedDismissed: [{ line: 3 }] });
  });

  it("does not hide a report in new words once the code there changed", async () => {
    await reviewThenReply();
    push(REWRITE, LARGE);

    const outcome = await run(finds(finding("A new problem.", 2)));

    expect(outcome.earlier).toMatchObject({
      newFindings: [{ message: "A new problem." }],
      repeatedDismissed: [],
      dismissed: [{ isChanged: true }],
    });
    expect(repository.lineComments).toHaveLength(2);

    // The two share a line from now on, and each keeps its own state.
    push(SMALL);
    const next = await run();
    expect(next.earlier).toMatchObject({
      stillOpen: [{ finding: { message: "A new problem." } }],
      dismissed: [{}],
      unkeptCount: 0,
    });
  });

  it("is still not reported in the same words when the code there changed", async () => {
    await reviewThenReply();
    push(REWRITE, LARGE);

    const outcome = await run(finds(finding("A claim.", 2)));

    expect(outcome.earlier).toMatchObject({ newFindings: [], repeatedDismissed: [{}] });
  });

  it("stays marked for more pushes than an open one is carried", async () => {
    await reviewThenReply();
    for (let count = 0; count < 12; count += 1) {
      push(SMALL);
      await run();
    }

    expect(state()?.findings).toMatchObject([{ pushes: 0 }]);
    expect(summaryBody()).toContain(`1 AI suggestion was ${MARKED}`);
  });

  it("is not called gone when its file is, and its comment stays as it is", async () => {
    await reviewThenReply();
    push({ path: "src/feature.ts", additions: 0, deletions: 3, isRemoved: true });

    const outcome = await run();

    expect(outcome).toMatchObject({
      earlier: { noLongerReported: [], dismissed: [] },
      lineComments: { kept: 1, closed: 0 },
    });
    expect(summaryBody()).toContain(`1 AI suggestion was ${MARKED}`);
  });

  it("is recognised by its fingerprint after a force-push, and its comment is not reused", async () => {
    await reviewThenReply();
    const before = [...repository.lineComments];
    push();
    repository.comparisons.clear();

    const outcome = await run(finds(finding("A claim.", 2)));

    expect(outcome).toMatchObject({
      earlier: { newFindings: [], repeatedDismissed: [{}], isUnmatched: false },
      lineComments: { kept: 1, posted: 0, takenOver: 0 },
    });
    expect(repository.lineComments).toEqual(before);
  });

  it("does not bring back a deleted summary comment on its own", async () => {
    await reviewThenReply();
    repository.comments = [];

    const outcome = await run(finds(finding("A claim.", 2)));

    expect(outcome.comment).toBe("none");
    expect(renderJobSummary(outcome)).toContain(`1 AI suggestion was ${MARKED}`);
  });

  it("changes nothing about a rule's finding on the same line", async () => {
    await reviewThenReply();
    const secret = `ghp_${"a1B2c3D4e5F6".repeat(3)}`;
    repository.files = repository.files.map((file) =>
      file.path === "src/feature.ts"
        ? {
            ...file,
            patch: `@@ -0,0 +1,3 @@\n+export function total() {\n+  return "${secret}";\n+}`,
          }
        : file,
    );
    push(REWRITE);

    const outcome = await run();

    const rule = outcome.result.findings.filter(({ line }) => line === 2);
    expect(rule).toMatchObject([{ ruleId: "hardcoded-secrets" }]);
    expect(summaryBody()).toContain("hardcoded-secrets");
    expect(summaryBody()).toContain(`1 AI suggestion was ${MARKED}`);
  });
});

describe("undoing it", () => {
  it.each<[string, () => void]>([
    ["deleted", () => (repository.replies = [])],
    [
      "edited",
      () => (repository.replies = repository.replies.map((r) => ({ ...r, body: "It is one." }))),
    ],
    [
      "by someone who lost their role",
      () =>
        (repository.replies = repository.replies.map((r) => ({ ...r, authorAssociation: "NONE" }))),
    ],
  ])("makes the suggestion open again when the reply is %s", async (_how, undo) => {
    await reviewThenReply();
    push(SMALL);
    await run();
    expect(state()).toMatchObject({ findings: [{}], dismissedIds: [state()?.findings[0]?.id] });

    undo();
    push(SMALL);
    const outcome = await run();

    expect(outcome.earlier).toMatchObject({
      stillOpen: [{ finding: { message: "A claim." }, status: "unchanged" }],
      dismissed: [],
    });
    expect(summaryBody()).not.toContain(MARKED);
    expect(state()?.dismissedIds).toEqual([]);
    expect(writes()).toEqual([]);
  });

  it("has a model look when the code changed in the meantime", async () => {
    await reviewThenReply();
    push(REWRITE);
    await run();
    repository.replies = [];
    push(LARGE);

    await run(says({ decisions: [] }), finds());

    expect(JSON.stringify(provider.turnRequests[0])).toContain("A claim.");
  });
});

describe("who may say it", () => {
  it.each(["OWNER", "MEMBER", "COLLABORATOR"])("counts a person who is %s", async (association) => {
    await reviewThenReply(DISMISSAL_PHRASE, { authorAssociation: association });
    push(SMALL);

    expect((await run()).feedback.dismissedIds.size).toBe(1);
  });

  const without = (key: "authorAssociation" | "authorType"): Partial<LineCommentReply> => ({
    [key]: undefined,
  });

  it.each<[string, Partial<LineCommentReply>]>([
    ["someone who contributed before", { authorAssociation: "CONTRIBUTOR" }],
    ["a first-time contributor", { authorAssociation: "FIRST_TIME_CONTRIBUTOR" }],
    ["a first-timer on GitHub", { authorAssociation: "FIRST_TIMER" }],
    ["a stranger", { authorAssociation: "NONE" }],
    ["an imported placeholder", { authorAssociation: "MANNEQUIN" }],
    ["an unknown word", { authorAssociation: "owner" }],
    ["no association at all", without("authorAssociation")],
    ["a bot that is a member", { authorType: "Bot" }],
    ["the workflow itself", { authorType: "Bot", authorId: 41898282 }],
    ["an unknown kind of account", without("authorType")],
  ])("does not count %s", async (_who, author) => {
    await reviewThenReply(DISMISSAL_PHRASE, author);
    push(SMALL);

    const outcome = await run();

    expect(outcome).toMatchObject({
      earlier: { stillOpen: [{}], dismissed: [] },
      feedback: { kind: "read" },
    });
    expect(summaryBody()).not.toContain(MARKED);
  });

  it("does not count the author of a pull request from a fork, whatever their role", async () => {
    await reviewThenReply(DISMISSAL_PHRASE, { authorId: 900, authorAssociation: "OWNER" });
    push(SMALL);
    repository.pullRequest = { ...repository.pullRequest, isFromFork: true };
    expect((await run()).feedback.dismissedIds.size).toBe(0);

    repository.reply(commentAbout("A claim"), DISMISSAL_PHRASE, { authorId: 901 });
    push(SMALL);
    expect((await run()).feedback.dismissedIds.size).toBe(1);
  });

  it("counts nobody on a fork's pull request when its author is not known", () => {
    const list = { comments: [comment(1)], replies: [reply(1)] };

    expect(judgeReplies(list, { isFromFork: true }).dismissedIds.size).toBe(0);
    expect(judgeReplies(list, { isFromFork: false }).dismissedIds.size).toBe(1);
  });

  it("counts the author of a pull request from the repository's own branch", async () => {
    await reviewThenReply(DISMISSAL_PHRASE, { authorId: 900 });
    push(SMALL);

    expect((await run()).feedback.dismissedIds.size).toBe(1);
  });
});

const hexId = (index: number): string => index.toString(16).padStart(16, "0");
const comment = (index: number): OwnLineComment => ({
  id: index,
  path: "src/feature.ts",
  body: `**AI suggestion, not verified** · Low\n\nOld.\n\n<!-- pr-buddy:runner finding=${hexId(index)} -->`,
  hasReplies: true,
});
const reply = (inReplyTo: number, body: string = DISMISSAL_PHRASE): LineCommentReply => ({
  inReplyTo,
  body,
  authorId: 501,
  authorType: "User",
  authorAssociation: "MEMBER",
});

describe("what a reply must be under", () => {
  it("ignores one under a comment that is not the runner's, or only copies its marker", async () => {
    await run(finds(finding("A claim.", 2)));
    const original = repository.lineComments[0]?.body ?? "";
    const others = [
      repository.addLineComment({ isOwn: false, body: original }),
      // The same login: another workflow of the repository.
      repository.addLineComment({ body: `Quoting:\n\n${original}` }),
      repository.addLineComment({ body: `${original}\n\nmore` }),
    ];
    for (const id of others) {
      repository.reply(id, DISMISSAL_PHRASE);
    }
    push(SMALL);

    expect(await run()).toMatchObject({ earlier: { stillOpen: [{}], dismissed: [] } });
  });

  it("ignores one under a comment that is already closed", () => {
    const closed = { ...comment(1), body: comment(1).body.replace("finding=", "closed=") };

    expect(
      judgeReplies({ comments: [closed], replies: [reply(1)] }, { isFromFork: false }).dismissedIds
        .size,
    ).toBe(0);
  });

  it("keeps every comment for the suggestion, so that the reply is found again", async () => {
    await reviewThenReply();
    const [first] = repository.lineComments;
    // A second comment for the same suggestion, before the one with the reply.
    repository.lineComments = [
      { ...first, id: 50 } as (typeof repository.lineComments)[number],
      ...repository.lineComments,
    ];
    push(SMALL);

    await run();

    expect(writes()).toEqual([]);
  });
});

describe("limits", () => {
  const many = (count: number): number[] => Array.from({ length: count }, (_, index) => index + 1);

  it("takes no more suggestions than the limit, the first marked first", () => {
    const indexes = many(MAX_DISMISSED_FINDINGS + 1);

    const feedback = judgeReplies(
      { comments: indexes.map(comment), replies: indexes.map((index) => reply(index)) },
      { isFromFork: false },
    );

    expect([...feedback.dismissedIds]).toEqual(indexes.slice(0, -1).map(hexId));
    expect(feedback.isLimited).toBe(true);
    expect(feedbackNotes(feedback, 0).join(" ")).toContain("than PR Buddy takes into account");
  });

  it("judges no more replies than the limit, and strangers do not use it up", () => {
    const strangers = many(MAX_JUDGED_REPLIES).map(() => ({
      ...reply(1, "noise"),
      authorAssociation: "NONE",
    }));
    const noise = many(MAX_JUDGED_REPLIES - 1).map(() => reply(1, "noise"));
    const judge = (replies: LineCommentReply[]) =>
      judgeReplies({ comments: [comment(1)], replies }, { isFromFork: false });

    expect(judge([...strangers, ...noise, reply(1)])).toMatchObject({ isLimited: false });
    expect(judge([...strangers, ...noise, reply(1)]).dismissedIds.size).toBe(1);
    const over = judge([...noise, reply(1, "noise"), reply(1)]);
    expect(over.dismissedIds.size).toBe(0);
    expect(over.isLimited).toBe(true);
  });

  it("asks GitHub for the list once before the review and once after it", async () => {
    await run(finds());

    expect(repository.calls.filter((call) => call === "listOwnLineComments")).toHaveLength(2);
  });

  it.each([
    ["line comments are off", { enabled: true }],
    ["they are switched off", { enabled: true, lineComments: false }],
  ])("asks nothing when %s", async (_what, ai) => {
    configure(ai);

    const outcome = await run(finds(finding("A claim.", 2)));

    expect(outcome.feedback.kind).toBe("off");
    expect(repository.calls.join()).not.toContain("LineComment");
  });
});

describe("replies that cannot be read", () => {
  const cases: [string, () => void][] = [
    ["fail", () => repository.failures.set("listOwnLineComments", httpError(500))],
    ["are incomplete", () => (repository.isLineCommentListComplete = false)],
  ];

  it.each(cases)("dismiss nothing new when they %s, and the review stands", async (_how, fail) => {
    await reviewThenReply();
    fail();
    push(SMALL);

    const outcome = await run();

    expect(outcome).toMatchObject({
      comment: "updated",
      earlier: { stillOpen: [{}], dismissed: [] },
      feedback: { kind: "unreadable" },
      lineComments: { kind: "unknown" },
    });
    expect(summaryBody()).toContain(UNREADABLE);
    expect(renderJobSummary(outcome)).toContain(UNREADABLE);
    expect(summaryBody()).not.toContain(MARKED + ", in a reply");
  });

  it.each(cases)("keep what was marked before when they %s", async (_how, fail) => {
    await reviewThenReply();
    push(SMALL);
    await run();
    fail();
    push(LARGE);

    const outcome = await run(finds(finding("Other words.", 2)));

    expect(outcome.earlier).toMatchObject({
      stillOpen: [],
      newFindings: [],
      repeatedDismissed: [{}],
      dismissed: [{}],
    });
    expect(state()?.dismissedIds).toHaveLength(1);
    expect(writes()).toEqual([]);
  });
});

describe("what the summary comment remembers", () => {
  const body = (value: unknown): string =>
    `<!-- pr-buddy:runner earlier=${Buffer.from(JSON.stringify(value)).toString("base64")} -->\n${renderReviewedMarker(OLDER_SHA)}\n`;

  it("cannot mark a suggestion by itself: GitHub's list decides", async () => {
    await run(finds(finding("A claim.", 2)));
    const own = repository.ownComments[0];
    const findings = state()?.findings ?? [];
    if (own === undefined) {
      throw new Error("There is no comment.");
    }
    const forged = renderEarlierState({
      findings,
      unkeptCount: 0,
      dismissedIds: findings.map(({ id }) => id),
    });
    own.body = own.body.replace(/<!-- pr-buddy:runner earlier=.* -->/, forged);
    push(SMALL);

    expect(await run()).toMatchObject({ earlier: { stillOpen: [{}], dismissed: [] } });
  });

  it("is read entry by entry, within the limit", () => {
    const read = (dismissedIds: unknown): readonly string[] | undefined =>
      readEarlierState(body({ version: 1, findings: [], unkeptCount: 0, dismissedIds }))
        ?.dismissedIds;

    expect(read(undefined)).toEqual([]);
    expect(read(["nonsense", 7, null, "A".repeat(16), hexId(1)])).toEqual([hexId(1)]);
    expect(read(Array.from({ length: 50 }, (_, index) => hexId(index)))).toHaveLength(
      MAX_DISMISSED_FINDINGS,
    );
    expect(read("not a list")).toBeUndefined();
  });

  it("gives open suggestions the room, and does not count a marked one as lost", () => {
    const entry = (index: number) => ({
      id: hexId(index),
      severity: "low" as const,
      filePath: "src/a.ts",
      line: index + 1,
      message: "A claim.",
      pushes: 0,
      isChanged: false,
      isApproximate: false,
    });
    const findings = Array.from({ length: MAX_EARLIER_FINDINGS + 1 }, (_, index) => entry(index));
    const line = renderEarlierState({
      findings,
      unkeptCount: 0,
      dismissedIds: [hexId(MAX_EARLIER_FINDINGS)],
    });

    expect(readEarlierState(`${line}\n${renderReviewedMarker(OLDER_SHA)}`)).toEqual({
      findings: findings.slice(0, MAX_EARLIER_FINDINGS),
      unkeptCount: 0,
      dismissedIds: [hexId(MAX_EARLIER_FINDINGS)],
    });
  });
});

it("never logs, stores, publishes or passes on what a person wrote", async () => {
  await run(finds(finding("A claim.", 2), finding("Another.", 3)));
  repository.reply(commentAbout("A claim"), DISMISSAL_PHRASE, { authorId: 7654321 });
  repository.reply(commentAbout("A claim"), "REPLY-CANARY", { authorId: 7654321 });
  repository.reply(commentAbout("Another"), `${DISMISSAL_PHRASE} REPLY-CANARY @everyone`);
  push(TOUCH, LARGE);
  const spies = [
    vi.spyOn(process.stdout, "write").mockReturnValue(true),
    vi.spyOn(process.stderr, "write").mockReturnValue(true),
    ...(["log", "info", "warn", "error", "debug"] as const).map((method) =>
      vi.spyOn(console, method).mockReturnValue(undefined),
    ),
  ];

  const outcome = await run(says({ decisions: [] }), finds(finding("New.", 1)));
  const logged = spies.map((spy) => spy.mock.calls.length);
  vi.restoreAllMocks();

  expect(logged.every((count) => count === 0)).toBe(true);
  expect(outcome.feedback.dismissedIds.size).toBe(1);
  const everything = [
    JSON.stringify(outcome),
    [...outcome.feedback.dismissedIds].join(),
    renderJobSummary(outcome),
    summaryBody(),
    JSON.stringify(state()),
    JSON.stringify(repository.lineComments),
    JSON.stringify(provider.turnRequests),
  ].join("\n");
  expect(everything).not.toContain("REPLY-CANARY");
  expect(everything).not.toContain("7654321");
});
