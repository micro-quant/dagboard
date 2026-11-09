import type { DimensionJson } from '@microquant/contracts/shared/wire_types';

import type {
  AnyColumnType,
  TableType,
} from '../../../../dashboards/types/LatestWidgetConfig.ts';
import { timestampToNumber } from '../../date-utils.ts';
import { floatItems, floatsOf, unmask } from './wire-arrays.ts';

export function fromDimensions(
  dimensions: DimensionJson[],
  areIndexes = false,
  start = 0
): TableType {
  if (dimensions.length <= start) {
    return [];
  }
  const table: TableType = [];
  const subTable = fromDimensions(dimensions, areIndexes, start + 1)!; // [{name: HELLO, values: 1,2,3,4,5,6}]
  const dimension = dimensions[start]!;
  let column: AnyColumnType;

  const values = dimension.values;
  if (values == undefined) {
    // A level sent with its size alone, such as a RangeIndex: its labels are 0, 1, …
    column = {
      name: dimension.name ?? '',
      type: 'int',
      values: rangeLabels(dimension.size ?? 0),
      isIndex: areIndexes,
    };
  } else if (values.strings != undefined) {
    column = {
      name: dimension.name!,
      type: 'str',
      values: unmask(values, values.strings.items!),
      isIndex: areIndexes,
    };
  } else if (values?.timestamps != undefined) {
    column = {
      name: dimension.name!,
      type: 'date',
      values: unmask(
        values,
        values.timestamps.items!.map((ts) => new Date(timestampToNumber(ts)))
      ),
      isIndex: areIndexes,
    };
  } else if (values?.ints != undefined) {
    column = {
      name: dimension.name!,
      type: 'int',
      values: unmask(
        values,
        values.ints.items!.map((it) => parseInt(it))
      ),
      isIndex: areIndexes,
    };
  } else if (floatsOf(values) != undefined) {
    column = {
      name: dimension.name!,
      type: 'float',
      values: unmask(values!, floatItems(floatsOf(values)!)!),
      isIndex: areIndexes,
    };
  } else if (values.bools != undefined) {
    column = {
      name: dimension.name!,
      type: 'bool',
      values: unmask(values, values.bools.items ?? []),
      isIndex: areIndexes,
    };
  } else {
    throw new Error(`Unsupported dimension type: ${JSON.stringify(dimension)}`);
  }

  if (subTable.length == 0) {
    return [column];
  } else {
    const values = column.values.flatMap((val) =>
      subTable[0]!.values.map((_) => val)
    );
    table.push({
      name: column.name,
      type: column.type,
      isIndex: column.isIndex,
      values: values,
    } as AnyColumnType);

    subTable.forEach((subCol) => {
      const values = column.values.flatMap(() => subCol.values as unknown);
      table.push({
        name: subCol.name,
        type: subCol.type,
        isIndex: column.isIndex,
        values: values,
      } as AnyColumnType);
    });
  }

  return table;
}

export function rangeLabels(size: number): number[] {
  return Array.from({ length: size }, (_, i) => i);
}
