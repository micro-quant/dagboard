// What a screen reader says of a pie chart, in place of ECharts' default description, which reads
// each slice's raw value, not in the chosen number format, and never its share of the whole, which
// is what a pie shows. It names the value column, and each slice's value and share, in the chosen
// language and number formats.

import { numberFormat, t } from '@microquant/model/core/i18n/locale';

import { valueWritten } from '../../shared/utils/chart-description.ts';

// The slices the description names, the rest being counted
const TOP_SLICES = 10;

// A share as the description writes it, in the chosen formats: 68.5%
const shareWritten = (share: number) =>
  numberFormat({ style: 'percent', maximumFractionDigits: 1 }).format(share);

/**
 * The description of a pie of `valueName`: its slices, in the order the pie draws them, each with
 * its value and its share of the sum of the values, by which the pie sizes its slices.
 */
export function describePie(
  valueName: string,
  slices: readonly { name: string; value: number }[]
): string {
  const drawn = slices.filter(({ value }) => Number.isFinite(value));
  if (!drawn.length) return t('Pie chart with no data.');
  const whole = drawn.reduce((sum, { value }) => sum + value, 0);
  const items = drawn
    .slice(0, TOP_SLICES)
    .map(({ name, value }) =>
      t('{name}: {value} ({share})', {
        name,
        value: valueWritten(value),
        share: shareWritten(whole ? value / whole : 0),
      })
    )
    .join('; ');
  const more = drawn.length - TOP_SLICES;
  return [
    t('Pie chart of {name} with {count, plural, one {# slice} other {# slices}}.', {
      name: valueName,
      count: drawn.length,
    }),
    more > 0
      ? t('Slices: {items}; and {count, plural, one {# more} other {# more}}.', { items, count: more })
      : t('Slices: {items}.', { items }),
  ].join(' ');
}
