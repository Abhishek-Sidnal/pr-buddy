import express, { Router } from "express";
import { z } from "zod";
import type { Logger } from "../../logger.js";
import { sessionOf } from "../auth/auth.router.js";
import {
  createRequireOwnOrigin,
  MAX_WRITE_BODY_BYTES,
  ownedInstallation,
} from "../auth/owner-access.js";
import type { SessionInstallation } from "../auth/session-store.js";
import type { RunnerReportStore } from "./runner-report-store.js";

export interface RunnerReportSettingsDependencies {
  readonly runnerReportStore: RunnerReportStore;
  readonly logger: Logger;
  /** The origin people use to reach the dashboard, without a trailing slash. */
  readonly publicUrl: string;
}

const BAD_REQUEST = 400;

const inputSchema = z.strictObject({ enabled: z.boolean() });

function describe(installation: SessionInstallation, enabled: boolean): object {
  return {
    installationId: installation.id,
    account: installation.account,
    enabled,
    canChange: installation.isOwner,
  };
}

/**
 * Lets an installation's owner allow reports from runs in its repositories, with the same locks
 * as an AI key (D-072, D-075, D-160). It must be mounted behind `createRequireSession`.
 */
export function createRunnerReportSettingsRouter(
  dependencies: RunnerReportSettingsDependencies,
): Router {
  const { runnerReportStore, logger, publicUrl } = dependencies;
  const router = Router();

  router.get("/runner-reports", async (_request, response) => {
    const { installations } = sessionOf(response.locals);
    const enabled = await runnerReportStore.listEnabled(
      installations.map((installation) => installation.id),
    );
    response.json({
      installations: installations.map((installation) =>
        describe(installation, enabled.includes(installation.id)),
      ),
    });
  });

  router.put(
    "/installations/:installationId/runner-reports",
    createRequireOwnOrigin(publicUrl),
    express.json({ limit: MAX_WRITE_BODY_BYTES }),
    async (request, response) => {
      const session = sessionOf(response.locals);
      const owned = ownedInstallation(request.params["installationId"], session.installations);
      if (!("installation" in owned)) {
        response.status(owned.status).json({ error: owned.error });
        return;
      }
      const input = inputSchema.safeParse(request.body);
      if (!input.success) {
        response.status(BAD_REQUEST).json({ error: "invalid_input" });
        return;
      }
      const { installation } = owned;
      const { enabled } = input.data;
      await runnerReportStore.setEnabled(installation.id, enabled, session.userId);
      logger.info(
        { installationId: installation.id, userId: session.userId, enabled },
        "Runner reports setting saved",
      );
      response.json(describe(installation, enabled));
    },
  );

  return router;
}
