import type { Pool } from "pg";

export type TransferResult = "moved" | "not-enough-stock";

export async function transferStock(
  pool: Pool,
  sku: string,
  from: string,
  to: string,
  quantity: number,
): Promise<TransferResult> {
  const client = await pool.connect();
  await client.query("BEGIN");
  try {
    const taken = await client.query(
      "UPDATE stock SET quantity = quantity - $1 WHERE sku = $2 AND warehouse = $3 AND quantity >= $1",
      [quantity, sku, from],
    );
    if (taken.rowCount === 0) {
      return "not-enough-stock";
    }
    await client.query(
      "UPDATE stock SET quantity = quantity + $1 WHERE sku = $2 AND warehouse = $3",
      [quantity, sku, to],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    client.release();
    throw error;
  }
  client.release();
  return "moved";
}
