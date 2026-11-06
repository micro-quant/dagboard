import { describe, expect, it } from 'vitest';
import type { ChartLook } from '../../../shared/chart-theme.ts';
import { chartLocale, chartOptions } from './chart-options.ts';

const LOOK: ChartLook = {
  colors: ['#111111'],
  colorAxis: ['#ffffff', '#000000'],
  candles: { up: '#00aa00', upLine: '#008800', down: '#aa0000', downLine: '#880000' },
  background: '#ffffff',
  text: '#2e2e2e',
  lines: '#dee2e6',
  tooltip: { background: '#ffffff', border: '#dee2e6' },
  fontFamily: 'Geist',
  fontSize: 16,
  animation: true,
  renderer: 'canvas',
};

describe("the Stock Chart's options", () => {
  it("takes the look's colors and font, and neither scrolls nor scales", () => {
    const options = chartOptions(LOOK, false, false);
    expect(options.layout).toMatchObject({
      textColor: '#2e2e2e',
      fontFamily: 'Geist',
      fontSize: 16,
      attributionLogo: false,
    });
    expect(options).toMatchObject({ handleScroll: false, handleScale: false });
  });

  it('shows times only for data within a day', () => {
    expect(chartOptions(LOOK, false, true).timeScale?.timeVisible).toBe(false);
    expect(chartOptions(LOOK, true, true).timeScale?.timeVisible).toBe(true);
  });

  it("formats dates in a language Intl knows, or in English", () => {
    expect(chartLocale('de-DE')).toBe('de-DE');
    expect(chartLocale('en-US@posix')).toBe('en-US');
  });
});
