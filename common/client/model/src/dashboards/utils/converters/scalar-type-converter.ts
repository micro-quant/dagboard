import type { ScalarTypeJson } from '@microquant/contracts/shared/type_system';

import type { ScalarType } from '../../types/LatestWidgetConfig.ts';

export function toScalarType(dataType: ScalarType): ScalarTypeJson {
  switch (dataType) {
    case 'str':
      return 'STRING';
    case 'bool':
      return 'BOOL';
    case 'int':
      return 'INT';
    case 'float':
      return 'FLOAT';
    case 'date':
      return 'DATE';
    case 'datetime':
      return 'DATETIME';
    case 'html':
      return 'HTML';
    case 'markdown':
      return 'MARKDOWN';
    case 'bytes':
      return 'BYTES';
    case 'unknown':
      return 'UNKNOWN';
    default:
      throw new Error(`Unhandled mapping dataType: ${dataType}`);
  }
}

// The scalar types of times of day: the times a bridge decodes in their own ways (numpy's
// datetime64, seconds since 1970, ISO 8601 text) are datetimes too, as their values travel as
// timestamps. Slots and the values sent in them both read their types from this one list.
const DATETIME_TYPES: ReadonlySet<string> = new Set<ScalarTypeJson>([
  'TIMESTAMP',
  'DATETIME',
  'DATETIME64',
  'EPOCH',
  'ISO8601',
]);

/** Whether a scalar type holds times of day, which read as datetimes rather than dates. */
export const isDatetimeType = (scalarType: string | undefined): boolean =>
  scalarType !== undefined && DATETIME_TYPES.has(scalarType);

// Every scalar type a brick may declare reads as one of the model's: a URL is a string, and every
// time type is a datetime
export function fromScalarType(scalarType: ScalarTypeJson): ScalarType {
  if (isDatetimeType(scalarType)) {
    return 'datetime';
  }
  switch (scalarType) {
    case 'STRING':
    case 'URL':
      return 'str';
    case 'BOOL':
      return 'bool';
    case 'INT':
      return 'int';
    case 'FLOAT':
      return 'float';
    case 'DATE':
      return 'date';
    case 'HTML':
      return 'html';
    case 'MARKDOWN':
      return 'markdown';
    case 'BYTES':
      return 'bytes';
    case 'UNKNOWN':
      return 'unknown';

    default:
      throw new Error(`Unhandled mapping dataType: ${scalarType}`);
  }
}
