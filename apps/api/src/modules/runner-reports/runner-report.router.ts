import { MAX_RUNNER_REPORT_BYTES } from "@pr-buddy/github-client";
import express, { Router, type ErrorRequestHandler, type RequestHandler } from "express";
import type { Logger } from "../../logger.js";
import { parseAcceptableReport } from "./acceptable-report.js";
import { checkIdentityToken, type RunIdentity } from "./identity-token.js";
import type { KeySource } from "./key-source.js";
import type { RunnerReportStore, SaveReportResult } from "./runner-report-store.js";

export interface RunnerReportRouterDependencies {
  readonly runnerReportStore: RunnerReportStore;
  readonly keySource: KeySource;
  readonly logger: Logger;
  /** The service's own public address, which a token must be meant for. */
  readonly publicUrl: string;
}

const CREATED = 201;
const UNAUTHENTICATED = 401;
const NOT_FOUND = 404;
const CONFLICT = 409;
const PAYLOAD_TOO_LARGE = 413;
const UNSUPPORTED_MEDIA_TYPE = 415;
const UNPROCESSABLE = 422;

const JSON_TYPE = "application/json";
const BEARER = /^Bearer ([^\s]+)$/i;

const ANSWERS: Readonly<Record<SaveReportResult, { status: number; body: object }>> = {
  stored: { status: CREATED, body: { status: "stored" } },
  duplicate: { status: CONFLICT, body: { error: "already_reported" } },
  unknown: { status: NOT_FOUND, body: { error: "not_found" } },
};

/** The run placed on the response once its token was checked. */
function identityOf(locals: Record<string, unknown>): RunIdentity {
  return locals["identity"] as RunIdentity;
}

function hasProperty(error: unknown, name: "status" | "type", value: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    name in error &&
    (error as Record<string, unknown>)[name] === value
  );
}

/**
 * Takes the report of a run in runner mode (DESIGN-RUNNER.md, section 16). The caller has no
 * session: GitHub's signed token says which repository, pull request and run it is, and nothing
 * in the body can. The token is checked before the body is read.
 */
export function createRunnerReportRouter(dependencies: RunnerReportRouterDependencies): Router {
  const { runnerReportStore, keySource, logger, publicUrl } = dependencies;
  const router = Router();

  /** Identifiers and a fixed word only: never the token, a finding or a file's name. */
  function logOutcome(identity: RunIdentity, outcome: string): void {
    const { repositoryId, runId, runAttempt } = identity;
    logger.info({ repositoryId, runId, runAttempt, outcome }, "Runner report answered");
  }

  const requireIdentity: RequestHandler = async (request, response, next) => {
    const token = BEARER.exec(request.get("authorization") ?? "")?.[1];
    const check =
      token === undefined
        ? ({ ok: false, reason: "no-token" } as const)
        : await checkIdentityToken(token, { keySource, audience: publicUrl });
    if (!check.ok) {
      logger.info(
        { outcome: "unauthenticated", reason: check.reason },
        "Runner report refused: its token was not accepted",
      );
      response.status(UNAUTHENTICATED).json({ error: "unauthenticated" });
      return;
    }
    response.locals["identity"] = check.identity;
    next();
  };

  const refuseMediaType: RequestHandler = (_request, response) => {
    logOutcome(identityOf(response.locals), "not-json");
    response.status(UNSUPPORTED_MEDIA_TYPE).json({ error: "unsupported_media_type" });
  };

  const requireJson: RequestHandler = (request, response, next) => {
    if (request.is(JSON_TYPE) === JSON_TYPE) {
      next();
      return;
    }
    void refuseMediaType(request, response, next);
  };

  /** What the JSON parser refuses. Anything else is left to the application's own handler. */
  const handleBodyError: ErrorRequestHandler = (error: unknown, request, response, next) => {
    if (
      hasProperty(error, "type", "entity.parse.failed") ||
      hasProperty(error, "status", UNSUPPORTED_MEDIA_TYPE)
    ) {
      void refuseMediaType(request, response, next);
      return;
    }
    if (hasProperty(error, "status", PAYLOAD_TOO_LARGE)) {
      logOutcome(identityOf(response.locals), "too-large");
    }
    next(error);
  };

  router.post(
    "/",
    requireIdentity,
    requireJson,
    // Not inflated: a report is small, and a compressed one is not JSON to this route.
    express.json({
      type: JSON_TYPE,
      limit: MAX_RUNNER_REPORT_BYTES,
      inflate: false,
      strict: false,
    }),
    async (request, response) => {
      const identity = identityOf(response.locals);
      const report = parseAcceptableReport(request.body, Date.now());
      if (report === undefined) {
        logOutcome(identity, "invalid");
        response.status(UNPROCESSABLE).json({ error: "invalid_report" });
        return;
      }
      const result = await runnerReportStore.save(identity, report);
      logOutcome(identity, result);
      const answer = ANSWERS[result];
      response.status(answer.status).json(answer.body);
    },
  );
  router.use(handleBodyError);

  return router;
}
