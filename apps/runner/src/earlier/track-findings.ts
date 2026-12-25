import type { FileChange } from "@pr-buddy/github-client";
import { parsePatch, type PatchHunk } from "@pr-buddy/review-engine";
import type { EarlierFinding } from "./earlier-finding.js";

/** An earlier finding at its place in the head commit. */
export interface TrackedFinding {
  readonly finding: EarlierFinding;
  /** The push changed its file, here or elsewhere. */
  readonly isFileTouched: boolean;
}

export interface TrackedFindings {
  readonly present: readonly TrackedFinding[];
  /** Their file is not in the head commit any more. */
  readonly gone: readonly EarlierFinding[];
}

/** The hunks of a patch, or `undefined` unless they account for every changed line. */
function completeHunks({ patch, additions, deletions }: FileChange): PatchHunk[] | undefined {
  if (patch === undefined) {
    return undefined;
  }
  const hunks = parsePatch(patch);
  const added = hunks.reduce((sum, hunk) => sum + hunk.addedLines.length, 0);
  const removed = hunks.reduce((sum, hunk) => sum + hunk.oldLines - hunk.contextLines.length, 0);
  const isComplete =
    hunks.every((hunk) => hunk.isWellFormed) && added === additions && removed === deletions;
  return isComplete ? hunks : undefined;
}

type Place = Pick<EarlierFinding, "line" | "isChanged" | "isApproximate">;

/**
 * Where a line of the older file is in the newer one. This uses what a diff proves and nothing
 * else: a line outside every hunk is the same, with the lines around it, and has moved by what
 * the hunks before it added and removed. A line inside a hunk counts as changed even when only a
 * line next to it did, because that is where a fix usually is.
 */
function placeLine(line: number, hunks: readonly PatchHunk[]): Place {
  let shift = 0;
  for (const hunk of hunks) {
    // A hunk with no old lines sits after line `oldStart`, not on it.
    const first = hunk.oldLines === 0 ? hunk.oldStart + 1 : hunk.oldStart;
    if (line < first) {
      break;
    }
    if (line < first + hunk.oldLines) {
      return placeInHunk(line, hunk);
    }
    shift += hunk.newLines - hunk.oldLines;
  }
  return { line: line + shift, isChanged: false, isApproximate: false };
}

function placeInHunk(line: number, hunk: PatchHunk): Place {
  let previous = hunk.newStart - 1;
  for (const [index, oldLine] of hunk.contextOldLines.entries()) {
    const newLine = hunk.contextLines[index] ?? previous;
    if (oldLine === line) {
      return { line: newLine, isChanged: true, isApproximate: false };
    }
    if (oldLine > line) {
      break;
    }
    previous = newLine;
  }
  // The line was removed. What replaced it, if anything, starts after the last line kept.
  const last = hunk.newStart + hunk.newLines - 1;
  return {
    line: Math.max(1, Math.min(previous + 1, last)),
    isChanged: true,
    isApproximate: true,
  };
}

function placeInFile(line: number, change: FileChange): Place {
  const { patch, additions, deletions, previousPath } = change;
  if (previousPath !== undefined && patch === undefined && additions + deletions === 0) {
    return { line, isChanged: false, isApproximate: false };
  }
  const hunks = completeHunks(change);
  // Without the whole diff nothing is known, so the code counts as changed.
  return hunks === undefined
    ? { line, isChanged: true, isApproximate: true }
    : placeLine(line, hunks);
}

/**
 * Follows earlier findings from the commit they were last placed in to the head commit.
 * `changes` must be the complete list of files that differ between the two.
 */
export function trackFindings(
  findings: readonly EarlierFinding[],
  changes: readonly FileChange[],
): TrackedFindings {
  const present: TrackedFinding[] = [];
  const gone: EarlierFinding[] = [];
  for (const finding of findings) {
    const change =
      changes.find(({ previousPath }) => previousPath === finding.filePath) ??
      changes.find(({ path }) => path === finding.filePath);
    if (change === undefined) {
      present.push({ finding, isFileTouched: false });
      continue;
    }
    if (change.isRemoved === true) {
      gone.push(finding);
      continue;
    }
    const place = placeInFile(finding.line, change);
    present.push({
      isFileTouched: true,
      finding: {
        ...finding,
        filePath: change.path,
        line: place.line,
        isChanged: finding.isChanged || place.isChanged,
        isApproximate: finding.isApproximate || place.isApproximate,
      },
    });
  }
  return { present, gone };
}
