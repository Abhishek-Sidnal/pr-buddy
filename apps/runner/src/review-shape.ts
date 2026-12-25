import { isNeverSentPath } from "@pr-buddy/ai-reviewer";
import type { ChangedFile } from "@pr-buddy/review-engine";
import { countCodeLines, isDocumentation } from "./gates.js";
import { MIN_SPECIALIST_CODE_FILES, MIN_SPECIALIST_CODE_LINES } from "./limits.js";

/** One reviewer, or specialists and a lead that checks what they found. */
export type ReviewShape = "single" | "specialists";

/**
 * Chooses how deep an AI review goes from the size of the change alone (D-126). No setting and
 * no text of a pull request has a say. Files a model is never shown do not count: documentation
 * needs no specialist, and a lockfile or a deleted file is not in the prompt.
 */
export function chooseReviewShape(files: readonly ChangedFile[]): ReviewShape {
  const code = files.filter(
    (file) =>
      file.status !== "removed" &&
      file.patch !== undefined &&
      !isDocumentation(file.path) &&
      !isNeverSentPath(file.path),
  );
  return code.length >= MIN_SPECIALIST_CODE_FILES ||
    countCodeLines(code) >= MIN_SPECIALIST_CODE_LINES
    ? "specialists"
    : "single";
}
