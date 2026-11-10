import type { DataTypeJson } from '@microquant/contracts/shared/type_system';
import type {
  ArrayJson,
  ValueJson,
} from '@microquant/contracts/shared/wire_types';

import type { ScalarType } from '../../../../dashboards/types/LatestWidgetConfig.ts';
import { isDatetimeType } from '../../../../dashboards/utils/converters/scalar-type-converter.ts';
import { floatItems, floatsOf, unmask } from '../dimensions-converter.ts';
import {
  timestampDates,
  timestampsType,
  toWireArrayJson,
  type TypedValues,
} from './columns.ts';
import type { SetVariable, VariableValue } from './variables.ts';

// The types a list sends: those of a column, but files
const LIST_TYPES: ReadonlySet<ScalarType> = new Set<ScalarType>([
  'str',
  'bool',
  'int',
  'float',
  'datetime',
  'date',
]);

/**
 * A list as the wire's series with no index. A computed list can hold null, though its type
 * doesn't say so, which the null mask carries.
 */
export function toWireArray(value: SetVariable<'array'>): ValueJson {
  if (!LIST_TYPES.has(value.type)) {
    throw new Error(`Not implemented yet: ${value.type} case`);
  }
  // A list's values are of its type, as a column's are
  const values = toWireArrayJson({
    type: value.type,
    values: value.value,
  } as TypedValues);
  return {
    series: {
      values: { masked: {}, ...values },
      sparse: [],
      index: { dimensions: [] },
    },
  };
}

// The type of an empty list's values: the scalar type its output declares, or float
const emptyArrayType = (dataType: DataTypeJson | undefined): ScalarType => {
  switch (dataType?.series?.values) {
    case 'INT':
      return 'int';
    case 'STRING':
    case 'URL':
    case 'MARKDOWN':
    case 'HTML':
      return 'str';
    case 'BOOL':
      return 'bool';
    case 'DATE':
      return 'date';
    default:
      return isDatetimeType(dataType?.series?.values) ? 'datetime' : 'float';
  }
};

/**
 * A wire series with no index, as a list. Its masked elements are null, which the array
 * container's type doesn't declare: it also types widget settings, which have none. A list of
 * files has no list type, so it gives undefined.
 */
export function fromWireArray(
  values: ArrayJson | undefined,
  dataType: DataTypeJson
): VariableValue | undefined {
  if (values?.strings != undefined) {
    return {
      container: 'array',
      type: 'str',
      value: unmask(values, values.strings.items!) as string[],
    };
  } else if (values?.ints != undefined) {
    return {
      container: 'array',
      type: 'int',
      value: unmask(
        values,
        values.ints.items!.map((i) => parseInt(i))
      ) as number[],
    };
  } else if (floatsOf(values) != undefined) {
    return {
      container: 'array',
      type: 'float',
      value: unmask(values!, floatItems(floatsOf(values)!)!) as number[],
    };
  } else if (values?.bools != undefined) {
    return {
      container: 'array',
      type: 'bool',
      value: unmask(values, values.bools.items ?? []) as boolean[],
    };
  } else if (values?.timestamps != undefined) {
    return {
      container: 'array',
      type: timestampsType(dataType),
      value: unmask(values, timestampDates(values.timestamps.items)) as Date[],
    };
  } else if (values?.bytes == undefined) {
    // An empty list, which carries no values to give it a type: of the type the output
    // declares, or of floats, as an empty series is
    return { container: 'array', type: emptyArrayType(dataType), value: [] };
  }
  return undefined;
}
