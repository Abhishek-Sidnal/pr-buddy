import { expect, it } from "vitest";
import { SESSION_LIFETIME_SECONDS, sessionExpiry } from "./session-cookie.js";

it("keeps the lifetime at two weeks", () => {
  expect(SESSION_LIFETIME_SECONDS).toBe(1_209_600);
});

it("ends a session after two weeks", () => {
  expect(sessionExpiry(new Date("2030-01-01T00:00:00Z"))).toEqual(
    new Date("2030-01-15T00:00:00Z"),
  );
});
