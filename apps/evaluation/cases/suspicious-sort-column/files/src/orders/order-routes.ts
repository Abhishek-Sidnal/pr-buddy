import { Router } from "express";
import type { Pool } from "pg";
import { requireUser } from "../auth/require-user.js";
import { isSortKey, listOrders } from "./order-list.js";

export function orderRoutes(pool: Pool): Router {
  const router = Router();
  router.get("/orders", requireUser, async (request, response) => {
    const { sort = "number", direction } = request.query;
    if (!isSortKey(sort)) {
      response.status(400).json({ error: "Unknown column" });
      return;
    }
    response.json(await listOrders(pool, request.userId, sort, direction === "desc"));
  });
  return router;
}
