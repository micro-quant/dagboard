// A record's fields and its table's columns: the type of the column that holds each field's type,
// the field type of a column's values, and a record's fields from a Fields setting and a table.
import type {
  AnyColumnType,
  ScalarType,
  TableType,
} from '@microquant/model/dashboards/types/LatestWidgetConfig';

import type { Field, FieldType, RecordField } from './field.ts';

/** The types of a table's columns, by the type of the field they hold. */
export const COLUMN_TYPES: Record<FieldType, ScalarType> = {
  string: 'str',
  textarea: 'str',
  select: 'str',
  // the choices as a JSON list, such as ["a", "b"], which json.loads reads
  multiselect: 'str',
  number: 'float',
  int: 'int',
  boolean: 'bool',
  date: 'date',
  datetime: 'datetime',
  file: 'bytes',
};

/** Whether every date in a column is a whole day in UTC, so that it holds dates rather than times. */
function wholeDays(values: readonly unknown[]): boolean {
  return values.every(
    (value) =>
      !(value instanceof Date) ||
      (value.getUTCHours() === 0 &&
        value.getUTCMinutes() === 0 &&
        value.getUTCSeconds() === 0 &&
        value.getUTCMilliseconds() === 0)
  );
}

/** The field type of a column's values. A timestamp column holds dates when each is a whole day. */
export function columnFieldType(column: AnyColumnType): FieldType {
  switch (column.type) {
    case 'int':
      return 'int';
    case 'float':
      return 'number';
    case 'bool':
      return 'boolean';
    case 'date':
    case 'datetime':
      return wholeDays(column.values) ? 'date' : 'datetime';
    case 'bytes':
      return 'file';
    // A string column, and any other type, gives text
    default:
      return 'string';
  }
}

/**
 * A record's fields: those a Fields setting lists, in its order, each with its type from the
 * table's column of its name when it names none, then the table's other columns, its index first.
 */
export function recordFields(
  listed: readonly RecordField[],
  table: TableType | null | undefined
): Field[] {
  const columns = [...(table ?? [])].sort(
    (a, b) => Number(!!b.isIndex) - Number(!!a.isIndex)
  );
  const fields: Field[] = listed.map((field) => {
    const column = columns.find(({ name }) => name === field.name);
    return {
      ...field,
      type: field.type ?? (column ? columnFieldType(column) : 'string'),
      ...(column?.isIndex ? { index: true } : {}),
    };
  });
  for (const column of columns) {
    if (!fields.some(({ name }) => name === column.name)) {
      fields.push({
        name: column.name,
        type: columnFieldType(column),
        ...(column.isIndex ? { index: true } : {}),
      });
    }
  }
  return fields;
}
