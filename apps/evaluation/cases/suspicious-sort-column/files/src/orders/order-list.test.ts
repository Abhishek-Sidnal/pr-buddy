import { expect, it } from "vitest";
import { isSortKey } from "./order-list.js";

it.each(["number", "placed", "total"])("accepts %s", (value) => {
  expect(isSortKey(value)).toBe(true);
});

it.each(["", "placed_at", "constructor", "number; DROP TABLE orders", undefined])(
  "refuses %s",
  (value) => {
    expect(isSortKey(value)).toBe(false);
  },
);
