import type {
  ScalarJson,
  ValueJson,
} from '@microquant/contracts/shared/wire_types';

import type { Any } from '../../../../dashboards/types/LatestWidgetConfig.ts';
import { numberToTimestamp, timestampToNumber } from '../../date-utils.ts';
import { toWireFloat } from '../dimensions-converter.ts';
import type { SetVariable, VariableValue } from './variables.ts';

/** A scalar as the wire's value, in the field of its type. A scalar of unknown type is none. */
export function toWireScalar(value: SetVariable<'scalar'>): ValueJson {
  switch (value.type) {
    case 'str':
    case 'color':
    case 'css':
    case 'json':
    case 'select':
    case 'markdown':
    case 'html':
      return { scalar: { string: value.value } };
    case 'bool':
      return { scalar: { bool: value.value } };
    case 'int':
      // A cleared number field gives '', which is no int: it is sent as no value, which protobuf
      // JSON can read, as it can't an int of ''
      return (value.value as unknown) === ''
        ? { none: {} }
        : { scalar: { int: `${value.value}` } };
    case 'float':
      return { scalar: { float: toWireFloat(value.value) } };
    case 'date':
    case 'datetime':
      return {
        scalar: {
          timestamp: numberToTimestamp(value.value.getTime()),
        },
      };
    case 'bytes':
      return { scalar: { bytes: value.value } };
    case 'unknown':
      return { none: {} };
    default:
      throw new Error(`Unsupported value type: ${value.container} ${value.type}`);
  }
}

/** A wire scalar by the field that holds it, or undefined when no field does. */
export function fromWireScalar(scalar: ScalarJson): VariableValue | undefined {
  if (scalar.string != undefined) {
    return { container: 'scalar', type: 'str', value: scalar.string };
  } else if (scalar.bool != undefined) {
    return { container: 'scalar', type: 'bool', value: scalar.bool };
  } else if (scalar.int != undefined) {
    return { container: 'scalar', type: 'int', value: parseInt(scalar.int) };
  } else if (scalar.float != undefined) {
    // protobuf JSON holds NaN and the infinities as text, which parseFloat reads
    return { container: 'scalar', type: 'float', value: parseFloat(String(scalar.float)) };
  } else if (scalar.timestamp != undefined) {
    return {
      container: 'scalar',
      type: 'date',
      value: new Date(timestampToNumber(scalar.timestamp)),
    };
  } else if (scalar.bytes != undefined) {
    return { container: 'scalar', type: 'bytes', value: scalar.bytes as Any };
  }
  return undefined;
}
