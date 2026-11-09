// A folder's sync, the reading steps that need both sides read, on their own: an earlier release's
// package files moved to their widgets' folders, as the last sync left them, and forgotten once
// gone, and the package's modules that aren't bricks left to the folder.

import { packageFileName, writePackageFile } from '@microquant/contracts/widget-packages';
import type { WidgetPackage } from '@microquant/contracts/widgets';
import { describe, expect, it } from 'vitest';
import { pyprojectText } from '../../../src/bundles/repo.ts';
import type { SyncedFile } from '../../../src/store/folder/device.ts';
import { SyncReader } from '../../../src/store/folder/sync/read.ts';
import { InstalledWidgets } from '../../../src/widgets/index.ts';
import { sides, synced, type Sides } from './sides.ts';

class Probe extends SyncReader {
  private readonly s: Sides;

  constructor(s: Sides, last: SyncedFile[] = []) {
    super(s.options);
    this.s = s;
    this.base = new Map(last.map((file) => [file.path, file]));
    last.forEach((file) => this.recorded.set(file.path, file));
    last.forEach((file) => s.device.synced.set(file.path, file));
  }

  async readBoth() {
    await this.chooseLibrary();
    await this.readFolder();
    await this.readWorkingCopy();
  }

  async moved() {
    await this.movePackages();
    return { base: this.base, skipped: this.report.skipped, locals: this.locals };
  }

  async helpersLeft() {
    await this.leaveHelpers();
    return [...this.remotes.keys()].sort();
  }

  async forgotten() {
    await this.forgetPackages();
    return { recorded: [...this.recorded.keys()], device: [...this.s.device.synced.keys()] };
  }
}

const DOUBLE = 'def handle(x):\n    return 2 * x\n';
const CANDLESTICK: WidgetPackage = {
  manifest: {
    manifestVersion: 1, name: '@acme/candlestick', version: '1.0.0', license: 'MIT', repository: 'https://github.com/acme/candlestick', script: 'widget.js',
    widget: {
      kind: 'visualization', subType: 'Candlestick', icon: 'tabler:chart-candle', inputs: [{ name: '', type: 'float', container: 'series' }], outputs: [], settings: [],
      layout: { col: 0, row: 0, w: 6, h: 4 },
    },
  },
  script: "draw('1.0.0')",
};
const PACKAGE = '.dagboard/widgets/@acme/candlestick.tgz';

function workspaceFolder(): Sides {
  const s = sides();
  s.folder.put('pyproject.toml', pyprojectText('workspace'));
  return s;
}

describe('leaveHelpers', () => {
  it('leaves the package\'s modules that aren\'t bricks to the folder, but one another device synced as a brick', async () => {
    const s = workspaceFolder();
    s.folder.put('workspace/double.py', DOUBLE);
    s.folder.put('workspace/helper.py', 'X = 1\n');
    s.folder.put('workspace/_helper.py', DOUBLE);
    s.folder.put('workspace/_other.py', DOUBLE);
    s.folder.put('workspace/kept.py', 'X = 2\n');
    s.folder.put('.dagboard/bricks/_helper.json', '{}');
    const p = new Probe(s, [synced('workspace/kept.py')]);
    await p.readBoth();
    expect(await p.helpersLeft()).toEqual(['workspace/_helper.py', 'workspace/double.py', 'workspace/kept.py']);
  });
});

describe('movePackages', () => {
  const install = async (s: Sides) => new InstalledWidgets({ store: s.ws.store, now: s.clock.now })
    .install(await writePackageFile(CANDLESTICK), packageFileName(CANDLESTICK.manifest));

  it('takes the last sync\'s state of a package file as its widget\'s folder\'s, where the working copy didn\'t change it', async () => {
    const s = workspaceFolder();
    await install(s);
    const record = (await s.workingCopy.list('google.protobuf.Struct')).find(({ id }) => id.includes('candlestick'))!;
    const p = new Probe(s, [synced(PACKAGE, { object: record.metadata.hash, hash: 'packed' })]);
    await p.readBoth();
    const { base, locals } = await p.moved();
    expect(base.get('widgets/Candlestick/')).toEqual({ ...synced(PACKAGE, { object: record.metadata.hash }), path: 'widgets/Candlestick/', hash: locals.get('widgets/Candlestick/')!.hash });
  });

  it('takes no state where the working copy changed the widget since, and leaves alone a widget whose package file is unreadable', async () => {
    const s = workspaceFolder();
    await install(s);
    const p = new Probe(s, [synced(PACKAGE, { object: 'another', hash: 'packed' })]);
    await p.readBoth();
    expect((await p.moved()).base.has('widgets/Candlestick/')).toBe(false);

    const t = workspaceFolder();
    await install(t);
    t.folder.put(PACKAGE, 'not a package');
    const q = new Probe(t, [synced(PACKAGE, { object: 'another', hash: 'packed' })]);
    await q.readBoth();
    const moved = await q.moved();
    expect(moved.base.has('widgets/Candlestick/')).toBe(false);
    expect(moved.skipped).toEqual([PACKAGE, 'widgets/Candlestick/']);
  });
});

describe('forgetPackages', () => {
  it('forgets the last syncs\' states of the package files that are gone, and keeps those the folder still has', async () => {
    const s = workspaceFolder();
    s.folder.put(PACKAGE, await writePackageFile(CANDLESTICK));
    const p = new Probe(s, [synced(PACKAGE), synced('.dagboard/widgets/@acme/symbol.tgz'), synced('workspace/double.py')]);
    await p.readBoth();
    expect(await p.forgotten()).toEqual({ recorded: [PACKAGE, 'workspace/double.py'], device: [PACKAGE, 'workspace/double.py'] });
  });
});
