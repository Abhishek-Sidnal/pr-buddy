import { describe, expect, it } from "vitest";
import { parseDiff } from "../../src/parse-diff.js";

const diff = (...lines: string[]): string => `${lines.join("\n")}\n`;

describe("parseDiff", () => {
  it("reads changed, added and removed files", () => {
    const files = parseDiff(
      diff(
        "diff --git a/src/a.ts b/src/a.ts",
        "index 1..2 100644",
        "--- a/src/a.ts",
        "+++ b/src/a.ts",
        "@@ -1,2 +1,3 @@",
        " one",
        "-two",
        "+2",
        "+three",
        "diff --git b/new.py b/new.py",
        "new file mode 100644",
        "--- /dev/null",
        "+++ b/new.py",
        "@@ -0,0 +1 @@",
        "+pass",
        "diff --git a/old.go a/old.go",
        "deleted file mode 100644",
        "--- a/old.go",
        "+++ /dev/null",
        "@@ -1 +0,0 @@",
        "-package old",
      ),
    );

    expect(files).toEqual([
      {
        path: "src/a.ts",
        status: "modified",
        additions: 2,
        deletions: 1,
        patch: "@@ -1,2 +1,3 @@\n one\n-two\n+2\n+three",
      },
      {
        path: "new.py",
        status: "added",
        additions: 1,
        deletions: 0,
        patch: "@@ -0,0 +1 @@\n+pass",
      },
      {
        path: "old.go",
        status: "removed",
        additions: 0,
        deletions: 1,
        patch: "@@ -1 +0,0 @@\n-package old",
      },
    ]);
  });

  it("does not take a changed line for the header of a file", () => {
    const [file] = parseDiff(
      diff(
        "diff --git a/a.sql b/a.sql",
        "--- a/a.sql",
        "+++ b/a.sql",
        "@@ -1 +1 @@",
        "--- an old comment",
        "+++ b/other",
      ),
    );

    expect(file).toMatchObject({ path: "a.sql", additions: 1, deletions: 1 });
  });

  it.each([
    ["text before the first file", diff("hello")],
    [
      "a renamed file without changes",
      diff("diff --git a/a.ts b/b.ts", "rename from a.ts", "rename to b.ts"),
    ],
    [
      "a renamed file with changes",
      diff("diff --git a/a.ts b/b.ts", "--- a/a.ts", "+++ b/b.ts", "@@ -1 +1 @@", "-a", "+b"),
    ],
    [
      "a file without its side's prefix",
      diff("diff --git a.ts a.ts", "--- a.ts", "+++ a.ts", "@@ -1 +1 @@", "-a", "+b"),
    ],
    [
      "a file that exists on neither side",
      diff("diff --git a b", "--- /dev/null", "+++ /dev/null", "@@ -1 +1 @@", "-a", "+b"),
    ],
  ])("refuses %s", (_name, text) => {
    expect(() => parseDiff(text)).toThrow();
  });
});
