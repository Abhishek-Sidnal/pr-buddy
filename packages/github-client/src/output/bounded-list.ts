/** Entries of a list from GitHub shown in a comment or a job summary; the rest are counted. */
export const MAX_LISTED_ENTRIES = 20;
/** Characters such a list may take, whatever names a pull request chose. */
export const MAX_LIST_LENGTH = 10_000;

/**
 * Renders entries as lines until a limit is reached, and then says how many were left out.
 * Returns sections of Markdown, bounded in length for any input.
 */
export function renderBoundedList<T>(
  entries: readonly T[],
  renderEntry: (entry: T) => string,
  singular: string,
  plural: string,
): string[] {
  const lines: string[] = [];
  let length = 0;
  for (const entry of entries.slice(0, MAX_LISTED_ENTRIES)) {
    const line = renderEntry(entry);
    if (length + line.length > MAX_LIST_LENGTH) {
      break;
    }
    lines.push(line);
    length += line.length;
  }
  const hidden = entries.length - lines.length;
  return [
    lines.join("\n"),
    ...(hidden > 0 ? [`_${hidden} more ${hidden === 1 ? singular : plural} not shown._`] : []),
  ];
}

/** A severity in GitHub's words, as the start of a list entry. */
export function severityLabel(severity: string): string {
  const label = severity === "unknown" ? "Severity not stated" : severity;
  return `**${label.charAt(0).toUpperCase()}${label.slice(1)}**`;
}
