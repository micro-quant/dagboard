// The same workspace in every place it can be kept: one browser keeps it in a folder on the
// device, in Google Drive, OneDrive and Dropbox, in the subscriber's account, in a repo on a git
// server, on GitHub and on GitLab, each over its fake, one after another, and then in the browser
// alone again. Each place holds the same files, byte for byte, the lock among them, and so does
// the browser's download, so moving the workspace between them changes nothing in it; and a
// second browser that opens any of them has the same workspace as the first.
//
// What's genuinely a place's own is left out of the comparison: the git history that the app
// keeps in a folder on the device, in its `.git`, which a drive or a repo doesn't get, and what a
// download adds so that it stands alone: the lock's `backup`, and the libraries' code, the
// pack of the commits it pins with each commit's tree. A fork of a library is kept where each place
// keeps forks, which the forks' own tests check, so this workspace has none.

import type { PinnedCommit } from '@microquant/contracts/repo-layout';
import { DRIVE_PROVIDERS, type DriveProvider, type StorageRepo } from '@microquant/contracts/storage';
import { packageFileName, writePackageFile } from '@microquant/contracts/widget-packages';
import type { WidgetPackage } from '@microquant/contracts/widgets';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { unzip } from '../../src/bundles/files.ts';
import { LOCK, lockFile, PINNED_PACK, readLock } from '../../src/bundles/repo.ts';
import { pinnedKey, pinObject } from '../../src/sources/pinned.ts';
import { Drives } from '../../src/store/drive/index.ts';
import { GITLAB_API, Repos } from '../../src/store/repo/index.ts';
import { InstalledWidgets } from '../../src/widgets/index.ts';
import { DAGBOARD, dagboardUsing, saveBrick, saveSettings, searchMetadata, SNAPSHOT, snapshot, type Workspace } from '../bundles/fixtures.ts';
import { FAKE_ACCOUNT_SERVICE, FakeAccountStorage } from './account-fakes.ts';
import { FAKE_ROOTS, FakeDrive } from './drive-fakes.ts';
import { Clock } from './folder-fakes.ts';
import { device, tab, type Tab } from './folder-fixtures.ts';
import { FakeGitServer } from './git-server-fake.ts';
import { MemoryFolder } from './memory-folder.ts';
import { FakeGitHub, FakeGitLab } from './repo-fakes.ts';

const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

// The name the app gives a new folder or repo
const NAME = 'dagboard.workspace';
const RATES = 'github.com/acme/rates';
const COMMIT = 'a'.repeat(40);
const KEPT = '2026-10-21T16:00:00.000Z';

const CANDLESTICK: WidgetPackage = {
  manifest: {
    manifestVersion: 1, name: '@acme/candlestick', version: '1.2.0', license: 'MIT', repository: 'https://github.com/acme/candlestick', script: 'widget.js',
    widget: {
      kind: 'visualization', subType: 'Candlestick', icon: 'tabler:chart-candle', inputs: [{ name: '', type: 'float', container: 'series' }], outputs: [], settings: [],
      layout: { col: 0, row: 0, w: 6, h: 4 },
    },
  },
  script: "draw('1.2.0')",
};

let clock: Clock;
let server: FakeGitServer;
let drives: Record<DriveProvider, FakeDrive>;
let account: FakeAccountStorage;
let github: FakeGitHub;
let gitlab: FakeGitLab;
beforeEach(() => {
  clock = new Clock();
  server = new FakeGitServer({ clock: clock.ms });
  drives = Object.fromEntries(DRIVE_PROVIDERS.map((provider) => [provider, new FakeDrive(provider, { clock: clock.ms })])) as Record<DriveProvider, FakeDrive>;
  account = new FakeAccountStorage({ clock: clock.ms });
  github = new FakeGitHub({ clock: clock.ms });
  gitlab = new FakeGitLab({ clock: clock.ms });
});
afterEach(() => server.close());

// A browser of its own, which reaches every drive, the account and every host, with the user's
// token for each, as the window gives them
function browser(): Tab {
  const reached = new Drives({
    fetch: (url, init) => {
      const at = String(url);
      if (at.startsWith(FAKE_ACCOUNT_SERVICE)) {
        return account.fetch(url, init);
      }
      if (at.startsWith(FAKE_ROOTS.google.api) || at.startsWith(FAKE_ROOTS.google.upload)) {
        return drives['google-drive'].fetch(url, init);
      }
      return (at.startsWith(FAKE_ROOTS.graph) || at.startsWith(FAKE_ROOTS.graphUploads) ? drives.onedrive : drives.dropbox).fetch(url, init);
    },
    account: FAKE_ACCOUNT_SERVICE,
  });
  DRIVE_PROVIDERS.forEach((provider) => reached.setToken(provider, drives[provider].token));
  reached.setToken('dagboard', account.token);
  const repos = new Repos({
    fetch: (url, init) => (String(url).startsWith(GITLAB_API) ? gitlab : github).fetch(url, init),
    serverFetch: server.fetch, now: clock.ms,
  });
  repos.setToken('github.com', github.token!);
  repos.setToken('gitlab.com', gitlab.token!);
  repos.setToken(server.host, server.token!);
  return tab(device(), clock, { drives: reached, repos });
}

// A workspace with something of each kind it keeps: dagboards, one whose results are kept with it
// and one with a snapshot, a brick of its own, a git library's commit a dagboard pins, a data
// file, a widget, the favourites, the appearance, and the browser's own theme and tips
async function fill(ws: Workspace): Promise<void> {
  await saveBrick(ws, '_private/rates.fx', 'def handle(x):\n    return x * 2\n');
  await ws.store.save({ type: DAGBOARD, id: 'D1', object: dagboardUsing('_private/rates.fx'), searchMetadata: searchMetadata('one') });
  await ws.store.save({ type: DAGBOARD, id: 'D2', object: dagboardUsing('_root.lib/examples/math.sqrt'), searchMetadata: searchMetadata('two', 'fx') });
  await ws.store.save({ type: DAGBOARD, id: 'D3', object: dagboardUsing(`${RATES}@${COMMIT}/fx.convert`), searchMetadata: searchMetadata('three') });
  const pin = pinnedKey(RATES, COMMIT);
  await ws.store.save({ type: pin.type, id: pin.id, object: pinObject({ repo: RATES, commit: COMMIT, tag: 'v1.0.0', kept: KEPT, trusted: KEPT }) });
  await ws.store.save({ type: SNAPSHOT, id: 'D1', object: snapshot(1) });
  await ws.store.save({ type: SNAPSHOT, id: 'D2', object: snapshot(2) });
  await saveSettings(ws, {
    userSettings: { favourites: ['dashboard:_root._private.D1'], siteAppearance: { colorScheme: 'dark', styles: { committedResults: ['D1'], tipsOff: true } } },
    appearance: { colorScheme: 'light' },
  });
  await ws.store.write({ data: [{ path: 'prices.csv', bytes: new TextEncoder().encode('close\n1\n') }] });
  await new InstalledWidgets({ store: ws.store, now: clock.now }).install(await writePackageFile(CANDLESTICK), packageFileName(CANDLESTICK.manifest));
}

// A place the workspace can be kept in: how a browser chooses it, and the files it holds
interface Place {
  name: string;
  use(t: Tab): Promise<unknown>;
  files(): Map<string, Uint8Array>;
}

// Each place, new and empty, under the name the app gives a new folder or repo
function places(): Place[] {
  const folder = new MemoryFolder({ name: NAME, clock: clock.ms });
  const inDrives = DRIVE_PROVIDERS.map((provider): Place => {
    const there = drives[provider].folder(NAME);
    return { name: provider, use: (t) => t.useDrive(there.ref), files: () => there.files() };
  });
  const inAccount = account.folder(NAME);
  const onServer = server.repo(`ada/${NAME}.git`);
  const hosted = (host: FakeGitHub): Place => {
    const repo: StorageRepo = host.repo(`ada/${NAME}`);
    return { name: host.host, use: (t) => t.useRepo(repo), files: () => host.files(repo) };
  };
  return [
    // With the folder's own git history, which only a folder on the device keeps
    { name: 'a folder on the device', use: (t) => t.use(folder, { history: true }), files: () => withoutPaths(folder.files(), '.git/') },
    ...inDrives,
    { name: 'the account', use: (t) => t.useDrive(inAccount.ref), files: () => inAccount.files() },
    { name: 'a git server', use: (t) => t.useRepo(onServer), files: () => server.files(onServer) },
    hosted(github),
    hosted(gitlab),
  ];
}

const withoutPaths = (files: Map<string, Uint8Array>, prefix: string) => new Map([...files].filter(([path]) => !path.startsWith(prefix)));

// A pin as a place's lock has it, without the tree of the commit a download carries
const withoutTree = (pin: PinnedCommit) => Object.fromEntries(Object.entries(pin).filter(([key]) => key !== 'tree')) as PinnedCommit;

// The browser's workspace as its download writes it, without what the download adds to stand alone
async function downloaded(ws: Workspace): Promise<Map<string, Uint8Array>> {
  const files = unzip(await ws.bundles.export());
  files.delete(PINNED_PACK);
  const { edition, libraries, runtimes, widgets, commits, environment } = readLock(files.get(LOCK)!);
  files.set(LOCK, lockFile({
    libraries, runtimes, widgets, commits: commits?.map((pin) => withoutTree(pin)), ...(environment !== undefined && { environment }),
  }, edition));
  return files;
}

// The files as text, by path in order, so a difference names its file
const texts = (files: Map<string, Uint8Array>) => Object.fromEntries([...files].sort(([a], [b]) => (a < b ? -1 : 1)).map(([path, bytes]) => [path, decode(bytes)]));

describe('the same workspace in every place it can be kept', () => {
  it("holds the same files and lock in each place, and in the browser's download, as one browser moves it from one to the next and back", async () => {
    const a = browser();
    await fill(a);
    const before = texts(await downloaded(a));

    const held: Record<string, Record<string, string>> = {};
    for (const place of places()) {
      clock.tick();
      await place.use(a);
      held[place.name] = texts(place.files());
    }
    await a.driver.useBrowser();

    const expected = Object.fromEntries(Object.keys(held).map((name) => [name, before]));
    expect(held).toEqual(expected);
    // What each place holds is the workspace, and its library is the one it had
    expect(Object.keys(before)).toEqual(expect.arrayContaining([
      '.dagboard/bricks/rates/fx.json', LOCK, '.dagboard/settings/appearance.json', '.dagboard/settings/user.json', '.dagboard/snapshots/D2.json',
      '.gitignore', 'README.md', 'dagboards/D1.dgb', 'dagboards/D1.results.json', 'dagboards/D3.dgb', 'data/prices.csv', 'pyproject.toml',
      'widgets/Candlestick/widget.json', 'workspace/rates/fx.py',
    ]));
    expect(JSON.parse(before[LOCK]!)).toMatchObject({ commits: [{ repo: RATES, commit: COMMIT, tag: 'v1.0.0' }] });
    // Nothing in it names the place it was kept in
    expect(Object.values(before).join('\n')).not.toMatch(/src=drive:|dagboard\.workspace/);
    expect(texts(await downloaded(a))).toEqual(before);
  });

  it('opens as the same workspace in a second browser, from each place', async () => {
    const a = browser();
    await fill(a);
    const workspace = texts(await downloaded(a));

    for (const place of places()) {
      clock.tick();
      await place.use(a);
      const b = browser();
      await place.use(b);
      expect({ place: place.name, workspace: texts(await downloaded(b)) }).toEqual({ place: place.name, workspace });
    }
  });
});
