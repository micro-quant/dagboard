/**
 * A number cell's value to sort by, or null for a missing one. A float column holds NaN and the
 * infinities as the text protobuf JSON writes them: 'NaN', 'Infinity' and '-Infinity'.
 */
const sortNumber = (value: unknown): number | null =>
  value === null || value === undefined ? null : Number(value);

/** Where a number cell sorts going up: a missing one first, then NaN, then the numbers */
const sortRank = (value: number | null) =>
  value === null ? 0 : Number.isNaN(value) ? 1 : 2;

/**
 * Compares two cells of a number column, so that it sorts by number: missing cells first going
 * up, then NaN, then the numbers from -Infinity to Infinity. AG Grid's own comparator finds NaN
 * neither above nor below any number, which leaves the rows around a NaN out of order.
 */
export function compareNumbers(a: unknown, b: unknown): number {
  const x = sortNumber(a);
  const y = sortNumber(b);
  const rank = sortRank(x) - sortRank(y);
  if (rank !== 0 || sortRank(x) < 2) return rank;
  return x! < y! ? -1 : x! > y! ? 1 : 0;
}

/**
 * A comparator of a text column's cells in `locale`'s alphabetical order, ignoring case and
 * accents before it looks at them, so that "apple" comes before "Banana" and "Émile" before
 * "Zoe". Missing cells come first going up. AG Grid's own comparator compares the characters'
 * codes, which puts every capital before every lowercase letter and accented letters after "z".
 */
export function textComparator(locale: string) {
  const collator = new Intl.Collator(locale);
  return (a: unknown, b: unknown): number => {
    const x = a === null || a === undefined;
    const y = b === null || b === undefined;
    if (x || y) return Number(y) - Number(x);
    return collator.compare(String(a), String(b));
  };
}
