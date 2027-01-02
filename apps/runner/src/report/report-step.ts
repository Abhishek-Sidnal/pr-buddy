import type { ReportInputs } from "../environment.js";
import type { RunOutcome } from "../run.js";
import { buildReport, type RunTimes } from "./build-report.js";
import { requestIdentityToken } from "./identity-token.js";
import { sendReport } from "./send-report.js";

/** What became of telling a service about the review. */
export type ReportOutcome =
  /** The workflow names no service, or the run did not review. There is nothing to say. */
  | { readonly kind: "off" }
  /** `report-url` is not an address a report may be sent to. */
  | { readonly kind: "invalid-address" }
  /** The pull request comes from a fork: no identity token, or no comment to go with. */
  | { readonly kind: "fork" }
  /** The job does not have `id-token: write`. */
  | { readonly kind: "no-permission" }
  /** The report is larger than, or not as, the service takes it. Nothing was sent. */
  | { readonly kind: "not-sendable"; readonly problem: "invalid" | "too-large" }
  /** GitHub gave no usable identity token. Nothing was sent to the service. */
  | { readonly kind: "no-token"; readonly httpStatus?: number }
  | { readonly kind: "accepted" }
  /** The service already had a report of this attempt of the run. */
  | { readonly kind: "already-reported" }
  /** The service does not take reports for this repository. */
  | { readonly kind: "not-enabled" }
  /** Any other answer, or none: no connection, no answer in time, or a redirect. */
  | { readonly kind: "failed"; readonly httpStatus?: number };

export interface ReportDependencies {
  readonly inputs: ReportInputs;
  readonly fetch: typeof fetch;
  /** Writes to the job's standard output. Used once, to have the runner mask the token. */
  readonly writeOutput: (text: string) => void;
}

const CREATED = 201;
const NOT_FOUND = 404;
const CONFLICT = 409;

function outcomeOf(status: number): ReportOutcome {
  switch (status) {
    case CREATED:
      return { kind: "accepted" };
    case NOT_FOUND:
      return { kind: "not-enabled" };
    case CONFLICT:
      return { kind: "already-reported" };
    default:
      return { kind: "failed", httpStatus: status };
  }
}

async function report(
  { inputs, fetch: send, writeOutput }: ReportDependencies,
  outcome: RunOutcome,
  times: RunTimes,
): Promise<ReportOutcome> {
  if (inputs.kind === "none" || outcome.kind !== "reviewed") {
    return { kind: "off" };
  }
  if (inputs.kind === "invalid") {
    return { kind: "invalid-address" };
  }
  // Said before the permission is: a fork's run has none, whatever its workflow asks for.
  if (
    outcome.comment === "not-permitted" ||
    (outcome.isFromFork && inputs.identity === undefined)
  ) {
    return { kind: "fork" };
  }
  if (inputs.identity === undefined) {
    return { kind: "no-permission" };
  }
  const built = buildReport(outcome, times);
  if (!built.ok) {
    return { kind: "not-sendable", problem: built.problem };
  }
  const identity = await requestIdentityToken(send, inputs.identity, inputs.serviceOrigin);
  if (!identity.ok) {
    return {
      kind: "no-token",
      ...(identity.httpStatus === undefined ? {} : { httpStatus: identity.httpStatus }),
    };
  }
  writeOutput(`::add-mask::${identity.token}\n`);
  return outcomeOf(await sendReport(send, inputs.serviceOrigin, identity.token, built.body));
}

/**
 * Tells the service the workflow names about a finished review (DESIGN-RUNNER.md, section 16).
 * Never rejects, whatever goes wrong: the review is published already, and a report is only
 * bookkeeping (D-163). An error is dropped unread, because it could name what was sent.
 */
export async function runReportStep(
  dependencies: ReportDependencies,
  outcome: RunOutcome,
  times: RunTimes,
): Promise<ReportOutcome> {
  try {
    return await report(dependencies, outcome, times);
  } catch {
    return { kind: "failed" };
  }
}
