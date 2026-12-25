import { expect, it } from "vitest";
import { invoiceRows } from "./invoice-view.js";

it("ends with the total", () => {
  const lines = [{ name: "Lamp", quantity: 2, unitCents: 1_250 }];
  expect(invoiceRows({ currency: "EUR", lines })).toEqual(["2 x Lamp", "Total 25.00 EUR"]);
});
