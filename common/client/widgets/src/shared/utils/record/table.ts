// A record as it travels, a one-row table: a table's row read as a record, and a record written as
// the one-row table that a dataframe slot carries, with a column of each field's type.
import type {
  AnyColumnType,
  TableType,
} from '@microquant/model/dashboards/types/LatestWidgetConfig';

import { COLUMN_TYPES } from './columns.ts';
import type { Field, FormRecord } from './field.ts';
import { fieldValue } from './value.ts';

/** How many rows a table has: its longest column's. */
export function rowCount(table: TableType | null | undefined): number {
  return (table ?? []).reduce(
    (count, { values }) => Math.max(count, values.length),
    0
  );
}

/** A table's row as a one-row table, with its columns' types and index. */
export function tableRow(table: TableType, row: number): TableType {
  return table.map(
    (column) =>
      ({ ...column, values: [column.values[row] ?? null] }) as AnyColumnType
  );
}

/** A table's row as a record of its fields. A field the table has no column for is empty. */
export function rowRecord(
  fields: readonly Field[],
  table: TableType | null | undefined,
  row = 0
): FormRecord {
  return Object.fromEntries(
    fields.map((field) => [
      field.name,
      fieldValue(
        field,
        table?.find(({ name }) => name === field.name)?.values[row]
      ),
    ])
  );
}

/** A record as the one-row table that a dataframe slot carries, with a column of each field's type. */
export function recordTable(
  fields: readonly Field[],
  record: FormRecord
): TableType {
  return fields.map((field) => {
    const value = fieldValue(field, record[field.name]);
    const cell =
      field.type === 'multiselect'
        ? JSON.stringify(value ?? [])
        : value === '' || (typeof value === 'number' && !Number.isFinite(value))
          ? null
          : value;
    return {
      name: field.name,
      type: COLUMN_TYPES[field.type],
      ...(field.index ? { isIndex: true } : {}),
      values: [cell],
    } as AnyColumnType;
  });
}
