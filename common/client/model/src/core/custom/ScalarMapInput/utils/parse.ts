import { t } from '../../../i18n/locale.ts';
import { generateDefault } from '../../../utils/default-data-util.ts';
import type {
  Any,
  ScalarMap,
  ScalarMapValueType,
  ScalarMapValueTypes,
} from '../../../../dashboards/types/LatestWidgetConfig.ts';
import type {
  ParsedScalarMap,
  ParsedScalarMapEntry,
} from '../ScalarMapInput.types.ts';

/** A bytes value as an Any: itself, or base64 text as one with no type, or undefined for neither. */
function toAny(value: unknown): Any | undefined {
  if (typeof value === 'string') return { typeRef: '', value };
  if (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Any).value === 'string'
  ) {
    return { typeRef: (value as Any).typeRef ?? '', value: (value as Any).value };
  }
  return undefined;
}

/** A value as its entry's error quotes it: text as it is, anything else as JSON. */
function quoted(value: unknown): string {
  return typeof value === 'string' ? value : (JSON.stringify(value) ?? String(value));
}

export function cleanScalarMap(raw: ParsedScalarMap): ScalarMap {
  return raw.map(({ key, value }) => [key, value]);
}

export function parseAndValidateScalarMap(
  raw: ScalarMap,
  valueType: ScalarMapValueTypes = 'str'
): ParsedScalarMap {
  return raw.map((tuple) => {
    const out: ParsedScalarMapEntry = {
      key: '',
      value: generateDefault(valueType, 'scalar') as ScalarMapValueType,
    };

    // tuple should be [string, ScalarMapValueType]
    if (
      !Array.isArray(tuple) ||
      typeof tuple[0] !== 'string' ||
      tuple.length !== 2
    ) {
      const error = t(
        'This entry isn’t a key with a value: give it a key and a value, or remove it.'
      );
      out.keyError = error;
      out.valueError = error;
      return out;
    }

    const [key, value] = tuple;

    // 2) assign key
    out.key = key;

    // 3) convert + validate value
    const rawVal = value;
    switch (valueType) {
      case 'int': {
        const rawNumber =
          typeof rawVal === 'number' ? rawVal : parseFloat(String(rawVal));

        // 2) invalid number?
        if (Number.isNaN(rawNumber)) {
          out.valueError = t('“{value}” isn’t a whole number: enter one in its place.', {
            value: quoted(rawVal),
          });
        } else {
          // 3) parse to int
          const intVal = parseInt(String(rawNumber), 10);

          // 4) if value is a float warn that it was rounded
          if (!Number.isInteger(rawNumber)) {
            console.warn(
              `Expected int, received float (${rawNumber}); rounding to ${intVal}.`
            );
          }

          out.value = intVal;
        }
        break;
      }
      case 'float': {
        if (rawVal === null || rawVal === '') {
          out.value = NaN;
        } else {
          // try to coerce into a number
          const f =
            typeof rawVal === 'number' ? rawVal : parseFloat(String(rawVal));

          // text that isn't a number, but for NaN itself, which a float may be
          if (
            typeof rawVal !== 'number' &&
            Number.isNaN(f) &&
            String(rawVal).trim() !== 'NaN'
          ) {
            out.valueError = t('“{value}” isn’t a number: enter one in its place.', {
              value: quoted(rawVal),
            });
          }
          out.value = f;
        }
        break;
      }
      case 'bool': {
        if (rawVal === true || rawVal === false) {
          out.value = rawVal;
        } else {
          out.valueError = t('“{value}” isn’t yes or no: turn the switch on or off.', {
            value: quoted(rawVal),
          });
        }
        break;
      }
      case 'datetime': {
        if (rawVal === null) {
          out.value = null;
          break;
        }

        if (!(rawVal instanceof Date)) {
          out.valueError = t('“{value}” isn’t a date and time: pick one in its place.', {
            value: quoted(rawVal),
          });
          break;
        }

        if (isNaN(rawVal.getTime())) {
          out.valueError = t('This value isn’t a date and time: pick one in its place.');
        } else {
          out.value = rawVal;
        }
        break;
      }
      case 'bytes': {
        // A bytes value is an Any, with its bytes in base64, as the wire and a new entry have it;
        // base64 text becomes one
        const any = toAny(rawVal);
        if (any === undefined) {
          out.valueError = t('“{value}” isn’t base64 text: enter base64 in its place.', {
            value: quoted(rawVal),
          });
        } else {
          // RFC‑4648 base64 regex (allows optional padding)
          const b64Regex =
            /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

          if (!b64Regex.test(any.value)) {
            out.valueError = t(
              '“{value}” isn’t valid base64: use only letters, digits, + and /, with = at the end to make a multiple of 4 characters.',
              { value: any.value }
            );
          }

          out.value = any;
        }
        break;
      }
      default: // 'str'
        out.value = String(rawVal);
    }

    return out;
  });
}
