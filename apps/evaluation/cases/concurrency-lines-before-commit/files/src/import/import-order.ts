import type { Pool } from "pg";

export interface ImportedOrder {
  readonly number: string;
  readonly lines: readonly { readonly sku: string; readonly quantity: number }[];
}

export async function importOrder(pool: Pool, order: ImportedOrder): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("INSERT INTO orders (number) VALUES ($1)", [order.number]);
    order.lines.forEach(async (line) => {
      await client.query(
        "INSERT INTO order_lines (order_number, sku, quantity) VALUES ($1, $2, $3)",
        [order.number, line.sku, line.quantity],
      );
    });
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
