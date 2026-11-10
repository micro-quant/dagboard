// The values the side panel shows: a big table a page at a time, long text and long lists cut
// short, and each value as a file to download in full: a file as itself, CSV for a table and JSON
// otherwise.
import { t } from '@microquant/model/core/i18n/locale';
import type {
  Any,
  NamedVariable,
  TableType,
} from '@microquant/model/dashboards/types/LatestWidgetConfig';
import {
  base64ToBytes,
  fileMimeType,
  fileName,
} from '@microquant/ui-kit/core/utils/file-input-utils.ts';
import { fileNameBase } from '@microquant/ui-kit/core/utils/file-name.ts';

/** How many of a table's rows the panel shows at once */
export const PAGE_ROWS = 50;
/** How much of a long text the panel shows */
export const MAX_TEXT = 2000;
/**
 * How many of a long list's values the panel shows. A list shows as a field with one pill per
 * value, which takes seconds to draw for tens of thousands of them.
 */
export const MAX_LIST = 200;

export function isTable(
  variable: NamedVariable
): variable is NamedVariable & { value: TableType } {
  return (
    (variable.container === 'series' || variable.container === 'dataframe') &&
    Array.isArray(variable.value)
  );
}

export function rowCount(table: TableType): number {
  return table.reduce(
    (most, column) => Math.max(most, column.values.length),
    0
  );
}

/** The rows of `page`, counted from 0, as a table of their own */
export function tablePage(table: TableType, page: number): TableType {
  const start = page * PAGE_ROWS;
  return table.map(
    (column) =>
      ({
        ...column,
        values: column.values.slice(start, start + PAGE_ROWS),
      }) as TableType[number]
  );
}

// A list's values that aren't a table's columns
const isList = (variable: NamedVariable): variable is NamedVariable & { value: unknown[] } =>
  Array.isArray(variable.value) && !isTable(variable);

/**
 * The value as it's shown, with a text over MAX_TEXT long and a list of over MAX_LIST values cut
 * short
 */
export function shownValue(variable: NamedVariable): NamedVariable {
  const { value } = variable;
  if (typeof value === 'string' && value.length > MAX_TEXT) {
    return {
      ...variable,
      value: `${value.slice(0, MAX_TEXT)}…`,
    } as NamedVariable;
  }
  if (isList(variable) && variable.value.length > MAX_LIST) {
    return {
      ...variable,
      value: variable.value.slice(0, MAX_LIST),
    } as NamedVariable;
  }
  return variable;
}

/** Whether the panel shows only part of the value */
export function isCut(variable: NamedVariable): boolean {
  return (
    (typeof variable.value === 'string' && variable.value.length > MAX_TEXT) ||
    (isList(variable) && variable.value.length > MAX_LIST) ||
    (isTable(variable) && rowCount(variable.value) > PAGE_ROWS)
  );
}

const DAY_MS = 86_400_000;

// A date as pandas' to_csv writes one, in UTC, as the tables show times: `2024-01-02 09:30:00`, with
// `.123` only where it has milliseconds, or `2024-01-02` alone in a column of days. Spreadsheets
// read these as dates, and read ISO's `2024-01-02T09:30:00.000Z` as text.
function dateText(date: Date, day: boolean): string {
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const iso = date.toISOString();
  if (day) {
    return iso.slice(0, 10);
  }
  return `${iso.slice(0, 10)} ${iso.slice(11, date.getUTCMilliseconds() === 0 ? 19 : 23)}`;
}

// Whether each date in the column is at midnight UTC, so the column is written as days
function isDays(values: readonly unknown[]): boolean {
  return values.every(
    (value) =>
      !(value instanceof Date) ||
      Number.isNaN(value.getTime()) ||
      value.getTime() % DAY_MS === 0
  );
}

// The text of a CSV field for an object: a date as dateText's, unquoted, so a spreadsheet reads it
// as a date, and any other object as JSON
function fieldText(value: object, day: boolean): string {
  if (value instanceof Date) {
    return dateText(value, day);
  }
  return JSON.stringify(value);
}

// A text a spreadsheet would run as a formula, quoted or not (OWASP "CSV Injection")
const FORMULA_START = /^[=+\-@\t\r]/;

// A CSV field, quoted when it holds a comma, a quote or a line break. A text that starts like a
// formula gets a leading ', so a spreadsheet shows it as text; a number, even a negative one,
// stays a number. A date is written as a day alone with `day`.
function csvField(value: unknown, day = false): string {
  if (value === null || value === undefined) {
    return '';
  }
  let text = typeof value === 'object' ? fieldText(value, day) : String(value);
  if (typeof value === 'string' && FORMULA_START.test(text)) {
    text = `'${text}`;
  }
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

// A negative number as JavaScript writes one, such as -1, -0.5 or -1e-7
const NEGATIVE_NUMBER = /^-\d+(\.\d+)?(e[+-]\d+)?$/;

// A column's name as a CSV field. A column labelled by a number, such as a crosstab's -1, 0 and
// 1, is named by the number's text, which a spreadsheet reads as a number and never runs as a
// formula, so it's written as pandas' to_csv writes it, without the formula guard's '.
function nameField(name: string): string {
  return NEGATIVE_NUMBER.test(name) ? name : csvField(name);
}

// The text protobuf JSON gives a float's NaN and infinities, which float columns hold
const FLOAT_WORDS = new Set(['NaN', 'Infinity', '-Infinity']);

// A float column's field: NaN empty, as a missing value, and the infinities as `inf` and `-inf`,
// as pandas' to_csv writes them, so pandas reads the column back as floats. They're numbers, not
// text a user wrote, so they take no formula guard.
function floatField(value: unknown): string {
  const number =
    typeof value === 'string' && FLOAT_WORDS.has(value) ? Number(value) : value;
  if (typeof number === 'number') {
    if (Number.isNaN(number)) return '';
    if (number === Infinity) return 'inf';
    if (number === -Infinity) return '-inf';
  }
  return csvField(number);
}

// How the column's values are written
function columnField(column: TableType[number]): (value: unknown) => string {
  if (column.type === 'float') {
    return floatField;
  }
  const day = isDays(column.values);
  return (value) => csvField(value, day);
}

export function tableCsv(table: TableType): string {
  const rows = [table.map((column) => nameField(column.name)).join(',')];
  const fields = table.map(columnField);
  const count = rowCount(table);
  for (let row = 0; row < count; row++) {
    rows.push(
      table.map((column, i) => fields[i]!(column.values[row])).join(',')
    );
  }
  return `${rows.join('\r\n')}\r\n`;
}

/** The byte order mark, which a Blob writes as UTF-8's EF BB BF */
const UTF8_BOM = '\uFEFF';

/** A value saved as a file: its name, its media type and its content */
export interface ValueFile {
  name: string;
  type: string;
  data: string | Uint8Array<ArrayBuffer>;
}

// A file value, such as an image, a PDF or a Parquet file a brick gives: its media type and its
// bytes, or undefined for any other value, or a file whose text isn't base64
function fileValue(
  variable: NamedVariable
): { file: Any; bytes: Uint8Array<ArrayBuffer> } | undefined {
  const { value } = variable;
  if (
    variable.container !== 'scalar' ||
    variable.type !== 'bytes' ||
    typeof value !== 'object' ||
    value === null ||
    typeof (value as Any).value !== 'string'
  ) {
    return undefined;
  }
  try {
    return { file: value as Any, bytes: base64ToBytes((value as Any).value) };
  } catch {
    return undefined;
  }
}

/**
 * The value as a file: a file value as itself, with the extension its type gives, a table as
 * CSV, and any other value as JSON
 */
export function valueFile(variable: NamedVariable, baseName: string): ValueFile {
  // In the user's own script, with only what a file name can't hold made _
  const name =
    fileNameBase([baseName, variable.name].filter(Boolean).join('-')) ||
    t('Value');
  const file = fileValue(variable);
  if (file) {
    return {
      name: fileName(file.file, name),
      type: fileMimeType(file.file) || 'application/octet-stream',
      data: file.bytes,
    };
  }
  if (isTable(variable)) {
    return {
      name: `${name}.csv`,
      type: 'text/csv',
      // UTF-8's byte order mark first, which Excel needs to read the file as UTF-8 rather than in
      // the system's legacy code page, which would garble any accented or non-Latin text
      data: `${UTF8_BOM}${tableCsv(variable.value)}`,
    };
  }
  return {
    name: `${name}.json`,
    type: 'application/json',
    data: `${JSON.stringify(variable.value ?? null, null, 2)}\n`,
  };
}

// How long the file's URL outlives the click, as for a bundle: Firefox may still be reading it
const REVOKE_AFTER = 40_000;

/** Saves the value to the user's downloads */
export function downloadValue(variable: NamedVariable, baseName: string): void {
  const file = valueFile(variable, baseName);
  const url = URL.createObjectURL(new Blob([file.data], { type: file.type }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = file.name;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER);
  }
}
