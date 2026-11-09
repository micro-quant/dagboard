import type { MantineTheme } from '@mantine/core';
import { chooseLocale, ENGLISH } from '@microquant/model/core/i18n/locale';
import type { TableType } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { afterEach, describe, expect, test } from 'vitest';

import { cellLabel } from './cell-label.ts';

import {
  tableTypeArcsToNetworkGraphData,
  tableTypeNodesToNetworkGraphData,
  tableTypeToPieChartData,
  tableTypeToSunburstDataAndLevels,
  tableTypeToTreeMapDataAndLevels,
} from './table-converter.ts';

// A float column holds NaN and the infinities as the strings protobuf JSON writes
const WIRE_NAN = 'NaN' as unknown as number;
const WIRE_INFINITY = 'Infinity' as unknown as number;
const WIRE_MINUS_INFINITY = '-Infinity' as unknown as number;
// The reader gives null for an element the wire's null mask marks
const MISSING = null as unknown as number;
const NO_LABEL = null as unknown as string;

const valueColumnMap = { valueColName: 'v', colorValueColName: '' };

const hierarchy: TableType = [
  { name: 'a', type: 'str', isIndex: true, values: ['x', 'x', NO_LABEL, 'y'] },
  { name: 'b', type: 'str', isIndex: true, values: ['p', NO_LABEL, 'p', 'q'] },
  { name: 'c', type: 'str', isIndex: true, values: ['m', 'n', 'm', 'o'] },
  { name: 'v', type: 'float', values: [1, 2, 3, MISSING] },
];

// An infinite share of a whole would leave every other slice or node none, and the chart nothing
// to draw
describe('NaN and infinite values', () => {
  const values = [1, WIRE_NAN, WIRE_INFINITY, WIRE_MINUS_INFINITY];
  const table: TableType = [
    { name: 'a', type: 'str', isIndex: true, values: ['x', 'x', 'x', 'x'] },
    { name: 'b', type: 'str', isIndex: true, values: ['p', 'p', 'p', 'p'] },
    { name: 'c', type: 'str', isIndex: true, values: ['m', 'n', 'o', 'q'] },
    { name: 'v', type: 'float', values },
  ];

  test('have no pie slice', () => {
    const [series] = tableTypeToPieChartData(
      [
        { name: 'k', type: 'str', isIndex: true, values: ['a', 'b', 'c', 'd'] },
        { name: 'v', type: 'float', values },
      ],
      valueColumnMap
    );
    expect(series!.data.map(({ name, y }) => [name, y])).toEqual([['a', 1]]);
  });

  test('leave their leaves out of a sunburst', () => {
    const { data } = tableTypeToSunburstDataAndLevels(table, valueColumnMap);
    expect(data.map(({ id }) => id)).toEqual(['x', 'x|p', 'x|p|m']);
  });

  test('leave their leaves out of a tree map', () => {
    const { data } = tableTypeToTreeMapDataAndLevels(
      table,
      { fontSizes: { xl: '20px', sm: '12px' } } as unknown as MantineTheme,
      valueColumnMap
    );
    expect(data.map((node) => (node as { id: string }).id)).toEqual([
      'x',
      'x|p',
      'x|p|m',
    ]);
  });
});

describe('missing elements', () => {
  test('have no pie slice', () => {
    const [series] = tableTypeToPieChartData(
      [
        { name: 'k', type: 'str', isIndex: true, values: ['a', 'b'] },
        { name: 'v', type: 'float', values: [1, MISSING] },
      ],
      valueColumnMap
    );
    expect(series!.data.map(({ name, y }) => [name, y])).toEqual([['a', 1]]);
  });

  test('leave their rows out of a sunburst', () => {
    const { data } = tableTypeToSunburstDataAndLevels(
      hierarchy,
      valueColumnMap
    );
    expect(data.map(({ id }) => id)).toEqual(['x', 'y', 'x|p', 'y|q', 'x|p|m']);
  });

  test('keep a sunburst branch whose second level is 0 or false', () => {
    const branches = (second: TableType[number]) =>
      tableTypeToSunburstDataAndLevels(
        [
          {
            name: 'region',
            type: 'str',
            isIndex: true,
            values: ['EU', 'EU', 'EU', 'EU'],
          },
          second,
          {
            name: 'name',
            type: 'str',
            isIndex: true,
            values: ['A', 'B', 'C', 'D'],
          },
          { name: 'v', type: 'float', values: [1, 2, 3, 4] },
        ],
        valueColumnMap
      ).data.map(({ id }) => id);

    expect(
      branches({
        name: 'cluster',
        type: 'int',
        isIndex: true,
        values: [0, 0, 1, 1],
      })
    ).toEqual(['EU', 'EU|0', 'EU|1', 'EU|0|A', 'EU|0|B', 'EU|1|C', 'EU|1|D']);
    expect(
      branches({
        name: 'weekend',
        type: 'bool',
        isIndex: true,
        values: [false, false, true, true],
      })
    ).toEqual([
      'EU',
      'EU|false',
      'EU|true',
      'EU|false|A',
      'EU|false|B',
      'EU|true|C',
      'EU|true|D',
    ]);
  });

  test('leave their rows out of a tree map', () => {
    const { data } = tableTypeToTreeMapDataAndLevels(
      hierarchy,
      { fontSizes: { xl: '20px', sm: '12px' } } as unknown as MantineTheme,
      valueColumnMap
    );
    expect(data.map((node) => (node as { id: string }).id)).toEqual([
      'x',
      'y',
      'x|p',
      'y|q',
      'x|p|m',
    ]);
  });

  test('have no node or arc in a network graph', () => {
    const nodes = tableTypeNodesToNetworkGraphData(
      [
        { name: 'id', type: 'str', values: ['a', NO_LABEL] },
        { name: 'size', type: 'float', values: [1, 2] },
      ],
      1
    );
    expect(nodes!.map(({ id }) => id)).toEqual(['a']);
    const arcs = tableTypeArcsToNetworkGraphData([
      { name: 'start', type: 'str', values: ['a', 'a', NO_LABEL] },
      { name: 'end', type: 'str', values: ['b', NO_LABEL, 'b'] },
      { name: 'weight', type: 'float', values: [1, 1, 1] },
    ]);
    expect(arcs!.map(({ from, to }) => [from, to])).toEqual([['a', 'b']]);
  });

  test("keep a network graph's nodes and arcs indexed by their ids, whatever their other values", () => {
    const nodes = tableTypeNodesToNetworkGraphData(
      [
        { name: 'id', type: 'str', isIndex: true, values: ['a', 'b', 'c'] },
        // A float column holds NaN as its text
        { name: 'size', type: 'float', values: [0, 5, 'NaN' as unknown as number] },
      ],
      8
    );
    expect(nodes!.map(({ id, marker }) => [id, marker.radius])).toEqual([
      ['a', 8],
      ['b', 16],
      ['c', 9.6],
    ]);
    const arcs = tableTypeArcsToNetworkGraphData([
      { name: 'start', type: 'str', isIndex: true, values: ['a', 'b'] },
      { name: 'end', type: 'str', isIndex: true, values: ['b', 'c'] },
      { name: 'weight', type: 'float', values: [0, MISSING] },
    ]);
    expect(arcs!.map(({ from, to }) => [from, to])).toEqual([
      ['a', 'b'],
      ['b', 'c'],
    ]);
  });

  test("size a network graph's arcs from the weights they have, one missing or infinite left at the default", () => {
    const widths = (weights: unknown[]) =>
      tableTypeArcsToNetworkGraphData([
        { name: 'start', type: 'str', values: ['a', 'b', 'c'] },
        { name: 'end', type: 'str', values: ['b', 'c', 'a'] },
        { name: 'weight', type: 'float', values: weights as number[] },
      ])!.map(({ width }) => width);
    // A float column holds NaN and the infinities as their text
    expect(widths([1, 10, 'NaN'])).toEqual([2.2, 4, NaN]);
    expect(widths([1, -10, 'Infinity'])).toEqual([2.2, 4, NaN]);
    expect(widths([5, 10, MISSING])).toEqual([3, 4, NaN]);
    expect(widths([0, 0, 0])).toEqual([2, 2, 2]);
  });

  test("size a network graph's nodes from their sizes, the smallest at 0 and 1 where none is given", () => {
    const nodes = tableTypeNodesToNetworkGraphData(
      [
        { name: 'id', type: 'str', values: ['leaf', 'hub', 'half', 'none'] },
        { name: 'size', type: 'float', values: [0, 2, 1, NaN] },
      ],
      10
    );
    expect(nodes!.map(({ marker }) => marker.radius)).toEqual([10, 20, 15, 15]);
    const zeros = tableTypeNodesToNetworkGraphData(
      [
        { name: 'id', type: 'str', values: ['a', 'b'] },
        { name: 'size', type: 'float', values: [0, 0] },
      ],
      10
    );
    expect(zeros!.map(({ marker }) => marker.radius)).toEqual([10, 10]);
  });
});

describe('date index levels', () => {
  afterEach(async () => {
    await chooseLocale(ENGLISH);
  });

  const day = (month: number) => new Date(Date.UTC(2024, month, 1));
  // 20:30 on Oct 28 in UTC, and half a second later: 05:30 on Oct 29 in Tokyo
  const evening = new Date(Date.UTC(2026, 9, 28, 20, 30));
  const later = new Date(evening.getTime() + 500);
  const theme = {
    fontSizes: { xl: '20px', sm: '12px' },
  } as unknown as MantineTheme;
  const table: TableType = [
    { name: 'month', type: 'date', isIndex: true, values: [day(0), day(1)] },
    { name: 'at', type: 'datetime', isIndex: true, values: [evening, later] },
    { name: 'name', type: 'str', isIndex: true, values: ['p', 'q'] },
    { name: 'v', type: 'float', values: [1, 2] },
  ] as TableType;
  const nodes = (data: { id?: string; name: string }[]) =>
    data.map(({ id, name }) => [id, name]);
  const DAY_0 = `${day(0).getTime()}`;
  const DAY_1 = `${day(1).getTime()}`;
  const EVENING = `${evening.getTime()}`;
  const LATER = `${later.getTime()}`;

  test('name pie slices as the tables show a date and a datetime', async () => {
    await chooseLocale({ ...ENGLISH, timeZone: 'Asia/Tokyo' });
    const [series] = tableTypeToPieChartData(table, valueColumnMap, cellLabel);
    expect(series!.data.map(({ name }) => name)).toEqual([
      'Jan 01 2024, Oct 29 2026, 05:30:00, p',
      'Feb 01 2024, Oct 29 2026, 05:30:00, q',
    ]);
  });

  test('name sunburst nodes so, with separate ids for datetimes that show the same', async () => {
    await chooseLocale({ ...ENGLISH, timeZone: 'Asia/Tokyo' });
    const { data } = tableTypeToSunburstDataAndLevels(
      table,
      valueColumnMap,
      cellLabel
    );
    expect(nodes(data as { id: string; name: string }[])).toEqual([
      [DAY_0, 'Jan 01 2024'],
      [DAY_1, 'Feb 01 2024'],
      [`${DAY_0}|${EVENING}`, 'Oct 29 2026, 05:30:00'],
      [`${DAY_1}|${LATER}`, 'Oct 29 2026, 05:30:00'],
      [`${DAY_0}|${EVENING}|p`, 'p'],
      [`${DAY_1}|${LATER}|q`, 'q'],
    ]);
  });

  test('name tree map nodes so, with separate ids for datetimes that show the same', async () => {
    await chooseLocale({ ...ENGLISH, timeZone: 'Asia/Tokyo' });
    const { data } = tableTypeToTreeMapDataAndLevels(
      table,
      theme,
      valueColumnMap,
      cellLabel
    );
    expect(nodes(data as { id: string; name: string }[])).toEqual([
      [DAY_0, 'Jan 01 2024'],
      [DAY_1, 'Feb 01 2024'],
      [`${DAY_0}|${EVENING}`, 'Oct 29 2026, 05:30:00'],
      [`${DAY_1}|${LATER}`, 'Oct 29 2026, 05:30:00'],
      [`${DAY_0}|${EVENING}|p`, 'p'],
      [`${DAY_1}|${LATER}|q`, 'q'],
    ]);
  });
});

// The sunburst and the tree map take one to three index columns: the last one's nodes hold the
// values, and the ones above them sum them
describe('fewer than three index levels', () => {
  const theme = {
    fontSizes: { xl: '20px', sm: '12px' },
  } as unknown as MantineTheme;
  const oneLevel: TableType = [
    { name: 'sector', type: 'str', isIndex: true, values: ['Tech', 'Energy', NO_LABEL] },
    { name: 'v', type: 'float', values: [42, 17, 8] },
  ];
  const twoLevels: TableType = [
    { name: 'sector', type: 'str', isIndex: true, values: ['Tech', 'Tech', 'Energy', 'Energy'] },
    { name: 'stock', type: 'str', isIndex: true, values: ['AAPL', 'MSFT', 'XOM', 'CVX'] },
    { name: 'v', type: 'float', values: [42, 17, 8, WIRE_NAN] },
  ];
  const sizes = (data: { id?: string; parent?: string; value?: number }[]) =>
    data.map(({ id, parent, value }) => [id, parent, value]);

  test('size a sunburst ring of one index column by its values', () => {
    const { data } = tableTypeToSunburstDataAndLevels(oneLevel, valueColumnMap);
    expect(sizes(data)).toEqual([
      ['Tech', '', 42],
      ['Energy', '', 17],
    ]);
  });

  test("size a sunburst's outer ring of two index columns by its values", () => {
    const { data } = tableTypeToSunburstDataAndLevels(twoLevels, valueColumnMap);
    expect(sizes(data)).toEqual([
      ['Tech', '', undefined],
      ['Energy', '', undefined],
      ['Tech|AAPL', 'Tech', 42],
      ['Tech|MSFT', 'Tech', 17],
      ['Energy|XOM', 'Energy', 8],
    ]);
  });

  test('size the tiles of a tree map of one index column by their values', () => {
    const { data } = tableTypeToTreeMapDataAndLevels(oneLevel, theme, valueColumnMap);
    expect(sizes(data as { id?: string }[])).toEqual([
      ['Tech', '', 42],
      ['Energy', '', 17],
    ]);
  });

  test("size a tree map's tiles of two index columns by their values", () => {
    const { data } = tableTypeToTreeMapDataAndLevels(twoLevels, theme, valueColumnMap);
    expect(sizes(data as { id?: string }[])).toEqual([
      ['Tech', '', undefined],
      ['Energy', '', undefined],
      ['Tech|AAPL', 'Tech', 42],
      ['Tech|MSFT', 'Tech', 17],
      ['Energy|XOM', 'Energy', 8],
    ]);
  });
});
