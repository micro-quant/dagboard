// A folder's sync, what the working copy holds, on its own: each object and data file the repo
// keeps, by the path the folder keeps it at; a brick no file can hold and a hidden data file left
// out; the user's settings that hold only the device's, which make no settings file unless the
// folder or the last sync has one; the last sync's hash for an object unchanged since; and an
// object that holds nothing the repo keeps, left alone when it changed or the sync needs it.

import { describe, expect, it } from 'vitest';
import type { SyncedFile } from '../../../src/store/folder/device.ts';
import { SyncCopyReader } from '../../../src/store/folder/sync/read/working-copy.ts';
import type { Local, Part } from '../../../src/store/folder/sync/state.ts';
import {
  APPEARANCE, DAGBOARD, dagboardUsing, FUNCTION_INFO, saveBrick, saveOldBrick, saveSettings, SETTINGS_ID, SNAPSHOT, snapshot, USER_SETTINGS,
} from '../../bundles/fixtures.ts';
import { sides, synced, type Sides } from './sides.ts';

class Probe extends SyncCopyReader {
  private readonly withFolder: boolean;

  constructor(s: Sides, last: SyncedFile[] = [], withFolder = false) {
    super(s.options);
    this.base = new Map(last.map((file) => [file.path, file]));
    this.withFolder = withFolder;
  }

  async readCopy() {
    await this.chooseLibrary();
    if (this.withFolder) {
      await this.readFolder();
    }
    await this.readWorkingCopy();
    return {
      locals: new Map([...this.locals].map(([path, local]) => [path, { key: local.key, hash: local.hash, time: local.time, part: partOf(local) }])),
      paths: [...this.locals.keys()].sort(), skipped: this.report.skipped, plan: this.plan,
    };
  }
}

// What a local holds, or that decoding it throws
function partOf(local: Local): Part | 'throws' {
  try {
    return local.part();
  } catch {
    return 'throws';
  }
}

const DOUBLE = 'def handle(x):\n    return 2 * x\n';

describe('readWorkingCopy', () => {
  it('takes each object and data file the repo keeps, by the path the folder keeps it at', async () => {
    const s = sides();
    await saveBrick(s.ws, '_private/txt.upper', DOUBLE);
    await s.ws.store.save({ type: DAGBOARD, id: 'Prices', object: dagboardUsing('_private/txt.upper') });
    await s.ws.store.save({ type: SNAPSHOT, id: 'Prices', object: snapshot(1) });
    await saveSettings(s.ws, { userSettings: { favourites: ['dashboard:_root._private.Prices'] }, appearance: { primaryColor: 'teal' } });
    await s.ws.store.write({ data: [{ path: 'deep/prices.csv', bytes: new Uint8Array([1, 2]) }] });
    const found = await new Probe(s).readCopy();
    expect(found.paths).toEqual([
      '.dagboard/settings/appearance.json', '.dagboard/settings/user.json', '.dagboard/snapshots/Prices.json', 'dagboards/Prices.dgb', 'data/deep/prices.csv',
      'workspace/txt/upper.py',
    ]);
    expect(found.locals.get('workspace/txt/upper.py')).toMatchObject({ key: { type: FUNCTION_INFO, id: 'txt.upper' }, part: { kind: 'brick', name: 'txt.upper', code: DOUBLE } });
    expect(found.locals.get('dagboards/Prices.dgb')).toMatchObject({ key: { type: DAGBOARD, id: 'Prices' }, part: { kind: 'dagboard', id: 'Prices' }, time: s.clock.time });
    expect(found.locals.get('.dagboard/snapshots/Prices.json')).toMatchObject({ key: { type: SNAPSHOT, id: 'Prices' }, part: { kind: 'snapshot', id: 'Prices' } });
    expect(found.locals.get('.dagboard/settings/user.json')).toMatchObject({ key: { type: USER_SETTINGS, id: SETTINGS_ID }, part: { kind: 'user' } });
    expect(found.locals.get('.dagboard/settings/appearance.json')).toMatchObject({ key: { type: APPEARANCE, id: SETTINGS_ID }, part: { kind: 'appearance' } });
    expect(found.locals.get('data/deep/prices.csv')).toMatchObject({ key: undefined, part: { kind: 'data', path: 'deep/prices.csv', bytes: new Uint8Array([1, 2]) } });
    expect(found.skipped).toEqual([]);
  });

  it("makes no settings file of the user's settings that hold only the device's and the library's name, unless the folder or the last sync has one", async () => {
    const s = sides();
    await saveSettings(s.ws, { userSettings: { siteAppearance: { colorScheme: 'dark', styles: { tipsOff: true, workspaceLibrary: 'ada_dagboards' } } } });
    expect((await new Probe(s).readCopy()).paths).toEqual([]);
    // A file the last sync wrote, or one the folder has, keeps in step with them
    expect((await new Probe(s, [synced('.dagboard/settings/user.json')]).readCopy()).paths).toEqual(['.dagboard/settings/user.json']);
    s.folder.put('.dagboard/settings/user.json', JSON.stringify({ id: SETTINGS_ID, userSettings: { favourites: ['dagboard:Prices'] } }));
    expect((await new Probe(s, [], true).readCopy()).paths).toEqual(['.dagboard/settings/user.json']);
    // and a favourite makes one
    const t = sides();
    await saveSettings(t.ws, { userSettings: { favourites: ['dashboard:_root._private.Prices'], siteAppearance: { colorScheme: 'dark' } } });
    expect((await new Probe(t).readCopy()).paths).toEqual(['.dagboard/settings/user.json']);
  });

  it('leaves out a brick whose name no file can hold, and a data file in a hidden folder', async () => {
    const s = sides();
    await saveOldBrick(s.ws, 'a..b', DOUBLE);
    await s.ws.store.write({ data: [{ path: '.cache/prices.csv', bytes: new Uint8Array([1]) }] });
    const found = await new Probe(s).readCopy();
    expect(found.paths).toEqual([]);
    expect(found.skipped).toEqual(['_private/a..b']);
  });

  it('keeps the last sync\'s hash for an object unchanged since, and hashes one that changed', async () => {
    const s = sides();
    await s.ws.store.save({ type: SNAPSHOT, id: 'Prices', object: snapshot(1) });
    await s.ws.store.save({ type: SNAPSHOT, id: 'Rates', object: snapshot(2) });
    const prices = (await s.workingCopy.get(SNAPSHOT, 'Prices'))!;
    const found = await new Probe(s, [
      synced('.dagboard/snapshots/Prices.json', { object: prices.metadata.hash, hash: 'kept' }),
      synced('.dagboard/snapshots/Rates.json', { object: 'another', hash: 'kept' }),
    ]).readCopy();
    expect(found.locals.get('.dagboard/snapshots/Prices.json')?.hash).toBe('kept');
    expect(found.locals.get('.dagboard/snapshots/Rates.json')?.hash).not.toBe('kept');
  });

  it('leaves alone an object that holds nothing the repo keeps, unchanged too when the sync needs what it holds', async () => {
    const s = sides();
    await s.ws.store.save({ type: DAGBOARD, id: 'Odd', object: snapshot(1) });
    await s.ws.store.save({ type: DAGBOARD, id: 'Kept', object: snapshot(1) });
    await s.ws.store.save({ type: SNAPSHOT, id: 'Odd', object: dagboardUsing() });
    await s.ws.store.save({ type: SNAPSHOT, id: 'Kept', object: dagboardUsing() });
    const kept = async (type: string) => (await s.workingCopy.get(type, 'Kept'))!.metadata.hash;
    const found = await new Probe(s, [
      synced('dagboards/Kept.dgb', { object: await kept(DAGBOARD), hash: 'kept' }),
      synced('.dagboard/snapshots/Kept.json', { object: await kept(SNAPSHOT), hash: 'kept' }),
    ]).readCopy();
    expect(found.paths).toEqual(['.dagboard/snapshots/Kept.json']);
    expect(found.skipped).toEqual(['dagboards/Kept.dgb', 'dagboards/Odd.dgb', '.dagboard/snapshots/Odd.json']);
    expect(found.locals.get('.dagboard/snapshots/Kept.json')).toMatchObject({ hash: 'kept', part: 'throws' });
  });
});
