import type { DataTypeJson } from '@microquant/contracts/shared/type_system';
import type { ArrayJson } from '@microquant/contracts/shared/wire_types';

import type {
  Any,
  ScalarType,
  ScalarTypeMap,
} from '../../../../dashboards/types/LatestWidgetConfig.ts';
import { isDatetimeType } from '../../../../dashboards/utils/converters/scalar-type-converter.ts';
import { numberToTimestamp, timestampToNumber } from '../../date-utils.ts';
import { EPOCH, maskNulls, NAN, toWireFloat } from '../dimensions-converter.ts';

// A file of a bytes column, its media type and its data in base64, as the wire and a table hold
// it; a masked slot holds an empty one
const NO_FILE: Any = { typeRef: '', value: '' };
const toWireFile = ({ typeRef, value }: Any): Any => ({ typeRef, value });
export const fromWireFile = ({
  typeRef = '',
  value = '',
}: {
  typeRef?: string;
  value?: string;
}): Any => ({ typeRef, value });

/** Values of one type, any of which may be null, as a table's column or a list holds them. */
export type TypedValues = {
  [T in ScalarType]: { type: T; values: readonly (ScalarTypeMap[T] | null)[] };
}[ScalarType];

/**
 * Values of one type as the wire's Array, which series, dataframes and lists send their values
 * in: each value in its type's field, and each null in the null mask, with a placeholder in its
 * slot.
 */
export function toWireArrayJson(column: TypedValues): ArrayJson {
  switch (column.type) {
    case 'str': {
      const { items, masked } = maskNulls(column.values, (s) => s, '');
      return { strings: { items }, masked };
    }
    case 'datetime':
    case 'date': {
      const { items, masked } = maskNulls(
        column.values,
        (d) => numberToTimestamp(d.getTime()),
        EPOCH
      );
      return { timestamps: { items }, masked };
    }
    case 'float': {
      const { items, masked } = maskNulls(column.values, toWireFloat, NAN);
      return { floats: { items }, masked };
    }
    case 'int': {
      const { items, masked } = maskNulls(column.values, (v) => `${v}`, '0');
      return { ints: { items }, masked };
    }
    case 'bool': {
      const { items, masked } = maskNulls(column.values, (b) => b, false);
      return { bools: { items }, masked };
    }
    case 'bytes': {
      const { items, masked } = maskNulls(column.values, toWireFile, NO_FILE);
      return { bytes: { items }, masked };
    }
    default:
      throw new Error(`Not implemented yet: ${column.type} case`);
  }
}

// A wire timestamp array's items as dates
export const timestampDates = (items: string[] | null | undefined): Date[] =>
  (items ?? []).map((ts) => new Date(timestampToNumber(ts)));

// The type of a series' timestamps: datetime where the series is declared to hold times, of any of
// the time types its slot reads as datetimes, else date
export const timestampsType = (dataType: DataTypeJson | undefined): 'date' | 'datetime' =>
  isDatetimeType(dataType?.series?.values) ? 'datetime' : 'date';
