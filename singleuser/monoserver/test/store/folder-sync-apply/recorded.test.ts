// What a folder's sync records of the files it leaves in step: whether a file is as the last sync
// recorded it, which paths found in step are recorded again, and the objects the pulls saved.

import { describe, expect, it } from 'vitest';
import type { SyncedFile } from '../../../src/store/folder/device.ts';
import { objectsByPath, recordsInStep, unchangedSince } from '../../../src/store/folder/sync/apply/recorded.ts';
import type { ObjectRecord } from '../../../src/store/index.ts';

const last: SyncedFile = { path: 'pyproject.toml', hash: 'h', lastModified: 10, size: 5 };
const blob = (lastModified: number, size: number) => ({ lastModified, size, arrayBuffer: () => Promise.resolve(new ArrayBuffer(size)) });

const record = (id: string, hash: string): ObjectRecord => ({
  type: 'mq.dagboard.Dagboard', id, object: null,
  metadata: { hash, bytes: '0', schemaVersion: '', author: '', mtimeUtc: null, parentHash: '', searchMetadata: null },
});

describe('unchangedSince', () => {
  it('takes a file as recorded only by the same time and size', () => {
    expect(unchangedSince(last, blob(10, 5))).toBe(true);
    expect(unchangedSince(last, blob(11, 5))).toBe(false);
    expect(unchangedSince(last, blob(10, 6))).toBe(false);
    expect(unchangedSince(undefined, blob(10, 5))).toBe(false);
  });
});

describe('recordsInStep', () => {
  it('records what the plan says to, and a path whose object is another now', () => {
    const state = { ...last, object: 'o' };
    expect(recordsInStep('record', state, state)).toBe(true);
    expect(recordsInStep('none', state, state)).toBe(false);
    expect(recordsInStep('none', { ...state, object: 'before' }, state)).toBe(true);
    expect(recordsInStep('none', undefined, state)).toBe(true);
    expect(recordsInStep('none', last, last)).toBe(false);
  });
});

describe('objectsByPath', () => {
  it('maps each path brought in to its object\'s hash, leaving out the puts of no path', () => {
    const objects = objectsByPath([{ record: record('A', 'a'), path: 'dagboards/A.dgb' }, { record: record('settings', 's') }]);
    expect([...objects]).toEqual([['dagboards/A.dgb', 'a']]);
  });
});
