/**
 * How many lines a report may be away from a label and still match it. A reviewer may fairly
 * point at the line before or after; much more, in cases of tens of lines, would match anything.
 */
export const LINE_TOLERANCE = 2;

/** Hexadecimal characters of the made-up value that replaces `FAKE_SECRET_PLACEHOLDER`. */
export const FAKE_SECRET_LENGTH = 32;
