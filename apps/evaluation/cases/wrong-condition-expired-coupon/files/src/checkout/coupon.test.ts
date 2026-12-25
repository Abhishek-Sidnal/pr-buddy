import { expect, it } from "vitest";
import { discountCents } from "./coupon.js";

const now = new Date("2030-01-01T00:00:00Z");

it("gives nothing without a coupon", () => {
  expect(discountCents(1_000, undefined, now)).toBe(0);
});
