import type { ReactNode } from "react";

export interface Column<Row> {
  readonly header: string;
  readonly cell: (row: Row) => ReactNode;
  /** Counts line up at their end, so that they can be compared down the column. */
  readonly isNumber?: boolean;
  /** The cell that names its row. */
  readonly isRowHeader?: boolean;
  /**
   * Where the cell goes when a row is a block: `lead` opens it, `aside` ends its first line.
   * Every other cell follows below, beside the name of its column.
   */
  readonly stacked?: "lead" | "aside";
}

function cellClass<Row>(column: Column<Row>): string | undefined {
  const names = [
    column.isNumber === true ? "number" : undefined,
    column.stacked === undefined ? undefined : `cell-${column.stacked}`,
  ].filter((name) => name !== undefined);
  return names.length === 0 ? undefined : names.join(" ");
}

/**
 * Every table in the dashboard. Where there is no room for columns each row becomes a block:
 * what names the row and how it ended on the first line, then every other value beside the name
 * of its column. The roles are written out because a browser may drop them when a table is no
 * longer laid out as one.
 */
export function DataTable<Row>(props: {
  readonly caption: string;
  readonly columns: readonly Column<Row>[];
  readonly rows: readonly Row[];
  readonly rowKey: (row: Row) => string | number;
}): ReactNode {
  const { columns } = props;
  return (
    <div className="table-wrap">
      <table role="table">
        <caption className="visually-hidden">{props.caption}</caption>
        <thead role="rowgroup">
          <tr role="row">
            {columns.map((column) => (
              <th
                key={column.header}
                scope="col"
                role="columnheader"
                className={column.isNumber === true ? "number" : undefined}
              >
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {props.rows.map((row) => (
            <tr key={props.rowKey(row)} role="row">
              {columns.map((column) => {
                const attributes = {
                  "data-label": column.header,
                  className: cellClass(column),
                };
                const value = <div className="cell-value">{column.cell(row)}</div>;
                return column.isRowHeader === true ? (
                  <th key={column.header} scope="row" role="rowheader" {...attributes}>
                    {value}
                  </th>
                ) : (
                  <td key={column.header} role="cell" {...attributes}>
                    {value}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
