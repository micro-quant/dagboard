// What the AI vendor gets of the bricks' results, wherever the model reads them: each
// column's first ten rows, with its rows, sum, min and max past them, and the newest entries of a
// long log, each to its first lines.

import { describe, expect, it } from 'vitest';
import { SHOWN_ROWS, withhold } from '../../src/code-import/withhold.ts';

const range = (n: number, at = 0): number[] => Array.from({ length: n }, (_, i) => at + i);
const cut = (answer: unknown): Record<string, unknown> => JSON.parse(withhold(JSON.stringify(answer))) as Record<string, unknown>;

describe('a result for the AI vendor', () => {
  it('shows ten rows of each column of a dataframe, with their rows, sum, min and max, without the missing rows', () => {
    const answer = {
      outputs: {
        items: [{
          name: 'orders',
          value: {
            dataframe: {
              rowsIndex: { dimensions: [{ size: 12 }] },
              colsIndex: { dimensions: [{ values: { strings: { items: ['Units', 'Date', 'Paid', 'Region'] } } }] },
              arrays: [
                { ints: { items: range(12, 1).map(String) }, masked: { 3: 'NULL', 11: 'NULL' } },
                // The latest half a second after the 11th's, which sorts first as text
                { timestamps: { items: range(12, 1).reverse().map((d) => (d === 12 ? '2024-01-11T00:00:00.500Z' : `2024-01-${String(d).padStart(2, '0')}T00:00:00Z`)) } },
                { bools: { items: range(12).map((i) => i % 3 === 0) } },
                { strings: { items: range(12).map((i) => `r${i}`) } },
              ],
            },
          },
        }],
      },
    };
    const { outputs, withheld } = cut(answer) as { outputs: typeof answer.outputs; withheld: unknown[] };
    const { arrays } = outputs.items[0]!.value.dataframe;
    expect(arrays.map((array) => Object.values(array)[0]!.items)).toEqual([
      range(10, 1).map(String), answer.outputs.items[0]!.value.dataframe.arrays[1]!.timestamps!.items.slice(0, 10),
      range(10).map((i) => i % 3 === 0), range(10).map((i) => `r${i}`),
    ]);
    expect(arrays[0]!.masked).toEqual({ 3: 'NULL' });
    const at = 'outputs.items[0].value.dataframe.arrays';
    expect(withheld).toEqual([
      // 1 to 12 without 4 and 12
      { at: `${at}[0].ints`, rows: 12, sum: 62, min: 1, max: 11 },
      { at: `${at}[1].timestamps`, rows: 12, min: '2024-01-01T00:00:00Z', max: '2024-01-11T00:00:00.500Z' },
      { at: `${at}[2].bools`, rows: 12, sum: 4 },
      { at: `${at}[3].strings`, rows: 12 },
    ]);
  });

  it("cuts a series' index with its values, a multimap, and floats that aren't numbers", () => {
    const answer = {
      items: [
        { name: 's', value: { series: { index: { dimensions: [{ name: 'day', values: { strings: { items: range(11).map(String) } } }] }, values: { doubles: { items: [...range(10), 'NaN'] } } } } },
        { name: 'm', value: { multimap: { floats: { items: range(11).map((i) => ({ name: `k${i}`, value: i * 2 })) } } } },
      ],
    };
    const { items, withheld } = cut(answer) as { items: { value: { series?: { values: { doubles: { items: unknown[] } } }; multimap?: { floats: { items: unknown[] } } } }[]; withheld: unknown[] };
    expect(items[0]!.value.series!.values.doubles.items).toEqual(range(10));
    expect(items[1]!.value.multimap!.floats.items).toHaveLength(SHOWN_ROWS);
    expect(withheld).toEqual([
      { at: 'items[0].value.series.index.dimensions[0].values.strings', rows: 11 },
      { at: 'items[0].value.series.values.doubles', rows: 11, sum: 45, min: 0, max: 9 },
      { at: 'items[1].value.multimap.floats', rows: 11, sum: 110, min: 0, max: 20 },
    ]);
  });

  it('keeps the newest entries of a long log, each to its first lines', () => {
    const logs = range(25).map((i) => ({ type: 'STDOUT', message: i === 24 ? range(15).join('\n') : `line ${i}` }));
    const { logs: kept, withheld } = cut({ functionId: 'f', logs, error: { message: 'boom' } }) as { logs: { message: string }[]; withheld: unknown[] };
    expect(kept.map(({ message }) => message)).toEqual([...range(19, 5).map((i) => `line ${i}`), `${range(10).join('\n')} …`]);
    expect(withheld).toEqual([{ at: 'logs', rows: 25 }]);
  });

  it('cuts a long log entry between whole characters, never half of an emoji', () => {
    const message = `${'x'.repeat(999)}${'🟩'.repeat(10)}`;
    const { logs } = cut({ functionId: 'f', logs: [{ type: 'STDOUT', message }] }) as { logs: { message: string }[] };
    expect(logs[0]!.message).toBe(`${'x'.repeat(999)} …`);
  });

  it('leaves a short result as it was, with nothing withheld', () => {
    const answer = { outputs: { items: [{ value: { series: { values: { doubles: { items: range(10) } } } } }] }, logs: [{ message: 'ok' }] };
    expect(withhold(JSON.stringify(answer))).toBe(JSON.stringify(answer));
    expect(withhold('not json')).toBe('not json');
  });
});
