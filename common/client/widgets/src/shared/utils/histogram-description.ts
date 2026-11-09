// What a screen reader says of a histogram, in place of ECharts' default description, which reads
// each bin as its index and count and then every point of the density curves as raw floats. It
// says how many values a series has, the bins they fall in, by the labels the axis shows, and the
// fullest bin; and, for a Single Histogram, how many values each tail holds. It is in the chosen
// language, with its counts in the chosen number format.

import { t } from '@microquant/model/core/i18n/locale';

/** A series of a histogram: its name, its bins' labels, and each bin's count, none for a bin it lacks. */
interface DescribedBins {
  name: string;
  labels: readonly string[];
  counts: readonly (number | null)[];
}

/** The bins a series fills: its values' count, its first and last bins' labels, and its fullest. */
interface Filled {
  count: number;
  bins: number;
  first: string;
  last: string;
  fullest: string;
  most: number;
}

// The bins that hold a count, from the first to the last that does, and the fullest of them, the
// first of those that tie
function filledOf({ labels, counts }: DescribedBins): Filled | undefined {
  const held = counts.flatMap((count, bin) => (count == null ? [] : [bin]));
  if (!held.length) return undefined;
  let fullest = held[0]!;
  for (const bin of held) if (counts[bin]! > counts[fullest]!) fullest = bin;
  return {
    count: held.reduce((sum, bin) => sum + counts[bin]!, 0),
    bins: held.length,
    first: labels[held[0]!] ?? '',
    last: labels[held.at(-1)!] ?? '',
    fullest: labels[fullest] ?? '',
    most: counts[fullest]!,
  };
}

// What the description says of a series' bins
const binsSaid = (name: string, filled: Filled) =>
  t(
    '{name}: {count, plural, one {# value} other {# values}} in {bins, plural, one {# bin} other {# bins}}, at {first} to {last}; the fullest, at {fullest}, has {most, plural, one {# value} other {# values}}.',
    { name, ...filled }
  );

/** The description of a Histogram of these series, each with its own bins. */
export function describeHistogram(series: readonly DescribedBins[]): string {
  const filled = series.flatMap((bins) => {
    const of = filledOf(bins);
    return of && of.count > 0 ? [{ name: bins.name, filled: of }] : [];
  });
  if (!filled.length) return t('Histogram with no data.');
  return [
    t('Histogram with {count, plural, one {# series} other {# series}}: {names}.', {
      count: filled.length,
      names: filled.map(({ name }) => name).join(', '),
    }),
    ...filled.map(({ name, filled }) => binsSaid(name, filled)),
  ].join(' ');
}

/**
 * The description of a Single Histogram, whose parts share its bins: the values in all of them,
 * and those in each tail, which `tails` names. Its middle part isn't said apart, as it is the rest.
 */
export function describeSingleHistogram(
  labels: readonly string[],
  parts: readonly { name: string; counts: readonly (number | null)[]; tail: boolean }[]
): string {
  // Every bin is in one part, so the parts' counts, merged, are the histogram's
  const counts = labels.map((_, bin) => {
    const held = parts.map(({ counts }) => counts[bin]).filter((count) => count != null);
    return held.length ? held.reduce((sum, count) => sum + count!, 0) : null;
  });
  const all = filledOf({ name: '', labels, counts });
  if (!all || all.count == 0) return t('Histogram with no data.');
  const tails = parts.flatMap((part) => {
    if (!part.tail) return [];
    const filled = filledOf({ ...part, labels });
    if (!filled) return [];
    const { name } = part;
    return [
      filled.bins == 1
        ? t('{name}: {count, plural, one {# value} other {# values}}, in the bin at {first}.', { name, ...filled })
        : t('{name}: {count, plural, one {# value} other {# values}}, in the bins at {first} to {last}.', { name, ...filled }),
    ];
  });
  return [
    t(
      'Histogram of {count, plural, one {# value} other {# values}} in {bins, plural, one {# bin} other {# bins}}, at {first} to {last}; the fullest, at {fullest}, has {most, plural, one {# value} other {# values}}.',
      { ...all }
    ),
    ...tails,
  ].join(' ');
}
