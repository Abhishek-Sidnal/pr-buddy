import { Router } from "express";
import { requireStaff } from "../auth/require-staff.js";
import type { CustomerStore } from "./customer-store.js";
import type { NoteStore } from "./note-store.js";

export function customerRoutes(customers: CustomerStore, notes: NoteStore): Router {
  const router = Router();
  router.use(requireStaff);

  router.get("/customers/:id", async (request, response) => {
    response.json(await customers.get(Number(request.params["id"])));
  });

  router.get("/customers/:id/notes", async (request, response) => {
    const word = String(request.query["word"] ?? "");
    response.json(await notes.search(Number(request.params["id"]), word));
  });

  return router;
}
