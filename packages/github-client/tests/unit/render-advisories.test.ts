import { createReviewEngine, type ReviewResult } from "@pr-buddy/review-engine";
import { beforeAll, describe, expect, it } from "vitest";
import type { DependencyAdvisory } from "../../src/api/dependency-review.js";
import { MAX_LIST_LENGTH, MAX_LISTED_ENTRIES } from "../../src/output/bounded-list.js";
import { renderAdvisorySection } from "../../src/output/render-advisories.js";
import {
  renderReviewSummary,
  type DependencySummary,
  type SummaryNotes,
} from "../../src/output/render-summary.js";

const advisory = (overrides: Partial<DependencyAdvisory> = {}): DependencyAdvisory => ({
  ecosystem: "npm",
  name: "lodash",
  version: "4.17.20",
  manifest: "package-lock.json",
  ghsaId: "GHSA-35jh-r3h4-6jhm",
  severity: "high",
  ...overrides,
});

describe("the section of advisories", () => {
  it("names the version, the manifest and the advisory, and whose statement it is", () => {
    const section = renderAdvisorySection([advisory()]);

    expect(section).toContain(
      "- **High** · ` lodash ` ` 4.17.20 `, ` npm `, in ` package-lock.json `: [GHSA-35jh-r3h4-6jhm](https://github.com/advisories/GHSA-35jh-r3h4-6jhm)",
    );
    expect(section).toContain("has 1 advisory for");
    expect(section).toContain("not the result of a PR Buddy rule or an AI model");
    expect(section).not.toContain("not shown");
  });

  it("says so when GitHub stated no version or severity", () => {
    const section = renderAdvisorySection([advisory({ version: "", severity: "unknown" })]);

    expect(section).toContain("**Severity not stated** · ` lodash ` (version not stated)");
  });

  it("shows a contributor's text as code only", () => {
    const section = renderAdvisorySection([
      advisory({ name: "`@octocat\n[x](https://evil.example)", manifest: "<img src=x>/a`b.json" }),
    ]);

    expect(section).toContain("`` `@octocat [x](https://evil.example) ``");
    expect(section).toContain("`` <img src=x>/a`b.json ``");
  });

  it("lists a limited number and counts the rest", () => {
    const section = renderAdvisorySection(
      Array.from({ length: MAX_LISTED_ENTRIES + 5 }, () => advisory()),
    );

    expect(section.match(/^- /gm)).toHaveLength(MAX_LISTED_ENTRIES);
    expect(section).toContain("_5 more advisories not shown._");
  });

  it("stays short for the longest names there can be", () => {
    const longest = advisory({ name: "`".repeat(300), manifest: "`".repeat(1_000) });
    const section = renderAdvisorySection(Array.from({ length: 50 }, () => longest));

    expect(section.length).toBeLessThan(MAX_LIST_LENGTH + 1_000);
    expect(section).toMatch(/^- /m);
    expect(section).toMatch(/_4\d more advisories not shown\._/);
  });
});

describe("the summary comment of a pull request whose dependencies were checked", () => {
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

  const summary = (
    dependencies: Partial<DependencySummary>,
    result = clean,
    notes: Partial<SummaryNotes> = {},
  ): string =>
    renderReviewSummary(result, {
      skippedFileCount: 0,
      unlistedFileCount: 0,
      omittedPatchCount: 0,
      configurationIssues: [],
      configurationPath: ".github/pr-buddy.json",
      dependencies: { isFailed: false, isIncomplete: false, advisories: [], ...dependencies },
      ...notes,
    });

  it("is as before when there is nothing to say", () => {
    const text = summary({});

    expect(text).not.toMatch(/advisor|Dependenc/);
    expect(text).toContain("Deterministic checks only.");
  });

  it("does not say 'No findings' without mentioning the advisories", () => {
    const text = summary({ advisories: [advisory()] });

    expect(text).toMatch(
      /\*\*No findings\*\*.* GitHub lists 1 advisory for its dependencies, below\./,
    );
    expect(text).toContain("## Dependencies with published advisories");
    expect(text).toContain("Deterministic checks, with GitHub's advisories shown separately.");
  });

  it("names both sources in the footer when a model contributed too", () => {
    const ai = { model: "m/1", isFailed: false, findings: [], omittedFileCount: 0 };

    expect(summary({ advisories: [advisory()] }, clean, { ai })).toContain(
      "with GitHub's advisories and suggestions from an AI model shown separately.",
    );
  });

  it("has one fixed note when the check could not be made, or not in full", () => {
    const failed = summary({ isFailed: true });
    const partial = summary({ isIncomplete: true });

    expect(failed.match(/could not be checked/g)).toHaveLength(1);
    expect(partial).toContain("- Not every dependency change could be checked");
  });

  it("keeps the advisories, and GitHub's size limit, however many findings there are", () => {
    const finding = {
      ruleId: "example-rule",
      severity: "low" as const,
      confidence: 1,
      message: "x".repeat(1_000),
      evidence: [{ label: "L", value: "V" }],
    };
    const crowded = {
      ...clean,
      findings: Array.from({ length: 200 }, () => finding),
      summary: { total: 200, bySeverity: { low: 200, medium: 0, high: 0, critical: 0 } },
    };
    const text = summary({ advisories: Array.from({ length: 50 }, () => advisory()) }, crowded);

    expect(text).toContain("200 findings");
    expect(text).toContain("](https://github.com/advisories/GHSA-35jh-r3h4-6jhm)");
    expect(text.length).toBeLessThan(65_536);
  });
});
