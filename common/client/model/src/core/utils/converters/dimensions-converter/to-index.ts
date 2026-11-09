import type { DimensionJson } from '@microquant/contracts/shared/wire_types';

import type {
  AnyColumnType,
  ColumnType,
  ScalarType,
  ScalarTypeValues,
  TableType,
} from '../../../../dashboards/types/LatestWidgetConfig.ts';
import { numberToTimestamp } from '../../date-utils.ts';
import { EPOCH, maskNulls, NAN, toWireFloat } from './wire-arrays.ts';

/**
 * A table's index as the wire's dimensions, with the table's rows in the order the dimensions give them
 * (wire_types.proto). One index level is sent with every label, repeats included, as the Python bridge sends it.
 * Several levels are sent as the product of each level's unique values, the first level outermost, so the
 * rows must hold each combination once: they're put in the product's order, and anything else is refused with a
 * message that says why.
 */
export function toIndex(table: TableType): {
  dimensions: DimensionJson[];
  table: TableType;
} {
  const levels = table.filter((col) => col.isIndex);
  if (levels.length <= 1) {
    return {
      dimensions: levels.map((col) =>
        toDimension(col, col.values, col.values.length)
      ),
      table,
    };
  }

  const rows = levels[0]!.values.length;
  if (table.some((col) => col.values.length !== rows)) {
    throw new Error(
      `The table's columns have different lengths: ${table
        .map((col) => `${col.name} has ${col.values.length}`)
        .join(', ')}.`
    );
  }
  // each level's unique values, compared by value so dates match, in the order they first appear
  const uniques = levels.map((col) => {
    const positions = new Map<string, number>();
    const values: (ScalarTypeValues | null)[] = [];
    for (const value of col.values) {
      const key = valueKey(value);
      if (!positions.has(key)) {
        positions.set(key, values.length);
        values.push(value);
      }
    }
    return { positions, values };
  });
  const combinations = uniques.reduce((n, u) => n * u.values.length, 1);
  if (combinations !== rows) {
    throw new Error(
      `The index must hold every combination of its levels' values once: it has ${rows} rows, and its levels' ` +
        `values make ${combinations} combinations (${levels
          .map((col, i) => `${uniques[i]!.values.length} ${col.name}`)
          .join(' × ')}).`
    );
  }
  // order[p] is the row at position p of the product
  const order: number[] = new Array<number>(rows);
  for (let row = 0; row < rows; row++) {
    let position = 0;
    levels.forEach((col, i) => {
      const u = uniques[i]!;
      position =
        position * u.values.length +
        u.positions.get(valueKey(col.values[row]))!;
    });
    if (order[position] !== undefined) {
      throw new Error(
        `The index repeats the row (${levels
          .map((col) => formatValue(col.values[row]))
          .join(', ')}).`
      );
    }
    order[position] = row;
  }

  return {
    dimensions: levels.map((col, i) =>
      toDimension(col, uniques[i]!.values, uniques[i]!.values.length)
    ),
    table: table.map(
      (col) =>
        ({
          ...col,
          values: order.map((row) => col.values[row]),
        }) as AnyColumnType
    ),
  };
}

function valueKey(value: unknown): string {
  if (value === null || value === undefined) {
    return 'null';
  }
  if (value instanceof Date) {
    return `date:${value.getTime()}`;
  }
  return `${typeof value}:${String(value)}`;
}

function formatValue(value: unknown): string {
  if (value instanceof Date) {
    return isNaN(value.getTime()) ? String(value) : value.toISOString();
  }
  return String(value);
}

function toDimension<T extends ScalarType>(
  col: ColumnType<T>,
  items: (ScalarTypeValues | null)[],
  size: number
): DimensionJson {
  switch (col.type) {
    case 'str': {
      const { items: strings, masked } = maskNulls(
        items as string[],
        (it) => it,
        ''
      );
      return {
        name: col.name,
        size,
        values: { strings: { items: strings }, masked },
      };
    }
    case 'int': {
      const { items: ints, masked } = maskNulls(items, (it) => `${it}`, '0');
      return {
        name: col.name,
        size,
        values: { ints: { items: ints }, masked },
      };
    }
    case 'float': {
      const { items: floats, masked } = maskNulls(items, toWireFloat, NAN);
      return {
        name: col.name,
        size,
        values: { floats: { items: floats }, masked },
      };
    }
    case 'bool': {
      const { items: bools, masked } = maskNulls(items, (it) => !!it, false);
      return {
        name: col.name,
        size,
        values: { bools: { items: bools }, masked },
      };
    }
    case 'date':
    case 'datetime': {
      const { items: timestamps, masked } = maskNulls(
        items as Date[],
        (it) => numberToTimestamp(it.getTime()),
        EPOCH
      );
      return {
        name: col.name,
        size,
        values: { timestamps: { items: timestamps }, masked },
      };
    }
    default:
      throw new Error(`Unsupported data type: ${JSON.stringify(col)}`);
  }
}
