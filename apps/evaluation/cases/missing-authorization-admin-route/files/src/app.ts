import express from "express";
import { accountStore } from "./accounts/account-store.js";
import { adminRoutes } from "./admin/admin-routes.js";

export const app = express();
app.use(express.json());
app.use(adminRoutes(accountStore));
