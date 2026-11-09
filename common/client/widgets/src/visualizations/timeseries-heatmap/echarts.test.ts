import { chooseLocale, ENGLISH } from '@microquant/model/core/i18n/locale';
import { describe, expect, it } from 'vitest';

import { neutralOn } from '../../shared/chart-theme.ts';
import { evenColors } from '../heatmap/echarts.tsx';
import { daysOf, timeseriesHeatmapOption, zoneDayAndTime } from './echarts.tsx';

const day = (month: number, date: number) =>
  new Date(2025, month, date).getTime();

// Two times of day on January 30th, and one on February 2nd, three days later
const DATA = {
  cells: [
    { x: day(0, 30), y: 0, value: -2 },
    { x: day(0, 30), y: 1, value: 4 },
    { x: day(1, 2), y: 1, value: 1 },
  ],
  categories: ['09:00', '18:30'],
  symbol: 'SIM',
};

type Option = {
  tooltip: { formatter: (p: { value: [number, number, number] }) => string };
  xAxis: {
    data: number[];
    axisLabel: {
      interval: (index: number, day: string) => boolean;
      formatter: (day: string) => string;
    };
  };
  yAxis: { data: string[]; inverse: boolean };
  aria: { enabled: boolean; label: { description: string } };
  visualMap: { min: number; max: number; inRange: { color: string[] } };
  series: { data: unknown[] }[];
};

describe('daysOf', () => {
  it('gives every day from the first to the last', () => {
    expect(daysOf(DATA.cells)).toEqual([
      day(0, 30),
      day(0, 31),
      day(1, 1),
      day(1, 2),
    ]);
    expect(daysOf([])).toEqual([]);
  });

  it('takes a long series, which Math.min(...xs) runs out of stack on', () => {
    // Two years of 5-minute cells, from January 1st, 2025, the last on the 2nd of the third year
    const cells = Array.from({ length: 210_000 }, (_, index) => ({
      x: day(0, 1 + Math.floor(index / 288)),
      y: index % 288,
      value: index,
    }));
    const days = daysOf(cells);
    expect(days[0]).toBe(day(0, 1));
    expect(days.at(-1)).toBe(cells.at(-1)!.x);
    const option = timeseriesHeatmapOption(
      { cells, categories: [], symbol: 'SIM' },
      {}
    ) as unknown as Option;
    expect(option.visualMap).toMatchObject({ min: 0, max: 209_999 });
  });
});

describe('zoneDayAndTime', () => {
  it("places a time on its day and time of day in the chosen time zone, past UTC's midnight", async () => {
    // 20:30 on Oct 28 UTC: 05:30 on Oct 29 in Tokyo, a day that starts at 15:00 on Oct 28 UTC
    const evening = new Date(Date.UTC(2026, 9, 28, 20, 30));
    try {
      await chooseLocale({ ...ENGLISH, timeZone: 'Asia/Tokyo' });
      expect(zoneDayAndTime(evening)).toEqual({
        day: Date.UTC(2026, 9, 28, 15),
        time: '05:30',
      });
    } finally {
      await chooseLocale(ENGLISH);
    }
  });

  it("places a time in the browser's time zone while it's Automatic", () => {
    const evening = new Date(Date.UTC(2026, 9, 28, 20, 30));
    expect(zoneDayAndTime(evening)).toEqual({
      day: new Date(evening.toDateString()).getTime(),
      time: evening.toTimeString().substring(0, 5),
    });
  });
});

describe('daysOf in a chosen time zone', () => {
  it("steps by the chosen time zone's days, over a change of its clocks", async () => {
    try {
      await chooseLocale({ ...ENGLISH, timeZone: 'America/New_York' });
      // The starts of Oct 31, Nov 1, the day New York's clocks go back, and Nov 2 there
      const days = [
        Date.UTC(2026, 9, 31, 4),
        Date.UTC(2026, 10, 1, 4),
        Date.UTC(2026, 10, 2, 5),
      ];
      expect(daysOf([{ x: days[0]! }, { x: days[2]! }])).toEqual(days);
      const option = timeseriesHeatmapOption(
        {
          cells: [{ x: days[0]!, y: 0, value: 1 }],
          categories: ['20:00'],
          symbol: 'SIM',
        },
        {}
      ) as unknown as Option;
      expect(option.xAxis.axisLabel.formatter(String(days[0]))).toBe('Oct');
      expect(option.tooltip.formatter({ value: [0, 0, 1] })).toContain(
        '31 Oct, 2026'
      );
    } finally {
      await chooseLocale(ENGLISH);
    }
  });
});

describe('timeseriesHeatmapOption', () => {
  it('draws a column for each day and a row for each time of day, the earliest on top', () => {
    const option = timeseriesHeatmapOption(DATA, {}) as unknown as Option;
    expect(option.xAxis.data).toHaveLength(4);
    expect(option.yAxis).toMatchObject({
      data: ['09:00', '18:30'],
      inverse: true,
    });
    expect(option.series[0]!.data).toEqual([
      [0, 0, -2],
      [0, 1, 4],
      [3, 1, 1],
    ]);
  });

  it('labels the month where it starts', () => {
    const { axisLabel, data } = (
      timeseriesHeatmapOption(DATA, {}) as unknown as Option
    ).xAxis;
    const shown = data.filter((value, index) =>
      axisLabel.interval(index, `${value}`)
    );
    expect(shown.map((value) => axisLabel.formatter(`${value}`))).toEqual([
      'Jan',
      'Feb',
    ]);
  });

  it("colors within the values on the Highcharts widget's blue to red axis, or the Config's", () => {
    const option = timeseriesHeatmapOption(DATA, {}) as unknown as Option;
    expect(option.visualMap).toMatchObject({ min: -2, max: 4 });
    // Its uneven stops blended at eleven even places, white in the middle
    const colors = option.visualMap.inRange.color;
    expect(colors).toHaveLength(11);
    expect(colors[0]).toBe('#352de7');
    expect(colors[5]).toBe('rgba(255,255,255,1)');
    expect(colors[10]).toBe('rgba(227,23,23,1)');
    const config = timeseriesHeatmapOption(DATA, {
      colorAxis: { min: -5, max: 5, minColor: '#000000', maxColor: '#ffffff' },
    }) as unknown as Option;
    expect(config.visualMap).toMatchObject({ min: -5, max: 5 });
    expect(config.visualMap.inRange.color).toEqual(
      evenColors([
        [0, '#000000'],
        [1, '#ffffff'],
      ])
    );
  });

  it('has no color bar without values, unless the Config gives its bounds', () => {
    const empty = { ...DATA, cells: [] };
    const showOf = (config: unknown) =>
      (timeseriesHeatmapOption(empty, config) as unknown as { visualMap: { show: boolean } })
        .visualMap.show;
    expect(showOf({})).toBe(false);
    expect(showOf({ colorAxis: { min: 0, max: 10 } })).toBe(true);
    expect(
      (timeseriesHeatmapOption(DATA, {}) as unknown as { visualMap: { show: boolean } })
        .visualMap.show
    ).toBe(true);
  });

  it("has the dark card's grey for its white stops on a dark card, as the Heatmap does", () => {
    const dark = '#2e2e2e';
    const grey = neutralOn(['#ffffff'], dark)[0];
    const option = timeseriesHeatmapOption(DATA, {}, dark) as unknown as Option;
    const colors = option.visualMap.inRange.color;
    expect(colors[5]).toBe(grey);
    expect(colors[0]).toBe('#352de7');
    expect(colors[10]).toBe('rgba(227,23,23,1)');
    // A Config's white stop too
    const config = timeseriesHeatmapOption(
      DATA,
      { colorAxis: { stops: [[0, '#0000ff'], [0.5, '#ffffff'], [1, '#ff0000']] } },
      dark
    ) as unknown as Option;
    expect(config.visualMap.inRange.color).toEqual(['#0000ff', grey, '#ff0000']);
  });

  it("heads the tooltip with the symbol, and gives the cell's day and value", () => {
    const option = timeseriesHeatmapOption(DATA, {}) as unknown as Option;
    expect(option.tooltip.formatter({ value: [3, 1, 1] })).toBe(
      'SIM<br/>2 Feb, 2025<br/><b>1</b>'
    );
  });

  it('describes its times of day, its days as dates, its values and its blank cells to a screen reader', () => {
    const option = timeseriesHeatmapOption(DATA, {}) as unknown as Option;
    expect(option.aria.enabled).toBe(true);
    expect(option.aria.label.description).toBe(
      'Heatmap with 2 rows, from 09:00 to 18:30, and 4 columns, from 30 Jan, 2025 to 2 Feb, 2025.' +
        ' Its values range from -2 to 4. 5 cells have no value.'
    );
    const empty = timeseriesHeatmapOption(
      { cells: [], categories: [], symbol: 'SIM' },
      {}
    ) as unknown as Option;
    expect(empty.aria.label.description).toBe('Heatmap with no data.');
  });
});
