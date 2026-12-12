// What the AI vendor gets of the bricks' results, wherever the model reads them: in the chat, in
// every conversion and in an AI client's calls (../assistant/operations.ts). It gets each column's
// first ten rows, and past them its rows, sum, min and max, so that what a result sends stays the
// same size however many rows a brick returns, and a workbook's data stays in the browser, as its
// analysis and read_sheet keep it there. The results
// are call_function's and compute_dag's answers, in protojson of mq.wire_types values, where a
// column is the items of an Array or a MultiMap: a series' values or an index's, a dataframe's
// column, or a multimap. A long log keeps its newest entries, and each entry its first lines.

/** The rows of a column that a result shows. */
export const SHOWN_ROWS = 10;
// The newest entries a log keeps, and the lines and characters each keeps
const LOG_ENTRIES = 20;
const LOG_LINES = 10;
const LOG_CHARS = 1000;

/**
 * A column cut to its first SHOWN_ROWS rows, or a log cut to its newest entries: where it is, and
 * its rows, sum, min and max, over all of its rows but the missing ones.
 */
interface Withheld {
  /** Its path in the answer, such as `outputs.items[0].value.series.values.doubles`. */
  at: string;
  /** Its rows, or a log's entries. */
  rows: number;
  /** A column of numbers' sum, or a column of booleans' trues. */
  sum?: number;
  /** A column of numbers' or timestamps' least. */
  min?: number | string;
  max?: number | string;
}

// The fields of Array and MultiMap that hold a column
const COLUMNS = new Set(['floats', 'doubles', 'ints', 'bools', 'strings', 'timestamps', 'bytes']);
const NUMBERS = new Set(['floats', 'doubles', 'ints']);

type Fields = Record<string, unknown>;

/**
 * An operation's answer, a JSON object, with each column past SHOWN_ROWS and each long log cut, and
 * a `withheld` list of the columns and logs cut, when there are any. Any other answer is unchanged.
 */
export function withhold(output: string): string {
  let answer: unknown;
  try {
    answer = JSON.parse(output);
  } catch {
    return output;
  }
  if (!isFields(answer)) {
    return output;
  }
  const withheld: Withheld[] = [];
  const cut = walk(answer, '', withheld) as Fields;
  return JSON.stringify(withheld.length === 0 ? cut : { ...cut, withheld });
}

function walk(value: unknown, at: string, withheld: Withheld[]): unknown {
  if (Array.isArray(value)) {
    return value.map((item, i) => walk(item, `${at}[${i}]`, withheld));
  }
  if (!isFields(value)) {
    return value;
  }
  const out: Fields = {};
  let cut = false;
  for (const [key, field] of Object.entries(value)) {
    const path = at === '' ? key : `${at}.${key}`;
    const items = COLUMNS.has(key) && isFields(field) && Array.isArray(field.items) ? field.items : undefined;
    if (items !== undefined && items.length > SHOWN_ROWS) {
      out[key] = { ...field as Fields, items: items.slice(0, SHOWN_ROWS) };
      withheld.push({ at: path, rows: items.length, ...summary(key, items, maskedOf(value.masked)) });
      cut = true;
    } else if (key === 'logs' && Array.isArray(field)) {
      out[key] = log(field, path, withheld);
    } else {
      out[key] = walk(field, path, withheld);
    }
  }
  // An Array's missing rows, by position, among the rows it shows
  if (cut && isFields(out.masked)) {
    out.masked = Object.fromEntries(Object.entries(out.masked).filter(([position]) => Number(position) < SHOWN_ROWS));
  }
  return out;
}

// A column's sum, min and max, as its type has them, without its missing rows
function summary(key: string, items: unknown[], masked: Set<number>): Pick<Withheld, 'sum' | 'min' | 'max'> {
  // A MultiMap's items are named values
  const values = items.filter((_, i) => !masked.has(i)).map((item) => (isFields(item) && 'name' in item ? item.value : item));
  if (NUMBERS.has(key)) {
    // protojson writes an int64 and a NaN or an infinity as a string
    const numbers = values.map(Number).filter(Number.isFinite);
    return numbers.length === 0 ? {} : {
      sum: numbers.reduce((a, b) => a + b, 0), min: numbers.reduce((a, b) => Math.min(a, b)), max: numbers.reduce((a, b) => Math.max(a, b)),
    };
  }
  if (key === 'bools') {
    return { sum: values.filter((value) => value === true).length };
  }
  if (key === 'timestamps') {
    // RFC 3339, whose fractions of a second vary in length, so compared as times
    const times = values.filter((value): value is string => typeof value === 'string' && !Number.isNaN(Date.parse(value)))
      .sort((a, b) => Date.parse(a) - Date.parse(b));
    return times.length === 0 ? {} : { min: times[0], max: times[times.length - 1] };
  }
  return {};
}

// A log's newest entries, each cut to its first lines
function log(entries: unknown[], at: string, withheld: Withheld[]): unknown[] {
  if (entries.length > LOG_ENTRIES) {
    withheld.push({ at, rows: entries.length });
  }
  return entries.slice(-LOG_ENTRIES).map((entry) => {
    if (!isFields(entry) || typeof entry.message !== 'string') {
      return entry;
    }
    const lines = entry.message.split('\n');
    let message = lines.slice(0, LOG_LINES).join('\n');
    // cut between whole characters: the first half of an emoji's UTF-16 pair alone isn't Unicode
    // text, and the AI vendor's API refuses a request that holds one
    message = message.length > LOG_CHARS ? message.slice(0, LOG_CHARS).replace(/[\uD800-\uDBFF]$/u, '') : message;
    return message === entry.message ? entry : { ...entry, message: `${message} …` };
  });
}

function maskedOf(masked: unknown): Set<number> {
  return new Set(isFields(masked) ? Object.keys(masked).map(Number) : []);
}

function isFields(value: unknown): value is Fields {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
