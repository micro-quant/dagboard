import { describe, expect, it } from 'vitest';
import { loadersOf, tablesOf, type AnalysedTable } from '../../src/code-import/loaders.ts';

const ORDERS: AnalysedTable = {
  id: 'Orders!A1:F21', name: null, sheet: 'Orders', dataFile: 'sales/Orders.csv',
  columns: [{ name: 'Date', type: 'date' }, { name: 'Region', type: 'text' }, { name: 'Units', type: 'integer' }, { name: 'Shipped', type: 'datetime' }],
};

describe('a workbook table loader', () => {
  it("reads the table's data file, with its date and datetime columns parsed, as the Bricks instructions lay a brick out", () => {
    const [loader] = loadersOf([ORDERS]);
    expect(loader).toEqual({ table: 'Orders!A1:F21', name: 'load_orders', code: expect.any(String) });
    expect(loader!.code).toBe([
      'import pandas as pd',
      '',
      '',
      'def handle() -> pd.DataFrame:',
      `    """Loads the workbook's table Orders!A1:F21: one row per row of the table, one column per constant column.`,
      '',
      '    Returns:',
      `        The table's rows, read from its data file sales/Orders.csv, with its date columns as dates.`,
      '    """',
      '    return pd.read_csv("data/sales/Orders.csv", parse_dates=["Date", "Shipped"])',
      '',
      '',
      '# Example Fixtures',
      'input_fixtures = {}',
      '',
      'if __name__ == "__main__":',
      '    results = handle(**input_fixtures)',
      '    print(results)',
      '',
    ].join('\n'));
  });

  it('parses no dates for a table with none', () => {
    const [loader] = loadersOf([{ ...ORDERS, columns: [{ name: 'Units', type: 'integer' }] }]);
    expect(loader!.code).toContain('    return pd.read_csv("data/sales/Orders.csv")\n');
  });

  it("is named after the table's own name, or its sheet's, numbered where the name is taken", () => {
    const tables = [
      { ...ORDERS, name: 'SalesByRegion' }, { ...ORDERS, id: 'Orders!H1:J9' }, { ...ORDERS, id: 'Orders!L1:M9' },
      { ...ORDERS, id: 'Q4 2025!A1:B2', sheet: 'Q4 2025' }, { ...ORDERS, id: '€!A1:B2', sheet: '€' },
    ];
    expect(loadersOf(tables, (name) => name === 'load_orders').map(({ name }) => name)).toEqual([
      'load_sales_by_region', 'load_orders_2', 'load_orders_3', 'load_q4_2025', 'load_table',
    ]);
  });

  it("keeps the workbook's text as string literals and plain docstring text, so none of it runs as code", () => {
    const sly = {
      ...ORDERS, name: 'x"""\nimport os', dataFile: 'sales/a"b\\c.csv',
      columns: [{ name: 'D"], os.system("rm")#', type: 'date' }],
    };
    const { code } = loadersOf([sly])[0]!;
    expect(code).toContain(`    """Loads the workbook's table x''' import os: one row per row of the table, one column per constant column.\n`);
    expect(code).toContain(`        The table's rows, read from its data file sales/a'b'c.csv, with its date columns as dates.\n`);
    expect(code).toContain('    return pd.read_csv("data/sales/a\\"b\\\\c.csv", parse_dates=["D\\"], os.system(\\"rm\\")#"])\n');
    expect(code.split('"""')).toHaveLength(3);
  });

  it("reads the tables from an analysis, and none from one it can't read", () => {
    const { name, sheet, dataFile, columns, id } = ORDERS;
    expect(tablesOf(JSON.stringify({ tables: [{ id, name, sheet, dataFile, columns, rows: 20 }, { id: 'broken' }] }))).toEqual([
      { id, name, sheet, dataFile, columns, rows: 20 },
    ]);
    expect(tablesOf('not JSON')).toEqual([]);
    expect(tablesOf(JSON.stringify({ sheets: [] }))).toEqual([]);
  });
});
