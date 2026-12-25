import type { VisibleLine } from "../diff/parse-patch.js";
import { MAX_WORKFLOW_LINE_LENGTH } from "../limits.js";

/*
 * Reads the lines of a GitHub Actions file one at a time. A diff shows fragments of a file, and
 * a fragment of YAML does not parse, so this is not a parser: it recognises `key: value` and
 * list items, and remembers which block of text a line belongs to as far as the diff shows.
 */

/**
 * Where a line sits:
 * - `structure`: YAML keys and list items;
 * - `script`: text of a `run:` or `script:` value whose start is visible in the diff;
 * - `text`: any other multi-line value whose start is visible;
 * - `unknown`: neither a key nor a list item, and no start is visible. It may be a script.
 */
type LinePlace = "structure" | "script" | "text" | "unknown";

export interface WorkflowLine {
  readonly line: number;
  readonly isAdded: boolean;
  /** Lines with the same number are in one uninterrupted part of the file. */
  readonly fragment: number;
  /** The text without surrounding spaces, cut to the length that is read. */
  readonly text: string;
  readonly place: LinePlace;
  /** Leading spaces, not counting the dash of a list item. */
  readonly indent: number;
  readonly isListItem: boolean;
  /** Column of the key, or of the item's value when there is no key. */
  readonly column: number;
  readonly key: string | undefined;
  /** What follows `key:` or the dash, with any trailing comment. */
  readonly value: string;
}

const KEY = /^[A-Za-z_][\w-]*$/;
const SCRIPT_KEYS: ReadonlySet<string> = new Set(["run", "script"]);

/** Cuts an overlong line at a space, so that no word is read half. */
function boundLine(text: string): string {
  if (text.length <= MAX_WORKFLOW_LINE_LENGTH) {
    return text;
  }
  const cut = text.slice(0, MAX_WORKFLOW_LINE_LENGTH);
  return cut.slice(0, Math.max(0, cut.lastIndexOf(" ")));
}

function countLeadingSpaces(text: string, from = 0): number {
  let index = from;
  while (text.charAt(index) === " ") {
    index += 1;
  }
  return index - from;
}

function isQuoted(text: string): boolean {
  const quote = text.charAt(0);
  return text.length >= 2 && (quote === '"' || quote === "'") && text.endsWith(quote);
}

/** The text of a one-line value, without its quotes or trailing comment. */
export function scalarOf(value: string): string {
  const quote = value.charAt(0);
  if (quote === '"' || quote === "'") {
    const end = value.indexOf(quote, 1);
    return end === -1 ? "" : value.slice(1, end);
  }
  if (quote === "#") {
    return "";
  }
  const comment = value.indexOf(" #");
  return (comment === -1 ? value : value.slice(0, comment)).trim();
}

/** Splits `key: value`. Returns `undefined` when the text does not start with a plain key. */
export function splitKey(text: string): { key: string; value: string } | undefined {
  const colon = text.indexOf(":");
  if (colon === -1 || (colon + 1 < text.length && text.charAt(colon + 1) !== " ")) {
    return undefined;
  }
  const written = text.slice(0, colon).trim();
  const key = isQuoted(written) ? written.slice(1, -1) : written;
  return KEY.test(key) ? { key, value: text.slice(colon + 1).trim() } : undefined;
}

interface OpenBlock {
  readonly place: "script" | "text";
  /** Lines indented further than this column belong to the block. */
  readonly column: number;
}

/** The block that the lines after `key: value` may continue, if any. */
function blockOpenedBy(key: string | undefined, value: string, column: number): OpenBlock | null {
  if (key !== undefined && SCRIPT_KEYS.has(key) && value !== "" && !value.startsWith("#")) {
    return { place: "script", column };
  }
  return value.startsWith("|") || value.startsWith(">") ? { place: "text", column } : null;
}

/** Describes every visible line of a file. A gap between hunks ends what is known. */
export function readWorkflowLines(lines: readonly VisibleLine[]): WorkflowLine[] {
  const result: WorkflowLine[] = [];
  let block: OpenBlock | null = null;
  let previousLine = 0;
  let fragment = 0;

  for (const { line, text: fullText, isAdded } of lines) {
    if (line !== previousLine + 1) {
      block = null;
      fragment += 1;
    }
    previousLine = line;

    const bounded = boundLine(fullText);
    const indent = countLeadingSpaces(bounded);
    const text = bounded.trim();
    if (text === "") {
      continue;
    }

    if (block !== null && indent > block.column) {
      result.push({
        line,
        isAdded,
        fragment,
        text,
        place: block.place,
        indent,
        isListItem: false,
        column: indent,
        key: undefined,
        value: "",
      });
      continue;
    }
    block = null;
    if (text.startsWith("#")) {
      continue;
    }

    let start = 0;
    while (text.startsWith("- ", start)) {
      start += 1 + countLeadingSpaces(text, start + 1);
    }
    const isListItem = start > 0;
    const content = text.slice(start);
    const column = indent + start;
    const pair = splitKey(content);
    const value = pair?.value ?? content;
    block = blockOpenedBy(pair?.key, value, isListItem && pair === undefined ? indent : column);
    result.push({
      line,
      isAdded,
      fragment,
      text,
      indent,
      isListItem,
      column,
      value,
      key: pair?.key,
      place: pair !== undefined || isListItem ? "structure" : "unknown",
    });
  }
  return result;
}

/**
 * The lines of the step that holds `lines[index]`, as far as the diff shows them and at most
 * `maxDistance` lines away on each side. Empty when the start of the step is not visible.
 */
export function visibleStepAround(
  lines: readonly WorkflowLine[],
  index: number,
  maxDistance: number,
): readonly WorkflowLine[] {
  const origin = lines[index];
  if (origin === undefined) {
    return [];
  }

  let first = index;
  let current = origin;
  while (!(current.isListItem && current.indent < origin.column)) {
    const before = lines[first - 1];
    if (before?.fragment !== origin.fragment || index - first >= maxDistance) {
      return [];
    }
    first -= 1;
    current = before;
  }

  let end = index + 1;
  for (let next = lines[end]; next !== undefined; next = lines[end]) {
    if (
      next.fragment !== origin.fragment ||
      next.indent <= current.indent ||
      end - index > maxDistance
    ) {
      break;
    }
    end += 1;
  }
  return lines.slice(first, end);
}
