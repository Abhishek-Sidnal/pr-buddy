import type { Response } from "express";

/** Two weeks. */
export const SESSION_LIFETIME_SECONDS = 14 * 24 * 60 * 60;

export function setSessionCookie(response: Response, token: string): void {
  response.cookie("session", token, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    maxAge: SESSION_LIFETIME_SECONDS * 1_000,
  });
}

export function sessionExpiry(now: Date): Date {
  return new Date(now.getTime() + SESSION_LIFETIME_SECONDS * 1_000);
}
