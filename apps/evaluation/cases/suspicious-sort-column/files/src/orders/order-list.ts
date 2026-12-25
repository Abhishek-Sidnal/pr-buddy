import type { Pool } from "pg";

const SORT_COLUMNS = { number: "number", placed: "placed_at", total: "total_cents" } as const;
export type SortKey = keyof typeof SORT_COLUMNS;

export function isSortKey(value: unknown): value is SortKey {
  return typeof value === "string" && Object.hasOwn(SORT_COLUMNS, value);
}

export interface OrderRow {
  readonly number: string;
  readonly total_cents: number;
}

export async function listOrders(
  pool: Pool,
  customerId: number,
  sort: SortKey,
  isDescending: boolean,
): Promise<OrderRow[]> {
  // A column name cannot be a parameter. It is taken from the list above, never from the request.
  const order = `${SORT_COLUMNS[sort]} ${isDescending ? "DESC" : "ASC"}`;
  const { rows } = await pool.query<OrderRow>(
    `SELECT number, total_cents FROM orders WHERE customer_id = $1 ORDER BY ${order}`,
    [customerId],
  );
  return rows;
}
