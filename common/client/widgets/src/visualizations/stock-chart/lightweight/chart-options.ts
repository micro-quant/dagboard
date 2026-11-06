// The Stock Chart's options for Lightweight Charts: the ECharts widgets' colors and fonts, no
// scrolling or scaling of its own, and dates in the browser's language.
import { formatLocale } from '@microquant/model/core/i18n/locale';
import {
  ColorType,
  CrosshairMode,
  type ChartOptions,
  type DeepPartial,
} from 'lightweight-charts';

import type { ChartLook } from '../../../shared/chart-theme.ts';

/**
 * The browser's language, in which Lightweight Charts formats dates, or English where Intl refuses
 * its tag, as it does a headless browser's `en-US@posix`, which would stop the chart drawing.
 */
export function chartLocale(language: string): string {
  try {
    return Intl.DateTimeFormat.supportedLocalesOf(language)[0] ?? 'en-US';
  } catch {
    return 'en-US';
  }
}

/**
 * The chart's options from the look, in the ECharts widgets' colors and fonts (chart-theme.ts):
 * times as well as dates for data within a day, and TradingView's logo where `logo`.
 */
export function chartOptions(
  look: ChartLook,
  withTimes: boolean,
  logo: boolean
): DeepPartial<ChartOptions> {
  return {
    layout: {
      background: { type: ColorType.Solid, color: look.background },
      textColor: look.text,
      fontFamily: look.fontFamily,
      fontSize: look.fontSize,
      attributionLogo: logo,
      panes: { separatorColor: look.lines },
    },
    grid: {
      vertLines: { visible: false },
      horzLines: { color: look.lines },
    },
    crosshair: {
      mode: CrosshairMode.Normal,
      // Its labels on the scales in the text's color, which follows the color scheme
      vertLine: { labelBackgroundColor: look.text },
      horzLine: { labelBackgroundColor: look.text },
    },
    // A drag selects a range rather than scrolls, and the wheel doesn't zoom, as in Highcharts
    handleScroll: false,
    handleScale: false,
    rightPriceScale: { borderVisible: false },
    leftPriceScale: { borderVisible: false },
    timeScale: { borderVisible: false, timeVisible: withTimes },
    localization: {
      locale: chartLocale(formatLocale()),
    },
  };
}
