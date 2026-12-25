import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import {
  getVisibleLines,
  parsePatch,
  parseReviewContext,
  type ReviewContext,
} from "@pr-buddy/review-engine";
import { caseFileSchema, type EvaluationCase, type Label } from "./case.schema.js";
import { FAKE_SECRET_LENGTH } from "./limits.js";
import { parseDiff } from "./parse-diff.js";

/**
 * Stands for a credential in a case's files. A realistic one must not be committed: secret
 * scanners would block the push, and rightly so. The value is made when the case is loaded.
 */
export const FAKE_SECRET_PLACEHOLDER = "@@FAKE_SECRET@@";

/** The commits every case pretends to be about. */
const BASE_SHA = "a".repeat(40);
const HEAD_SHA = "b".repeat(40);

/** The same for every run, so that a score does not depend on it. */
function fakeSecret(caseId: string): string {
  return createHash("sha256").update(caseId).digest("hex").slice(0, FAKE_SECRET_LENGTH);
}

function linesOf(text: string): string[] {
  return text.replace(/\n$/, "").split("\n");
}

/** A diff that does not fit the files would make every line number in the score wrong. */
function checkDiff(context: ReviewContext, files: ReadonlyMap<string, string>): void {
  for (const { path, status, patch = "" } of context.files) {
    if (!parsePatch(patch).every((hunk) => hunk.isWellFormed)) {
      throw new Error(`the diff of ${path} is malformed`);
    }
    const text = files.get(path);
    if ((text === undefined) !== (status === "removed")) {
      throw new Error(`the diff and the files disagree on whether ${path} exists`);
    }
    const lines = text === undefined ? [] : linesOf(text);
    const visible = getVisibleLines(patch);
    if (visible.some(({ line, text: shown }) => lines[line - 1] !== shown)) {
      throw new Error(`the diff of ${path} does not match the file`);
    }
  }
}

function checkLabels(labels: readonly Label[], files: ReadonlyMap<string, string>): void {
  for (const place of labels.flatMap((label) => label.places)) {
    const text = files.get(place.path);
    if (text === undefined || ("endLine" in place && place.endLine > linesOf(text).length)) {
      throw new Error(`a label points outside the files, at ${place.path}`);
    }
  }
}

async function readTree(root: string): Promise<Map<string, string>> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const paths = entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
  const files = new Map<string, string>();
  for (const path of paths.sort()) {
    files.set(relative(root, path).split(sep).join("/"), await readFile(path, "utf8"));
  }
  return files;
}

async function loadCase(folder: string, id: string, number: number): Promise<EvaluationCase> {
  const secret = fakeSecret(id);
  const fill = (text: string): string => text.replaceAll(FAKE_SECRET_PLACEHOLDER, secret);

  const definition = caseFileSchema.parse(
    JSON.parse(await readFile(join(folder, "case.json"), "utf8")),
  );
  const tree = await readTree(join(folder, "files"));
  const files = new Map([...tree].map(([path, text]) => [path, fill(text)] as const));
  const context = parseReviewContext({
    pullRequest: {
      number,
      title: definition.title,
      body: definition.description,
      baseSha: BASE_SHA,
      headSha: HEAD_SHA,
    },
    files: parseDiff(fill(await readFile(join(folder, "change.diff"), "utf8"))),
  });
  checkDiff(context, files);
  checkLabels(definition.labels, files);
  return { id, category: definition.category, labels: definition.labels, context, files };
}

/**
 * Loads every case in a folder, in the order of their names. Case files are data: they are read
 * as text and nothing in them is run.
 *
 * @throws {Error} naming the case, if one does not hold together.
 */
export async function loadCases(root: string): Promise<EvaluationCase[]> {
  const entries = await readdir(root, { withFileTypes: true });
  const ids = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  const cases: EvaluationCase[] = [];
  for (const [index, id] of ids.sort().entries()) {
    try {
      cases.push(await loadCase(join(root, id), id, index + 1));
    } catch (error) {
      throw new Error(
        `Case ${id}: ${error instanceof Error ? error.message : "could not be loaded"}`,
        { cause: error },
      );
    }
  }
  return cases;
}
