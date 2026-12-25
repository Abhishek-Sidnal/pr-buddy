import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const created: string[] = [];

/** Creates a folder with these files. */
export async function createTempFolder(files: Readonly<Record<string, string>>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "pr-buddy-evaluation-test-"));
  created.push(root);
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  return root;
}

/** Removes every folder made by `createTempFolder`. Call it in `afterEach`. */
export async function removeTempFolders(): Promise<void> {
  await Promise.all(created.splice(0).map((path) => rm(path, { recursive: true, force: true })));
}

/** One valid case, as files below the folder that holds the cases. */
export function caseFiles(
  id: string,
  overrides: Readonly<Record<string, string>> = {},
): Record<string, string> {
  const files = {
    "case.json": JSON.stringify({
      category: "hardcoded-credential",
      title: "Add a client",
      description: "Calls the service.",
      labels: [
        {
          category: "hardcoded-credential",
          severity: "high",
          summary: "The key is in the source.",
          places: [{ path: "src/client.ts", startLine: 1, endLine: 1 }],
        },
      ],
    }),
    "change.diff": [
      "diff --git b/src/client.ts b/src/client.ts",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/src/client.ts",
      "@@ -0,0 +1,2 @@",
      '+const key = "@@FAKE_SECRET@@";',
      "+export const client = connect(key);",
      "",
    ].join("\n"),
    "files/src/client.ts": 'const key = "@@FAKE_SECRET@@";\nexport const client = connect(key);\n',
    ...overrides,
  };
  return Object.fromEntries(Object.entries(files).map(([path, text]) => [`${id}/${path}`, text]));
}
