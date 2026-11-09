// A folder's sync, what one of the folder's files holds, on its own: the path each file is synced
// by, the part each kind of file holds, and a file read once, with one it can't read skipped.

import { create } from '@bufbuild/protobuf';
import { DagResultsSchema } from '@microquant/contracts/shared/dag';
import { DagboardSchema } from '@microquant/contracts/shared/dagboard';
import { UserSettingsSchema } from '@microquant/contracts/shared/settings';
import { describe, expect, it } from 'vitest';
import { SETTINGS_ID } from '../../../src/bundles/workspace.ts';
import { findFile } from '../../../src/store/folder/handles.ts';
import { SyncFileReader } from '../../../src/store/folder/sync/read/files.ts';
import type { Part, Remote } from '../../../src/store/folder/sync/state.ts';
import { sides, type Sides } from './sides.ts';

class Probe extends SyncFileReader {
  private readonly s: Sides;

  constructor(s: Sides) {
    super(s.options);
    this.s = s;
  }

  // The library's name and brick ids, as the sync's first step sets them
  choose = () => this.chooseLibrary();
  key = (path: string) => this.keyOf(path);
  file = (path: string, place: string, bytes: Uint8Array) => this.readFile(path, place, bytes);
  bytesOf = (part: Exclude<Part, { kind: 'widget' }>) => this.partBytes(part);
  hash = (part: Part) => this.hashOf(part);
  skipped = () => this.report.skipped;

  async remote(path: string): Promise<Remote> {
    const file = (await findFile(this.s.folder, path))!;
    return { file, blob: await file.handle.getFile() };
  }

  readRemote = (path: string, remote: Remote) => this.read(path, remote);
}

async function probe(): Promise<{ s: Sides; p: Probe }> {
  const s = sides();
  const p = new Probe(s);
  await p.choose();
  return { s, p };
}

const DAGBOARD: Part = { kind: 'dagboard', id: 'Prices', dagboard: create(DagboardSchema, { tabs: [{ name: 'Main' }] }), searchMetadata: null };
const SNAPSHOT: Part = { kind: 'snapshot', id: 'Prices', snapshot: create(DagResultsSchema, { computationUuid: 'run-1' }) };
const text = (value: string) => new TextEncoder().encode(value);

describe('keyOf', () => {
  it('gives the path each file the repo keeps is synced by, and none to the rest', async () => {
    const { p } = await probe();
    const keys = {
      'dagboards/Prices.dgb': 'dagboards/Prices.dgb',
      'dagboards/Prices.results.json': '.dagboard/snapshots/Prices.json',
      'dagboards/notes.txt': undefined,
      '.dagboard/snapshots/Prices.json': '.dagboard/snapshots/Prices.json',
      '.dagboard/snapshots/notes.txt': undefined,
      'workspace/double.py': 'workspace/double.py',
      'workspace/txt/upper.py': 'workspace/txt/upper.py',
      'workspace/notes.txt': undefined,
      'other/double.py': undefined,
      'widgets/Candlestick/': 'widgets/Candlestick/',
      'widgets/Candlestick/widget.json': undefined,
      'data/prices.csv': 'data/prices.csv',
      'data/deep/er.csv': 'data/deep/er.csv',
      '.dagboard/settings/user.json': '.dagboard/settings/user.json',
      '.dagboard/settings/appearance.json': '.dagboard/settings/appearance.json',
      '.dagboard/sources.json': '.dagboard/sources.json',
      '.dagboard/lock.json': undefined,
      'pyproject.toml': undefined,
      'README.md': undefined,
    };
    expect(Object.fromEntries(Object.keys(keys).map((path) => [path, p.key(path)]))).toEqual(keys);
  });
});

describe('readFile', () => {
  it('reads a dagboard\'s file, and a snapshot\'s in either place it\'s kept', async () => {
    const { p } = await probe();
    expect(await p.file('dagboards/Prices.dgb', 'dagboards/Prices.dgb', p.bytesOf(DAGBOARD))).toMatchObject({ kind: 'dagboard', id: 'Prices' });
    const snapshot = p.bytesOf(SNAPSHOT);
    for (const place of ['.dagboard/snapshots/Prices.json', 'dagboards/Prices.results.json']) {
      expect(await p.file('.dagboard/snapshots/Prices.json', place, snapshot)).toMatchObject({ kind: 'snapshot', id: 'Prices' });
    }
  });

  it('reads a brick by its module path, a data file by its path, and the sources', async () => {
    const { p } = await probe();
    expect(await p.file('workspace/txt/upper.py', 'workspace/txt/upper.py', text('def handle(s):\n    return s\n')))
      .toEqual({ kind: 'brick', name: 'txt.upper', code: 'def handle(s):\n    return s\n' });
    const bytes = new Uint8Array([0, 1, 2]);
    expect(await p.file('data/deep/er.csv', 'data/deep/er.csv', bytes)).toEqual({ kind: 'data', path: 'deep/er.csv', bytes });
    expect(await p.file('.dagboard/sources.json', '.dagboard/sources.json', p.bytesOf({ kind: 'sources', sources: new Map() })))
      .toEqual({ kind: 'sources', sources: new Map() });
  });

  it('reads the user\'s settings kept under the app\'s id, and refuses those kept under another', async () => {
    const { p } = await probe();
    const userSettings = create(UserSettingsSchema, { favourites: ['dashboard:_root._private.Prices'] });
    const kept = p.bytesOf({ kind: 'user', id: SETTINGS_ID, userSettings });
    expect(await p.file('.dagboard/settings/user.json', '.dagboard/settings/user.json', kept)).toMatchObject({
      kind: 'user', id: SETTINGS_ID, userSettings: { favourites: ['dashboard:_root._private.Prices'] },
    });
    const other = p.bytesOf({ kind: 'user', id: 'other.settings', userSettings });
    await expect(p.file('.dagboard/settings/user.json', '.dagboard/settings/user.json', other)).rejects.toThrow(/other\.settings/);
  });

  it('refuses a brick that isn\'t UTF-8 text', async () => {
    const { p } = await probe();
    await expect(p.file('workspace/double.py', 'workspace/double.py', new Uint8Array([0xff, 0xfe]))).rejects.toThrow();
  });
});

describe('read', () => {
  it('reads a file once, with its bytes, what it holds and its hash', async () => {
    const { s, p } = await probe();
    s.folder.put('workspace/double.py', 'def handle(x):\n    return 2 * x\n');
    const remote = await p.remote('workspace/double.py');
    expect(await p.readRemote('workspace/double.py', remote)).toBe(true);
    expect(remote.part).toEqual({ kind: 'brick', name: 'double', code: 'def handle(x):\n    return 2 * x\n' });
    expect(remote.bytes).toEqual(text('def handle(x):\n    return 2 * x\n'));
    expect(remote.hash).toBe(await p.hash(remote.part!));
    expect(remote.stale).toBe(false);
    // Read already: its contents aren't read again
    const read = { ...remote, blob: { ...remote.blob, arrayBuffer: () => Promise.reject(new Error('read again')) } };
    expect(await p.readRemote('workspace/double.py', read)).toBe(true);
  });

  it('skips a file it can\'t read, once', async () => {
    const { s, p } = await probe();
    s.folder.put('workspace/double.py', new Uint8Array([0xff, 0xfe]));
    const remote = await p.remote('workspace/double.py');
    expect(await p.readRemote('workspace/double.py', remote)).toBe(false);
    expect([remote.skipped, remote.part, remote.hash]).toEqual([true, undefined, undefined]);
    expect(await p.readRemote('workspace/double.py', remote)).toBe(false);
    expect(p.skipped()).toEqual(['workspace/double.py']);
  });
});
