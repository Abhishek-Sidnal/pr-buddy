import { expect, it } from "vitest";
import { overdue } from "./overdue.js";

const day = (number) => new Date(Date.UTC(2030, 0, number));

it("lists unpaid invoices past their date, oldest first", () => {
  const invoices = [
    { number: "A", dueAt: day(5), paidAt: null },
    { number: "B", dueAt: day(2), paidAt: null },
    { number: "C", dueAt: day(1), paidAt: day(1) },
    { number: "D", dueAt: day(20), paidAt: null },
  ];
  expect(overdue(invoices, day(10)).map((invoice) => invoice.number)).toEqual(["B", "A"]);
});
