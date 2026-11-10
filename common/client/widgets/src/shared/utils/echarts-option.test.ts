import { addLanguage, chooseLocale, ENGLISH } from '@microquant/model/core/i18n/locale';
import { afterEach, describe, expect, it } from 'vitest';

import { fitAxisNames, formatTime, hasTimeAxis, inDays, inTimeZone, movesTimes, valueAxis, wrapText } from './echarts-option.ts';

addLanguage('de', async () => ({ catalog: {} }));

// 20:30 on Oct 28 UTC: 05:30 on Oct 29 in Tokyo, 9 hours on
const EVENING = Date.UTC(2026, 9, 28, 20, 30);
const TOKYO = EVENING + 9 * 3600_000;

describe('inTimeZone', () => {
  afterEach(() => chooseLocale(ENGLISH));

  it('leaves the option as it is where the time zone is "Automatic"', () => {
    const option = {
      xAxis: { type: 'time' },
      series: [{ data: [[EVENING, 1]] }],
    };
    expect(inTimeZone(option)).toBe(option);
  });

  it("moves the times on a time axis by the chosen time zone's offset, drawn in UTC", async () => {
    await chooseLocale({ ...ENGLISH, timeZone: 'Asia/Tokyo' });
    const option = inTimeZone({
      xAxis: [{ type: 'time', min: EVENING }, { type: 'time' }],
      yAxis: { type: 'value' },
      series: [
        { type: 'line', data: [[EVENING, 1], null] },
        { type: 'line', xAxisIndex: 1, data: [{ value: [EVENING, 2] }] },
        // ECharts' candles, whose time is the dimension `encode` names
        {
          type: 'candlestick',
          encode: { x: 0, y: [1, 2, 3, 4] },
          data: [[EVENING, 1, 2, 0, 3]],
        },
      ],
    });
    expect(option).toMatchObject({
      useUTC: true,
      xAxis: [{ type: 'time', min: TOKYO }, { type: 'time' }],
      yAxis: { type: 'value' },
      series: [
        { data: [[TOKYO, 1], null] },
        { data: [{ value: [TOKYO, 2] }] },
        { data: [[TOKYO, 1, 2, 0, 3]] },
      ],
    });
  });

  it('moves the times on a chart turned on its side, along its y axis', async () => {
    await chooseLocale({ ...ENGLISH, timeZone: 'Asia/Tokyo' });
    const option = inTimeZone({
      xAxis: [{ type: 'value' }],
      yAxis: { type: 'time', inverse: true },
      series: [{ type: 'bar', xAxisIndex: 0, data: [[5, EVENING]] }],
    });
    expect(option.series).toEqual([
      { type: 'bar', xAxisIndex: 0, data: [[5, TOKYO]] },
    ]);
    expect(hasTimeAxis(option)).toEqual({ x: false, y: true });
  });

  // Midnight UTC on Oct 28 and 29: days, as a date column and a series of days arrive
  const DAYS = [Date.UTC(2026, 9, 28), Date.UTC(2026, 9, 29)];

  it.each([['"Automatic"', null], ['New York', 'America/New_York'], ['Tokyo', 'Asia/Tokyo']])(
    'draws a chart of days as they are, in UTC, with %s chosen',
    async (_, timeZone) => {
      await chooseLocale({ ...ENGLISH, timeZone });
      const option = inTimeZone({
        xAxis: { type: 'time' },
        yAxis: { type: 'value' },
        series: [{ type: 'line', data: DAYS.map((day, i) => [day, i]) }],
      });
      expect(option).toMatchObject({
        useUTC: true,
        series: [{ data: [[DAYS[0], 0], [DAYS[1], 1]] }],
      });
      // The axis pointer's label, the header of the axis's tooltip, writes the day alone
      const { formatter } = (option.xAxis as { axisPointer: { label: { formatter: (p: { value: number }) => string } } })
        .axisPointer.label;
      expect(formatter({ value: DAYS[1]! })).toBe('2026-10-29');
      expect(movesTimes(option)).toBe(false);
    }
  );

  it('takes a chart as one of days only where every time on a time axis is a midnight UTC', () => {
    const line = (times: number[]) => ({
      xAxis: { type: 'time' },
      series: [{ data: times.map((time) => [time, 1]) }],
    });
    expect(inDays(line(DAYS))).toBe(true);
    // Before 1970 too
    expect(inDays(line([Date.UTC(1958, 2, 1)]))).toBe(true);
    expect(inDays(line([...DAYS, EVENING]))).toBe(false);
    expect(inDays({ xAxis: { type: 'value' }, series: [{ data: [[DAYS[0], 1]] }] })).toBe(false);
    // A chart turned on its side, its times along the y axis
    expect(inDays({ xAxis: { type: 'value' }, yAxis: { type: 'time' }, series: [{ data: [[5, EVENING]] }] })).toBe(false);
    expect(movesTimes(line([EVENING]))).toBe(true);
  });

  it('leaves a chart without a time axis as it is', async () => {
    await chooseLocale({ ...ENGLISH, timeZone: 'Asia/Tokyo' });
    const option = {
      xAxis: { type: 'value' },
      series: [{ data: [[EVENING, 1]] }],
    };
    expect(inTimeZone(option)).toBe(option);
  });
});

describe('formatTime and valueAxis in the chosen language and formats', () => {
  afterEach(() => chooseLocale(ENGLISH));
  const label = (value: number) =>
    (valueAxis().axisLabel as { formatter: (value: number) => string }).formatter(value);

  it("names the months in German, in the chosen time zone", async () => {
    await chooseLocale({ language: 'de', formats: null, timeZone: 'Asia/Tokyo' });
    expect(formatTime(Date.UTC(2025, 9, 3, 20), '{d} {MMM}')).toBe('4 Okt');
    expect(formatTime(Date.UTC(2025, 2, 15), '{MMM}')).toBe('Mrz');
    expect(formatTime(Date.UTC(2025, 4, 15), '{MMM}')).toBe('Mai');
  });

  it("labels a value axis with no format in the chosen formats", async () => {
    await chooseLocale({ language: 'de', formats: 'de-DE', timeZone: 'Asia/Tokyo' });
    expect([0.5, 2.25, 1500, 1_234_567, 2.5e9].map(label)).toEqual(['0,5', '2,25', '1.500', '1,23\u00a0Mio.', '2,5\u00a0Mrd.']);
  });

  it("labels a value axis with a Config format in the chosen formats", async () => {
    await chooseLocale({ language: 'de', formats: 'de-DE', timeZone: null });
    const formatted = (value: number) =>
      (valueAxis({ format: '{value:.1f} %', log: false, opposite: false, plotLines: [] }).axisLabel as { formatter: (value: number) => string }).formatter(value);
    expect([0.5, 1500].map(formatted)).toEqual(['0,5 %', '1.500,0 %']);
  });

  it('keeps English as it was', async () => {
    await chooseLocale({ ...ENGLISH, formats: 'en-US', timeZone: 'Asia/Tokyo' });
    expect(formatTime(Date.UTC(2025, 9, 3, 20), '{d} {MMM}')).toBe('4 Oct');
    expect(formatTime(Date.UTC(2025, 2, 15), '{MMM}')).toBe('Mar');
    expect([0.5, 2.25, 1500, 1_234_567, 2.5e9].map(label)).toEqual(['0.5', '2.25', '1.5K', '1.23M', '2.5B']);
  });
});

// Each character 10 pixels wide, or 20 in a name's own larger font
const measure = (text: string, style?: Record<string, unknown>) =>
  Math.max(...text.split('\n').map((line) => line.length)) * (style?.fontSize == 32 ? 20 : 10);

describe('wrapText', () => {
  it('breaks a text at its spaces into lines of at most the width, and keeps a longer word whole', () => {
    expect(wrapText('GDP per capita, log10 of $', 120, measure)).toBe('GDP per\ncapita,\nlog10 of $');
    expect(wrapText('short', 120, measure)).toBe('short');
    expect(wrapText('a deoxyribonucleic acid', 120, measure)).toBe('a\ndeoxyribonucleic\nacid');
  });
});

describe('fitAxisNames', () => {
  const axis = (name: string) => ({ ...valueAxis({ title: name, log: false, opposite: false, plotLines: [] }) });

  it("wraps an x axis's middle name to the chart's width, and a y axis's to its height, less the other axis's room", () => {
    const title = 'GDP per capita, log10 of $ (3 is $1,000, 4 is $10,000)';
    const fitted = fitAxisNames({ xAxis: axis(title), yAxis: axis(title) }, 296, 604, measure)!;
    // 296 less 2 × 48 leaves 200 pixels, 20 characters
    expect(fitted.xAxis![0]!.name).toBe('GDP per capita,\nlog10 of $ (3 is\n$1,000, 4 is\n$10,000)');
    // 604 less 2 × 32 leaves 540 pixels, the whole title
    expect(fitted.yAxis![0]!.name).toBe(title);
    expect(fitAxisNames({ yAxis: axis(title) }, 296, 603, measure)!.yAxis![0]!.name).toContain('\n');
    // The axis keeps the rest of its settings
    expect(fitted.xAxis![0]!.nameLocation).toBe('middle');
  });

  it("measures a name in its own style, and leaves an axis without a middle name as it is", () => {
    const fitted = fitAxisNames(
      {
        xAxis: [{ ...axis('one two three'), nameTextStyle: { fontSize: 32 } }, { type: 'value', name: 'end name', nameLocation: 'end' }],
      },
      300,
      300,
      measure,
    )!;
    expect(fitted.xAxis!.map(({ name }) => name)).toEqual(['one two\nthree', 'end name']);
    expect(fitted.yAxis).toBeUndefined();
    expect(fitAxisNames({ xAxis: { type: 'time' }, yAxis: axis('') }, 300, 300, measure)).toBeUndefined();
  });
});
