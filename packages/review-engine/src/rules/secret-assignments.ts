import { MAX_SECRET_VALUE_LENGTH } from "../limits.js";
import { isPlaceholder } from "./secret-formats.js";

/*
 * A literal value assigned to a name such as `password`. The scan visits each "=" and ":" of a
 * line and looks a bounded distance to either side, so its cost is proportional to line length.
 */

/** Longest name, and longest gap around an operator, that is looked at. */
const MAX_NAME_LENGTH = 64;
const MAX_GAP = 16;

const NAME_CHARACTER = /^[A-Za-z0-9_.-]$/;
const QUOTES = "\"'`";
/** What may stand between a name and its operator, as in `config["password"] = `. */
const NAME_CLOSERS = `${QUOTES}]`;
const COMPARISON_NEIGHBOURS = "=!<>";

/** People choose passwords and secrets, and they can be short. */
const CHOSEN_NAME_ENDINGS = ["password", "passwd", "pwd", "passphrase", "secret"];
const MIN_CHOSEN_LENGTH = 8;
/** These are generated. A short value is more likely an identifier. */
const GENERATED_NAME_ENDINGS = [
  "token",
  "apikey",
  "secretkey",
  "accesskey",
  "privatekey",
  "authkey",
  "signingkey",
  "encryptionkey",
];
const MIN_GENERATED_LENGTH = 16;

/** Parts of values that are filled in or looked up elsewhere, or that describe a credential. */
const REFERENCE_PARTS: readonly string[] = [
  "${",
  "$(",
  "{{",
  "%(",
  "<",
  "://",
  "process.env",
  "os.environ",
  "password",
  "secret",
];
/** Variables, tags, paths and resource names. */
const REFERENCE_START = /^(?:[$%!&*/{[(]|\.{1,2}\/|arn:|projects\/)/;

/** The shortest value worth reporting for a name, or `undefined` for any other name. */
function minimumLengthFor(name: string): number | undefined {
  if (name === "") {
    return undefined;
  }
  const normalized = name.toLowerCase().replace(/[_.-]/g, "");
  if (CHOSEN_NAME_ENDINGS.some((ending) => normalized.endsWith(ending))) {
    return MIN_CHOSEN_LENGTH;
  }
  return GENERATED_NAME_ENDINGS.some((ending) => normalized.endsWith(ending))
    ? MIN_GENERATED_LENGTH
    : undefined;
}

const isBlank = (character: string): boolean => character === " " || character === "\t";

/** Moves left from `end` over blanks, at most `MAX_GAP` of them. */
function skipBlanksLeft(text: string, end: number): number {
  let index = end;
  while (index > 0 && end - index < MAX_GAP && isBlank(text.charAt(index - 1))) {
    index -= 1;
  }
  return index;
}

/** Moves right from `start` over blanks, at most `MAX_GAP` of them. */
function skipBlanksRight(text: string, start: number): number {
  let index = start;
  while (index - start < MAX_GAP && isBlank(text.charAt(index))) {
    index += 1;
  }
  return index;
}

/** The name that ends just before `end`, and where it starts. */
function nameBefore(text: string, end: number): { name: string; start: number } {
  let nameEnd = skipBlanksLeft(text, end);
  for (let closers = 0; closers < 2 && nameEnd > 0; closers += 1) {
    if (NAME_CLOSERS.includes(text.charAt(nameEnd - 1))) {
      nameEnd -= 1;
    }
  }
  let start = nameEnd;
  while (
    start > 0 &&
    nameEnd - start < MAX_NAME_LENGTH &&
    NAME_CHARACTER.test(text.charAt(start - 1))
  ) {
    start -= 1;
  }
  return { name: text.slice(start, nameEnd), start };
}

/** The name an operator assigns to, looking past a type as in `password: string = `. */
function assignedMinimum(text: string, operator: number): number | undefined {
  const { name, start } = nameBefore(text, operator);
  const minimum = minimumLengthFor(name);
  if (minimum !== undefined || text.charAt(operator) !== "=") {
    return minimum;
  }
  const beforeType = skipBlanksLeft(text, start) - 1;
  return text.charAt(beforeType) === ":"
    ? minimumLengthFor(nameBefore(text, beforeType).name)
    : undefined;
}

function looksLikeCredential(value: string, minimumLength: number): boolean {
  const lowered = value.toLowerCase();
  return (
    value.length >= minimumLength &&
    value.length <= MAX_SECRET_VALUE_LENGTH &&
    !/\s/.test(value) &&
    /[A-Za-z]/.test(value) &&
    /[0-9]/.test(value) &&
    !REFERENCE_START.test(value) &&
    !REFERENCE_PARTS.some((part) => lowered.includes(part)) &&
    !isPlaceholder(value)
  );
}

/** Where the value starts if there is an assignment operator at `index`, else `undefined`. */
function valueStart(text: string, index: number): number | undefined {
  const character = text.charAt(index);
  const next = text.charAt(index + 1);
  if (character === ":") {
    return next === "=" ? index + 2 : index + 1;
  }
  if (character !== "=" || next === "=" || COMPARISON_NEIGHBOURS.includes(text.charAt(index - 1))) {
    return undefined;
  }
  return next === ">" ? index + 2 : index + 1;
}

/** The quoted value that starts at `start`, or `undefined` if its quote is not closed in time. */
function quotedValue(text: string, start: number): string | undefined {
  const window = text.slice(start, start + MAX_SECRET_VALUE_LENGTH + 2);
  const end = window.indexOf(window.charAt(0), 1);
  return end === -1 ? undefined : window.slice(1, end);
}

/** The rest of the line without a trailing comment, for files that need no quotes. */
function unquotedValue(text: string, start: number): string {
  const [value = ""] = text.slice(start).split(" #", 1);
  return value.trimEnd();
}

/**
 * True when a line assigns what looks like a credential to a name that says so. Values without
 * quotes are only considered when `allowUnquoted` is set, for files such as `.env`, and only
 * after the first operator of the line; in code they are expressions.
 */
export function assignsCredential(text: string, allowUnquoted: boolean): boolean {
  let mayBeUnquoted = allowUnquoted;
  for (let index = 1; index < text.length; index += 1) {
    const from = valueStart(text, index);
    if (from === undefined) {
      continue;
    }
    const start = skipBlanksRight(text, from);
    const isQuoted = start < text.length && QUOTES.includes(text.charAt(start));
    // Most operators end here, which keeps a line made of operators cheap.
    if (isQuoted || mayBeUnquoted) {
      const minimum = assignedMinimum(text, index);
      const value = isQuoted ? quotedValue(text, start) : unquotedValue(text, start);
      if (minimum !== undefined && value !== undefined && looksLikeCredential(value, minimum)) {
        return true;
      }
    }
    mayBeUnquoted = false;
  }
  return false;
}
