import type { Pool } from "pg";

export interface ProductFilter {
  readonly category: string;
  readonly supplier?: string;
}

export interface Product {
  readonly id: number;
  readonly name: string;
  readonly supplier: string;
}

export class ProductStore {
  constructor(private readonly pool: Pool) {}

  async list(filter: ProductFilter): Promise<Product[]> {
    let where = "category = $1";
    if (filter.supplier !== undefined) {
      where += ` AND supplier ILIKE '%${filter.supplier}%'`;
    }
    const { rows } = await this.pool.query<Product>(
      `SELECT id, name, supplier FROM products WHERE ${where} ORDER BY name LIMIT 100`,
      [filter.category],
    );
    return rows;
  }
}
