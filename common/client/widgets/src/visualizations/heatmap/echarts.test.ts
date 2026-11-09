import { HeatmapChart } from 'echarts/charts';
import {
  GridComponent,
  TooltipComponent,
  VisualMapComponent,
} from 'echarts/components';
import { init, use } from 'echarts/core';
import { SVGRenderer } from 'echarts/renderers';
import { chooseLocale, ENGLISH } from '@microquant/model/core/i18n/locale';
import { afterEach, describe, expect, it } from 'vitest';

import { echartsTheme, type ChartLook } from '../../shared/chart-theme.ts';
import { cellLabelColors } from '../../shared/utils/heatmap-utils.ts';
import { evenColors, heatmapData, heatmapOption, widestOf } from './echarts.tsx';

use([
  HeatmapChart,
  GridComponent,
  TooltipComponent,
  VisualMapComponent,
  SVGRenderer,
]);

const LOOK: ChartLook = {
  colors: ['#111111'],
  colorAxis: ['#0000ff', '#ffffff', '#ff0000'],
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

const DATA = {
  columns: ['EUR', 'USD'],
  rows: ['2024', '2025'],
  cells: [
    [0, 0, 0.5],
    [0, 1, -0.25],
    [1, 0, NaN],
    [1, 1, 1],
  ] as [number, number, unknown][],
};

type Option = {
  xAxis: { data: string[] };
  yAxis: { data: string[]; inverse: boolean };
  visualMap: { min: number; max: number; inRange?: unknown }[];
  series: {
    data: unknown[];
    label: {
      show: boolean;
      textBorderWidth?: number;
      formatter: (p: { value: unknown[] }) => string;
    };
    labelLayout?: unknown;
  }[];
};

describe('heatmapOption', () => {
  it("describes its rows, columns and values to a screen reader, not ECharts' cell indexes", () => {
    const option = heatmapOption(DATA, {}, LOOK) as unknown as {
      aria: { enabled: boolean; label: { description: string } };
    };
    expect(option.aria.enabled).toBe(true);
    expect(option.aria.label.description).toBe(
      'Heatmap with 2 rows, from 2024 to 2025, and 2 columns, from EUR to USD.' +
        ' Its values range from -0.25 to 1. 1 cell has no value.'
    );
  });

  it('draws each cell by its column and row, the first row on top, within the values', () => {
    const option = heatmapOption(DATA, {}, LOOK) as unknown as Option;
    expect(option.xAxis.data).toEqual(['EUR', 'USD']);
    expect(option.yAxis).toMatchObject({
      data: ['2024', '2025'],
      inverse: true,
    });
    expect(option.visualMap[0]).toMatchObject({ min: -0.25, max: 1 });
    // The theme's color axis colors the cells (chart-theme.ts)
    expect(option.visualMap[0]!.inRange).toBeUndefined();
    // A missing value leaves its cell empty
    expect(option.series[0]!.data).toEqual([
      [0, 0, 0.5],
      [0, 1, -0.25],
      [1, 0, '-'],
      [1, 1, 1],
    ]);
    expect(option.series[0]!.label.show).toBe(false);
  });

  it('takes a long series, which Math.min(...values) runs out of stack on', () => {
    // 500 rows of 400 columns
    const cells = Array.from(
      { length: 200_000 },
      (_, index) =>
        [index % 400, Math.floor(index / 400), index - 100_000] as [
          number,
          number,
          unknown,
        ]
    );
    const option = heatmapOption(
      { columns: [], rows: [], cells },
      {},
      LOOK
    ) as unknown as Option;
    expect(option.visualMap[0]).toMatchObject({ min: -100_000, max: 99_999 });
  });

  it("takes the Config's color axis bounds and data labels", () => {
    const option = heatmapOption(
      DATA,
      {
        colorAxis: { min: -1, max: 1 },
        plotOptions: {
          series: {
            dataLabels: { enabled: true, format: '{point.value:.2f}' },
          },
        },
      },
      LOOK
    ) as unknown as Option;
    expect(option.visualMap[0]).toMatchObject({ min: -1, max: 1 });
    expect(option.series[0]!.label.show).toBe(true);
    expect(option.series[0]!.label.formatter({ value: [0, 1, -0.25] })).toBe(
      '-0.25'
    );
  });

  it("writes the data labels' format in the chosen formats", async () => {
    await chooseLocale({ ...ENGLISH, formats: 'de-DE' });
    try {
      const option = heatmapOption(
        DATA,
        { plotOptions: { series: { dataLabels: { enabled: true, format: '{point.value:.1f}' } } } },
        LOOK
      ) as unknown as Option;
      expect(option.series[0]!.label.formatter({ value: [0, 1, 3.25] })).toBe('3,3');
      expect(option.series[0]!.label.formatter({ value: [0, 1, 1234.5] })).toBe('1.234,5');
    } finally {
      await chooseLocale(ENGLISH);
    }
  });

  it("colors the cells on the Config's color axis, and labels them in the first series' format", () => {
    const option = heatmapOption(
      DATA,
      {
        colorAxis: {
          stops: [
            [0, '#8B0000'],
            [0.5, '#fff'],
            [1, '#013220'],
          ],
        },
        series: [
          {
            dataLabels: {
              enabled: true,
              format: '{(multiply point.value 100):.2f}',
            },
          },
        ],
      },
      LOOK
    ) as unknown as Option;
    expect(option.visualMap[0]!.inRange).toEqual({
      color: ['#8B0000', '#fff', '#013220'],
    });
    expect(option.series[0]!.label.formatter({ value: [0, 1, -0.25] })).toBe(
      '-25.00'
    );
  });
});

describe('the data labels', () => {
  // A cell near the color axis's light end, one at its dark end, and one without a value
  const labelled = (look: ChartLook, dataLabels: object = {}) =>
    heatmapOption(
      {
        columns: ['EUR'],
        rows: ['2024', '2025', '2026'],
        cells: [
          [0, 0, 0.1],
          [0, 1, 1],
          [0, 2, null],
        ],
      },
      {
        colorAxis: {
          min: 0,
          max: 1,
          stops: [
            [0, '#ffe8e8'],
            [1, '#8B0000'],
          ],
        },
        plotOptions: {
          series: { dataLabels: { enabled: true, ...dataLabels } },
        },
      },
      look
    ) as unknown as Option;

  it("are in the app's font at weight 500 and 12px, the scheme's dark text on a light cell and white with a dark contour on a dark one, as Highcharts'", () => {
    const option = labelled(LOOK);
    expect(option.series[0]!.label).toMatchObject({
      fontFamily: 'Geist',
      fontSize: 12,
      fontWeight: 500,
    });
    // No outline but the white's contour
    expect(option.series[0]!.label).not.toHaveProperty('textBorderWidth');
    expect(option.series[0]!.data).toEqual([
      { value: [0, 0, 0.1], label: { color: '#2e2e2e' } },
      {
        value: [0, 1, 1],
        label: {
          color: '#ffffff',
          textBorderColor: cellLabelColors('#8b0000', LOOK).contour,
          textBorderWidth: 2,
        },
      },
      // A missing value has no label
      [0, 2, '-'],
    ]);
    expect(option.series[0]!.labelLayout).toBeTypeOf('function');
  });

  it("take the dark scheme's dark text, its card's color, on a light cell", () => {
    const dark = { ...LOOK, text: '#ffffff', background: '#222e34' };
    const [light, deep] = labelled(dark).series[0]!.data as {
      label: { color: string };
    }[];
    expect(light!.label.color).toBe('#222e34');
    expect(deep!.label.color).toBe('#ffffff');
  });

  it("keep the Config's own color, size and weight", () => {
    const option = labelled(LOOK, {
      color: '#123456',
      style: { fontSize: '14px', fontWeight: 'bold' },
    });
    expect(option.series[0]!.label).toMatchObject({
      color: '#123456',
      fontSize: 14,
      fontWeight: 'bold',
    });
    expect(option.series[0]!.data).toEqual([
      [0, 0, 0.1],
      [0, 1, 1],
      [0, 2, '-'],
    ]);
    expect(option.series[0]!.labelLayout).toBeUndefined();
  });
});

describe('evenColors', () => {
  it('keeps evenly placed stops, and blends uneven ones at even places', () => {
    expect(
      evenColors([
        [0, '#000000'],
        [1, '#ffffff'],
      ])
    ).toEqual(['#000000', '#ffffff']);
    const colors = evenColors([
      [0.2, 'rgba(0,0,0,1)'],
      [0.6, 'rgba(200,200,200,1)'],
    ]);
    expect(colors).toHaveLength(11);
    expect(colors[0]).toBe('rgba(0,0,0,1)');
    expect(colors[4]).toBe('rgba(100,100,100,1)');
    expect(colors[10]).toBe('rgba(200,200,200,1)');
  });
});

describe('the Heatmap drawn', () => {
  // The option drawn as SVG without a page, with the components the widget uses
  const draw = (option: unknown, width = 600, height = 900) => {
    const chart = init(null, echartsTheme(LOOK), {
      renderer: 'svg',
      ssr: true,
      width,
      height,
    });
    chart.setOption(option as Record<string, unknown>);
    const svg = chart.renderToSVGString();
    chart.dispose();
    return svg;
  };
  // A text's vertical place in the SVG: its translation's, plus its own offset
  const yOf = (svg: string, text: string) => {
    const element = [...svg.matchAll(/<text[^>]*>([^<]*)</g)].find(
      ([, content]) => content == text
    )![0];
    const offset = / y="([\d.-]+)"/.exec(element)?.[1] ?? '0';
    const at = /translate\([\d.-]+ ([\d.-]+)\)/.exec(element)![1]!;
    return Number(at) + Number(offset);
  };

  it('names every column, slanted past a few, and has its high end on top', () => {
    const columns = Array.from({ length: 18 }, (_, i) => `T${i + 10}`);
    const data = {
      columns,
      rows: columns,
      cells: columns.flatMap((_, x) =>
        columns.map((_, y): [number, number, unknown] => [
          x,
          y,
          x == y ? 1 : -0.5,
        ])
      ),
    };
    const option = heatmapOption(
      data,
      { colorAxis: { min: -1, max: 1 } },
      LOOK
    ) as unknown as {
      xAxis: {
        axisLabel: { interval: number; rotate: number; hideOverlap: boolean };
      };
    };
    expect(option.xAxis.axisLabel).toEqual({
      interval: 0,
      rotate: 45,
      hideOverlap: true,
    });
    const svg = draw(option);
    for (const name of columns)
      // Each on the x axis and the y axis
      expect(svg.split(`>${name}<`).length - 1, name).toBe(2);
    expect(yOf(svg, '1')).toBeLessThan(yOf(svg, '-1'));
    // A few columns stay level
    const few = heatmapOption(DATA, {}, LOOK) as unknown as {
      xAxis: { axisLabel: { rotate: number } };
    };
    expect(few.xAxis.axisLabel.rotate).toBe(0);
  });

  it('has no color bar without values, unless the Config gives its bounds', () => {
    const blanks = {
      columns: ['a', 'b'],
      rows: ['x', 'y'],
      cells: [
        [0, 0, null],
        [1, 1, 'NaN'],
      ] as [number, number, unknown][],
    };
    const empty = { columns: ['a'], rows: [], cells: [] };
    for (const data of [blanks, empty]) {
      const option = heatmapOption(data, {}, LOOK) as unknown as {
        visualMap: { show?: boolean }[];
      };
      expect(option.visualMap[0]!.show).toBe(false);
      // Neither of the made-up bounds, 0 and 1, is drawn
      expect(draw(option, 600, 400)).not.toMatch(/>[01]</);
    }
    const bounded = heatmapOption(
      blanks,
      { colorAxis: { min: -1, max: 1 } },
      LOOK
    ) as unknown as { visualMap: { show?: boolean }[] };
    expect(bounded.visualMap[0]!.show).toBe(true);
    const drawn = heatmapOption(DATA, {}, LOOK) as unknown as {
      visualMap: { show?: boolean }[];
    };
    expect(drawn.visualMap[0]!.show).toBe(true);
  });

  it('shortens its color bar on a short chart, so that the bar and both bounds stay on it', () => {
    const data = {
      columns: ['a', 'b'],
      rows: ['A', 'B'],
      cells: [
        [0, 0, 0.25],
        [0, 1, 1],
        [1, 0, 2],
        [1, 1, 9.75],
      ] as [number, number, unknown][],
    };
    for (const height of [100, 120, 150, 180, 200, 250, 269, 270, 400]) {
      const svg = draw(heatmapOption(data, {}, LOOK), 500, height);
      // Each bound's middle, with half a line of text around it
      expect(yOf(svg, '9.75') - 8, `${height}`).toBeGreaterThanOrEqual(0);
      expect(yOf(svg, '0.25') + 8, `${height}`).toBeLessThanOrEqual(height);
    }
    // A tall chart keeps the whole bar: its bounds 236 px apart
    const tall = draw(heatmapOption(data, {}, LOOK), 500, 400);
    expect(yOf(tall, '0.25') - yOf(tall, '9.75')).toBe(236);
    // And gets it back when it grows again
    const chart = init(null, echartsTheme(LOOK), {
      renderer: 'svg',
      ssr: true,
      width: 500,
      height: 400,
    });
    chart.setOption(heatmapOption(data, {}, LOOK) as Record<string, unknown>);
    const length = () =>
      (
        chart.getOption() as { visualMap: { itemHeight: number }[] }
      ).visualMap[0]!.itemHeight;
    chart.resize({ height: 150 });
    expect(length()).toBe(80);
    chart.resize({ height: 400 });
    expect(length()).toBe(200);
    chart.dispose();
  });

  it('leaves out the column names that would overlap, when there are too many for the width', () => {
    const named = (count: number) => {
      const columns = Array.from({ length: count }, (_, i) => `column_${i}`);
      return {
        columns,
        rows: ['A', 'B'],
        cells: columns.flatMap((_, x) =>
          [0, 1].map((y): [number, number, unknown] => [x, y, x + y])
        ),
      };
    };
    const shown = (count: number) =>
      draw(heatmapOption(named(count), {}, LOOK), 600, 400).match(
        />column_\d+</g
      )?.length ?? 0;
    // A few still show every name
    expect(shown(8)).toBe(8);
    // 120 slanted names, about 4 px apart across the plot, would overlap: some show, not all
    const many = shown(120);
    expect(many).toBeGreaterThan(5);
    expect(many).toBeLessThan(40);
  });

  it("hatches a cell without a value, apart from the color axis, in the lines' color", () => {
    const option = heatmapOption(DATA, {}, LOOK) as unknown as {
      visualMap: { seriesIndex: number }[];
      series: { data: unknown[]; silent?: boolean }[];
    };
    expect(option.visualMap.map(({ seriesIndex }) => seriesIndex)).toEqual([
      0, 1,
    ]);
    expect(option.series[1]).toMatchObject({ data: [[1, 0, 0]], silent: true });
    expect(draw(option)).toMatch(
      /<pattern[\s\S]*stroke="#dee2e6"|<pattern[\s\S]*fill="#dee2e6"/
    );
  });

  it("puts a white on the Config's color axis on the dark card as a grey", () => {
    const dark = { ...LOOK, background: '#222e34' };
    const option = heatmapOption(
      DATA,
      {
        colorAxis: {
          stops: [
            [0, '#c0392b'],
            [0.5, '#ffffff'],
            [1, '#2e6da4'],
          ],
        },
      },
      dark
    ) as unknown as Option;
    expect(option.visualMap[0]!.inRange).toEqual({
      color: ['#c0392b', '#2b2b2b', '#2e6da4'],
    });
  });

  it('sizes every label alike, at 12px where the cells have room, 10px where only that fits, and none in smaller cells', () => {
    const names = ['A', 'B', 'C', 'D', 'E', 'F'];
    const option = heatmapOption(
      {
        columns: names,
        rows: names,
        cells: names.flatMap((_, x) =>
          names.map((_, y): [number, number, unknown] => [x, y, (x - y) / 5])
        ),
      },
      {
        colorAxis: { min: -1, max: 1 },
        plotOptions: {
          series: {
            dataLabels: { enabled: true, format: '{point.value:.2f}' },
          },
        },
      },
      LOOK
    );
    // The labels' sizes, by the values drawn
    const sizesOf = (svg: string) =>
      new Set(
        [...svg.matchAll(/<text[^>]*font-size:(\d+)px[^>]*>-?\d\.\d\d</g)].map(
          ([, size]) => Number(size)
        )
      );
    expect(sizesOf(draw(option, 600, 400))).toEqual(new Set([12]));
    expect(sizesOf(draw(option, 300, 200))).toEqual(new Set([10]));
    expect(sizesOf(draw(option, 160, 120))).toEqual(new Set());
  });
});

describe('widestOf', () => {
  it('gives the widest width, measuring each different text once', () => {
    const measured: string[] = [];
    const width = (text: string) => {
      measured.push(text);
      return text.length;
    };
    expect(widestOf(['1.00', '-12,345.67', '2', '1.00'], width)).toBe(10);
    expect(measured).toEqual(['1.00', '-12,345.67', '2']);
    expect(widestOf([], width)).toBe(0);
  });

  it("measures a 400 by 400 matrix's labels without running out of stack", () => {
    const texts = Array.from({ length: 160_000 }, (_, i) => `${i}`);
    expect(widestOf(texts, (text) => text.length)).toBe(6);
  });
});

describe('heatmapData', () => {
  const zone = process.env.TZ;
  afterEach(async () => {
    process.env.TZ = zone;
    await chooseLocale(ENGLISH);
  });

  it("labels a date index's rows by their days, and a datetime's in the chosen time zone, west of UTC", async () => {
    process.env.TZ = 'America/New_York';
    const dates = [5, 6].map((day) => new Date(Date.UTC(2026, 0, day)));
    expect(
      heatmapData(
        [
          { name: 'Day', type: 'date', values: dates, isIndex: true },
          { name: 'EUR', type: 'float', values: [1, 2] },
        ],
        [['', '']]
      ).rows
    ).toEqual(['Jan 05 2026, 00:00:00', 'Jan 06 2026, 00:00:00']);

    await chooseLocale({ ...ENGLISH, timeZone: 'Asia/Tokyo' });
    expect(
      heatmapData(
        [
          { name: 'Time', type: 'datetime', values: dates, isIndex: true },
          { name: 'Desk', type: 'str', values: ['A', 'B'], isIndex: true },
          { name: 'EUR', type: 'float', values: [1, 2] },
        ],
        [['Time', 'YYYY-MM-DD HH:mm']]
      ).rows
    ).toEqual(['2026-01-05 09:00,A', '2026-01-06 09:00,B']);
  });
});
