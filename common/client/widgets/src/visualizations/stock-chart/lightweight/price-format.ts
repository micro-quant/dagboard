// The Stock Chart's prices on Lightweight Charts: how many decimals a series' prices show, and the
// format its scale, its last value and the crosshair's label show them in.
import { numberFormat } from '@microquant/model/core/i18n/locale';
import type { PriceFormatCustom } from 'lightweight-charts';

// Past this many decimals, a price is too small to tell apart from the next on the scale
const MOST_PRICE_DECIMALS = 10;

/**
 * How many decimals a series' prices show: two, as for most currencies' prices, or more for small
 * ones, so that its greatest price has five significant digits, such as 1.0877 for a rate of
 * exchange or 0.000012340 for a coin worth a fraction of a cent.
 */
export function priceDecimals(prices: Iterable<number>): number {
  let greatest = 0;
  for (const price of prices) {
    if (Number.isFinite(price)) greatest = Math.max(greatest, Math.abs(price));
  }
  if (greatest == 0) return 2;
  return Math.min(
    MOST_PRICE_DECIMALS,
    Math.max(2, 4 - Math.floor(Math.log10(greatest)))
  );
}

/**
 * A series' price format, for its scale, its last value and the crosshair's label: its prices
 * at `priceDecimals`, in the chosen formats, with a step on the scale to match. Lightweight
 * Charts' own shows two decimals and a point, so a coin at 0.0000123 would read 0.00 on a scale
 * with no steps.
 */
export function priceFormatOf(prices: Iterable<number>): PriceFormatCustom {
  const decimals = priceDecimals(prices);
  const format = numberFormat({
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return {
    type: 'custom',
    minMove: 10 ** -decimals,
    // A price that rounds to zero is 0, not -0
    formatter: (price: number) =>
      format.format(Number(price.toFixed(decimals)) || 0),
  };
}
