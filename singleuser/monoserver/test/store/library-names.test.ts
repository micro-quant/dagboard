// The workspace's library name as Storage keeps the workspace in a place: a new workspace's
// library is named from the repo or folder, a workspace with bricks whose library still has the
// default name, `workspace`, is asked for a name before it's kept in a repo others reach, and keeps
// it in a folder on the device, and a place that names a library already keeps its name.

import { Code, RpcError } from '@microquant/contracts/rpc';
import { STORAGE_STATUS, STORAGE_SYNC, STORAGE_USE_FOLDER, STORAGE_USE_REPO } from '@microquant/contracts/storage';
import { beforeEach, describe, expect, it } from 'vitest';
import { pyprojectText } from '../../src/bundles/repo.ts';
import { StorageService } from '../../src/store/index.ts';
import { DAGBOARD, dagboardUsing, saveBrick, searchMetadata, type Workspace } from '../bundles/fixtures.ts';
import { Clock } from './folder-fakes.ts';
import { device, tab, type Tab } from './folder-fixtures.ts';
import { MemoryFolder } from './memory-folder.ts';
import { FakeGitHub } from './repo-fakes.ts';

let clock: Clock;
let github: FakeGitHub;
beforeEach(() => {
  clock = new Clock();
  github = new FakeGitHub({ clock: clock.ms });
});

const DOUBLE = 'def handle(x: float) -> float:\n    """Doubles x."""\n    return 2 * x\n';

const saveDagboard = (ws: Workspace, id: string) =>
  ws.store.save({ type: DAGBOARD, id, object: dagboardUsing(), searchMetadata: searchMetadata(id) });

async function rejection(promise: Promise<unknown>): Promise<RpcError> {
  const err = await promise.then(() => undefined, (e: unknown) => e);
  expect(err).toBeInstanceOf(RpcError);
  return err as RpcError;
}

// A tab over the fake's repos, and Storage's methods over it, as the router serves them
function storageOf(): { t: Tab; storage: Record<string, (body: unknown) => Promise<unknown>> } {
  const repos = github.repos();
  const t = tab(device(), clock, { repos });
  return { t, storage: new StorageService(t.store, t.driver, undefined, repos, undefined, () => t.bundles.appLibraries()).methods() };
}

describe("a new workspace's library", () => {
  it("is named from the repo it's first kept in, in the user's settings and the repo's pyproject.toml", async () => {
    const { t, storage } = storageOf();
    await saveDagboard(t, 'Prices');
    const repo = github.repo('ada/dagboards');

    expect(await storage[STORAGE_STATUS]({})).not.toHaveProperty('unnamedLibrary');
    await storage[STORAGE_USE_REPO]({ host: 'github.com', path: 'ada/dagboards' });
    await storage[STORAGE_SYNC]({ confirm: true });

    expect(await t.bundles.library()).toBe('ada_dagboards');
    expect(github.text(repo, 'pyproject.toml')).toContain('name = "ada_dagboards"');
    // A brick saved since goes in the package of that name
    await saveBrick(t, '_private/double', DOUBLE);
    await storage[STORAGE_SYNC]({});
    expect(github.paths(repo)).toContain('ada_dagboards/double.py');
  });

  it("is named from a folder's name, and from the default name of a new one", async () => {
    for (const [name, library] of [['Ada Reports', 'ada_reports'], ['dagboard.workspace', 'dagboard_workspace']]) {
      const { t, storage } = storageOf();
      const folder = new MemoryFolder({ name, clock: clock.ms });
      await storage[STORAGE_USE_FOLDER]({ folder, history: false });
      await storage[STORAGE_SYNC]({ confirm: true });
      expect(await t.bundles.library(), name).toBe(library);
      expect(folder.text('pyproject.toml'), name).toContain(`name = "${library}"`);
    }
  });

  it("is never one of the app's libraries", async () => {
    const { t, storage } = storageOf();
    const [taken] = t.bundles.appLibraries();
    expect(taken).toBeDefined();
    const folder = new MemoryFolder({ name: taken!, clock: clock.ms });
    await storage[STORAGE_USE_FOLDER]({ folder, history: false });
    await storage[STORAGE_SYNC]({ confirm: true });
    expect(await t.bundles.library()).toBe(`${taken}_2`);
  });

  it("takes the name a repo's workspace has already, as a second browser opens it", async () => {
    const repo = github.repo('ada/dagboards', { 'pyproject.toml': pyprojectText('rates'), 'rates/double.py': DOUBLE });
    const { t, storage } = storageOf();
    await storage[STORAGE_USE_REPO]({ host: 'github.com', path: 'ada/dagboards' });
    await storage[STORAGE_SYNC]({ confirm: true });
    expect(await t.bundles.library()).toBe('rates');
    expect(github.text(repo, 'pyproject.toml')).toContain('name = "rates"');
  });
});

describe('a workspace whose library is still called workspace', () => {
  it('is asked for a name before it is kept in a repo others reach, and takes the name it is given', async () => {
    const { t, storage } = storageOf();
    await saveBrick(t, '_private/double', DOUBLE);
    const repo = github.repo('ada/dagboards');

    expect(await storage[STORAGE_STATUS]({})).toMatchObject({ location: 'browser', unnamedLibrary: true });
    const asked = await rejection(storage[STORAGE_USE_REPO]({ host: 'github.com', path: 'ada/dagboards' }));
    expect([asked.code, asked.message]).toEqual([Code.FAILED_PRECONDITION, expect.stringContaining('give it a name before keeping the workspace where others can reach it')]);
    expect(await t.driver.status()).toEqual({ location: 'browser' });
    expect(github.paths(repo)).toEqual([]);

    // A name that isn't a lower-case Python package's, or is the default, is refused
    for (const library of ['Rates', '2rates', 'class', 'workspace', 'my-rates', ...t.bundles.appLibraries()]) {
      expect((await rejection(storage[STORAGE_USE_REPO]({ host: 'github.com', path: 'ada/dagboards', library }))).code, library).toBe(Code.INVALID_ARGUMENT);
    }

    await storage[STORAGE_USE_REPO]({ host: 'github.com', path: 'ada/dagboards', library: 'ada_rates' });
    await storage[STORAGE_SYNC]({ confirm: true });
    expect(await t.bundles.library()).toBe('ada_rates');
    expect(github.paths(repo)).toContain('ada_rates/double.py');
    expect(github.text(repo, 'pyproject.toml')).toContain('name = "ada_rates"');
    expect(await storage[STORAGE_STATUS]({})).not.toHaveProperty('unnamedLibrary');
  });

  it('keeps its name in a folder on the device, which no one else reaches', async () => {
    const { t, storage } = storageOf();
    await saveBrick(t, '_private/double', DOUBLE);
    const folder = new MemoryFolder({ name: 'Ada Reports', clock: clock.ms });
    await storage[STORAGE_USE_FOLDER]({ folder, history: false });
    await storage[STORAGE_SYNC]({ confirm: true });
    expect(await t.bundles.library()).toBe('workspace');
    expect(folder.paths()).toContain('workspace/double.py');
  });

  it("keeps the name it was given, which isn't asked for again", async () => {
    const { t, storage } = storageOf();
    await saveBrick(t, '_private/double', DOUBLE);
    const folder = new MemoryFolder({ name: 'Ada Reports', clock: clock.ms });
    await storage[STORAGE_USE_FOLDER]({ folder, history: false, library: 'fx' });
    await storage[STORAGE_SYNC]({ confirm: true });
    expect(await t.bundles.library()).toBe('fx');
    expect(folder.paths()).toContain('fx/double.py');

    const repo = github.repo('ada/fx');
    await storage[STORAGE_USE_REPO]({ host: 'github.com', path: 'ada/fx' });
    await storage[STORAGE_SYNC]({ confirm: true });
    expect(github.paths(repo)).toContain('fx/double.py');
  });
});
