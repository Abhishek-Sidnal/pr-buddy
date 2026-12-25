import { afterEach, describe, expect, it } from "vitest";
import { FAKE_SECRET_PLACEHOLDER, loadCases } from "../../src/load-cases.js";
import { caseFiles, createTempFolder, removeTempFolders } from "../helpers/temp-folder.js";

afterEach(removeTempFolders);

const label = {
  category: "off-by-one",
  severity: "low",
  summary: "Why.",
  places: [{ path: "src/client.ts" }],
};

const definition = (value: object): Record<string, string> => ({
  "case.json": JSON.stringify({ title: "T", description: "D", labels: [], ...value }),
});

describe("loadCases", () => {
  it("loads cases in the order of their names", async () => {
    const root = await createTempFolder({ ...caseFiles("b"), ...caseFiles("a"), "README.md": "" });

    const cases = await loadCases(root);

    expect(cases.map(({ id }) => id)).toEqual(["a", "b"]);
    expect(cases.map(({ context }) => context.pullRequest.number)).toEqual([1, 2]);
    expect(cases[0]?.context.pullRequest.body).toBe("Calls the service.");
  });

  it("puts the same made-up secret in the diff and the files, on every run", async () => {
    const root = await createTempFolder(caseFiles("a"));

    const [first] = await loadCases(root);
    const [second] = await loadCases(root);

    const text = first?.files.get("src/client.ts") ?? "";
    const secret = /"([0-9a-f]{32})"/.exec(text)?.[1];
    expect(secret).toBeDefined();
    expect(first?.context.files[0]?.patch).toContain(secret);
    expect(first?.context.files[0]?.patch).not.toContain(FAKE_SECRET_PLACEHOLDER);
    expect(second).toEqual(first);
  });

  it("accepts a file that the change removes", async () => {
    const root = await createTempFolder({
      ...caseFiles("a", {
        ...definition({ category: "clean" }),
        "change.diff":
          "diff --git a/old.ts a/old.ts\n--- a/old.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-old\n",
      }),
    });

    expect((await loadCases(root))[0]?.context.files[0]?.status).toBe("removed");
  });

  it.each([
    ["a diff that differs from the file", { "files/src/client.ts": "something else\n\n" }],
    ["a changed file that is not there", { "change.diff": "", "files/src/client.ts": "" }],
    [
      "a malformed hunk",
      {
        "change.diff":
          "diff --git b/src/client.ts b/src/client.ts\n--- /dev/null\n+++ b/src/client.ts\n@@ -0,0 +1,9 @@\n+x\n",
      },
    ],
    [
      "a diff of a file that is missing",
      {
        "change.diff":
          "diff --git b/gone.ts b/gone.ts\n--- /dev/null\n+++ b/gone.ts\n@@ -0,0 +1 @@\n+x\n",
      },
    ],
    [
      "a label past the end of its file",
      definition({
        category: "off-by-one",
        labels: [{ ...label, places: [{ path: "src/client.ts", startLine: 2, endLine: 3 }] }],
      }),
    ],
    [
      "a label in an unknown file",
      definition({ category: "off-by-one", labels: [{ ...label, places: [{ path: "x.ts" }] }] }),
    ],
    [
      "a range that ends before it starts",
      definition({
        category: "off-by-one",
        labels: [{ ...label, places: [{ path: "src/client.ts", startLine: 2, endLine: 1 }] }],
      }),
    ],
    ["a problem without a label", definition({ category: "off-by-one" })],
    ["a label of another category", definition({ category: "concurrency", labels: [label] })],
    ["a clean case with a label", definition({ category: "clean", labels: [label] })],
    ["an unknown field", definition({ category: "clean", hint: "x" })],
  ])("names the case that has %s", async (_name, overrides) => {
    const root = await createTempFolder(caseFiles("broken-one", overrides));

    await expect(loadCases(root)).rejects.toThrow(/^Case broken-one: /);
  });
});
