// A folder's sync, the library's name on its own: the default with no pyproject.toml, the name a
// new pyproject.toml gives, one it refuses, a rename on either side since the last sync, the newer
// winning when both renamed it, and the package's files moved when the app's name wins.

import { describe, expect, it } from 'vitest';
import { pyprojectText } from '../../../src/bundles/repo.ts';
import type { SyncedFile } from '../../../src/store/folder/device.ts';
import { SyncLibrary } from '../../../src/store/folder/sync/read/library.ts';
import { saveSettings } from '../../bundles/fixtures.ts';
import { sides, synced, type Sides } from './sides.ts';

class Probe extends SyncLibrary {
  private readonly s: Sides;

  constructor(s: Sides, last: SyncedFile[] = []) {
    super(s.options);
    this.s = s;
    this.base = new Map(last.map((file) => [file.path, file]));
    last.forEach((file) => this.recorded.set(file.path, file));
    last.forEach((file) => s.device.synced.set(file.path, file));
  }

  async choose() {
    await this.chooseLibrary();
    return {
      library: this.library, localLibrary: this.localLibrary, named: this.pyproject?.library, relabel: this.relabel,
      written: this.report.written, removed: this.report.removed, skipped: this.report.skipped,
      base: [...this.base.keys()], recorded: [...this.recorded.keys()], device: [...this.s.device.synced.keys()],
      // The brick a dagboard's file names by a reference, as the sync writes them, and reads them
      id: (reference: string) => this.ids.id(reference), readId: (reference: string) => this.readIds.id(reference),
    };
  }
}

const named = (s: Sides, library: string) => saveSettings(s.ws, { userSettings: { siteAppearance: { styles: { workspaceLibrary: library } } } });

describe('SyncLibrary', () => {
  it('keeps the default name when the folder has no pyproject.toml', async () => {
    const s = sides();
    const found = await new Probe(s).choose();
    expect(found).toMatchObject({ library: 'workspace', localLibrary: 'workspace', named: undefined, relabel: false, written: [], skipped: [] });
    expect(found.id('workspace/double')).toBe('_private/double');
  });

  it('takes the name a new pyproject.toml gives, without relabelling', async () => {
    const s = sides();
    s.folder.put('pyproject.toml', pyprojectText('prices'));
    const found = await new Probe(s).choose();
    expect(found).toMatchObject({ library: 'prices', localLibrary: 'workspace', named: 'prices', relabel: false, written: [] });
    expect(found.id('prices/double')).toBe('_private/double');
  });

  it('skips a pyproject.toml that names one of the app\'s libraries, and keeps the settings\' name', async () => {
    const s = sides();
    s.folder.put('pyproject.toml', pyprojectText('examples'));
    const found = await new Probe(s).choose();
    expect(found).toMatchObject({ library: 'workspace', named: undefined, skipped: ['pyproject.toml'] });
  });

  it('takes the folder\'s rename, and forgets the last states under the old name', async () => {
    const s = sides();
    await named(s, 'old');
    s.clock.tick();
    s.folder.put('pyproject.toml', pyprojectText('renamed'));
    s.folder.put('renamed/double.py', 'def handle(x):\n    return 2 * x\n');
    const found = await new Probe(s, [synced('pyproject.toml', { meta: 'old' }), synced('old/double.py'), synced('dagboards/A.dgb')]).choose();
    expect(found).toMatchObject({ library: 'renamed', localLibrary: 'old', relabel: true, written: [], removed: [] });
    expect(found.base).toEqual(['pyproject.toml', 'dagboards/A.dgb']);
    expect(found.recorded).toEqual(['pyproject.toml', 'dagboards/A.dgb']);
    expect(found.device).toEqual(['pyproject.toml', 'dagboards/A.dgb']);
    // The dagboards' files that name the old library still read as the workspace's bricks
    expect(found.readId('old/double')).toBe('_private/double');
    expect(found.id('old/double')).not.toBe('_private/double');
  });

  it('keeps the app\'s name when the app renamed it after the folder did, and moves the package there', async () => {
    const s = sides();
    s.folder.put('pyproject.toml', pyprojectText('folders'));
    s.folder.put('folders/double.py', 'def handle(x):\n    return 2 * x\n');
    s.folder.put('folders/txt/upper.py', 'def handle(s):\n    return s.upper()\n');
    s.folder.put('folders/fit.py', 'def handle(y):\n    return y\n');
    s.folder.put('apps/fit.py', 'def handle(y):\n    return -y\n');
    s.clock.tick();
    await named(s, 'apps');
    const found = await new Probe(s, [synced('pyproject.toml', { meta: 'old' })]).choose();
    expect(found).toMatchObject({ library: 'apps', named: 'folders', relabel: true });
    expect([...found.written].sort()).toEqual(['apps/double.py', 'apps/txt/upper.py']);
    expect([...found.removed].sort()).toEqual(['folders/double.py', 'folders/txt/upper.py']);
    // The new folder's own fit.py stays, and the old one is skipped
    expect(found.skipped).toEqual(['folders/fit.py']);
    expect(s.folder.paths()).toEqual(['apps/double.py', 'apps/fit.py', 'apps/txt/upper.py', 'folders/fit.py', 'pyproject.toml']);
    expect(s.folder.text('apps/fit.py')).toBe('def handle(y):\n    return -y\n');
  });

  it('takes the folder\'s name when it renamed it after the app did', async () => {
    const s = sides();
    await named(s, 'apps');
    s.clock.tick();
    s.folder.put('pyproject.toml', pyprojectText('folders'));
    const found = await new Probe(s, [synced('pyproject.toml', { meta: 'old' })]).choose();
    expect(found).toMatchObject({ library: 'folders', localLibrary: 'apps', relabel: true, written: [] });
  });

  it('moves the package to the app\'s new name when the folder kept the last one', async () => {
    const s = sides();
    s.folder.put('pyproject.toml', pyprojectText('old'));
    s.folder.put('old/double.py', 'def handle(x):\n    return 2 * x\n');
    await named(s, 'renamed');
    const found = await new Probe(s, [synced('pyproject.toml', { meta: 'old' }), synced('old/double.py')]).choose();
    expect(found).toMatchObject({ library: 'renamed', named: 'old', relabel: true, written: ['renamed/double.py'], removed: ['old/double.py'] });
    expect(found.base).toEqual(['pyproject.toml']);
    expect(s.folder.paths()).toEqual(['pyproject.toml', 'renamed/double.py']);
  });
});
