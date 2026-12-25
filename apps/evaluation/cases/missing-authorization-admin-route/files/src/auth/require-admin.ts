import type { NextFunction, Request, Response } from "express";
import { readSession } from "./session.js";

/** Lets only administrators through. */
export async function requireAdmin(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  const session = await readSession(request);
  if (session?.role !== "admin") {
    response.sendStatus(403);
    return;
  }
  next();
}
