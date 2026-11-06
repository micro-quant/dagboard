// What a folder's sync brings into the working copy: the plan's pulls and removals, the widget
// types and packages a widget from the folder may claim, what the commit deletes, and the save
// each file becomes.

import { create } from '@bufbuild/protobuf';
import { widgetCatalog } from '@microquant/contracts/ai';
import { DagboardSchema } from '@microquant/contracts/shared/dagboard';
import { FunctionMetadataSchema } from '@microquant/contracts/shared/faasd';
import { UserSettingsSchema } from '@microquant/contracts/shared/settings';
import type { WidgetPackage } from '@microquant/contracts/widgets';
import { describe, expect, it } from 'vitest';
import { USER_SETTINGS } from '../../../src/bundles/format.ts';
import { LIBRARY_STYLE } from '../../../src/bundles/repo.ts';
import { DAGBOARD } from '../../../src/bundles/workspace.ts';
import { FUNCTION_INFO } from '../../../src/registry/registry.ts';
import type { ObjectRecord } from '../../../src/store/index.ts';
import {
  brickSave, claimWidget, deletesOf, importedPath, incomingOf, keptAnywhere, saveOf, widgetsKept,
} from '../../../src/store/folder/sync/apply/incoming.ts';
import type { Local, Outcome, Part } from '../../../src/store/folder/sync/state.ts';
import { findFile } from '../../../src/store/folder/handles.ts';
import { widgetKey } from '../../../src/widgets/installed.ts';
import { MemoryFolder } from '../memory-folder.ts';

const NOW = new Date('2026-03-01T12:00:00.000Z');
const BUILT_IN = widgetCatalog[0]!.subType;

const widgetPackage = (subType: string): WidgetPackage => ({
  manifest: {
    manifestVersion: 1, name: '@acme/w', version: '1.0.0', license: 'MIT', repository: 'https://github.com/acme/w', script: 'widget.js',
    widget: { kind: 'visualization', subType, icon: 'tabler:chart-line', inputs: [], outputs: [], settings: [] },
  },
  script: 'draw()',
});

const widget = (name: string, subType: string, more: { ref?: string; own?: boolean } = {}): Part & { kind: 'widget' } =>
  ({ kind: 'widget', pkg: widgetPackage(subType), pin: { name, version: '1.0.0', sha256: '0'.repeat(64) }, size: 3, file: new Uint8Array([1, 2, 3]), ...more });

const local = (part: Part, key = part.kind === 'widget' ? widgetKey(part.pin.name) : undefined): Local => ({ ...(key && { key }), part: () => part, hash: 'h' });

describe('incomingOf', () => {
  it('takes the pulls, and the removals from the working copy, in the plan\'s order', () => {
    const plan = new Map<string, Outcome>([
      ['a', 'pull'], ['b', 'removeLocal'], ['c', 'push'], ['d', 'removeBoth'], ['e', 'removeFolder'], ['f', 'pull'], ['g', 'none'],
    ]);
    expect(incomingOf(plan)).toEqual({ pulls: ['a', 'f'], removals: ['b', 'd'] });
  });
});

describe('widgetsKept', () => {
  it('holds the built-in widgets\' types, and the packages that stay, but not those changing', () => {
    const locals = new Map([['widgets/Kept/', local(widget('@acme/kept', 'Kept'))], ['widgets/Going/', local(widget('@acme/going', 'Going'))]]);
    const { types, names } = widgetsKept(locals, ['widgets/Going/']);
    expect(types.get(BUILT_IN)).toBe('');
    expect(types.get('Kept')).toBe('@acme/kept');
    expect(types.has('Going')).toBe(false);
    expect([...names]).toEqual([['@acme/kept', 'Kept']]);
  });
});

describe('claimWidget', () => {
  const kept = () => widgetsKept(new Map([['widgets/Kept/', local(widget('@acme/kept', 'Kept'))]]), []);

  it('takes a free type and name, and the same package again', () => {
    const claims = kept();
    claimWidget('widgets/New/', widget('@acme/new', 'New'), claims);
    expect(claims.types.get('New')).toBe('@acme/new');
    expect(claims.names.get('@acme/new')).toBe('New');
    expect(() => claimWidget('widgets/Kept/', widget('@acme/kept', 'Kept'), claims)).not.toThrow();
  });

  it('refuses a built-in widget\'s type, another package\'s type, and another type\'s package', () => {
    expect(() => claimWidget('p/', widget('@acme/new', BUILT_IN), kept())).toThrow(/a built-in widget's/);
    expect(() => claimWidget('p/', widget('@acme/new', 'Kept'), kept())).toThrow(/is @acme\/kept's, which is installed/);
    expect(() => claimWidget('p/', widget('@acme/kept', 'Other'), kept())).toThrow(/its package, @acme\/kept, is the widget Kept's/);
  });

  it('claims nothing it refuses', () => {
    const claims = kept();
    expect(() => claimWidget('p/', widget('@acme/kept', 'Other'), claims)).toThrow();
    expect(claims.types.has('Other')).toBe(false);
  });
});

describe('keptAnywhere and deletesOf', () => {
  const a = { type: DAGBOARD, id: 'A' };
  const b = { type: DAGBOARD, id: 'B' };
  const record = (key: { type: string; id: string }): ObjectRecord => ({
    ...key, object: null, metadata: { hash: 'x', bytes: '0', schemaVersion: '', author: '', mtimeUtc: null, parentHash: '', searchMetadata: null },
  });

  it('finds an object at any path of the working copy', () => {
    const locals = new Map([['dagboards/A.dgb', local({ kind: 'dagboard', id: 'A', dagboard: create(DagboardSchema), searchMetadata: null }, a)]]);
    expect(keptAnywhere(locals, a)).toBe(true);
    expect(keptAnywhere(locals, b)).toBe(false);
  });

  it('deletes only what no put saves again', () => {
    expect(deletesOf([a, b], [{ record: record(b) }])).toEqual([a]);
  });
});

describe('importedPath', () => {
  it('reports a file by its own path, and a widget by its folder', async () => {
    const folder = new MemoryFolder();
    folder.put('.dagboard/snapshots/A.json', '{}');
    folder.put('widgets/W/widget.json', '{}');
    const file = (await findFile(folder, '.dagboard/snapshots/A.json'))!;
    const manifest = (await findFile(folder, 'widgets/W/widget.json'))!;
    const blob = await file.handle.getFile();
    expect(importedPath('dagboards/A.results.json', { file, blob })).toBe('.dagboard/snapshots/A.json');
    expect(importedPath('widgets/W/', { file: manifest, blob, files: [manifest] })).toBe('widgets/W/');
  });
});

describe('saveOf', () => {
  const options = { folder: new MemoryFolder({ name: 'Work' }), now: () => NOW };

  it('keeps a data file by its path', () => {
    const bytes = new Uint8Array([7]);
    expect(saveOf({ kind: 'data', path: 'prices.csv', bytes }, options, 'lib')).toEqual({ path: 'prices.csv', bytes });
  });

  it('installs a widget from the folder, with its reference, or as the workspace\'s own', () => {
    const save = saveOf(widget('@acme/w', 'Line', { ref: 'npm:@acme/w@1.0.0' }), options, 'lib');
    expect(save).toMatchObject({ ...widgetKey('@acme/w'), object: { source: 'Work/widgets/Line/', installed: NOW.toISOString(), ref: 'npm:@acme/w@1.0.0' } });
    const own = saveOf(widget('@acme/w', 'Line', { ref: 'npm:@acme/w@1.0.0', own: true }), options, 'lib');
    expect(own).toMatchObject({ object: { own: true } });
    expect(own).not.toHaveProperty('object.ref');
  });

  it('names the library the sync keeps in the user\'s settings', () => {
    const save = saveOf({ kind: 'user', id: 'studio.settings', userSettings: create(UserSettingsSchema) }, options, 'mine');
    expect(save).toMatchObject({ type: USER_SETTINGS, id: 'studio.settings', object: { siteAppearance: { styles: { [LIBRARY_STYLE]: 'mine' } } } });
  });
});

describe('brickSave', () => {
  it('saves a brick by its name, with its code and metadata', () => {
    const save = brickSave({ kind: 'brick', name: 'double', code: 'def double(x): return 2 * x\n' }, create(FunctionMetadataSchema));
    expect(save).toMatchObject({ type: FUNCTION_INFO, id: 'double', object: { code: 'def double(x): return 2 * x\n' } });
  });
});
