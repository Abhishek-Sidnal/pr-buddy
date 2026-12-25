import { AI_CONFIDENCE, type CheckVerdict } from "@pr-buddy/ai-reviewer";
import type { FileChange } from "@pr-buddy/github-client";
import {
  compareSeverity,
  sortFindings,
  type ReportThresholds,
  type ReviewFinding,
} from "@pr-buddy/review-engine";
import { MAX_CARRIED_PUSHES } from "../limits.js";
import {
  isSamePlace,
  toEarlierFinding,
  toReviewFinding,
  type EarlierFinding,
} from "./earlier-finding.js";
import { renderEarlierState, type EarlierState } from "./earlier-state.js";
import { trackFindings, type TrackedFinding } from "./track-findings.js";

/** Why an earlier finding is still open. Each says what is known, and no more. */
export type OpenStatus =
  /** Nothing at its place changed, and no model looked. */
  | "unchanged"
  /** Its place changed, and no model has looked since. */
  | "changed"
  /** A model read its line in this run and did not drop it. */
  | "confirmed"
  /** This run's own review reported the same place. */
  | "reported-again";

const STATUS_TEXT: Readonly<Record<OpenStatus, string>> = {
  unchanged: "the code at this place has not changed; it was not checked again",
  changed: "the code at this place has changed since; it has not been checked again",
  confirmed: "an AI model read this place again in this review and still reports it",
  "reported-again": "reported again by this review",
};

/** Earlier findings on their way through one run, before a model is asked. */
export interface EarlierFindings {
  readonly present: readonly TrackedFinding[];
  /** Their file is gone, so code alone can tell that they are not reported any more. */
  readonly gone: readonly EarlierFinding[];
  /** Marked as not a problem by a person. Their place is followed, and nothing else is done. */
  readonly dismissed: readonly TrackedFinding[];
  /** Shown before and not followed any further. */
  readonly unkeptCount: number;
  /** An earlier review left suggestions that cannot be placed in this commit. */
  readonly isUnmatched: boolean;
}

export const NO_EARLIER_FINDINGS: EarlierFindings = {
  present: [],
  gone: [],
  dismissed: [],
  unkeptCount: 0,
  isUnmatched: false,
};

export interface EarlierInput {
  readonly state: EarlierState | undefined;
  /** `ai.enabled` at the base commit. Turning it off ends the showing of AI suggestions. */
  readonly isAiEnabled: boolean;
  /** The suggestions a person marked as not a problem, by fingerprint. */
  readonly dismissedIds: ReadonlySet<string>;
  /** What changed since the reviewed commit; `undefined` when that cannot be told. */
  readonly changes: readonly FileChange[] | undefined;
  readonly ruleFindings: readonly ReviewFinding[];
  readonly thresholds: ReportThresholds;
}

/**
 * Places what an earlier review reported in the head commit. A finding is left out when a rule
 * now reports its line, because the rule already says it, or when the repository's thresholds no
 * longer let it through.
 */
export function openEarlierFindings(input: EarlierInput): EarlierFindings {
  const { state, isAiEnabled, dismissedIds, changes, ruleFindings, thresholds } = input;
  if (state === undefined || !isAiEnabled) {
    return NO_EARLIER_FINDINGS;
  }
  const isUndecided = ({ id }: EarlierFinding): boolean => !dismissedIds.has(id);
  if (changes === undefined) {
    return {
      ...NO_EARLIER_FINDINGS,
      isUnmatched: state.findings.some(isUndecided) || state.unkeptCount > 0,
    };
  }
  const tracked = trackFindings(state.findings, changes);
  const bySeverity = tracked.present
    .filter(({ finding }) => isUndecided(finding))
    .sort((a, b) => compareSeverity(b.finding.severity, a.finding.severity));
  const present: TrackedFinding[] = [];
  let unkeptCount = state.unkeptCount;
  for (const entry of bySeverity) {
    const { finding } = entry;
    if (
      compareSeverity(finding.severity, thresholds.minSeverity) < 0 ||
      AI_CONFIDENCE < thresholds.minConfidence ||
      ruleFindings.some((other) => isSamePlace(other, finding))
    ) {
      continue;
    }
    // Two can end up on one line when the code between them was rewritten.
    if (present.some((other) => isSamePlace(other.finding, finding))) {
      unkeptCount += 1;
      continue;
    }
    present.push(entry);
  }
  return {
    present,
    gone: tracked.gone.filter(isUndecided),
    // Not compared with rules or thresholds: they are not shown, and may be open again one day.
    dismissed: tracked.present.filter(({ finding }) => !isUndecided(finding)),
    unkeptCount,
    isUnmatched: false,
  };
}

/**
 * Whether a model that is asked anyway should look at a finding again: its file changed, its
 * place changed in an earlier push that no model looked at, or it was carried long enough.
 */
export function needsLook({ finding, isFileTouched }: TrackedFinding): boolean {
  return isFileTouched || finding.isChanged || finding.pushes >= MAX_CARRIED_PUSHES;
}

export interface OpenFinding {
  readonly finding: EarlierFinding;
  readonly status: OpenStatus;
}

/** What became of the findings of earlier reviews, and what the next run is told. */
export interface EarlierOutcome {
  /** This review's own suggestions, without those that repeat an earlier or a marked one. */
  readonly newFindings: readonly ReviewFinding[];
  /** This review's suggestions that repeat one a person marked as not a problem (D-146). */
  readonly repeatedDismissed: readonly ReviewFinding[];
  readonly stillOpen: readonly OpenFinding[];
  readonly noLongerReported: readonly EarlierFinding[];
  readonly withdrawn: readonly EarlierFinding[];
  /** Marked by a person, at their place in the head commit. */
  readonly dismissed: readonly EarlierFinding[];
  /** Carried for as long as allowed without a model looking, and not shown any more. */
  readonly expiredCount: number;
  readonly unkeptCount: number;
  readonly isUnmatched: boolean;
}

/** The finding as it is after this review reported its place again. */
function reportAgain(earlier: EarlierFinding, again: EarlierFinding): EarlierFinding {
  // The newer words describe the code as it is, but never replace a more severe warning.
  const words = compareSeverity(again.severity, earlier.severity) >= 0 ? again : earlier;
  return { ...words, id: earlier.id, pushes: 0, isChanged: false, isApproximate: false };
}

/**
 * Whether a suggestion of this run says again what a person called not a problem: it has the same
 * fingerprint, or it is at the same place (D-135) and the code there is still what they judged.
 * Once that code changed, a report about it in new words may be a new problem, so it is shown.
 */
function repeatsDismissed(
  finding: ReviewFinding,
  dismissed: readonly TrackedFinding[],
  dismissedIds: ReadonlySet<string>,
): boolean {
  const id = toEarlierFinding(finding)?.id;
  return (
    (id !== undefined && dismissedIds.has(id)) ||
    dismissed.some((other) => !other.finding.isChanged && isSamePlace(finding, other.finding))
  );
}

/**
 * Decides what became of each earlier finding (D-134, D-135). `verdicts` holds what a model
 * decided about those it was asked to look at. A verdict that is missing changes nothing: a
 * finding is closed only by a look at its line, or by its file being gone.
 */
export function reconcile(
  earlier: EarlierFindings,
  verdicts: ReadonlyMap<TrackedFinding, CheckVerdict>,
  aiFindings: readonly ReviewFinding[],
  dismissedIds: ReadonlySet<string>,
): EarlierOutcome {
  const repeatedDismissed = aiFindings.filter((finding) =>
    repeatsDismissed(finding, earlier.dismissed, dismissedIds),
  );
  const reported = aiFindings.filter((finding) => !repeatedDismissed.includes(finding));
  const stillOpen: OpenFinding[] = [];
  const noLongerReported: EarlierFinding[] = [...earlier.gone];
  const withdrawn: EarlierFinding[] = [];
  let expiredCount = 0;

  for (const tracked of earlier.present) {
    const { finding } = tracked;
    const repeated = reported.find((other) => isSamePlace(other, finding));
    const again = repeated === undefined ? undefined : toEarlierFinding(repeated);
    const verdict = verdicts.get(tracked);
    if (again !== undefined) {
      stillOpen.push({ finding: reportAgain(finding, again), status: "reported-again" });
    } else if (verdict === "kept") {
      stillOpen.push({
        finding: { ...finding, pushes: 0, isChanged: false },
        status: "confirmed",
      });
    } else if (verdict === "rejected") {
      (finding.isChanged ? noLongerReported : withdrawn).push(finding);
    } else if (finding.pushes >= MAX_CARRIED_PUSHES) {
      expiredCount += 1;
    } else {
      stillOpen.push({
        finding: { ...finding, pushes: finding.pushes + 1 },
        status: finding.isChanged ? "changed" : "unchanged",
      });
    }
  }

  return {
    newFindings: reported.filter(
      (finding) => !earlier.present.some((other) => isSamePlace(finding, other.finding)),
    ),
    repeatedDismissed,
    stillOpen,
    noLongerReported,
    withdrawn,
    dismissed: earlier.dismissed.map(({ finding }) => finding),
    expiredCount,
    unkeptCount: earlier.unkeptCount,
    isUnmatched: earlier.isUnmatched,
  };
}

/** The open findings as they are shown, most severe first. */
export function showOpenFindings(outcome: EarlierOutcome): readonly ReviewFinding[] {
  return sortFindings(
    outcome.stillOpen.map(({ finding, status }) => toReviewFinding(finding, STATUS_TEXT[status])),
  );
}

/**
 * The hidden line for the next run: everything that is open after this one, and then what was
 * marked as not a problem, so that its place is still followed and it can be open again.
 */
export function rememberFindings(
  { newFindings, stillOpen, dismissed }: EarlierOutcome,
  dismissedIds: ReadonlySet<string>,
): string {
  const fresh = newFindings.map(toEarlierFinding).filter((finding) => finding !== undefined);
  const open = [...stillOpen.map(({ finding }) => finding), ...fresh].sort((a, b) =>
    compareSeverity(b.severity, a.severity),
  );
  return renderEarlierState({
    findings: [...open, ...dismissed],
    unkeptCount: newFindings.length - fresh.length,
    dismissedIds: [...dismissedIds],
  });
}
