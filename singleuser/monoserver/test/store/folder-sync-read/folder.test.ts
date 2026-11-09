// A folder's sync, what the folder holds, on its own: each file the repo keeps, by the path it's
// synced by, with the last sync's hash where it didn't change; a write stopped half-way; a
// snapshot in both places; each widget's folder as one path; an earlier release's package files;
// the lock it can't read; the conflict copies and the folders; a folder that's gone; and a widget's
// folder's state.

import { create } from '@bufbuild/protobuf';
import { Code } from '@microquant/contracts/rpc';
import { DagResultsSchema } from '@microquant/contracts/shared/dag';
import { DagboardSchema } from '@microquant/contracts/shared/dagboard';
import { widgetFolderFiles, writePackageFile } from '@microquant/contracts/widget-packages';
import type { WidgetPackage } from '@microquant/contracts/widgets';
import { describe, expect, it } from 'vitest';
import { pyprojectText } from '../../../src/bundles/repo.ts';
import type { SyncedFile } from '../../../src/store/folder/device.ts';
import { listFiles, type FolderFile } from '../../../src/store/folder/handles.ts';
import { SyncFolderReader } from '../../../src/store/folder/sync/read/folder.ts';
import type { Part } from '../../../src/store/folder/sync/state.ts';
import { sides, synced, type Sides } from './sides.ts';

class Probe extends SyncFolderReader {
  constructor(s: Sides, last: SyncedFile[] = []) {
    super(s.options);
    this.base = new Map(last.map((file) => [file.path, file]));
  }

  choose = () => this.chooseLibrary();
  bytesOf = (part: Exclude<Part, { kind: 'widget' }>) => this.partBytes(part);
  stateOf = (files: FolderFile[], manifest: FolderFile) => this.folderState(files, manifest);

  async readBoth() {
    await this.readFolder();
    return this.found();
  }

  found() {
    return {
      remotes: new Map([...this.remotes].map(([path, remote]) => [path, {
        file: remote.file.path, part: remote.part?.kind, hash: remote.hash, other: remote.other?.path, files: remote.files?.map(({ path }) => path).sort(),
      }])),
      paths: [...this.remotes.keys()].sort(),
      folders: this.folders, conflictCopies: this.conflictCopies, packages: [...this.packages], skipped: this.report.skipped, plan: this.plan,
      locked: [...this.locked.keys()],
    };
  }
}

async function probe(last: SyncedFile[] = []): Promise<{ s: Sides; p: Probe }> {
  const s = sides();
  s.folder.put('pyproject.toml', pyprojectText('workspace'));
  const p = new Probe(s, last);
  await p.choose();
  return { s, p };
}

const DAGBOARD: Part = { kind: 'dagboard', id: 'Prices', dagboard: create(DagboardSchema, { tabs: [{ name: 'Main' }] }), searchMetadata: null };
const SNAPSHOT: Part = { kind: 'snapshot', id: 'Prices', snapshot: create(DagResultsSchema, { computationUuid: 'run-1' }) };
const DOUBLE = 'def handle(x):\n    return 2 * x\n';

// A package whose widget is of this type
const widgetPackage = (name: string, subType: string): WidgetPackage => ({
  manifest: {
    manifestVersion: 1, name, version: '1.0.0', license: 'MIT', repository: `https://github.com/${name.slice(1)}`, script: 'widget.js',
    widget: {
      kind: 'visualization', subType, icon: 'tabler:chart-candle', inputs: [{ name: '', type: 'float', container: 'series' }], outputs: [], settings: [],
      layout: { col: 0, row: 0, w: 6, h: 4 },
    },
  },
  script: "draw('1.0.0')",
});
const CANDLESTICK = widgetPackage('@acme/candlestick', 'Candlestick');
const SYMBOL = widgetPackage('@acme/symbol', 'Symbol');

describe('readFolder', () => {
  it('reads each file the repo keeps, by the path it\'s synced by, and leaves the rest to the folder', async () => {
    const { s, p } = await probe();
    s.folder.put('dagboards/Prices.dgb', p.bytesOf(DAGBOARD));
    s.folder.put('dagboards/Prices.results.json', p.bytesOf(SNAPSHOT));
    s.folder.put('dagboards/notes.txt', 'notes');
    s.folder.put('workspace/double.py', DOUBLE);
    s.folder.put('workspace/notes.txt', 'notes');
    s.folder.put('data/prices.csv', 'a,b\n');
    s.folder.put('.dagboard/sources.json', p.bytesOf({ kind: 'sources', sources: new Map() }));
    s.folder.put('README.md', '# Prices\n');
    s.folder.put('elsewhere/double.py', DOUBLE);
    const found = await p.readBoth();
    expect(found.paths).toEqual(['.dagboard/snapshots/Prices.json', '.dagboard/sources.json', 'dagboards/Prices.dgb', 'data/prices.csv', 'workspace/double.py']);
    expect(found.remotes.get('.dagboard/snapshots/Prices.json')).toMatchObject({ file: 'dagboards/Prices.results.json', part: 'snapshot' });
    expect(found.remotes.get('dagboards/Prices.dgb')).toMatchObject({ file: 'dagboards/Prices.dgb', part: 'dagboard' });
    expect(found.remotes.get('workspace/double.py')).toMatchObject({ part: 'brick' });
    expect(found.skipped).toEqual([]);
  });

  it('leaves out an empty file it never synced, as a write stopped half-way, but keeps an empty data file, and one it synced', async () => {
    const { s, p } = await probe([synced('workspace/fit.py', { lastModified: 1, size: 1 })]);
    s.folder.put('dagboards/Half.dgb', '');
    s.folder.put('workspace/double.py', '');
    s.folder.put('workspace/fit.py', '');
    s.folder.put('data/empty.csv', '');
    const found = await p.readBoth();
    expect(found.paths).toEqual(['data/empty.csv', 'workspace/fit.py']);
  });

  it('takes the last sync\'s hash for a file whose time and size it recorded, and reads one that changed', async () => {
    const s = sides();
    s.folder.put('pyproject.toml', pyprojectText('workspace'));
    s.folder.put('workspace/double.py', DOUBLE, 1000);
    s.folder.put('workspace/fit.py', DOUBLE, 1000);
    const size = new TextEncoder().encode(DOUBLE).length;
    const p = new Probe(s, [synced('workspace/double.py', { lastModified: 1000, size, hash: 'kept' }), synced('workspace/fit.py', { lastModified: 999, size, hash: 'kept' })]);
    await p.choose();
    const found = await p.readBoth();
    expect(found.remotes.get('workspace/double.py')).toMatchObject({ hash: 'kept', part: undefined });
    expect(found.remotes.get('workspace/fit.py')).toMatchObject({ part: 'brick' });
    expect(found.remotes.get('workspace/fit.py')?.hash).not.toBe('kept');
  });

  it('takes a snapshot kept in both places once, with the other file as its other copy', async () => {
    const { s, p } = await probe();
    s.folder.put('dagboards/Prices.results.json', p.bytesOf(SNAPSHOT));
    s.folder.put('.dagboard/snapshots/Prices.json', p.bytesOf(SNAPSHOT));
    const found = await p.readBoth();
    expect(found.remotes.get('.dagboard/snapshots/Prices.json')).toMatchObject({ file: 'dagboards/Prices.results.json', other: '.dagboard/snapshots/Prices.json' });
  });

  it('reads each widget\'s folder as one path, with all its files, and leaves a folder without a widget.json to the folder', async () => {
    const { s, p } = await probe();
    widgetFolderFiles(CANDLESTICK).forEach((bytes, path) => s.folder.put(path, bytes));
    s.folder.put('widgets/Candlestick/src/index.ts', 'draw()');
    s.folder.put('widgets/Notes/readme.txt', 'notes');
    const found = await p.readBoth();
    expect(found.paths).toEqual(['widgets/Candlestick/']);
    expect(found.remotes.get('widgets/Candlestick/')).toMatchObject({
      file: 'widgets/Candlestick/widget.json', part: 'widget',
      files: ['widgets/Candlestick/src/index.ts', 'widgets/Candlestick/widget.js', 'widgets/Candlestick/widget.json'],
    });
  });

  it('reads an earlier release\'s package file as its widget, by its folder, or as the other copy of the folder the folder has', async () => {
    const { s, p } = await probe();
    s.folder.put('.dagboard/widgets/@acme/symbol.tgz', await writePackageFile(SYMBOL));
    s.folder.put('.dagboard/widgets/@acme/candlestick.tgz', await writePackageFile(CANDLESTICK));
    widgetFolderFiles(CANDLESTICK).forEach((bytes, path) => s.folder.put(path, bytes));
    s.folder.put('.dagboard/widgets/notes.txt', 'notes');
    const found = await p.readBoth();
    expect(found.paths).toEqual(['widgets/Candlestick/', 'widgets/Symbol/']);
    expect(found.remotes.get('widgets/Symbol/')).toMatchObject({ file: '.dagboard/widgets/@acme/symbol.tgz', part: 'widget' });
    expect(found.remotes.get('widgets/Candlestick/')).toMatchObject({ file: 'widgets/Candlestick/widget.json', other: '.dagboard/widgets/@acme/candlestick.tgz' });
    expect(found.packages.sort()).toEqual(['.dagboard/widgets/@acme/candlestick.tgz', '.dagboard/widgets/@acme/symbol.tgz']);
  });

  it('skips a package file that holds another widget than its name says', async () => {
    const { s, p } = await probe();
    s.folder.put('.dagboard/widgets/@acme/symbol.tgz', await writePackageFile(CANDLESTICK));
    const found = await p.readBoth();
    expect(found.paths).toEqual([]);
    expect(found.skipped).toEqual(['.dagboard/widgets/@acme/symbol.tgz']);
  });

  it('skips a lock it can\'t read', async () => {
    const { s, p } = await probe();
    s.folder.put('.dagboard/lock.json', '{');
    const found = await p.readBoth();
    expect(found.skipped).toEqual(['.dagboard/lock.json']);
    expect(found.locked).toEqual([]);
  });

  it('counts the conflict copies, and keeps each folder of the files it listed as the folder spells it', async () => {
    const { s, p } = await probe();
    s.folder.put('conflicts/2026-10-18T10-00-00.000Z/dagboards/Prices.dgb', 'old');
    s.folder.put('conflicts/2026-10-19T10-00-00.000Z/workspace/double.py', 'old');
    s.folder.put('workspace/Txt/__init__.py', '');
    s.folder.put('workspace/Txt/upper.py', DOUBLE);
    const found = await p.readBoth();
    expect(found.conflictCopies).toBe(2);
    expect(found.folders).toEqual(new Map([['workspace', new Set(['workspace'])], ['workspace/txt', new Set(['workspace/Txt'])]]));
  });

  it('stops when the folder is gone', async () => {
    const { s, p } = await probe();
    s.folder.detach();
    await expect(p.readBoth()).rejects.toMatchObject({ code: Code.NOT_FOUND });
  });
});

describe('folderState', () => {
  it('gives a widget\'s folder\'s latest change and total size, with its widget.json\'s contents', async () => {
    const { s, p } = await probe();
    s.folder.put('widgets/W/widget.json', '{}', 1000);
    s.folder.put('widgets/W/widget.js', 'draw()', 3000);
    s.folder.put('widgets/W/src/a.ts', 'a', 2000);
    const files = await listFiles(s.folder, 'widgets', true);
    const state = await p.stateOf(files, files.find(({ path }) => path === 'widgets/W/widget.json')!);
    expect(state).toMatchObject({ lastModified: 3000, size: 9, empty: false });
    expect(new TextDecoder().decode(await state!.arrayBuffer())).toBe('{}');
  });

  it('says whether its widget.json is empty, and gives none when one of its files can\'t be read', async () => {
    const { s, p } = await probe();
    s.folder.put('widgets/W/widget.json', '');
    s.folder.put('widgets/W/widget.js', 'draw()');
    const files = await listFiles(s.folder, 'widgets', true);
    const manifest = files.find(({ path }) => path === 'widgets/W/widget.json')!;
    expect(await p.stateOf(files, manifest)).toMatchObject({ empty: true, size: 6 });
    const script = files.find(({ path }) => path === 'widgets/W/widget.js')!;
    await script.parent.removeEntry(script.handle.name);
    expect(await p.stateOf(files, manifest)).toBeUndefined();
    expect(p.found().plan.get('widgets/W/widget.js')).toBe('leave');
  });
});
