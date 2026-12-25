import type { Invoice } from "./invoice.js";

function centsToText(cents: number, currency: string): string {
  const sign = cents < 0 ? "-" : "";
  const absolute = Math.abs(cents);
  const whole = Math.floor(absolute / 100);
  const rest = String(absolute % 100).padStart(2, "0");
  return `${sign}${whole}.${rest} ${currency}`;
}

export function invoiceRows(invoice: Invoice): string[] {
  const total = invoice.lines.reduce((sum, line) => sum + line.quantity * line.unitCents, 0);
  return [
    ...invoice.lines.map((line) => `${line.quantity} x ${line.name}`),
    `Total ${centsToText(total, invoice.currency)}`,
  ];
}
