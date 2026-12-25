import { z } from "zod";
import {
  MAX_DISMISSED_FINDINGS,
  MAX_EARLIER_FINDINGS,
  MAX_EARLIER_STATE_LENGTH,
  MAX_UNKEPT_COUNT,
} from "../limits.js";
import { readReviewedCommit, renderReviewedMarker } from "../markers.js";
import { earlierFindingSchema, findingIdSchema, type EarlierFinding } from "./earlier-finding.js";

/*
 * What the next run needs to know about this one's AI suggestions. There is no database, so it
 * travels in the summary comment, as a hidden line just above the marker that names the reviewed
 * commit (D-133). It is Base64, so that no text in it can end the hidden line, mention anyone or
 * be read as Markdown. It holds nothing that this comment was not meant to show.
 */
const STATE_LINE = /^<!-- pr-buddy:runner earlier=([A-Za-z0-9+/]+={0,2}) -->$/;
const STATE_VERSION = 1;

const stateSchema = z.object({
  version: z.literal(STATE_VERSION),
  /** Judged one by one, so that a bad entry does not discard the good ones. */
  findings: z.array(z.unknown()),
  /** Suggestions that were shown and could not be remembered. */
  unkeptCount: z.number().int().min(0).max(MAX_UNKEPT_COUNT),
  /** Absent in a comment written before people could mark suggestions. Judged one by one too. */
  dismissedIds: z.array(z.unknown()).default([]),
});

export interface EarlierState {
  readonly findings: readonly EarlierFinding[];
  readonly unkeptCount: number;
  /**
   * Suggestions a person had marked as not a problem when the replies were last read (D-147).
   * GitHub's own record decides; this is used only when that cannot be read.
   */
  readonly dismissedIds: readonly string[];
}

function encode({ findings, unkeptCount, dismissedIds }: EarlierState): string {
  const json = JSON.stringify({
    version: STATE_VERSION,
    findings,
    unkeptCount: Math.min(unkeptCount, MAX_UNKEPT_COUNT),
    ...(dismissedIds.length === 0 ? {} : { dismissedIds }),
  });
  return `<!-- pr-buddy:runner earlier=${Buffer.from(json, "utf8").toString("base64")} -->`;
}

/**
 * The hidden line for the next run. It is written even when there is nothing to remember, so that
 * nothing else in the comment can stand in its place. `findings` come most important first; those
 * that do not fit are counted instead, except marked ones, which are not shown anyway.
 */
export function renderEarlierState(state: EarlierState): string {
  const { findings } = state;
  const dismissedIds = state.dismissedIds.slice(0, MAX_DISMISSED_FINDINGS);
  let kept = findings.slice(0, MAX_EARLIER_FINDINGS);
  for (;;) {
    const lost = findings.slice(kept.length).filter(({ id }) => !dismissedIds.includes(id));
    const line = encode({
      findings: kept,
      unkeptCount: state.unkeptCount + lost.length,
      dismissedIds,
    });
    if (line.length <= MAX_EARLIER_STATE_LENGTH || kept.length === 0) {
      return line;
    }
    kept = kept.slice(0, -1);
  }
}

function decode(encoded: string): unknown {
  try {
    return JSON.parse(Buffer.from(encoded, "base64").toString("utf8"));
  } catch {
    return undefined;
  }
}

/**
 * Reads what an earlier run left in PR Buddy's own comment. Only the line just above the reviewed
 * marker at the very end counts. Anything missing, too long or malformed is `undefined`, and a
 * malformed entry is left out: the review then goes on as if there had been nothing.
 */
export function readEarlierState(commentBody: string | undefined): EarlierState | undefined {
  const reviewedCommit = readReviewedCommit(commentBody);
  if (commentBody === undefined || reviewedCommit === undefined) {
    return undefined;
  }
  const lines = commentBody.trimEnd().split("\n");
  const stateLine = lines.at(-2)?.trimEnd() ?? "";
  if (
    lines.at(-1) !== renderReviewedMarker(reviewedCommit) ||
    stateLine.length > MAX_EARLIER_STATE_LENGTH
  ) {
    return undefined;
  }
  const encoded = STATE_LINE.exec(stateLine)?.[1];
  const state = stateSchema.safeParse(encoded === undefined ? undefined : decode(encoded));
  if (!state.success) {
    return undefined;
  }
  const findings: EarlierFinding[] = [];
  for (const entry of state.data.findings.slice(0, MAX_EARLIER_FINDINGS)) {
    const parsed = earlierFindingSchema.safeParse(entry);
    if (parsed.success) {
      findings.push(parsed.data);
    }
  }
  const dismissedIds = state.data.dismissedIds
    .slice(0, MAX_DISMISSED_FINDINGS)
    .map((entry) => findingIdSchema.safeParse(entry).data)
    .filter((id) => id !== undefined);
  return { findings, unkeptCount: state.data.unkeptCount, dismissedIds };
}
