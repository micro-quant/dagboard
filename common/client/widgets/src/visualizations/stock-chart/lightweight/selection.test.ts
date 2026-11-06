import type { TableType } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { describe, expect, it } from 'vitest';
import { secondsOf } from './times.ts';
import { rowsAt, rowsWithin } from './selection.ts';

const DAY = 86_400_000;

// A close on each of three days
const SERIES: TableType = [
  {
    name: 'timestamp',
    type: 'datetime',
    isIndex: true,
    values: [DAY, 2 * DAY, 3 * DAY].map((day) => new Date(day)),
  },
  { name: 'id', type: 'str', isIndex: true, values: ['A.close', 'A.close', 'A.close'] },
  { name: '', type: 'float', values: [1, 2, 3] },
];

const values = (table: TableType) => table[2]?.values;

describe('the rows the Stock Chart sends', () => {
  it('gives the rows at the time a click picked', () => {
    expect(values(rowsAt(SERIES, secondsOf(2 * DAY), secondsOf))).toEqual([2]);
  });

  it('gives the rows within a range, both ends in, and none without one', () => {
    const range: [number, number] = [2 * DAY, 3 * DAY];
    const [from, to] = range.map(secondsOf);
    expect(values(rowsWithin(SERIES, [from!, to!], secondsOf))).toEqual([2, 3]);
    expect(values(rowsWithin(SERIES, undefined, secondsOf))).toEqual([]);
  });
});
