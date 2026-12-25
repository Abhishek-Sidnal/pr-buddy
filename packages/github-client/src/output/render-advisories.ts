import type { DependencyAdvisory } from "../api/dependency-review.js";
import { renderBoundedList, severityLabel } from "./bounded-list.js";
import { inlineCode } from "./markdown.js";

const ADVISORY_PAGE = "https://github.com/advisories/";

export function countAdvisories(count: number): string {
  return `${count} ${count === 1 ? "advisory" : "advisories"}`;
}

function renderAdvisory(advisory: DependencyAdvisory): string {
  const { ecosystem, name, version, manifest, ghsaId, severity } = advisory;
  const versionText = version === "" ? "(version not stated)" : inlineCode(version);
  // The identifier's shape was checked when it was read, so it is safe in text and in a link.
  return `- ${severityLabel(severity)} · ${inlineCode(name)} ${versionText}, ${inlineCode(ecosystem)}, in ${inlineCode(manifest)}: [${ghsaId}](${ADVISORY_PAGE}${ghsaId})`;
}

/**
 * Renders GitHub's advisories as a section of their own, saying whose statement it is. Package
 * names, versions and paths are text a contributor can choose and are shown as code. The
 * advisories' own texts are never shown. The length is bounded for any input.
 */
export function renderAdvisorySection(advisories: readonly DependencyAdvisory[]): string {
  return [
    "## Dependencies with published advisories",
    `_GitHub's advisory data has ${countAdvisories(advisories.length)} for dependency versions this pull request adds or changes to. This is GitHub's statement about those versions, not the result of a PR Buddy rule or an AI model, and it does not say whether this project uses the affected part._`,
    ...renderBoundedList(advisories, renderAdvisory, "advisory", "advisories"),
  ].join("\n\n");
}
