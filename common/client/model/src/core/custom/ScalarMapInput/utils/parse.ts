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

/**
 * A value as its entry's error quotes it: text and numbers as they read, anything else as JSON,
 * which would write NaN and the infinities as null.
 */
function quoted(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  return JSON.stringify(value) ?? String(value);
}

export function cleanScalarMap(raw: ParsedScalarMap): ScalarMap {
  return raw.map(({ key, value }) => [key, value]);
}

/**
 * Each entry of a scalar map with its value read as `valueType`: an entry that isn't a key with a
 * value gets an error on both, and a value its type can't read gets an error saying why.
 */
export function parseAndValidateScalarMap(
  raw: ScalarMap,
  valueType: ScalarMapValueTypes = 'str'
): ParsedScalarMap {
  return raw.map((tuple) => {
    const out: ParsedScalarMapEntry = {
      key: '',
      value: generateDefault(valueType, 'scalar') as ScalarMapValueType,
    };
    if (!isKeyAndValue(tuple)) {
      const error = t(
        'This entry isn’t a key with a value: give it a key and a value, or remove it.'
      );
      return { ...out, keyError: error, valueError: error };
    }
    const [key, value] = tuple;
    return { ...out, key, ...readValue(value, valueType) };
  });
}

// Whether a stored entry is a pair of a text key and a value, as a scalar map's entries are
function isKeyAndValue(entry: unknown): boolean {
  return Array.isArray(entry) && typeof entry[0] === 'string' && entry.length === 2;
}

/**
 * A value as its entry's type reads it, its error, or both, where the entry keeps a value it can't
 * read as it was entered. Where it gives no value, the entry keeps its type's default.
 */
type ValueRead = Partial<Pick<ParsedScalarMapEntry, 'value' | 'valueError'>>;

function readValue(value: ScalarMapValueType, valueType: ScalarMapValueTypes): ValueRead {
  switch (valueType) {
    case 'int':
      return readInt(value);
    case 'float':
      return readFloat(value);
    case 'bool':
      return readBool(value);
    case 'datetime':
      return readDatetime(value);
    case 'bytes':
      return readBytes(value);
    default:
      // 'str', and a type a stored map names that the union doesn't, read as text
      return { value: String(value) };
  }
}

// A whole number, from a number or text that starts with one. One with a fraction loses it,
// rounded towards zero, with a warning. One that isn't finite, NaN or an infinity, is no whole
// number. The fraction goes by Math.trunc and not by reading the number's text back, since a
// number's text is in exponent notation below 1e-6 and from 1e21 up
function readInt(value: ScalarMapValueType): ValueRead {
  const number = typeof value === 'number' ? value : parseFloat(String(value));
  if (!Number.isFinite(number)) {
    return {
      valueError: t('“{value}” isn’t a whole number: enter one in its place.', {
        value: quoted(value),
      }),
    };
  }
  const int = Math.trunc(number);
  if (!Number.isInteger(number)) {
    console.warn(`Expected int, received float (${number}); rounding to ${int}.`);
  }
  return { value: int };
}

// A number, from a number or text that starts with one. No value, null or empty text, is NaN, and
// text that isn't a number is NaN with an error, but for "NaN" itself, which a float may be
function readFloat(value: ScalarMapValueType): ValueRead {
  if (value === null || value === '') {
    return { value: NaN };
  }
  const number = typeof value === 'number' ? value : parseFloat(String(value));
  if (typeof value !== 'number' && Number.isNaN(number) && String(value).trim() !== 'NaN') {
    return {
      valueError: t('“{value}” isn’t a number: enter one in its place.', { value: quoted(value) }),
      value: number,
    };
  }
  return { value: number };
}

// Yes or no: true or false, and nothing else
function readBool(value: ScalarMapValueType): ValueRead {
  if (value === true || value === false) {
    return { value };
  }
  return {
    valueError: t('“{value}” isn’t yes or no: turn the switch on or off.', {
      value: quoted(value),
    }),
  };
}

// A date and time: a valid Date, or null for none
function readDatetime(value: ScalarMapValueType): ValueRead {
  if (value === null) {
    return { value: null };
  }
  if (!(value instanceof Date)) {
    return {
      valueError: t('“{value}” isn’t a date and time: pick one in its place.', {
        value: quoted(value),
      }),
    };
  }
  if (isNaN(value.getTime())) {
    return { valueError: t('This value isn’t a date and time: pick one in its place.') };
  }
  return { value };
}

// RFC 4648's base64: whole groups of four characters, the last of which may end in = or ==
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

// A bytes value, an Any with its bytes in base64, as the wire and a new entry have it, from an Any
// or base64 text. One that isn't base64 is kept, with an error
function readBytes(value: ScalarMapValueType): ValueRead {
  const any = toAny(value);
  if (any === undefined) {
    return {
      valueError: t('“{value}” isn’t base64 text: enter base64 in its place.', {
        value: quoted(value),
      }),
    };
  }
  if (!BASE64.test(any.value)) {
    return {
      valueError: t(
        '“{value}” isn’t valid base64: use only letters, digits, + and /, with = at the end to make a multiple of 4 characters.',
        { value: any.value }
      ),
      value: any,
    };
  }
  return { value: any };
}
