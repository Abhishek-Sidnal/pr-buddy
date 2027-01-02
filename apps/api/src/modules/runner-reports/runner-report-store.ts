import type { RunnerReport } from "@pr-buddy/github-client";
import type { Database } from "../../database/database.js";
import { toBigintArrayLiteral } from "../auth/postgres-session-store.js";
import { insertDetails, insertReview } from "../reviews/postgres-review-store.js";
import type { RecordedOutcome } from "../reviews/review-store.js";
import type { RunIdentity } from "./identity-token.js";

/**
 * What became of a report. `unknown` covers every reason why this repository may not report, so
 * that a caller cannot tell them apart.
 */
export type SaveReportResult = "stored" | "duplicate" | "unknown";

/** Keeps the reviews that runs reported, and which installations allow that. */
export interface RunnerReportStore {
  /**
   * Stores a report as a review of the repository, pull request and run that the token named, or
   * changes nothing.
   */
  save(identity: RunIdentity, report: RunnerReport): Promise<SaveReportResult>;
  /** Those of the given installations whose runs may report. */
  listEnabled(installationIds: readonly number[]): Promise<readonly number[]>;
  /** Allows or refuses reports for one installation, and records who changed it. */
  setEnabled(installationId: number, enabled: boolean, userId: number): Promise<void>;
}

/** Rolls the transaction back when the run's attempt has already reported. */
class AlreadyReportedError extends Error {
  override readonly name = "AlreadyReportedError";
}

function toOutcome(report: RunnerReport): RecordedOutcome {
  return {
    status: "completed",
    comment: report.comment,
    skippedFileCount: report.skippedFileCount,
    omittedPatchCount: report.omittedPatchCount,
    result: {
      // The column holds single precision and refuses a number too small for it.
      findings: report.findings.map((finding) => ({
        ...finding,
        confidence: Math.fround(finding.confidence),
      })),
      rules: report.rules,
      suppressedFindingCount: report.suppressedFindingCount,
    },
    ...(report.ai === undefined ? {} : { aiReview: report.ai }),
  };
}

/** A runner report store backed by PostgreSQL. */
export function createPostgresRunnerReportStore(database: Database): RunnerReportStore {
  return {
    async save(identity, report) {
      try {
        return await database.transaction(async (transaction) => {
          // The lock keeps the repository from being deleted before the review is stored.
          const found = await transaction.query<{ installation_id: string }>(
            `SELECT p.installation_id
             FROM repositories p
             JOIN installation_settings s ON s.installation_id = p.installation_id
             WHERE p.id = $1 AND p.owner = $2 AND p.name = $3 AND s.runner_reports
             FOR KEY SHARE OF p`,
            [identity.repositoryId, identity.owner, identity.name],
          );
          const repository = found.rows[0];
          if (repository === undefined) {
            return "unknown";
          }

          const outcome = toOutcome(report);
          const reviewId = await insertReview(
            transaction,
            {
              installationId: Number(repository.installation_id),
              repository: {
                id: identity.repositoryId,
                owner: identity.owner,
                name: identity.name,
              },
              pullRequestNumber: identity.pullRequestNumber,
              headSha: report.headSha,
              baseSha: report.baseSha,
              startedAt: new Date(report.startedAt),
              completedAt: new Date(report.completedAt),
              outcome,
            },
            "runner",
          );
          // Of two reports at the same moment, the second waits here for the first to finish.
          const claimed = await transaction.query(
            `INSERT INTO runner_reports (review_id, repository_id, run_id, run_attempt)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (repository_id, run_id, run_attempt) DO NOTHING`,
            [reviewId, identity.repositoryId, identity.runId, identity.runAttempt],
          );
          if (claimed.rowCount === 0) {
            throw new AlreadyReportedError();
          }
          await insertDetails(transaction, reviewId, outcome);
          return "stored";
        });
      } catch (error) {
        if (error instanceof AlreadyReportedError) {
          return "duplicate";
        }
        throw error;
      }
    },

    async listEnabled(installationIds) {
      const result = await database.query<{ installation_id: string }>(
        `SELECT installation_id FROM installation_settings
         WHERE installation_id = ANY($1::bigint[]) AND runner_reports
         ORDER BY installation_id`,
        [toBigintArrayLiteral(installationIds)],
      );
      return result.rows.map((row) => Number(row.installation_id));
    },

    async setEnabled(installationId, enabled, userId) {
      await database.transaction(async (transaction) => {
        // No row means off. A statement that changes nothing touches no row and is not audited.
        const changed = enabled
          ? await transaction.query(
              `INSERT INTO installation_settings (installation_id, runner_reports)
               VALUES ($1, true)
               ON CONFLICT (installation_id) DO UPDATE
                 SET runner_reports = true, updated_at = now()
                 WHERE NOT installation_settings.runner_reports`,
              [installationId],
            )
          : await transaction.query(
              `UPDATE installation_settings SET runner_reports = false, updated_at = now()
               WHERE installation_id = $1 AND runner_reports`,
              [installationId],
            );
        if (changed.rowCount > 0) {
          await transaction.query(
            "INSERT INTO audit_events (installation_id, user_id, action) VALUES ($1, $2, $3)",
            [
              installationId,
              userId,
              enabled ? "runner-reports-enabled" : "runner-reports-disabled",
            ],
          );
        }
      });
    },
  };
}
