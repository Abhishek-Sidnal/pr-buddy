export interface Page<T> {
  readonly rows: readonly T[];
  /** The page shown, counted from 1. */
  readonly page: number;
  readonly pageCount: number;
}

/** Returns one page of `rows`. `page` counts from 1. */
export function paginate<T>(rows: readonly T[], page: number, size: number): Page<T> {
  const pageCount = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(Math.max(1, page), pageCount);
  const start = current * size;
  return { rows: rows.slice(start, start + size), page: current, pageCount };
}
