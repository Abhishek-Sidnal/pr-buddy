import type { ChangedFile } from "@pr-buddy/review-engine";

const FILE_HEADER = "diff --git ";
const OLD_PATH = "--- ";
const NEW_PATH = "+++ ";
const NO_FILE = "/dev/null";

/** `a/src/x.ts` or `b/src/x.ts`, as `git diff` names the two sides. */
function readPath(line: string | undefined, marker: string): string | undefined {
  const name = line?.startsWith(marker) === true ? line.slice(marker.length).trimEnd() : undefined;
  if (name === undefined || (name !== NO_FILE && !/^[ab]\/./.test(name))) {
    throw new Error("A file in the diff has no readable name");
  }
  return name === NO_FILE ? undefined : name.slice("a/".length);
}

function parseFile(lines: readonly string[]): ChangedFile {
  const start = lines.findIndex((line) => line.startsWith("@@ "));
  if (start < 2) {
    throw new Error(
      "A file in the diff has no changes. Renames and binary files are not supported",
    );
  }
  const oldPath = readPath(lines[start - 2], OLD_PATH);
  const newPath = readPath(lines[start - 1], NEW_PATH);
  const path = newPath ?? oldPath;
  if (
    path === undefined ||
    (oldPath !== undefined && newPath !== undefined && oldPath !== newPath)
  ) {
    throw new Error("A file in the diff changes its name, which is not supported");
  }
  const hunks = lines.slice(start);
  return {
    path,
    status: oldPath === undefined ? "added" : newPath === undefined ? "removed" : "modified",
    additions: hunks.filter((line) => line.startsWith("+")).length,
    deletions: hunks.filter((line) => line.startsWith("-")).length,
    patch: hunks.join("\n"),
  };
}

/**
 * Reads the output of `git diff --no-prefix a b` into the form the engine takes, which is how
 * GitHub describes a change: one entry per file, with its hunks and without Git's own headers.
 *
 * @throws {Error} on anything the evaluation set does not use, such as a renamed file.
 */
export function parseDiff(diff: string): ChangedFile[] {
  const files: string[][] = [];
  // Every line of a file's content starts with "+", "-" or a space, so none is taken for a header.
  for (const line of diff.replace(/\n$/, "").split("\n")) {
    if (line.startsWith(FILE_HEADER)) {
      files.push([]);
      continue;
    }
    const current = files.at(-1);
    if (current === undefined) {
      throw new Error("The diff does not start with a file");
    }
    current.push(line);
  }
  return files.map(parseFile);
}
