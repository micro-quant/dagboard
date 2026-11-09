import { describe, expect, test } from 'vitest';

import type { TableType } from '../types/LatestWidgetConfig.ts';
import { RenderingError } from '../types/RenderingError.ts';
import {
  DEFAULT_TIMESERIES_ID_COL_REGEXP,
  filterTimeseries,
  getTrendLine,
  legendName,
  seriesToRegressionData,
  seriesToTimeseriesChartData,
  seriesToTimeseriesWithAdditionalData,
  seriesToTimeseriesWithSymbolMappedChartData,
  stockChartAdditionalLines,
  timeSeriesToLargeHeatmapData,
  valueByFieldByTimestampBySymbolToMultipleSeriesData,
  valueByFieldByTimestampBySymbolToOHLCData,
  type TimeSeriesIdColMapping,
} from './timeseries-util.ts';

// Protobuf JSON sends NaN floats as the string 'NaN', and the wire decoder keeps it
const WIRE_NAN = 'NaN' as unknown as number;
// and the infinities as the strings 'Infinity' and '-Infinity'
const WIRE_INFINITY = 'Infinity' as unknown as number;
const WIRE_MINUS_INFINITY = '-Infinity' as unknown as number;
// The reader gives null for an element the wire's null mask marks
const MISSING = null as unknown as number;
const NO_ID = null as unknown as string;

const T0 = Date.UTC(2024, 0, 1);
const T1 = Date.UTC(2024, 0, 2);
const T2 = Date.UTC(2024, 0, 3);

function timeseries(rows: [number | null, string, number][]): TableType {
  return [
    {
      name: 'timestamp',
      type: 'date',
      isIndex: true,
      values: rows.map(([t]) =>
        t == null ? (t as unknown as Date) : new Date(t)
      ),
    },
    {
      name: 'id',
      type: 'str',
      isIndex: true,
      values: rows.map(([, id]) => id),
    },
    { name: '', type: 'float', values: rows.map(([, , value]) => value) },
  ];
}

const idColMapping: TimeSeriesIdColMapping = {
  groupRegExp: DEFAULT_TIMESERIES_ID_COL_REGEXP,
  additionalLines: ['sma'],
  open: 'open',
  high: 'high',
  low: 'low',
  close: 'close',
};

describe('seriesToTimeseriesWithAdditionalData', () => {
  test('leaves out the points where the line is NaN', () => {
    const series = timeseries([
      [T0, 'AAPL.close', 100],
      [T0, 'AAPL.sma', WIRE_NAN],
      [T1, 'AAPL.close', 101],
      [T1, 'AAPL.sma', NaN],
      [T2, 'AAPL.close', 102],
      [T2, 'AAPL.sma', 101.5],
    ]);

    expect(
      seriesToTimeseriesWithAdditionalData(series, 'sma', idColMapping)
    ).toEqual([{ name: 'AAPL', data: [[T2, 101.5]] }]);
  });
});

describe("a Stock Chart's additional lines", () => {
  // AAPL around 100 and MSFT around 400, with their candles and their average
  const series = timeseries(
    (
      [
        ['AAPL', 100],
        ['MSFT', 400],
      ] as const
    ).flatMap(([symbol, price]) =>
      [T0, T1].flatMap((t, day): [number, string, number][] => [
        [t, `${symbol}.open`, price + day + 1],
        [t, `${symbol}.high`, price + day + 2],
        [t, `${symbol}.low`, price + day + 3],
        [t, `${symbol}.close`, price + day + 4],
        [t, `${symbol}.sma`, price + day + 5],
      ])
    )
  );

  test("are the shown symbol's", () => {
    const msft = [
      {
        name: 'sma',
        data: [
          [T0, 405],
          [T1, 406],
        ],
      },
    ];
    expect(
      stockChartAdditionalLines(series, ['sma'], idColMapping, ['1'])
    ).toEqual(msft);
    expect(
      stockChartAdditionalLines(series, ['sma'], idColMapping, ['msft'])
    ).toEqual(msft);
    expect(
      seriesToTimeseriesWithSymbolMappedChartData(
        series,
        idColMapping,
        valueByFieldByTimestampBySymbolToOHLCData,
        ['1']
      ).map(({ name }) => name)
    ).toEqual(['MSFT']);
  });

  test("are each shown symbol's, named by the symbol", () => {
    expect(stockChartAdditionalLines(series, ['sma'], idColMapping)).toEqual([
      {
        name: 'AAPL sma',
        data: [
          [T0, 105],
          [T1, 106],
        ],
      },
      {
        name: 'MSFT sma',
        data: [
          [T0, 405],
          [T1, 406],
        ],
      },
    ]);
  });

  test('keep their name, and no points, for a field no symbol has', () => {
    expect(
      stockChartAdditionalLines(series, ['ema'], idColMapping, ['0'])
    ).toEqual([{ name: 'ema', data: [] }]);
  });
});

describe('valueByFieldByTimestampBySymbolToOHLCData', () => {
  test('leaves out the candles with a NaN open, high, low or close', () => {
    const series = timeseries([
      [T0, 'AAPL.open', 10],
      [T0, 'AAPL.high', WIRE_NAN],
      [T0, 'AAPL.low', 9],
      [T0, 'AAPL.close', 10.5],
      [T1, 'AAPL.open', 10.5],
      [T1, 'AAPL.high', 11],
      [T1, 'AAPL.low', 10],
      [T1, 'AAPL.close', NaN],
      [T2, 'AAPL.open', 11],
      [T2, 'AAPL.high', 12],
      [T2, 'AAPL.low', 10.5],
      [T2, 'AAPL.close', 11.5],
      [T2, 'AAPL.sma', WIRE_NAN],
    ]);

    expect(
      seriesToTimeseriesWithSymbolMappedChartData(
        series,
        idColMapping,
        valueByFieldByTimestampBySymbolToOHLCData,
        ['0']
      )
    ).toEqual([{ name: 'AAPL', data: [[T2, 11, 12, 10.5, 11.5]] }]);
  });

  // Two days of candles whose fields have the given names, in open, high, low, close order
  const candlesOf = (
    [open, high, low, close]: string[],
    settings: Record<string, string>
  ) =>
    seriesToTimeseriesWithSymbolMappedChartData(
      timeseries([
        [T0, `AAPL.${open}`, 10],
        [T0, `AAPL.${high}`, 12],
        [T0, `AAPL.${low}`, 9],
        [T0, `AAPL.${close}`, 11],
        [T1, `AAPL.${open}`, 11],
        [T1, `AAPL.${high}`, 13],
        [T1, `AAPL.${low}`, 10],
        [T1, `AAPL.${close}`, 12],
      ]),
      { ...idColMapping, ...settings },
      valueByFieldByTimestampBySymbolToOHLCData
    );
  const candles = [
    {
      name: 'AAPL',
      data: [
        [T0, 10, 12, 9, 11],
        [T1, 11, 13, 10, 12],
      ],
    },
  ];

  test('reads the fields its settings name', () => {
    expect(
      candlesOf(['Open', 'High', 'Low', 'Close'], {
        open: 'Open',
        high: 'High',
        low: 'Low',
        close: 'Close',
      })
    ).toEqual(candles);
    expect(
      candlesOf(['o', 'h', 'l', 'c'], {
        open: 'o',
        high: 'h',
        low: 'l',
        close: 'c',
      })
    ).toEqual(candles);
    expect(
      candlesOf(['open', 'high', 'low', 'close'], {
        open: 'close',
        close: 'open',
      })
    ).toEqual([
      {
        name: 'AAPL',
        data: [
          [T0, 11, 12, 9, 10],
          [T1, 12, 13, 10, 11],
        ],
      },
    ]);
  });

  test('reads the fields its settings match as regular expressions', () => {
    expect(
      candlesOf(['Open', 'High', 'Low', 'Close'], {
        open: '^[Oo]pen$',
        high: '^[Hh]igh$',
        low: '^[Ll]ow$',
        close: '^[Cc]lose$',
      })
    ).toEqual(candles);
  });

  test('prefers the field a setting names to one it only matches', () => {
    // "o" as a regular expression matches "close" too
    expect(
      candlesOf(['close', 'h', 'l', 'o'], {
        open: 'close',
        high: 'h',
        low: 'l',
        close: 'o',
      })
    ).toEqual(candles);
  });

  test('names the setting that is not a valid regular expression', () => {
    expect(() =>
      candlesOf(['Open', 'High', 'Low', 'Close'], { open: '(' })
    ).toThrow(
      expect.objectContaining({
        renderMsg: expect.stringMatching(/^The Open Field setting/),
      })
    );
  });
});

describe('a line', () => {
  test('keeps its points in time order, 1970-01-01 among them', () => {
    // An object lists 0, 1970-01-01's timestamp, before its other keys
    const years = [1969, 1970, 1971].map((year) => Date.UTC(year, 0, 1));
    const series = timeseries(years.map((t, i) => [t, 'Each year', i]));
    expect(seriesToTimeseriesChartData(series, '{symbol}')[0]!.data).toEqual(
      years.map((t, i) => [t, i])
    );
    const stock = timeseries(years.map((t, i) => [t, 'X.sma', i]));
    expect(
      seriesToTimeseriesWithAdditionalData(stock, 'sma', idColMapping)
    ).toEqual([{ name: 'X', data: years.map((t, i) => [t, i]) }]);
  });
});

describe('a fan chart', () => {
  const fanMapping: TimeSeriesIdColMapping = {
    groupRegExp: DEFAULT_TIMESERIES_ID_COL_REGEXP,
    main: 'main',
    up: 'up',
    down: 'down',
  };
  const fan = (times: number[]) =>
    seriesToTimeseriesWithSymbolMappedChartData(
      timeseries(
        times.flatMap((t, i): [number, string, number][] => [
          [t, 'X.main', i],
          [t, 'X.up', i + 1],
          [t, 'X.down', i - 1],
        ])
      ),
      fanMapping,
      valueByFieldByTimestampBySymbolToMultipleSeriesData
    );
  const timesOf = (series: Record<string, (number | string)[][]>[]) =>
    series.map(({ data }) => data!.map(([t]) => t));

  test('draws its line and band in time order, whatever the rows order', () => {
    const series = fan([T2, T0, T1]);
    expect(timesOf(series)).toEqual([
      [T0, T1, T2],
      [T0, T1, T2],
    ]);
    expect(series[0]!.data).toEqual([
      [T0, 1],
      [T1, 2],
      [T2, 0],
    ]);
    expect(series[1]!.data).toEqual([
      [T0, 2, 0],
      [T1, 3, 1],
      [T2, 1, -1],
    ]);
  });

  test("draws each symbol's bands after its line, named by the symbol", () => {
    // AAPL around 10 and MSFT around 110, each with two bands
    const series = seriesToTimeseriesWithSymbolMappedChartData(
      timeseries(
        (
          [
            ['AAPL', 10],
            ['MSFT', 110],
          ] as const
        ).flatMap(([symbol, price]) =>
          [T0, T1].flatMap((t, day): [number, string, number][] => [
            [t, `${symbol}.main`, price + day],
            [t, `${symbol}.up1`, price + day + 1],
            [t, `${symbol}.down1`, price + day - 1],
            [t, `${symbol}.up2`, price + day + 2],
            [t, `${symbol}.down2`, price + day - 2],
          ])
        )
      ),
      fanMapping,
      valueByFieldByTimestampBySymbolToMultipleSeriesData
    );
    expect(series.map(({ name, data }) => ({ name, data }))).toEqual([
      {
        name: 'AAPL',
        data: [
          [T0, 10],
          [T1, 11],
        ],
      },
      {
        name: 'AAPL 1σ',
        data: [
          [T0, 11, 9],
          [T1, 12, 10],
        ],
      },
      {
        name: 'AAPL 2σ',
        data: [
          [T0, 12, 8],
          [T1, 13, 9],
        ],
      },
      {
        name: 'MSFT',
        data: [
          [T0, 110],
          [T1, 111],
        ],
      },
      {
        name: 'MSFT 1σ',
        data: [
          [T0, 111, 109],
          [T1, 112, 110],
        ],
      },
      {
        name: 'MSFT 2σ',
        data: [
          [T0, 112, 108],
          [T1, 113, 109],
        ],
      },
    ]);
  });

  test("keeps one symbol's band names", () => {
    expect(fan([T0, T1]).map(({ name }) => name)).toEqual(['X', 'σ']);
  });

  test('keeps 1970-01-01 in time order', () => {
    const years = [1969, 1970, 1971].map((year) => Date.UTC(year, 0, 1));
    expect(timesOf(fan(years))).toEqual([years, years]);
  });

  test('has no series for a series with no rows, but names a pattern that rows miss', () => {
    expect(fan([])).toEqual([]);
    expect(() =>
      seriesToTimeseriesWithSymbolMappedChartData(
        timeseries([[T0, 'X.close', 1]]),
        fanMapping,
        valueByFieldByTimestampBySymbolToMultipleSeriesData
      )
    ).toThrow(RenderingError);
  });
});

describe('a regression', () => {
  const y = timeseries([
    [T0, 'Y', 1],
    [T1, 'Y', 2],
  ]);
  const x = timeseries([
    [T0, 'X', 10],
    [T1, 'X', 20],
  ]);

  test('has no scatters when Y or X has no rows, or no values', () => {
    const missing = timeseries([
      [T0, 'Y', MISSING],
      [T1, 'Y', WIRE_NAN],
    ]);
    expect(seriesToRegressionData(timeseries([]), x)).toEqual([]);
    expect(seriesToRegressionData(missing, x)).toEqual([]);
    expect(seriesToRegressionData(y, timeseries([]))).toEqual([]);
  });

  test('still refuses a Y with several ids', () => {
    const twoIds = timeseries([
      [T0, 'Y', 1],
      [T0, 'Z', 2],
    ]);
    expect(() => seriesToRegressionData(twoIds, x)).toThrow(/exactly one symbol/);
  });
});

describe("a chart's Id Regex and Legend Format", () => {
  const ID_REGEX = new RegExp('^(?<symbol>[^.]*)(\\.(?<field>.*))?$');
  const names = (series: TableType, format: string, idRegex?: string) =>
    seriesToTimeseriesChartData(series, format, false, idRegex).map(
      ({ name }) => name
    );

  test('fill each placeholder with the text around its group, or nothing for a group with no value', () => {
    expect(legendName('AAPL.close', '{symbol}{.field}', ID_REGEX)).toBe(
      'AAPL.close'
    );
    expect(legendName('AAPL', '{symbol}{.field}', ID_REGEX)).toBe('AAPL');
    expect(legendName('AAPL.close', '{symbol} ({field})', ID_REGEX)).toBe(
      'AAPL (close)'
    );
  });

  test('fill a placeholder used more than once every time', () => {
    expect(legendName('AAPL', '{symbol} vs {symbol}', ID_REGEX)).toBe(
      'AAPL vs AAPL'
    );
    expect(
      legendName('AAPL.close', '{field}: {symbol}.{field}', ID_REGEX)
    ).toBe('close: AAPL.close');
  });

  test("take an id's text as it is, with $ in it", () => {
    expect(legendName('$1 fund', '{symbol}', ID_REGEX)).toBe('$1 fund');
    expect(legendName("$& $' $$.x", '[{symbol}]', ID_REGEX)).toBe(
      "[$& $' $$]"
    );
  });

  test('name an id the regex does not match by the id itself', () => {
    const series = timeseries([
      [T0, 'AAPL', 1],
      [T0, 'MSFT', 2],
    ]);
    expect(names(series, '{symbol}{.field}', '^X(?<symbol>.*)$')).toEqual([
      'AAPL',
      'MSFT',
    ]);
    expect(legendName('AAPL', '{symbol}', /^\d+$/)).toBe('AAPL');
  });

  test('leave a placeholder that names no group as typed', () => {
    expect(legendName('AAPL', '{symbol} {nope}', ID_REGEX)).toBe(
      'AAPL {nope}'
    );
  });

  test('throw a RenderingError that names the setting for a regex that is not valid', () => {
    const series = timeseries([[T0, 'AAPL', 1]]);
    let thrown: unknown;
    try {
      seriesToTimeseriesChartData(series, '{symbol}', false, '(');
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(RenderingError);
    expect((thrown as RenderingError).renderMsg).toMatch(
      /^The Id Regex setting isn't a valid regular expression: /
    );
    let heatmap: unknown;
    try {
      timeSeriesToLargeHeatmapData(timeseries([[T0, 'A.v', 1]]), '(');
    } catch (error) {
      heatmap = error;
    }
    expect((heatmap as RenderingError).renderMsg).toMatch(/^The Id Regex/);
  });
});

describe('missing elements', () => {
  test('leave out their points in line, bar and scatter charts', () => {
    const series = timeseries([
      [T0, 'AAPL', 1],
      [T1, 'AAPL', MISSING],
      [null, 'AAPL', 3],
      [T2, NO_ID, 4],
      [T2, 'AAPL', 5],
    ]);
    expect(seriesToTimeseriesChartData(series, '{symbol}')).toEqual([
      {
        name: 'AAPL',
        originalName: 'AAPL',
        data: [
          [T0, 1],
          [T2, 5],
        ],
      },
    ]);
  });

  test('leave out their candles and additional points in stock charts', () => {
    const series = timeseries([
      [T0, 'AAPL.open', 10],
      [T0, 'AAPL.high', MISSING],
      [T0, 'AAPL.low', 9],
      [T0, 'AAPL.close', 10.5],
      [T0, 'AAPL.sma', MISSING],
      [null, 'AAPL.sma', 10],
      [T1, NO_ID, 10],
      [T1, 'AAPL.open', 11],
      [T1, 'AAPL.high', 12],
      [T1, 'AAPL.low', 10.5],
      [T1, 'AAPL.close', 11.5],
      [T1, 'AAPL.sma', 11],
    ]);
    expect(
      seriesToTimeseriesWithSymbolMappedChartData(
        series,
        idColMapping,
        valueByFieldByTimestampBySymbolToOHLCData
      )
    ).toEqual([{ name: 'AAPL', data: [[T1, 11, 12, 10.5, 11.5]] }]);
    expect(
      seriesToTimeseriesWithAdditionalData(series, 'sma', idColMapping)
    ).toEqual([{ name: 'AAPL', data: [[T1, 11]] }]);
  });

  test('are gaps in a fan chart, whose down field is still there', () => {
    const series = timeseries([
      [T0, 'AAPL.mean', 10],
      [T0, 'AAPL.up', 11],
      [T0, 'AAPL.down', MISSING],
      [T1, 'AAPL.mean', MISSING],
      [T1, 'AAPL.up', 12],
      [T1, 'AAPL.down', 10],
    ]);
    expect(
      seriesToTimeseriesWithSymbolMappedChartData(
        series,
        {
          groupRegExp: DEFAULT_TIMESERIES_ID_COL_REGEXP,
          main: 'mean',
          up: 'up',
          down: 'down',
        },
        valueByFieldByTimestampBySymbolToMultipleSeriesData
      )
    ).toEqual([
      {
        name: 'AAPL',
        data: [
          [T0, 10],
          [T1, null],
        ],
        type: 'line',
        zIndex: 2,
        lineWidth: 4,
      },
      {
        name: 'σ',
        data: [
          [T0, 11, null],
          [T1, 12, 10],
        ],
      },
    ]);
  });

  test('leave out their points in regressions and heatmaps', () => {
    const y = timeseries([
      [T0, 'Y', 1],
      [T1, 'Y', MISSING],
      [T2, 'Y', 3],
    ]);
    const x = timeseries([
      [T0, 'X', 10],
      [T1, 'X', 20],
      [T2, 'X', MISSING],
    ]);
    expect(seriesToRegressionData(y, x)).toEqual([
      { name: 'X/Y', data: [[10, 1]] },
    ]);
    const { data } = timeSeriesToLargeHeatmapData(
      timeseries([
        [T0, 'A.v', 1],
        [T1, 'A.v', MISSING],
        [null, 'A.v', 2],
        [T2, NO_ID, 3],
      ]),
      '^(?<symbol>[^.]*)(\\.(?<field>.*))?$'
    );
    expect(data.map(({ value }) => value)).toEqual([1]);
  });

  test('match no time filter when the timestamp is missing', () => {
    const series = timeseries([
      [T0, 'A', 1],
      [null, 'A', 2],
      [T1, NO_ID, 3],
    ]);
    expect(
      filterTimeseries(
        series,
        () => true,
        () => true
      ).map((col) => col.values)
    ).toEqual([[new Date(T0)], ['A'], [1]]);
  });
});

describe('getTrendLine', () => {
  test('spans a long scatter, which Math.min(...xs) runs out of stack on', () => {
    // y = 2x + 1, from x = -100,000 to 99,999
    const data = Array.from({ length: 200_000 }, (_, index) => {
      const x = index - 100_000;
      return [x, 2 * x + 1];
    });
    const [start, end] = getTrendLine(data);
    expect(start![0]).toBe(-100_000);
    expect(start![1]).toBeCloseTo(-199_999);
    expect(end![0]).toBe(99_999);
    expect(end![1]).toBeCloseTo(199_999);
  });

  test.each([
    ['a day', 86_400_000, 750],
    ['a minute', 60_000, 120],
    ['a second', 1_000, 60],
    ['a millisecond', 1, 100],
  ])('fits points %s apart at times of today', (_, step, count) => {
    // y = 100 + 2i, the i-th point `step` milliseconds after the first
    const start = Date.UTC(2026, 10, 3, 9, 30);
    const data = Array.from({ length: count }, (_, i) => [
      start + i * step,
      100 + 2 * i,
    ]);
    const [first, last] = getTrendLine(data);
    expect(first![0]).toBe(start);
    expect(first![1]).toBeCloseTo(100, 6);
    expect(last![0]).toBe(start + (count - 1) * step);
    expect(last![1]).toBeCloseTo(100 + 2 * (count - 1), 6);
  });
});

// The heatmap's days and times of day: the browser's, or where the widget places them
describe('timeSeriesToLargeHeatmapData', () => {
  const ID_REGEX = '^(?<symbol>[^.]*)(\\.(?<field>.*))?$';

  test("puts a cell on the browser's day and time of day", () => {
    const time = new Date(Date.UTC(2026, 9, 28, 20, 30));
    const { data, categories } = timeSeriesToLargeHeatmapData(
      timeseries([[time.getTime(), 'A.v', 1]]),
      ID_REGEX
    );
    expect(categories).toEqual([time.toTimeString().substring(0, 5)]);
    expect(data[0]!.x).toBe(new Date(time.toDateString()).getTime());
  });

  test('puts a cell where the given day and time of day place it', () => {
    const { data, categories } = timeSeriesToLargeHeatmapData(
      timeseries([
        [T1, 'A.v', 1],
        [T0, 'A.v', 2],
      ]),
      ID_REGEX,
      (timestamp) => ({
        day: timestamp.getTime() - 3600_000,
        time: timestamp.getTime() == T0 ? '23:00' : '01:00',
      })
    );
    expect(categories).toEqual(['01:00', '23:00']);
    expect(data).toEqual([
      { x: T1 - 3600_000, y: 0, value: 1 },
      { x: T0 - 3600_000, y: 1, value: 2 },
    ]);
  });
});

// No axis or color scale can place NaN or an infinity: one would leave a chart's scale without a
// range, so each chart leaves such a value out, as it does a missing one
describe('NaN and infinite values', () => {
  const T3 = Date.UTC(2024, 0, 4);

  test("leave out a line's points, whether numbers or as the wire holds them", () => {
    const series = timeseries([
      [T0, 'A', 1],
      [T1, 'A', WIRE_INFINITY],
      [T2, 'A', -Infinity],
      [T3, 'A', 4],
    ]);
    expect(seriesToTimeseriesChartData(series)[0]!.data).toEqual([
      [T0, 1],
      [T3, 4],
    ]);
  });

  test('leave out a candle with an infinite open, high, low or close', () => {
    const series = timeseries([
      [T0, 'A.open', 10],
      [T0, 'A.high', WIRE_INFINITY],
      [T0, 'A.low', 9],
      [T0, 'A.close', 10.5],
      [T1, 'A.open', 10.5],
      [T1, 'A.high', 11],
      [T1, 'A.low', 10],
      [T1, 'A.close', 10.8],
    ]);
    expect(
      seriesToTimeseriesWithSymbolMappedChartData(
        series,
        idColMapping,
        valueByFieldByTimestampBySymbolToOHLCData
      )
    ).toEqual([{ name: 'A', data: [[T1, 10.5, 11, 10, 10.8]] }]);
  });

  test('leave out a regression point', () => {
    const y = timeseries([
      [T0, 'Y', 1],
      [T1, 'Y', WIRE_MINUS_INFINITY],
    ]);
    const x = timeseries([
      [T0, 'X', 10],
      [T1, 'X', 20],
    ]);
    expect(seriesToRegressionData(y, x)).toEqual([
      { name: 'X/Y', data: [[10, 1]] },
    ]);
  });

  test("are gaps in a fan's line and bands", () => {
    const series = timeseries([
      [T0, 'X.main', 1],
      [T0, 'X.up', 2],
      [T0, 'X.down', 0],
      [T1, 'X.main', WIRE_INFINITY],
      [T1, 'X.up', 3],
      [T1, 'X.down', WIRE_NAN],
      [T2, 'X.main', 3],
      [T2, 'X.up', WIRE_INFINITY],
      [T2, 'X.down', 2],
    ]);
    expect(
      seriesToTimeseriesWithSymbolMappedChartData(
        series,
        {
          groupRegExp: DEFAULT_TIMESERIES_ID_COL_REGEXP,
          main: 'main',
          up: 'up',
          down: 'down',
        },
        valueByFieldByTimestampBySymbolToMultipleSeriesData
      ).map(({ data }) => data)
    ).toEqual([
      [
        [T0, 1],
        [T1, null],
        [T2, 3],
      ],
      [
        [T0, 2, 0],
        [T1, 3, null],
        [T2, null, 2],
      ],
    ]);
  });

  test('give a heatmap no cell, rather than an error, nor a time of day of their own', () => {
    const { data, categories } = timeSeriesToLargeHeatmapData(
      timeseries([
        [Date.UTC(2024, 0, 1, 9), 'A.v', 1],
        [Date.UTC(2024, 0, 1, 10), 'A.v', WIRE_NAN],
        [Date.UTC(2024, 0, 1, 11), 'A.v', WIRE_INFINITY],
        [Date.UTC(2024, 0, 1, 12), 'A.v', NaN],
      ]),
      '^(?<symbol>[^.]*)(\\.(?<field>.*))?$',
      (timestamp) => ({ day: 0, time: `${timestamp.getUTCHours()}:00` })
    );
    expect(categories).toEqual(['9:00']);
    expect(data).toEqual([{ x: 0, y: 0, value: 1 }]);
  });

  test('still make a value that is not a number an error in a heatmap', () => {
    expect(() =>
      timeSeriesToLargeHeatmapData(
        timeseries([[T0, 'A.v', 'high' as unknown as number]]),
        '^(?<symbol>[^.]*)(\\.(?<field>.*))?$'
      )
    ).toThrow(RenderingError);
  });
});
