// Where a format 1 bundle keeps each part: file names from ids in each kind's folder, and the data
// paths that stay inside data/.

import { Code } from '@microquant/contracts/rpc';
import { describe, expect, it } from 'vitest';
import {
  APPEARANCE_PATH, checkDataPath, dagboardPath, dataPath, functionPath, snapshotPath, USER_SETTINGS_PATH,
} from '../../../src/bundles/format/paths.ts';

describe('paths', () => {
  it('name each part\'s file from its id, in its kind\'s folder', () => {
    expect(dagboardPath('Market Movers')).toBe('dagboards/Market%20Movers.json');
    expect(snapshotPath('A/B')).toBe('snapshots/A%2FB.json');
    expect(functionPath('_private/up')).toBe('functions/_private%2Fup.json');
    expect([USER_SETTINGS_PATH, APPEARANCE_PATH]).toEqual(['settings/user.json', 'settings/appearance.json']);
    expect(dataPath('prices/aapl.csv')).toBe('data/prices/aapl.csv');
  });
});

describe('checkDataPath', () => {
  it('takes a relative path whose every part is a name', () => {
    for (const path of ['a.csv', 'prices/aapl.csv', '.hidden', 'a..b/c']) {
      expect(() => checkDataPath(path)).not.toThrow();
    }
  });

  it('refuses empty parts, . and .., and backslashes, naming the path in data/', () => {
    for (const path of ['', '../x', 'a//b', './a', 'a/', 'a/..', 'a\\b']) {
      expect(() => checkDataPath(path)).toThrow(expect.objectContaining({ code: Code.INVALID_ARGUMENT }));
    }
    expect(() => checkDataPath('../x')).toThrow('"data/../x" isn\'t a path inside data/');
  });
});
