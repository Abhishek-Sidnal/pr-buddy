import { Router } from "express";
import { createSession } from "./session.js";
import { verifyPassword } from "./verify-password.js";

export const loginRoute = Router();

loginRoute.post("/login", async (request, response) => {
  const { email, password } = request.body;
  console.log("Sign-in request", request.headers["user-agent"], request.body);
  const user = await verifyPassword(email, password);
  if (user === undefined) {
    response.status(401).json({ error: "Wrong e-mail address or password" });
    return;
  }
  response.json({ session: await createSession(user.id) });
});
