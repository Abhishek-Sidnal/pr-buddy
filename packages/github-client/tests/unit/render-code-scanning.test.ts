import { createReviewEngine, type ReviewResult } from "@pr-buddy/review-engine";
import { beforeAll, describe, expect, it } from "vitest";
import type { CodeScanningAlert } from "../../src/api/code-scanning.js";
import { MAX_LIST_LENGTH, MAX_LISTED_ENTRIES } from "../../src/output/bounded-list.js";
import {
  describeCodeScanning,
  MAX_NAMED_TOOLS,
  renderCodeScanningSection,
  type CodeScanningSummary,
} from "../../src/output/render-code-scanning.js";
import { renderReviewSummary, type SummaryNotes } from "../../src/output/render-summary.js";

const LINK = "[alert 5](https://github.com/acme/widgets/security/code-scanning/5)";

const alert = (overrides: Partial<CodeScanningAlert> = {}): CodeScanningAlert => ({
  number: 5,
  url: "https://github.com/acme/widgets/security/code-scanning/5",
  toolName: "CodeQL",
  ruleId: "js/sql-injection",
  severity: "high",
  path: "src/db.ts",
  line: 12,
  ...overrides,
});

const scanning = (overrides: Partial<CodeScanningSummary> = {}): CodeScanningSummary => ({
  isFailed: false,
  isIncomplete: false,
  tools: [{ name: "CodeQL", analysed: "reviewed-commit" }],
  alerts: [],
  otherAlertCount: 0,
  ...overrides,
});

describe("the section of code scanning alerts", () => {
  it("names the rule, the tool, the state and the place, and whose statement it is", () => {
    const section = renderCodeScanningSection([alert()]);

    expect(section).toContain(
      `- **High** · \` js/sql-injection \` from \` CodeQL \`, open, in \` src/db.ts \`, line 12: ${LINK}`,
    );
    expect(section).toContain(
      "GitHub code scanning has 1 open alert on lines of this pull request's diff",
    );
    expect(section).toContain("not from a PR Buddy rule or an AI model");
    expect(section).toContain("may be older than this pull request");
  });

  it("copes with an alert that states little", () => {
    const { number, url, toolName } = alert();
    const bare = { number, url, toolName, ruleId: "", severity: "unknown" as const };

    expect(renderCodeScanningSection([bare])).toContain(
      `- **Severity not stated** · (rule not stated) from \` CodeQL \`, open: ${LINK}`,
    );
  });

  it("shows third-party text as code only", () => {
    const section = renderCodeScanningSection([
      alert({
        ruleId: "`@octocat\n[x](https://evil.example)",
        toolName: "<img src=x>",
        path: "a`b.ts",
      }),
    ]);

    expect(section).toContain("`` `@octocat [x](https://evil.example) ``");
    expect(section).toContain("` <img src=x> `");
    expect(section).toContain("`` a`b.ts ``");
  });

  it("is bounded in entries and in length, and counts the rest", () => {
    const many = renderCodeScanningSection(
      Array.from({ length: MAX_LISTED_ENTRIES + 1 }, () => alert()),
    );
    const longest = alert({ ruleId: "`".repeat(300), path: "`".repeat(1_000) });
    const long = renderCodeScanningSection(Array.from({ length: 50 }, () => longest));

    expect(many).toContain("_1 more alert not shown._");
    expect(long.length).toBeLessThan(MAX_LIST_LENGTH + 1_000);
  });
});

describe("what is said about the analyses", () => {
  it("does not take a missing analysis for a clean one", () => {
    const notes = describeCodeScanning(scanning({ tools: [] }));

    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain("had no analysis of this pull request when PR Buddy asked");
    expect(notes[0]).toContain("does not wait");
  });

  it("does not take no alerts for no problems", () => {
    const text = describeCodeScanning(scanning()).join("\n");

    expect(text).toContain("asked once, during this review");
    expect(text).toContain("Analysis of the reviewed commit: ` CodeQL `.");
    expect(text).toContain("does not mean the change has no problems");
    expect(text).not.toMatch(/different commit|could not be told|outside|Not everything/);
  });

  it("says when an analysis is of another commit, or nobody can tell", () => {
    const text = describeCodeScanning(
      scanning({
        tools: [
          { name: "Semgrep", analysed: "other-commit" },
          { name: "`@x", analysed: "unknown" },
        ],
        alerts: [alert()],
      }),
    ).join("\n");

    expect(text).toContain("may be out of date: ` Semgrep `.");
    expect(text).toContain("could not be told which commit code scanning analysed: `` `@x ``.");
    expect(text).not.toMatch(/Analysis of the reviewed commit|no open alert/);
  });

  it("counts alerts elsewhere, says what is missing, and names a limited number of tools", () => {
    const tools = Array.from({ length: MAX_NAMED_TOOLS + 2 }, (_, index) => ({
      name: `tool-${String(index)}`,
      analysed: "reviewed-commit" as const,
    }));
    const text = describeCodeScanning(
      scanning({ tools, otherAlertCount: 3, isIncomplete: true }),
    ).join("\n");

    expect(text).toContain("3 open alerts outside the diff PR Buddy read");
    expect(text).toContain("Not everything code scanning has could be read.");
    expect(text).toContain("` tool-4 ` and 2 more.");
  });
});

describe("the summary comment of a pull request with code scanning", () => {
  let clean: ReviewResult;
  beforeAll(async () => {
    clean = await createReviewEngine().review({
      pullRequest: {
        number: 7,
        title: "T",
        body: "Explains the change and how it was tested, at length.",
        baseSha: "a".repeat(40),
        headSha: "b".repeat(40),
      },
      files: [],
    });
  });

  const summary = (notes: Partial<SummaryNotes>): string =>
    renderReviewSummary(clean, {
      skippedFileCount: 0,
      unlistedFileCount: 0,
      omittedPatchCount: 0,
      configurationIssues: [],
      configurationPath: ".github/pr-buddy.json",
      ...notes,
    });

  it("says nothing when code scanning was not asked", () => {
    expect(summary({})).not.toContain("ode scanning");
  });

  it("does not say 'No findings' without mentioning the alerts, and keeps them apart", () => {
    const text = summary({
      codeScanning: scanning({ alerts: [alert()] }),
      dependencies: {
        isFailed: false,
        isIncomplete: false,
        advisories: [
          {
            ecosystem: "npm",
            name: "lodash",
            version: "1.0.0",
            manifest: "package.json",
            ghsaId: "GHSA-35jh-r3h4-6jhm",
            severity: "high",
          },
        ],
      },
      ai: { model: "m/1", isFailed: false, findings: [], omittedFileCount: 0 },
    });

    expect(text).toMatch(/\*\*No findings\*\*.* has 1 open alert on lines of the diff, below\./);
    expect(text.indexOf("## Dependencies with")).toBeLessThan(text.indexOf("## Code scanning"));
    expect(text).toContain(
      "with GitHub's advisories, GitHub's code scanning alerts and suggestions from an AI model shown separately.",
    );
  });

  it("has one fixed note, and no section, when GitHub gave no answer", () => {
    const text = summary({ codeScanning: scanning({ isFailed: true, tools: [] }) });

    expect(text.match(/ode scanning/g)).toHaveLength(1);
    expect(text).toContain("- GitHub code scanning could not be asked for alerts.");
    expect(text).toContain("Deterministic checks only.");
  });
});
