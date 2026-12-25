import { Router } from "express";
import { z } from "zod";
import type { ProductStore } from "./product-store.js";

const querySchema = z.object({
  category: z.string().max(50),
  supplier: z.string().max(100).optional(),
});

export function productRoutes(store: ProductStore): Router {
  const router = Router();
  router.get("/products", async (request, response) => {
    const query = querySchema.safeParse(request.query);
    if (!query.success) {
      response.status(400).json({ error: "Invalid filter" });
      return;
    }
    response.json(await store.list(query.data));
  });
  return router;
}
