import { chooseLocale, ENGLISH } from '@microquant/model/core/i18n/locale';
import { afterEach, describe, expect, it } from 'vitest';

import type { ChartLook } from '../../shared/chart-theme.ts';
import {
  barElements,
  dialElements,
  gaugeData,
  gaugeDescription,
  stopColor,
  trackOf,
} from './echarts.tsx';

const LOOK: ChartLook = {
  colors: ['#2f8f94'],
  colorAxis: ['#ffffff', '#000000'],
  candles: { up: 'green', upLine: 'green', down: 'red', downLine: 'red' },
  background: '#ffffff',
  text: '#2e2e2e',
  lines: '#dee2e6',
  tooltip: { background: '#ffffff', border: '#dee2e6' },
  fontFamily: 'Geist',
  fontSize: 16,
  animation: true,
  renderer: 'canvas',
};

type Element = {
  type: string;
  shape?: Record<string, number>;
  style: { fill?: string; text?: string };
};

describe('gaugeData', () => {
  afterEach(() => chooseLocale(ENGLISH));

  it('writes the value in the Value Format, a bare {y} to 2 decimals, and bounds the Dial at 200 and the Bar at 100', () => {
    expect(gaugeData(72.456, {}, '{y} km', 'speed', 'solidgauge')).toEqual({
      value: 72.456,
      min: 0,
      max: 200,
      minText: '0',
      maxText: '200',
      stops: undefined,
      text: '72.46 km',
      subtitle: 'speed',
      variant: 'solidgauge',
    });
    expect(gaugeData(64.3, {}, '{y:.0f}%', '', 'bar')).toMatchObject({
      max: 100,
      text: '64%',
    });
    // Zero is a value too
    expect(gaugeData(0, {}, '{y}', '', 'bar').text).toBe('0');
  });

  // The Value Format decides the decimals, and the fill uses the exact value
  it('keeps the value to its full precision', () => {
    expect(
      gaugeData(0.1234, {}, '{(multiply y 100):.1f}%', '', 'solidgauge').text
    ).toBe('12.3%');
    expect(gaugeData(0.004237, {}, '{y:.4f}', '', 'solidgauge').text).toBe(
      '0.0042'
    );
    const bar = gaugeData(
      0.004237,
      { yAxis: { min: 0, max: 0.01 } },
      '{y:.4f}',
      '',
      'bar'
    );
    expect(bar).toMatchObject({
      value: 0.004237,
      text: '0.0042',
      minText: '0',
      maxText: '0.01',
    });
    const [, fill] = barElements(
      bar,
      { width: 220, height: 125 },
      LOOK
    ) as Element[];
    // The plot is 200 wide, from x 10
    expect(fill!.shape!.width).toBeCloseTo(200 * 0.4237);
  });

  it("writes the value and the bounds in the chosen formats' groups and separators", async () => {
    expect(gaugeData(1234567.891, {}, '{y:.2f}', '', 'solidgauge').text).toBe(
      '1,234,567.89'
    );
    await chooseLocale({ ...ENGLISH, formats: 'de-DE' });
    expect(
      gaugeData(
        1234567.891,
        { yAxis: { min: 0.5, max: 2000000 } },
        '{y:.2f}',
        '',
        'solidgauge'
      )
    ).toMatchObject({
      text: '1.234.567,89',
      minText: '0,5',
      maxText: '2.000.000',
    });
    expect(gaugeData(72.456, {}, '{y} km', '', 'bar').text).toBe('72,46 km');
  });

  it("takes the Config's y axis bounds and stops", () => {
    const data = gaugeData(
      50,
      {
        yAxis: {
          min: 10,
          max: 90,
          stops: [
            [0.9, '#55BF3B'],
            [0.1, '#DF5353'],
          ],
        },
      },
      '{y}',
      '',
      'solidgauge'
    );
    expect(data).toMatchObject({ min: 10, max: 90 });
    expect(data.stops).toEqual([
      [0.1, '#DF5353'],
      [0.9, '#55BF3B'],
    ]);
  });

  it('shows no label for a missing value', () => {
    expect(
      gaugeData(undefined, {}, '{y}', 'speed', 'solidgauge')
    ).toMatchObject({ value: undefined, text: '', subtitle: '' });
    expect(gaugeData(NaN, {}, '{y}', '', 'bar').value).toBeUndefined();
  });
});

describe('gaugeDescription', () => {
  afterEach(() => chooseLocale(ENGLISH));

  it('says it is a gauge, its value and subtitle as it shows them, and its bounds', () => {
    expect(
      gaugeDescription(gaugeData(66.666, {}, '{y}%', 'of target', 'solidgauge'))
    ).toBe('Gauge: 66.67% of target, on a scale from 0 to 200.');
    expect(
      gaugeDescription(gaugeData(40, { yAxis: { min: -50, max: 50 } }, '{y}', '', 'bar'))
    ).toBe('Gauge: 40, on a scale from -50 to 50.');
  });

  it('says when it has no value', () => {
    expect(
      gaugeDescription(gaugeData(undefined, {}, '{y}', 'speed', 'solidgauge'))
    ).toBe('Gauge with no value.');
  });

  it('writes its numbers in the chosen formats', async () => {
    await chooseLocale({ ...ENGLISH, formats: 'de-DE' });
    expect(
      gaugeDescription(gaugeData(1234.5, { yAxis: { max: 2000 } }, '{y}', '', 'bar'))
    ).toBe('Gauge: 1.234,5, on a scale from 0 to 2.000.');
  });
});

describe('stopColor', () => {
  const stops: [number, string][] = [
    [0.2, '#000000'],
    [0.6, '#ffffff'],
  ];

  it('blends the stops around a place, and keeps the end ones past them', () => {
    expect(stopColor(stops, 0)).toBe('#000000');
    expect(stopColor(stops, 0.4)).toBe('rgba(128,128,128,1)');
    expect(stopColor(stops, 1)).toBe('#ffffff');
  });
});

describe('dialElements', () => {
  const size = { width: 600, height: 400 };

  it("draws a half ring in the plot, as Highcharts' pane, filled to the value's share", () => {
    const [track, fill, low, high, value, subtitle] = dialElements(
      gaugeData(50, {}, '{y}', 'km/h', 'solidgauge'),
      size,
      LOOK
    ) as Element[];
    // Highcharts' plot is 580 by 375 within its spacing
    expect(track!.shape).toMatchObject({
      cx: 300,
      cy: 10 + 375 * 0.85,
      r: 375 * 0.7,
      r0: 375 * 0.7 * 0.6,
      startAngle: Math.PI,
      endAngle: 2 * Math.PI,
    });
    expect(track!.style.fill).toBe('#dedede');
    // 50 is a quarter of the way to 200
    expect(fill!.shape!.endAngle).toBeCloseTo(Math.PI * 1.25);
    expect(fill!.style.fill).toBe(LOOK.colors[0]);
    expect(
      [low, high, value, subtitle].map((text) => text!.style.text)
    ).toEqual(['0', '200', '50', 'km/h']);
  });

  it("fills in the stops' color at the value, and not at all without one", () => {
    const [, fill] = dialElements(
      gaugeData(
        100,
        {
          yAxis: {
            stops: [
              [0, '#000000'],
              [1, '#ffffff'],
            ],
          },
        },
        '{y}',
        '',
        'solidgauge'
      ),
      size,
      LOOK
    ) as Element[];
    expect(fill!.style.fill).toBe('rgba(128,128,128,1)');
    const empty = dialElements(
      gaugeData(undefined, {}, '{y}', '', 'solidgauge'),
      size,
      LOOK
    ) as Element[];
    expect(empty.filter((element) => element.type == 'sector')).toHaveLength(1);
  });

  // A card of 2 rows has a 114 pixels tall chart, of 3 rows 208, and of 4 rows 302
  const dial = (height: number, subtitle = 'Berlin') =>
    dialElements(
      gaugeData(
        23.4,
        { yAxis: { min: -10, max: 40 } },
        '{y} °C',
        subtitle,
        'solidgauge'
      ),
      { width: 207, height },
      LOOK
    ) as (Element & {
      style: { y?: number; fontSize?: number };
    })[];

  it.each([114, 150, 208, 302])(
    'keeps the ring, the bounds, the value and the subtitle within a chart %i pixels tall',
    (height) => {
      const elements = dial(height);
      const [track] = elements;
      const { cy, r } = track!.shape!;
      expect(r).toBeGreaterThan(0);
      expect(cy! - r!).toBeGreaterThanOrEqual(0);
      const texts = elements.filter((element) => element.type == 'text');
      expect(texts.map((text) => text.style.text)).toEqual([
        '-10',
        '40',
        '23.4 °C',
        'Berlin',
      ]);
      for (const { style } of texts) {
        expect(style.y! - style.fontSize! / 2).toBeGreaterThan(cy! - r!);
        expect(style.y! + style.fontSize! / 2).toBeLessThanOrEqual(height);
      }
    }
  );

  it('grows the ring with the room it has, and lowers it when there is no subtitle', () => {
    const radius = (height: number, subtitle?: string) =>
      dial(height, subtitle)[0]!.shape!.r!;
    expect(radius(114)).toBeLessThan(radius(208));
    // At 3 rows, the ring is already as wide as the plot
    expect(radius(208)).toBe(187 / 2);
    expect(radius(114, '')).toBeGreaterThan(radius(114));
    // In a tall chart, the ring is where Highcharts' pane places it
    expect(dial(320)[0]!.shape!.cy).toBeCloseTo(10 + 295 * 0.85);
  });
});

describe('barElements', () => {
  it('draws the track across the plot and fills it to the value, with the value inside its start', () => {
    const [track, fill, value] = barElements(
      gaugeData(25, {}, '{y}%', '', 'bar'),
      { width: 600, height: 400 },
      LOOK
    ) as (Element & { style: { x?: number } })[];
    expect(track!.shape).toMatchObject({ x: 10, width: 580 });
    expect(fill!.shape).toMatchObject({ x: 10, width: 145 });
    expect(value!.style).toMatchObject({ text: '25%', align: 'left', x: 15 });
  });
});

describe('trackOf', () => {
  it("is Highcharts' light grey on a white card, and the chart's lines on a dark one", () => {
    expect(trackOf(LOOK)).toBe('#dedede');
    expect(trackOf({ ...LOOK, background: '#fff' })).toBe('#dedede');
    expect(trackOf({ ...LOOK, background: '#222e34', lines: '#32434d' })).toBe(
      '#32434d'
    );
  });

  it('draws both variants on it', () => {
    const size = { width: 600, height: 400 };
    const dark = { ...LOOK, background: '#222e34', lines: '#32434d' };
    const data = gaugeData(50, {}, '{y}', '', 'solidgauge');
    const [dial] = dialElements(data, size, dark) as Element[];
    const [bar] = barElements({ ...data, variant: 'bar' }, size, dark) as Element[];
    expect([dial!.style.fill, bar!.style.fill]).toEqual(['#32434d', '#32434d']);
  });
});
