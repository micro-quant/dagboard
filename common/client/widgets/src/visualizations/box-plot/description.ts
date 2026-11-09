// What a screen reader says of a box plot, in place of ECharts' default description, which reads
// each box as its index followed by its five numbers, unnamed, and each outlier as its box's index
// and its value. It names each box's numbers, and says its outliers, in the chosen language and
// number format.

import { t } from '@microquant/model/core/i18n/locale';

import { valueWritten } from '../../shared/utils/chart-description.ts';

// The boxes the description names, the rest being counted
const TOP_BOXES = 10;

// The outliers of a box the description lists, more being given as their range
const LISTED_OUTLIERS = 5;

// What the description says of a box's outliers, least first
function outliersSaid(values: readonly number[]): string {
  const sorted = [...values].sort((a, b) => a - b);
  const count = sorted.length;
  return count <= LISTED_OUTLIERS
    ? t('{count, plural, one {# outlier} other {# outliers}}: {values}.', {
        count,
        values: sorted.map(valueWritten).join('; '),
      })
    : t('{count, plural, one {# outlier} other {# outliers}}, from {least} to {most}.', {
        count,
        least: valueWritten(sorted[0]!),
        most: valueWritten(sorted.at(-1)!),
      });
}

/**
 * The description of a box plot: how many boxes it has, and each one's low, quartiles, median and
 * high, as the boxes' five numbers give them, and its outliers, which are by the box's place.
 */
export function describeBoxPlot(
  names: readonly string[],
  boxes: readonly (readonly number[])[],
  outliers: readonly (readonly [number, number])[]
): string {
  if (!names.length) return t('Box plot with no data.');
  const said = names.slice(0, TOP_BOXES).map((name, place) => {
    const box = boxes[place] ?? [];
    const own = outliers.filter(([at]) => at == place).map(([, value]) => value);
    const numbers =
      box.length >= 5 && box.slice(0, 5).every((value) => Number.isFinite(value))
        ? t('{name}: low {low}, lower quartile {lower}, median {median}, upper quartile {upper}, high {high}.', {
            name,
            low: valueWritten(box[0]!),
            lower: valueWritten(box[1]!),
            median: valueWritten(box[2]!),
            upper: valueWritten(box[3]!),
            high: valueWritten(box[4]!),
          })
        : t('{name}: no values.', { name });
    return own.length ? `${numbers} ${outliersSaid(own)}` : numbers;
  });
  const more = names.length - TOP_BOXES;
  return [
    t('Box plot with {count, plural, one {# box} other {# boxes}}.', { count: names.length }),
    ...said,
    ...(more > 0 ? [t('And {count, plural, one {# more box} other {# more boxes}}.', { count: more })] : []),
  ].join(' ');
}
