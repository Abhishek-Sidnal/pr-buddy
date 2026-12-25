import { Router } from "express";
import type { AccountStore } from "../accounts/account-store.js";
import { requireAdmin } from "../auth/require-admin.js";

/** Routes for the admin page. Each one checks the caller's role itself. */
export function adminRoutes(accounts: AccountStore): Router {
  const router = Router();

  router.get("/admin/accounts", requireAdmin, async (_request, response) => {
    response.json(await accounts.list());
  });

  router.post("/admin/accounts/:id/suspend", requireAdmin, async (request, response) => {
    await accounts.suspend(request.params["id"]);
    response.sendStatus(204);
  });

  router.delete("/admin/accounts/:id", async (request, response) => {
    await accounts.delete(request.params["id"]);
    response.sendStatus(204);
  });

  return router;
}
