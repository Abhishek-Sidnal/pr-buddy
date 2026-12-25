import { loadInvoices } from "../invoices/load-invoices.js";

/** The invoices that should have been paid before `now`, oldest first. */
export function overdue(invoices, now) {
  return invoices
    .filter((invoice) => invoice.paidAt === null && invoice.dueAt < now)
    .sort((a, b) => a.dueAt - b.dueAt);
}

export async function main() {
  const invoices = overdue(await loadInvoices(), new Date());
  for (const invoice of invoices) {
    console.log(`${invoice.number}\t${invoice.dueAt.toISOString().slice(0, 10)}`);
  }
}
