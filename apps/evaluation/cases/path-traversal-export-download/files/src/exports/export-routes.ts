import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Router } from "express";
import { requireUser } from "../auth/require-user.js";
import type { ExportQueue } from "./export-queue.js";

const EXPORT_FOLDER = "/srv/exports";

export function exportRoutes(queue: ExportQueue): Router {
  const router = Router();

  router.post("/exports", requireUser, async (request, response) => {
    const id = await queue.add(request.userId);
    response.status(202).json({ id });
  });

  router.get("/exports/download", requireUser, async (request, response) => {
    const name = String(request.query["name"]);
    const content = await readFile(join(EXPORT_FOLDER, name));
    response.attachment("export.csv").send(content);
  });

  return router;
}
