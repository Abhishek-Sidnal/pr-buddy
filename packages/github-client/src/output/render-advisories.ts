import type { DependencyAdvisory } from "../api/dependency-review.js";
import { inlineCode } from "./markdown.js";

/** Advisories listed in a comment or a job summary; the rest are counted. */
export const MAX_LISTED_ADVISORIES = 20;
/** Characters the list may take, whatever names a pull request chose. */
export const MAX_ADVISORY_LIST_LENGTH = 10_000;

const ADVISORY_PAGE = "https://github.com/advisories/";

export function countAdvisories(count: number): string {
  return `${count} ${count === 1 ? "advisory" : "advisories"}`;
}

function renderAdvisory(advisory: DependencyAdvisory): string {
  const { ecosystem, name, version, manifest, ghsaId, severity } = advisory;
  const label = severity === "unknown" ? "Severity not stated" : severity;
  const versionText = version === "" ? "(version not stated)" : inlineCode(version);
  // The identifier's shape was checked when it was read, so it is safe in text and in a link.
  return `- **${label.charAt(0).toUpperCase()}${label.slice(1)}** · ${inlineCode(name)} ${versionText}, ${inlineCode(ecosystem)}, in ${inlineCode(manifest)}: [${ghsaId}](${ADVISORY_PAGE}${ghsaId})`;
}

/**
 * Renders GitHub's advisories as a section of their own, saying whose statement it is. Package
 * names, versions and paths are text a contributor can choose and are shown as code. The
 * advisories' own texts are never shown. The length is bounded for any input.
 */
export function renderAdvisorySection(advisories: readonly DependencyAdvisory[]): string {
  const lines: string[] = [];
  let length = 0;
  for (const advisory of advisories.slice(0, MAX_LISTED_ADVISORIES)) {
    const line = renderAdvisory(advisory);
    if (length + line.length > MAX_ADVISORY_LIST_LENGTH) {
      break;
    }
    lines.push(line);
    length += line.length;
  }
  const hidden = advisories.length - lines.length;
  return [
    "## Dependencies with published advisories",
    `_GitHub's advisory data has ${countAdvisories(advisories.length)} for dependency versions this pull request adds or changes to. This is GitHub's statement about those versions, not the result of a PR Buddy rule or an AI model, and it does not say whether this project uses the affected part._`,
    lines.join("\n"),
    ...(hidden > 0
      ? [`_${hidden} more ${hidden === 1 ? "advisory" : "advisories"} not shown._`]
      : []),
  ].join("\n\n");
}
