// The data files a brick names: string literals and values that are paths under data/,
// and a named folder's files.

import { describe, expect, it } from 'vitest';
import { dataPathOf, dataPathsIn, namedDataFiles, valueDataPaths } from '../../src/registry/data-files.ts';

describe('the data files a brick names', () => {
  it('reads the paths under data/ that string literals name, whole, in either quote', () => {
    const code = [
      'pd.read_csv("data/sales/Orders.csv")', "open('./data/prices.csv')", 'Path(r"data/sales/")', '"""data/notes.txt"""',
      'f"data/{name}.csv"', '"data/../secret.csv"', '"data//x.csv"', '"see data/a.csv"', '"data/a.csv\'', '"data/"', "'mydata/b.csv'",
    ].join('\n');
    expect(dataPathsIn(code)).toEqual(['sales/Orders.csv', 'prices.csv', 'sales', 'notes.txt', '{name}.csv']);
  });

  it('reads a path that holds the other quote up to its own closing quote', () => {
    const code = [
      'pd.read_csv("data/John\'s sales.csv")', 'read.csv(\'data/say "hi".csv\')', '"data/l\'année/\'Q1\'.csv"', "x = 'it''s' + \"data/a.csv\"",
    ].join('\n');
    expect(dataPathsIn(code)).toEqual(["John's sales.csv", 'say "hi".csv', "l'année/'Q1'.csv", 'a.csv']);
    expect(namedDataFiles(new Set(dataPathsIn(code)), ["John's sales.csv", 'say "hi".csv', 'John.csv'])).toEqual(["John's sales.csv", 'say "hi".csv']);
  });

  it('reads the path a value is under data/, whole', () => {
    expect(['data/a.csv', './data/sales/', 'data/a b.csv', 'data/..', 'see data/a.csv', 'data/', 'data/a\nb.csv'].map(dataPathOf)).toEqual([
      'a.csv', 'sales', 'a b.csv', undefined, undefined, undefined, undefined,
    ]);
  });

  it("reads every string of a JSON value as a brick's input, at any depth", () => {
    const value = { a: ' data\\sales.csv ', b: [{ c: 'data/x/' }, 'see data/y.csv', 3, null, true], d: { e: { f: './data/z.csv' } } };
    expect(valueDataPaths(value)).toEqual(['sales.csv', 'x', 'z.csv']);
    expect([valueDataPaths(null), valueDataPaths('data/a.csv')]).toEqual([[], ['a.csv']]);
  });

  it('reads a value as the bricks read a path: without spaces at either end, and with \\ as /', () => {
    expect(['data/sales.csv ', ' data/sales.csv', 'data\\sales.csv', '.\\data\\sales\\', '\tdata/sales.csv\n', 'data\\..\\x.csv'].map(dataPathOf)).toEqual([
      'sales.csv', 'sales.csv', 'sales.csv', 'sales', 'sales.csv', undefined,
    ]);
  });

  it("keeps the workspace's files that are named, or in a named folder", () => {
    const paths = ['a.csv', 'sales/Orders.csv', 'sales/2024/Q1.csv', 'salesman.csv', 'x/sales/b.csv'];
    expect(namedDataFiles(new Set(['sales', 'a.csv', 'none.csv']), paths)).toEqual(['a.csv', 'sales/Orders.csv', 'sales/2024/Q1.csv']);
    expect(namedDataFiles(new Set(['sales/2024']), paths)).toEqual(['sales/2024/Q1.csv']);
    expect(namedDataFiles(new Set(), paths)).toEqual([]);
  });
});
