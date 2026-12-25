import type { NextFunction, Request, Response } from "express";
import { readSession } from "./session.js";

/** Lets only signed-in users through, and sets `request.userId`. */
export async function requireUser(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  const session = await readSession(request);
  if (session === undefined) {
    response.status(401).json({ error: "Sign in first" });
    return;
  }
  request.userId = session.userId;
  next();
}
