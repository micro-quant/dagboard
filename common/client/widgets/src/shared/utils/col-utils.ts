import { numberSeparators } from '@microquant/model/core/i18n/locale';
import { cellTimeText } from '@microquant/model/core/utils/date-utils';
import type {
  Any,
  AnyColumnType,
  TableType,
} from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { getHumanReadableMimeType } from '@microquant/ui-kit/core/custom/CustomFileInput.tsx';
import {
  fileMimeType,
  fileSize,
} from '@microquant/ui-kit/core/utils/file-input-utils.ts';
import { formatBytes } from '@microquant/ui-kit/core/utils/format-bytes.ts';
import { numberText } from '@microquant/ui-kit/core/utils/typed-number.ts';
import numeral from 'numeral';

// numeral prints NaN for a number under 1e-6 in size, which JavaScript writes with an exponent, such
// as a p-value of 4e-109, unless the format has one too; at a format's decimals, it's 0
const notTiny = (value: unknown, format: string) =>
  typeof value == 'number' &&
  value != 0 &&
  Math.abs(value) < 1e-6 &&
  !/e/i.test(format)
    ? 0
    : value;

// numeral prints NaN, without a digit, for a number of 1e21 and more in size too, such as an
// amount in wei, as JavaScript writes it with an exponent. Its text is then the format's for 1
// (0.01 for a percent), with JavaScript's shortest digits in place of the 1; a format that
// abbreviates, or prints bytes, an ordinal or a time, gets JavaScript's own text, with its exponent
const notHuge = (text: string, value: unknown, format: string) => {
  if (typeof value != 'number' || !Number.isFinite(value) || /\d/.test(text)) {
    return text;
  }
  if (/[abo:]/i.test(format)) {
    return `${value}`;
  }
  const percent = format.includes('%');
  const digits = Math.abs(percent ? value * 100 : value).toLocaleString('en-US', {
    useGrouping: format.split('.')[0]!.includes(','),
    maximumFractionDigits: 0,
  });
  return numeral(Math.sign(value) * (percent ? 0.01 : 1))
    .format(format)
    .replace('1', digits);
};

// numeral prints NaN and the infinities as 0 in the format, as if they were zero. They're NaN,
// Infinity and -Infinity, as a cell without a format shows them, whether a number or the text a
// float column holds them as, as protobuf JSON writes them
const nonFinite = (value: unknown): string | undefined => {
  const number =
    typeof value == 'number'
      ? value
      : value === 'NaN' || value === 'Infinity' || value === '-Infinity'
        ? Number(value)
        : undefined;
  return number !== undefined && !Number.isFinite(number) ? `${number}` : undefined;
};

// Text in a format that isn't numeral's: a run of letters or symbols, with a `$` beside it, and a
// point that ends it, as in `€`, `USD`, `R$` or `Fr.`
const LITERAL = /\$?([^\d#.,[\]()+\-%$:\s]+(?:\.(?=\s|$))?)\$?/g;
// numeral's own letters: an abbreviation, bytes, an ordinal, an exponent and basis points
const NUMERAL_LETTERS = /^(?:a[kmbt]?|i?b|o|e|BPS)$/;

/**
 * A format's currency, or other text such as a unit, which numeral would drop, as it knows only
 * `$`, and count as decimals after the number: the format with `$` in its place, so that numeral
 * puts a sign, parentheses and spaces around it as around `$`, and the text. Only a format with
 * one such text has it.
 */
function literalOf(format: string): { format: string; text: string } | undefined {
  const texts = [...format.matchAll(LITERAL)].filter(([, text]) => !NUMERAL_LETTERS.test(text!));
  if (texts.length != 1) return undefined;
  const [{ 0: text, index }] = texts as [RegExpExecArray];
  return { format: `${format.slice(0, index)}$${format.slice(index + text.length)}`, text };
}

/**
 * A number in a numeral format, such as a table's column's, with one under 1e-6 in size as 0, and
 * one of 1e21 and more in full. The format is written with English's separators, and the text has
 * the chosen formats'. NaN and the infinities are NaN, Infinity and -Infinity, whatever the format.
 * A currency other than `$`, such as `€0,0.00`, `0,0.00 €` or `USD 0,0`, is kept where it's
 * written, and a negative number that the format rounds to zero is zero, without a sign.
 */
export function formatNumber(value: unknown, format: string): string {
  const special = nonFinite(value);
  if (special !== undefined) return special;
  const literal = literalOf(format);
  const numeralFormat = literal?.format ?? format;
  const shown = (number: unknown) =>
    notHuge(numeral(notTiny(number, numeralFormat)).format(numeralFormat), number, numeralFormat);
  let text = shown(value);
  // numeral writes a negative that rounds to zero as `-0.00`, or with a `$`, `0$.00`
  if (typeof value == 'number' && value < 0 && !/[1-9]/.test(text)) text = shown(0);
  const separators = numberSeparators();
  if (separators !== undefined) {
    text = text.replace(/[,.]/g, (it) => (it == ',' ? separators.group : separators.decimal));
  }
  return literal === undefined ? text : text.replace('$', () => literal.text);
}

/**
 * A bytes column's cell, a file with its media type: what the file is and its size, as the file
 * input shows it, such as "PNG Image, 4 bytes"
 */
export function fileText(value: unknown): string {
  if (typeof value !== 'object' || value === null) return '';
  const file = value as Partial<Any>;
  if (typeof file.value !== 'string' || file.value === '') return '';
  const any = { typeRef: file.typeRef ?? '', value: file.value };
  return `${getHumanReadableMimeType(fileMimeType(any))}, ${formatBytes(fileSize(any))}`;
}

/**
 * A cell as a column shows it: a missing one blank, a file as its type and size, a date or a time
 * as the table shows them, and a number in the column's format. Without a format, any other value
 * is its text; a format applies only to numbers, so with one, a value of another type is returned
 * as it is.
 */
export function formatColumnValue(
  col: AnyColumnType,
  value: unknown,
  format: string | undefined
) {
  // A missing element is a blank cell, which numeral would print as 0
  if (value === null || value === undefined) {
    return '';
  }
  if (col.type === 'bytes') {
    return fileText(value);
  }
  // A date shows its day and a datetime the chosen time zone, as the Table shows them, with or
  // without a format, rather than as the browser's local time
  if (col.type === 'date' || col.type === 'datetime') {
    return cellTimeText(value as Date, format, col.type);
  }
  if (format === undefined || format === '') {
    return typeof value === 'number' ? numberText(value) : `${value}`;
  }

  switch (col.type) {
    case 'float':
    case 'int':
      return formatNumber(value, format);
    // A format applies to numbers only: the other types show their value as it is
    default:
      return value;
  }
}

/**
 * A unique id for each of a table's columns: its name, or for a name that a column before it has,
 * the name with `_1`, `_2` and on, as AG Grid names repeated fields. A frame can repeat a name, as
 * `pd.concat` of two frames with the same columns does, and each column keeps its own values.
 */
export function columnIds(table: TableType): string[] {
  const taken = new Set<string>();
  return table.map(({ name }) => {
    let id = name;
    for (let n = 1; taken.has(id); n++) id = `${name}_${n}`;
    taken.add(id);
    return id;
  });
}
