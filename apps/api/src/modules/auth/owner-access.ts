import type { RequestHandler } from "express";
import { z } from "zod";
import type { SessionInstallation } from "./session-store.js";

/** A header no form on another site can send: a browser must ask first, and is never allowed. */
export const REQUEST_HEADER = "x-pr-buddy-request";

/** The largest body of a request that changes a setting. */
export const MAX_WRITE_BODY_BYTES = 16 * 1_024;

const FORBIDDEN = 403;
const NOT_FOUND = 404;

const installationIdSchema = z
  .string()
  .regex(/^[1-9]\d{0,15}$/)
  .transform(Number);

/**
 * The locks on every request that changes something: it must come from the dashboard's own
 * origin and carry a header that only the dashboard's script sets. The session cookie is
 * `SameSite=Lax` as well, so each lock alone already stops a forged request.
 */
export function createRequireOwnOrigin(publicUrl: string): RequestHandler {
  return (request, response, next) => {
    if (request.get("origin") !== publicUrl || request.get(REQUEST_HEADER) !== "1") {
      response.status(FORBIDDEN).json({ error: "forbidden" });
      return;
    }
    next();
  };
}

/**
 * Finds the installation in the session. One the session does not hold answers `404`, like
 * one that does not exist; one the person does not own answers `403`.
 */
export function ownedInstallation(
  rawId: unknown,
  installations: readonly SessionInstallation[],
): { status: number; error: string } | { installation: SessionInstallation } {
  const id = installationIdSchema.safeParse(rawId);
  const installation = id.success
    ? installations.find((candidate) => candidate.id === id.data)
    : undefined;
  if (installation === undefined) {
    return { status: NOT_FOUND, error: "not_found" };
  }
  return installation.isOwner ? { installation } : { status: FORBIDDEN, error: "not_owner" };
}
