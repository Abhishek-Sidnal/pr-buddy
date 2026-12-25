import { Router } from "express";
import { requireUser } from "../auth/require-user.js";
import type { AccountStore } from "./account-store.js";
import { deleteAccount } from "./delete-account.js";

const AVATAR_FOLDER = "/srv/avatars";

export function accountRoutes(accounts: AccountStore): Router {
  const router = Router();
  router.delete("/account", requireUser, async (request, response) => {
    await deleteAccount(request.userId, accounts, AVATAR_FOLDER);
    response.sendStatus(204);
  });
  return router;
}
