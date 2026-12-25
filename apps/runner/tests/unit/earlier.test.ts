import type { FileChange } from "@pr-buddy/github-client";
import type { ReviewFinding } from "@pr-buddy/review-engine";
import { describe, expect, it } from "vitest";
import {
  toEarlierFinding,
  toReviewFinding,
  type EarlierFinding,
} from "../../src/earlier/earlier-finding.js";
import { readEarlierState, renderEarlierState } from "../../src/earlier/earlier-state.js";
import { describeEarlier, earlierNotes } from "../../src/earlier/earlier-text.js";
import {
  needsLook,
  openEarlierFindings,
  reconcile,
  rememberFindings,
  showOpenFindings,
  type EarlierFindings,
} from "../../src/earlier/reconcile.js";
import { trackFindings } from "../../src/earlier/track-findings.js";
import {
  MAX_CARRIED_PUSHES,
  MAX_EARLIER_FINDINGS,
  MAX_EARLIER_STATE_LENGTH,
  MAX_UNKEPT_COUNT,
} from "../../src/limits.js";
import { renderReviewedMarker } from "../../src/markers.js";

const SHA = "c".repeat(40);
const MARKER = renderReviewedMarker(SHA);

const earlier = (overrides: Partial<EarlierFinding> = {}): EarlierFinding => ({
  id: "0123456789abcdef",
  severity: "medium",
  filePath: "src/a.ts",
  line: 10,
  message: "This can fail.",
  pushes: 0,
  isChanged: false,
  isApproximate: false,
  ...overrides,
});

const stateLine = (value: unknown): string =>
  `<!-- pr-buddy:runner earlier=${Buffer.from(JSON.stringify(value)).toString("base64")} -->`;
const comment = (line: string): string => `Some text.\n\n${line}\n${MARKER}\n`;
const readFindings = (...findings: unknown[]): readonly EarlierFinding[] | undefined =>
  readEarlierState(comment(stateLine({ version: 1, findings, unkeptCount: 0 })))?.findings;

describe("the state in the comment", () => {
  it("comes back as it was written, whatever text it holds", () => {
    const findings = [
      earlier({
        message: "Ends --> here, @team, `code` and ünïcode ✓",
        suggestion: "Do <b>it</b>.",
      }),
      earlier({ line: 11, pushes: 3, isChanged: true, isApproximate: true }),
    ];
    const line = renderEarlierState({ findings, unkeptCount: 2, dismissedIds: [] });

    expect(line).toMatch(/^<!-- pr-buddy:runner earlier=[A-Za-z0-9+/=]+ -->$/);
    expect(readEarlierState(comment(line))).toEqual({ findings, unkeptCount: 2, dismissedIds: [] });
  });

  it("survives line endings changed by an editor", () => {
    const line = renderEarlierState({ findings: [earlier()], unkeptCount: 0, dismissedIds: [] });

    expect(readEarlierState(`Text\r\n${line}\r\n${MARKER}\r\n`)?.findings).toHaveLength(1);
  });

  it("is bounded in number and in length, and counts what did not fit", () => {
    const many = Array.from({ length: MAX_EARLIER_FINDINGS + 5 }, (_unused, index) =>
      earlier({ line: index + 1 }),
    );
    expect(
      readEarlierState(
        comment(renderEarlierState({ findings: many, unkeptCount: 1, dismissedIds: [] })),
      ),
    ).toMatchObject({ unkeptCount: 6, findings: { length: MAX_EARLIER_FINDINGS } });

    const long = many.map((finding) => ({ ...finding, message: "é".repeat(600) }));
    const line = renderEarlierState({ findings: long, unkeptCount: 0, dismissedIds: [] });
    expect(line.length).toBeLessThanOrEqual(MAX_EARLIER_STATE_LENGTH);
    const read = readEarlierState(comment(line));
    expect(read?.findings.length).toBeGreaterThan(0);
    expect((read?.findings.length ?? 0) + (read?.unkeptCount ?? 0)).toBe(long.length);
  });

  it.each<[string, string | undefined]>([
    ["no comment", undefined],
    ["no marker", "Some text."],
    ["no state", `Some text.\n\n${MARKER}\n`],
    ["only the marker", MARKER],
    [
      "text after the marker",
      `${comment(stateLine({ version: 1, findings: [], unkeptCount: 0 }))}more`,
    ],
    [
      "text between the two",
      `${stateLine({ version: 1, findings: [], unkeptCount: 0 })}\n\n${MARKER}`,
    ],
    ["not Base64", comment("<!-- pr-buddy:runner earlier=%%% -->")],
    ["not JSON", comment("<!-- pr-buddy:runner earlier=AAAA -->")],
    ["another version", comment(stateLine({ version: 2, findings: [], unkeptCount: 0 }))],
    ["not a list", comment(stateLine({ version: 1, findings: {}, unkeptCount: 0 }))],
    [
      "an impossible count",
      comment(stateLine({ version: 1, findings: [], unkeptCount: MAX_UNKEPT_COUNT + 1 })),
    ],
    [
      "too long",
      comment(
        stateLine({ version: 1, findings: ["x".repeat(MAX_EARLIER_STATE_LENGTH)], unkeptCount: 0 }),
      ),
    ],
  ])("is nothing at all when it is unreadable: %s", (_what, body) => {
    expect(readEarlierState(body)).toBeUndefined();
  });

  it("is not taken from anywhere but the end, such as a file name shown above", () => {
    const forged = stateLine({ version: 1, findings: [earlier()], unkeptCount: 0 });
    const own = renderEarlierState({ findings: [], unkeptCount: 0, dismissedIds: [] });

    expect(readEarlierState(`${forged}\n${MARKER}\n\n${own}\n${MARKER}\n`)?.findings).toEqual([]);
  });

  it.each<[string, Record<string, unknown>]>([
    ["a severity a model may not give", { severity: "critical" }],
    ["a path that leaves the repository", { filePath: "../../etc/passwd" }],
    ["a path with a control character", { filePath: "src/a\n.ts" }],
    ["line zero", { line: 0 }],
    ["a line that is text", { line: "10" }],
    ["an empty message", { message: "  " }],
    ["a message that is too long", { message: "x".repeat(601) }],
    ["a suggestion that is too long", { suggestion: "x".repeat(601) }],
    ["a foreign fingerprint", { id: "<script>" }],
    ["more pushes than allowed", { pushes: MAX_CARRIED_PUSHES + 1 }],
    ["a field that does not belong", { ruleId: "hardcoded-secrets" }],
    ["a confidence of its own", { confidence: 1 }],
  ])("drops an entry with %s and keeps the rest", (_what, overrides) => {
    const good = earlier({ line: 99 });

    expect(readFindings({ ...earlier(), ...overrides }, "nonsense", null, good)).toEqual([good]);
  });

  it("looks at no more entries than it would have written", () => {
    const entries = Array.from({ length: 60 }, (_unused, index) =>
      earlier({ line: index + 1, message: "m" }),
    );

    expect(readFindings(...entries)).toHaveLength(MAX_EARLIER_FINDINGS);
  });
});

describe("a finding that is remembered", () => {
  const reported: ReviewFinding = {
    ruleId: "ai-review",
    severity: "high",
    confidence: 0.5,
    message: "MESSAGE-CANARY",
    evidence: [{ label: "Basis", value: "V" }],
    filePath: "src/a.ts",
    line: 4,
  };

  it("has a fingerprint that is a hash, and nothing more", () => {
    const remembered = toEarlierFinding(reported);

    expect(remembered?.id).toMatch(/^[0-9a-f]{16}$/);
    expect(toEarlierFinding(reported)?.id).toBe(remembered?.id);
    expect(toEarlierFinding({ ...reported, line: 5 })?.id).not.toBe(remembered?.id);
  });

  it("must name a line", () => {
    const fileOnly: ReviewFinding = { ...reported };
    delete fileOnly.line;
    expect(toEarlierFinding(fileOnly)).toBeUndefined();
  });

  it("gets its rule, confidence and evidence from code when it is shown again", () => {
    expect(toReviewFinding(earlier({ isApproximate: true }), "STATUS")).toMatchObject({
      ruleId: "ai-review",
      confidence: 0.5,
      evidence: [
        { label: "Basis", value: "AI model suggestion of an earlier review, not verified" },
        { label: "Status", value: "STATUS" },
        { label: "Line" },
      ],
    });
  });
});

/*
 * Lines 9 to 15 of the older file: 9 to 11 stay, 12 is replaced by two lines, 13 to 15 stay.
 * An earlier hunk adds three lines at the top.
 */
const PATCH = [
  "@@ -1,2 +1,5 @@",
  "+x",
  "+y",
  "+z",
  " 1",
  " 2",
  "@@ -9,7 +12,8 @@",
  " 9",
  " 10",
  " 11",
  "-12",
  "+a",
  "+b",
  " 13",
  " 14",
  " 15",
].join("\n");
const change = (overrides: Partial<FileChange> = {}): FileChange => ({
  path: "src/a.ts",
  additions: 5,
  deletions: 1,
  patch: PATCH,
  ...overrides,
});
const withoutPatch = ({
  path,
  previousPath,
  isRemoved,
  additions,
  deletions,
}: FileChange): FileChange => ({
  path,
  additions,
  deletions,
  ...(previousPath === undefined ? {} : { previousPath }),
  ...(isRemoved === undefined ? {} : { isRemoved }),
});

describe("following a line to the head commit", () => {
  const place = (line: number, changes: readonly FileChange[]) => {
    const { present } = trackFindings([earlier({ line })], changes);
    const [entry] = present;
    return entry && { ...entry.finding, isFileTouched: entry.isFileTouched };
  };

  it("leaves a finding alone when its file is not among the changes", () => {
    expect(place(10, [change({ path: "src/b.ts" })])).toEqual({
      ...earlier(),
      isFileTouched: false,
    });
  });

  it.each<[string, number, Partial<EarlierFinding>]>([
    ["between two hunks", 5, { line: 8, isChanged: false, isApproximate: false }],
    ["after every hunk", 20, { line: 24, isChanged: false, isApproximate: false }],
    ["unchanged beside a change", 10, { line: 13, isChanged: true, isApproximate: false }],
    ["unchanged after a change", 14, { line: 18, isChanged: true, isApproximate: false }],
    ["rewritten", 12, { line: 15, isChanged: true, isApproximate: true }],
  ])("follows a line %s", (_what, line, expected) => {
    expect(place(line, [change()])).toMatchObject({ ...expected, isFileTouched: true });
  });

  it("does not move a line that text is inserted after", () => {
    const inserted = change({ patch: "@@ -10,0 +11,2 @@\n+a\n+b", additions: 2, deletions: 0 });

    expect(place(10, [inserted])).toMatchObject({ line: 10, isChanged: false });
    expect(place(11, [inserted])).toMatchObject({ line: 13, isChanged: false });
  });

  it("stays on a real line when everything around it was removed", () => {
    const emptied = change({ patch: "@@ -10,1 +0,0 @@\n-x", additions: 0, deletions: 1 });

    expect(place(10, [emptied])).toMatchObject({ line: 1, isChanged: true, isApproximate: true });
  });

  it.each<[string, FileChange]>([
    ["there is no diff", withoutPatch(change())],
    ["the diff was cut", change({ patch: PATCH.slice(0, -4) })],
    ["the diff does not add up", change({ additions: 50 })],
    ["the file is binary or changed mode", withoutPatch(change({ additions: 0, deletions: 0 }))],
  ])("does not claim to know when %s", (_what, unclear) => {
    expect(place(5, [unclear])).toMatchObject({ line: 5, isChanged: true, isApproximate: true });
  });

  it("follows a renamed file, changed or not", () => {
    const renamed = { path: "src/new.ts", previousPath: "src/a.ts" };

    expect(place(5, [change(renamed)])).toMatchObject({ filePath: "src/new.ts", line: 8 });
    expect(
      place(5, [withoutPatch(change({ ...renamed, additions: 0, deletions: 0 }))]),
    ).toMatchObject({ filePath: "src/new.ts", line: 5, isChanged: false, isFileTouched: true });
  });

  it("knows that a removed file is gone", () => {
    const { present, gone } = trackFindings(
      [earlier()],
      [withoutPatch(change({ isRemoved: true }))],
    );

    expect(present).toEqual([]);
    expect(gone).toEqual([earlier()]);
  });

  it("remembers that a place changed in an earlier push", () => {
    const { present } = trackFindings([earlier({ line: 5, isChanged: true })], [change()]);

    expect(present[0]?.finding).toMatchObject({ line: 8, isChanged: true });
  });
});

const THRESHOLDS = { minSeverity: "low", minConfidence: 0 } as const;
const opened = (
  findings: readonly EarlierFinding[],
  overrides: Partial<Parameters<typeof openEarlierFindings>[0]> = {},
): EarlierFindings =>
  openEarlierFindings({
    state: { findings, unkeptCount: 0, dismissedIds: [] },
    dismissedIds: new Set(),
    isAiEnabled: true,
    changes: [],
    ruleFindings: [],
    thresholds: THRESHOLDS,
    ...overrides,
  });
const aiFinding = (overrides: Partial<ReviewFinding> = {}): ReviewFinding => ({
  ruleId: "ai-review",
  severity: "medium",
  confidence: 0.5,
  message: "New words.",
  evidence: [{ label: "Basis", value: "V" }],
  filePath: "src/a.ts",
  line: 10,
  ...overrides,
});

describe("which earlier findings are carried", () => {
  it("none when there is no state, or AI review was turned off", () => {
    expect(opened([], { state: undefined }).present).toEqual([]);
    expect(opened([earlier()], { isAiEnabled: false })).toMatchObject({
      present: [],
      isUnmatched: false,
    });
  });

  it("none when the commits cannot be compared, and says so only if there was something", () => {
    expect(opened([earlier()], { changes: undefined })).toMatchObject({
      present: [],
      gone: [],
      isUnmatched: true,
    });
    expect(opened([], { changes: undefined }).isUnmatched).toBe(false);
  });

  it("not one at the line of a rule's finding, nor one below the thresholds", () => {
    expect(opened([earlier()], { ruleFindings: [aiFinding({ ruleId: "r" })] }).present).toEqual([]);
    expect(
      opened([earlier()], { thresholds: { ...THRESHOLDS, minSeverity: "high" } }).present,
    ).toEqual([]);
    expect(
      opened([earlier()], { thresholds: { ...THRESHOLDS, minConfidence: 0.9 } }).present,
    ).toEqual([]);
  });

  it("the most severe of two on one line, and counts the other", () => {
    const { present, unkeptCount } = opened([earlier(), earlier({ severity: "high" })]);

    expect(present.map(({ finding }) => finding.severity)).toEqual(["high"]);
    expect(unkeptCount).toBe(1);
  });

  it("are looked at again only for a reason", () => {
    const look = (finding: EarlierFinding, isFileTouched = false): boolean =>
      needsLook({ finding, isFileTouched });

    expect(look(earlier())).toBe(false);
    expect(look(earlier(), true)).toBe(true);
    expect(look(earlier({ isChanged: true }))).toBe(true);
    expect(look(earlier({ pushes: MAX_CARRIED_PUSHES }))).toBe(true);
  });
});

describe("what became of an earlier finding", () => {
  const decide = (
    finding: EarlierFinding,
    verdict?: "kept" | "rejected" | "unchecked",
    aiFindings: readonly ReviewFinding[] = [],
  ) => {
    const found = opened([finding]);
    const verdicts = new Map(
      found.present.flatMap((entry) => (verdict === undefined ? [] : [[entry, verdict] as const])),
    );
    return reconcile(found, verdicts, aiFindings, new Set());
  };

  it("is still open when nobody looked, and one push older", () => {
    expect(decide(earlier()).stillOpen).toEqual([
      { finding: earlier({ pushes: 1 }), status: "unchanged" },
    ]);
    expect(decide(earlier({ isChanged: true }), "unchecked").stillOpen).toEqual([
      { finding: earlier({ isChanged: true, pushes: 1 }), status: "changed" },
    ]);
  });

  it("is confirmed by a fresh look, which starts the count again", () => {
    expect(decide(earlier({ isChanged: true, pushes: 7 }), "kept").stillOpen).toEqual([
      { finding: earlier(), status: "confirmed" },
    ]);
  });

  it("is no longer reported when its place changed, and withdrawn when it did not", () => {
    expect(decide(earlier({ isChanged: true }), "rejected")).toMatchObject({
      stillOpen: [],
      noLongerReported: [{ line: 10 }],
      withdrawn: [],
    });
    expect(decide(earlier(), "rejected")).toMatchObject({
      stillOpen: [],
      noLongerReported: [],
      withdrawn: [{ line: 10 }],
    });
  });

  it("is the same finding when its line is reported again, whatever a look said", () => {
    const outcome = decide(earlier({ isApproximate: true, pushes: 4 }), "rejected", [
      aiFinding(),
      aiFinding({ line: 11, message: "Elsewhere." }),
    ]);

    expect(outcome.newFindings.map(({ message }) => message)).toEqual(["Elsewhere."]);
    expect(outcome.stillOpen).toEqual([
      { finding: earlier({ message: "New words." }), status: "reported-again" },
    ]);
    expect(outcome.withdrawn).toEqual([]);
  });

  it("keeps the more severe words when it is reported again as something lesser", () => {
    const outcome = decide(earlier({ severity: "high" }), undefined, [aiFinding()]);

    expect(outcome.stillOpen[0]?.finding).toMatchObject({
      severity: "high",
      message: "This can fail.",
    });
  });

  it("is not carried for ever, and the reader is told", () => {
    const outcome = decide(earlier({ pushes: MAX_CARRIED_PUSHES }));

    expect(outcome).toMatchObject({ stillOpen: [], expiredCount: 1 });
    expect(earlierNotes(outcome).join()).toContain("1 earlier AI suggestion is not shown any more");
  });

  it("is told to the next run with what is new, most severe first", () => {
    const unplaced = aiFinding({ message: "About the file." });
    delete unplaced.line;
    const outcome = decide(earlier(), undefined, [
      aiFinding({ line: 3, severity: "high" }),
      unplaced,
    ]);
    const next = readEarlierState(comment(rememberFindings(outcome, new Set())));

    expect(next?.findings.map(({ line, pushes }) => [line, pushes])).toEqual([
      [3, 0],
      [10, 1],
    ]);
    expect(next?.unkeptCount).toBe(1);
  });

  it("is shown with its status, and counted for the job summary without its text", () => {
    const outcome = decide(earlier());

    expect(showOpenFindings(outcome)[0]?.evidence).toContainEqual({
      label: "Status",
      value: "the code at this place has not changed; it was not checked again",
    });
    expect(describeEarlier(outcome)).toContain("1 still open, 0 no longer reported, 0 withdrawn");
    expect(describeEarlier(reconcile(opened([]), new Map(), [], new Set()))).toBeUndefined();
  });

  it("notes what could not be matched or kept", () => {
    const base = reconcile(opened([]), new Map(), [], new Set());

    expect(earlierNotes(base)).toEqual([]);
    expect(earlierNotes({ ...base, isUnmatched: true })[0]).toContain("as after a force-push");
    expect(earlierNotes({ ...base, unkeptCount: 2 })[0]).toContain("2 earlier AI suggestions are");
  });
});
