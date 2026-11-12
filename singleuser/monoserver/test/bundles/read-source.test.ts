// Reading a source from outside the app: a repo on GitHub or GitLab, through fakes of
// their REST APIs that answer as the hosts do, a folder the user picked, in memory, and a folder
// in each cloud drive, through the drives' fakes, into a bundle of what the app reads of
// it, which the untrusted import previews and the trusting one records with its origin. Also the
// limits, the hosts' and the drives' failures, ReadSource's requests, and the zip sources added
// by older releases, whose records still load. A source's widgets come as their readable files.

import { EMPTY_REPO, GIT_HOSTS_ERROR_DOMAIN, READ_SOURCE, SOURCE_LIMIT_BYTES, SOURCE_LIMIT_FILES, type SourceRead } from '@microquant/contracts/bundles';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { DRIVE_PROVIDERS } from '@microquant/contracts/storage';
import { describe, expect, it } from 'vitest';
import { BundleService, SourceReader } from '../../src/bundles/index.ts';
import { unzip, zip } from '../../src/bundles/files.ts';
import { readTree, type Fetch } from '../../src/bundles/git-hosts.ts';
import { sourcePart, sourceRequest } from '../../src/bundles/read-source.ts';
import { fromTopFolder, pyprojectText } from '../../src/bundles/repo.ts';
import { InstalledWidgets } from '../../src/widgets/index.ts';
import { FakeDrive, type FakeDriveFolder } from '../store/drive-fakes.ts';
import { MemoryFolder } from '../store/memory-folder.ts';
import { format4Of } from '../format4.ts';
import { DAGBOARD, dagboardUsing, saveBrick, snapshot, SNAPSHOT, workspace } from './fixtures.ts';

const encode = (value: string) => new TextEncoder().encode(value);
const COMMIT = 'a'.repeat(40);
const TAGGED = 'b'.repeat(40);

async function rejection(promise: Promise<unknown>): Promise<RpcError> {
  const err = await promise.then(() => undefined, (e: unknown) => e);
  expect(err).toBeInstanceOf(RpcError);
  return err as RpcError;
}

// A repo whose library is `ada`, with what the app reads of it, and what it doesn't
const ADA = new Map<string, Uint8Array>([
  ['pyproject.toml', encode(pyprojectText('ada'))],
  ['README.md', encode('# Ada\n')],
  ['.gitignore', encode('.dagboard/snapshots/\n')],
  ['ada/__init__.py', encode('')],
  ['ada/double.py', encode('def handle(x):\n    return 2 * x\n')],
  ['ada/txt/__init__.py', encode('')],
  ['ada/txt/upper.py', encode('def handle(s):\n    return s.upper()\n')],
  ['ada/notes.txt', encode('not code')],
  ['dagboards/Doubling.dgb', encode('{}')],
  ['dagboards/Doubling.results.json', encode('{}')],
  ['dagboards/old/Kept.dgb', encode('{}')],
  ['.dagboard/lock.json', encode('{}')],
  ['.dagboard/bricks/double.json', encode('{}')],
  ['.dagboard/bricks/txt/upper.json', encode('{}')],
  ['.dagboard/settings/user.json', encode('{}')],
  ['.dagboard/sources.json', encode('{}')],
  ['.dagboard/snapshots/Doubling.json', encode('{}')],
  ['data/prices.csv', encode('close\n1\n')],
  ['data/2026/q1.csv', encode('close\n2\n')],
  ['scripts/build.py', encode('print(1)\n')],
  ['widgets/Sales Bars/widget.json', encode('{}')],
  ['widgets/Sales Bars/widget.js', encode('connect(() => {});\n')],
  ['widgets/Sales Bars/src/index.ts', encode('connect(() => {});\n')],
  ['widgets/notes.md', encode('# Widgets\n')],
]);

const READ = [
  '.dagboard/bricks/double.json', '.dagboard/bricks/txt/upper.json', '.dagboard/lock.json', 'ada/__init__.py', 'ada/double.py', 'ada/txt/__init__.py',
  'ada/txt/upper.py', 'dagboards/Doubling.dgb', 'dagboards/Doubling.results.json', 'data/2026/q1.csv', 'data/prices.csv', 'pyproject.toml',
  'widgets/Sales Bars/widget.js', 'widgets/Sales Bars/widget.json',
];

const paths = (read: SourceRead) => [...unzip(read.bundle).keys()];

interface FakeHost {
  fetch: Fetch;
  /** The URLs asked for, in order. */
  asked: string[];
  /** The bytes each answer's body sent. */
  sent: Map<string, number>;
}

// Each answer of a host, by URL: a status, its headers and body, or a network failure
type Reply = { status?: number; headers?: Record<string, string>; body?: string | Uint8Array };
type Answer = Reply | 'offline';

function fakeHost(answer: (url: string, headers: Record<string, string>) => Answer | undefined): FakeHost {
  const asked: string[] = [];
  const sent = new Map<string, number>();
  const fetch: Fetch = async (url, init) => {
    asked.push(url);
    const found = answer(url, init?.headers ?? {}) ?? { status: 404, body: '{"message":"Not Found"}' };
    if (found === 'offline') {
      throw new TypeError('Failed to fetch');
    }
    const bytes = typeof found.body === 'string' ? encode(found.body) : found.body ?? new Uint8Array();
    // The body comes in chunks of 1 MB, counted as they're sent
    let at = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (at >= bytes.length) {
          controller.close();
          return;
        }
        const chunk = bytes.subarray(at, at + 1024 * 1024);
        at += chunk.length;
        sent.set(url, at);
        controller.enqueue(chunk);
      },
    });
    return new Response(bytes.length === 0 ? null : body, { status: found.status ?? 200, headers: found.headers });
  };
  return { fetch, asked, sent };
}

const json = (value: unknown): Reply => ({ body: JSON.stringify(value), headers: { 'Content-Type': 'application/json' } });

// GitHub's API and raw files for ada/dagboards, whose main branch and v1 tag have these files
function github(files: Map<string, Uint8Array>, { sizes = true, truncated = false, links = new Set<string>() } = {}): FakeHost {
  const api = 'https://api.github.com/repos/ada/dagboards';
  const commits: Record<string, string> = { main: COMMIT, v1: TAGGED, 'release/1': TAGGED };
  return fakeHost((url, headers) => {
    if (url === api) {
      return json({ default_branch: 'main', full_name: 'ada/dagboards' });
    }
    const ref = url.startsWith(`${api}/commits/`) ? url.slice(`${api}/commits/`.length) : undefined;
    if (ref !== undefined) {
      expect(headers.Accept).toBe('application/vnd.github.sha');
      return ref in commits ? { body: `${commits[ref]}` } : { status: 422, body: '{"message":"No commit found for SHA"}' };
    }
    if (url === `${api}/compare/${COMMIT}...${TAGGED}`) {
      return json({ status: 'ahead', commits: [{ sha: 'c1', commit: { message: 'Triple it' } }, { sha: 'c2', commit: { message: 'Tag v1\n\nThe first release' } }] });
    }
    if (url === `${api}/git/trees/${COMMIT}?recursive=1` || url === `${api}/git/trees/${TAGGED}?recursive=1`) {
      const folders = new Set([...files.keys()].flatMap((path) => path.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/'))));
      return json({
        sha: COMMIT, truncated,
        tree: [
          ...[...folders].map((path) => ({ path, type: 'tree' })),
          ...[...files].map(([path, bytes]) => ({ path, type: 'blob', ...(sizes && { size: bytes.length }), ...(links.has(path) && { mode: '120000' }) })),
          { path: 'vendor/lib', type: 'commit' },
        ],
      });
    }
    for (const commit of [COMMIT, TAGGED]) {
      const prefix = `https://raw.githubusercontent.com/ada/dagboards/${commit}/`;
      const bytes = url.startsWith(prefix) ? files.get(decodeURIComponent(url.slice(prefix.length))) : undefined;
      if (bytes !== undefined) {
        return { body: bytes, headers: { 'Content-Length': String(bytes.length) } };
      }
    }
    return undefined;
  });
}

// GitLab's API for team/finance/dagboards, which lists the tree `perPage` files a page, without sizes
function gitlab(files: Map<string, Uint8Array>, perPage = 100, links = new Set<string>()): FakeHost {
  const api = 'https://gitlab.com/api/v4/projects/team%2Ffinance%2Fdagboards';
  const tree = [...files.keys()].map((path) => ({ path, type: 'blob', ...(links.has(path) && { mode: '120000' }) }));
  return fakeHost((url) => {
    if (url === api) {
      return json({ default_branch: 'main', path_with_namespace: 'team/finance/dagboards' });
    }
    if (url === `${api}/repository/commits/main`) {
      return json({ id: COMMIT });
    }
    if (url === `${api}/repository/compare?from=${TAGGED}&to=${COMMIT}`) {
      return json({ commits: [{ id: COMMIT, message: 'Halve it\n' }], diffs: [] });
    }
    const page = new RegExp(`^${api.replace(/[.%]/g, '\\$&')}/repository/tree\\?ref=${COMMIT}&recursive=true&per_page=100&page=(\\d+)$`).exec(url);
    if (page) {
      const n = Number(page[1]);
      const next = n * perPage < tree.length ? String(n + 1) : '';
      return { ...json(tree.slice((n - 1) * perPage, n * perPage)), headers: { 'Content-Type': 'application/json', 'X-Next-Page': next } };
    }
    const file = new RegExp(`^${api.replace(/[.%]/g, '\\$&')}/repository/files/([^/]+)/raw\\?ref=${COMMIT}$`).exec(url);
    const bytes = file ? files.get(decodeURIComponent(file[1]!)) : undefined;
    // GitLab sends files compressed, without their length
    return bytes === undefined ? undefined : { body: bytes };
  });
}

const reader = (host: FakeHost) => new SourceReader({ git: { fetch: host.fetch } });
const ADA_REPO = { host: 'github.com', path: 'ada/dagboards' } as const;
const TEAM_REPO = { host: 'gitlab.com', path: 'team/finance/dagboards' } as const;

describe('a source from outside', () => {
  it('is read of what the app reads: the package, the dagboards, the lock, the bricks\' metadata, the widgets\' files and the data', () => {
    expect([...ADA.keys()].filter((path) => sourcePart(path, { folder: 'ada/' }) !== undefined).sort()).toEqual(READ);
    expect(sourcePart('data/prices.csv', { folder: 'ada/' })).toBe('data');
    expect(sourcePart('ada/double.py', { folder: 'ada/' })).toBe('code');
    expect(sourcePart('adam/double.py', { folder: 'ada/' })).toBeUndefined();
    // The samples' index, only at the top of dagboards/
    expect(sourcePart('dagboards/index.json', { folder: 'ada/' })).toBe('code');
    expect(sourcePart('dagboards/old/index.json', { folder: 'ada/' })).toBeUndefined();
    expect(sourcePart('widgets/Sales Bars/widget.css', { folder: 'ada/' })).toBe('code');
    expect(sourcePart('widgets/Sales Bars/src/index.ts', { folder: 'ada/' })).toBeUndefined();
  });

  it('on GitHub, leaves out its symbolic links, whose raw files are the paths they point to', async () => {
    const files = new Map([...ADA, ['ada/shared.py', encode('../shared/convert.py')], ['data/rates.csv', encode('/home/ada/rates.csv')]]);
    const host = github(files, { links: new Set(['ada/shared.py', 'data/rates.csv']) });
    const read = await reader(host).read({ kind: 'git', repo: ADA_REPO });
    expect(paths(read)).toEqual(READ);
    expect(host.asked.some((url) => url.endsWith('/shared.py') || url.endsWith('/rates.csv'))).toBe(false);
  });

  it('on GitLab, leaves out its symbolic links too', async () => {
    const files = new Map([...ADA, ['ada/shared.py', encode('../shared/convert.py')], ['data/rates.csv', encode('/home/ada/rates.csv')]]);
    const host = gitlab(files, 100, new Set(['ada/shared.py', 'data/rates.csv']));
    const read = await reader(host).read({ kind: 'git', repo: TEAM_REPO });
    expect(paths(read)).toEqual(READ);
    expect(host.asked.some((url) => url.includes('shared.py') || url.includes('rates.csv'))).toBe(false);
  });

  it('has no pyproject.toml where it is a symbolic link, and never reads the path it points to', async () => {
    const files = new Map([...ADA, ['pyproject.toml', encode('../shared/pyproject.toml')]]);
    const host = github(files, { links: new Set(['pyproject.toml']) });
    expect(await rejection(reader(host).read({ kind: 'git', repo: ADA_REPO }))).toMatchObject({ code: Code.FAILED_PRECONDITION });
    expect(host.asked.some((url) => url.endsWith('/pyproject.toml'))).toBe(false);
  });

  it('on GitHub, at its default branch, takes three API requests, and reads only what the app reads, from the raw files', async () => {
    const host = github(ADA);
    const read = await reader(host).read({ kind: 'git', repo: ADA_REPO });
    expect(read.origin).toEqual({ kind: 'git', repo: ADA_REPO, ref: 'main', commit: COMMIT });
    expect(read.skipped).toEqual([]);
    expect(paths(read)).toEqual(READ);
    expect(unzip(read.bundle).get('ada/double.py')).toEqual(ADA.get('ada/double.py'));
    const api = host.asked.filter((url) => url.startsWith('https://api.github.com/'));
    expect(api).toEqual([
      'https://api.github.com/repos/ada/dagboards', 'https://api.github.com/repos/ada/dagboards/commits/main',
      `https://api.github.com/repos/ada/dagboards/git/trees/${COMMIT}?recursive=1`,
    ]);
    expect(host.asked.filter((url) => !api.includes(url)).sort()).toEqual(READ.map((path) => `https://raw.githubusercontent.com/ada/dagboards/${COMMIT}/${encodeURI(path)}`).sort());
  });

  it('on GitHub, at a tag or a branch, takes two, and keeps the ref it follows', async () => {
    for (const ref of ['v1', 'release/1']) {
      const host = github(ADA);
      const read = await reader(host).read({ kind: 'git', repo: ADA_REPO, ref });
      expect(read.origin).toEqual({ kind: 'git', repo: ADA_REPO, ref, commit: TAGGED });
      expect(host.asked.filter((url) => url.startsWith('https://api.github.com/'))).toHaveLength(2);
    }
  });

  it('read since the commit the user trusted, for an update, has the messages of the commits since, oldest first', async () => {
    const host = github(ADA);
    expect((await reader(host).read({ kind: 'git', repo: ADA_REPO, ref: 'v1', since: COMMIT })).commits).toEqual(['Triple it', 'Tag v1\n\nThe first release']);
    expect(host.asked.filter((url) => url.startsWith('https://api.github.com/'))).toHaveLength(3);
    expect((await reader(gitlab(ADA)).read({ kind: 'git', repo: TEAM_REPO, since: TAGGED })).commits).toEqual(['Halve it\n']);
    // At the same commit, the host isn't asked; and one the host no longer has, after a force push, has none
    const same = github(ADA);
    expect((await reader(same).read({ kind: 'git', repo: ADA_REPO, since: COMMIT })).commits).toEqual([]);
    expect(same.asked.some((url) => url.includes('/compare/'))).toBe(false);
    expect((await reader(github(ADA)).read({ kind: 'git', repo: ADA_REPO, ref: 'v1', since: 'f'.repeat(40) })).commits).toEqual([]);
    expect((await reader(github(ADA)).read({ kind: 'git', repo: ADA_REPO })).commits).toBeUndefined();
  });

  it('on GitLab, reads the tree a page at a time, and the files from its API', async () => {
    const many = new Map([...ADA, ...Array.from({ length: 230 }, (_, i) => [`data/day/${String(i).padStart(3, '0')}.csv`, encode(`${i}\n`)] as const)]);
    const host = gitlab(many);
    const read = await reader(host).read({ kind: 'git', repo: TEAM_REPO });
    expect(read.origin).toEqual({ kind: 'git', repo: TEAM_REPO, ref: 'main', commit: COMMIT });
    expect(paths(read)).toHaveLength(READ.length + 230);
    expect(host.asked.filter((url) => url.includes('/repository/tree?'))).toHaveLength(3);
    expect(host.asked).toContain(`https://gitlab.com/api/v4/projects/team%2Ffinance%2Fdagboards/repository/files/ada%2Ftxt%2Fupper.py/raw?ref=${COMMIT}`);
  });

  it('in a folder the user picked, is read where the app looks, without its hidden files', async () => {
    const folder = new MemoryFolder({ name: 'ada-dagboards' });
    for (const [path, bytes] of ADA) {
      folder.put(path, bytes);
    }
    folder.put('ada/.DS_Store', 'x');
    folder.put('data/~$prices.xlsx', 'x');
    const read = await new SourceReader().read({ kind: 'folder', folder });
    expect(read.origin).toEqual({ kind: 'folder', name: 'ada-dagboards' });
    expect(paths(read)).toEqual(READ);
  });

  it('in workspace format 4, is read of its settings.json, pyenv.json and package in logicbricks/python/, on a host and in a folder', async () => {
    const ada4 = new Map([...ADA].flatMap(([path, bytes]): [string, Uint8Array][] => {
      if (path === 'pyproject.toml') return [['settings.json', encode('{"format": 4, "library": {"python": "ada"}}')], ['pyenv.json', encode('{"format": 4}')]];
      return [[path.startsWith('ada/') ? `logicbricks/python/${path}` : path, bytes]];
    }));
    // Format 4's other folders, which the app doesn't read
    ada4.set('logicbricks/r/ada/DESCRIPTION', encode('Package: ada\n'));
    ada4.set('databricks/notes.md', encode('# Reserved\n'));
    const read4 = [...READ.filter((path) => path !== 'pyproject.toml').map((path) => (path.startsWith('ada/') ? `logicbricks/python/${path}` : path)), 'pyenv.json', 'settings.json']
      .sort();
    expect(paths(await reader(github(ada4)).read({ kind: 'git', repo: ADA_REPO }))).toEqual(read4);
    const folder = new MemoryFolder({ name: 'ada-dagboards' });
    for (const [path, bytes] of ada4) {
      folder.put(path, bytes);
    }
    expect(paths(await new SourceReader().read({ kind: 'folder', folder }))).toEqual(read4);
    // A lock of format 4 tells it without settings.json, which names the library `workspace` then
    const locked = new Map([...ada4].filter(([path]) => path !== 'settings.json' && path !== 'pyenv.json'));
    locked.set('.dagboard/lock.json', encode('{"format": 4}'));
    locked.set('logicbricks/python/workspace/half.py', encode('def handle(x):\n    return x / 2\n'));
    expect(paths(await reader(github(locked)).read({ kind: 'git', repo: ADA_REPO })).filter((path) => path.endsWith('.py'))).toEqual(['logicbricks/python/workspace/half.py']);
    // A settings.json the format refuses
    const refused = new Map([...ada4, ['settings.json', encode('{"format": 4, "library": {"python": "ada-lib"}}')]]);
    expect(await rejection(reader(github(refused)).read({ kind: 'git', repo: ADA_REPO }))).toMatchObject({ code: Code.INVALID_ARGUMENT });
  });

  it('in workspace format 4, previews and imports with the same ids as its format-3 conversion, its bricks at their paths there', async () => {
    const author = workspace();
    await saveBrick(author, '_private/double', 'def handle(x):\n    return 2 * x\n');
    await author.store.save({ type: DAGBOARD, id: 'Doubling', object: dagboardUsing('_private/double') });
    const repo = fromTopFolder(unzip(await author.bundles.exportRepo()));
    const read3 = await reader(github(repo)).read({ kind: 'git', repo: ADA_REPO });
    const read4 = await reader(github(format4Of(repo))).read({ kind: 'git', repo: ADA_REPO });
    const target = workspace();
    const [three, four] = [await target.bundles.import(read3.bundle, 'replace', { untrusted: true }), await target.bundles.import(read4.bundle, 'replace', { untrusted: true })];
    expect(four.untrusted!.files.map(({ path }) => path)).toEqual(['dagboards/Doubling.dgb', 'logicbricks/python/workspace/double.py']);
    expect(four.untrusted!.dagboards).toEqual(three.untrusted!.dagboards);
    expect(four.untrusted!.files.map(({ id, text }) => [id, text])).toEqual(three.untrusted!.files.map(({ id, text }) => [id, text]));
    expect((await target.bundles.preview(read4.bundle)).functions).toEqual((await target.bundles.preview(read3.bundle)).functions);
  });

  it('as read, previews untrusted, and once trusted records its origin, the repo with the commit, which trusting again keeps', async () => {
    const author = workspace();
    await saveBrick(author, '_private/double', 'def handle(x):\n    return 2 * x\n');
    await author.store.save({ type: DAGBOARD, id: 'Doubling', object: dagboardUsing('_private/double') });
    await author.store.save({ type: SNAPSHOT, id: 'Doubling', object: snapshot(2) });
    const repo = fromTopFolder(unzip(await author.bundles.exportRepo()));
    const read = await reader(github(repo)).read({ kind: 'git', repo: ADA_REPO });
    const target = workspace({ now: () => new Date('2026-10-20T08:00:00.000Z') });
    const { untrusted } = await target.bundles.import(read.bundle, 'replace', { untrusted: true });
    expect(untrusted!.dagboards.map(({ id }) => id)).toEqual(['Doubling']);
    expect(untrusted!.files.map(({ path }) => path)).toEqual(['dagboards/Doubling.dgb', 'workspace/double.py']);
    await target.bundles.import(read.bundle, 'replace', { source: read.origin });
    const recorded = { dagboard: 'Doubling', file: 'github.com/ada/dagboards', origin: read.origin, trusted: '2026-10-20T08:00:00.000Z', changed: [] };
    expect(await target.bundles.source('Doubling')).toMatchObject(recorded);
    expect(await target.bundles.trust('Doubling')).toMatchObject({ ...recorded, trusted: expect.any(String) });
    // A backup keeps it, as the sources file has it
    const backup = unzip(await target.bundles.export());
    expect(JSON.parse(new TextDecoder().decode(backup.get('.dagboard/sources.json'))).dagboards.Doubling.origin).toEqual({
      kind: 'git', repo: { host: 'github.com', path: 'ada/dagboards' }, ref: 'main', commit: COMMIT,
    });
    for (const origin of [
      { kind: 'git', repo: ADA_REPO, ref: 'main', commit: 'abc' }, { kind: 'folder', name: '' }, { kind: 'drive' },
      { kind: 'drive', drive: 'gdrive', id: 'g1', name: 'ada' }, { kind: 'drive', drive: 'dropbox', id: '', name: 'ada' },
    ]) {
      expect((await rejection(target.bundles.import(read.bundle, 'replace', { source: origin as never }))).code).toBe(Code.INVALID_ARGUMENT);
    }
  });

  it("brings its widgets as their readable files, listed for review untrusted, which trusting it installs from the source", async () => {
    const author = workspace();
    await new InstalledWidgets({ store: author.store }).create({
      kind: 'visualization', type: 'Sales Bars', description: 'Bars.', inputs: [{ name: '', type: 'float', container: 'series' }], outputs: [], settings: [],
      script: 'connect(() => {});\n', stylesheet: 'svg { width: 100%; }\n',
    });
    await saveBrick(author, '_private/double', 'def handle(x):\n    return 2 * x\n');
    await author.store.save({ type: DAGBOARD, id: 'Doubling', object: dagboardUsing('_private/double') });
    const repo = fromTopFolder(unzip(await author.bundles.exportRepo()));
    repo.set('widgets/Sales Bars/src/index.ts', encode('// the source the script was built from\n'));
    const read = await reader(github(repo)).read({ kind: 'git', repo: ADA_REPO });
    const files = [...unzip(read.bundle).keys()].filter((path) => path.startsWith('widgets/'));
    expect(files).toEqual(['widgets/Sales Bars/widget.css', 'widgets/Sales Bars/widget.js', 'widgets/Sales Bars/widget.json']);

    const target = workspace();
    const widgets = new InstalledWidgets({ store: target.store });
    const { untrusted } = await target.bundles.import(read.bundle, 'replace', { untrusted: true });
    expect(untrusted!.files.filter(({ kind }) => kind === 'widget')).toEqual(files.map((path) => ({
      path, kind: 'widget', id: '@workspace/sales-bars', text: new TextDecoder().decode(repo.get(path)),
    })));
    expect(untrusted!.widgets!.map(({ name, subType }) => [name, subType])).toEqual([['@workspace/sales-bars', 'Sales Bars']]);
    expect(await widgets.list()).toEqual([]);

    await target.bundles.import(read.bundle, 'replace', { source: read.origin });
    const [installed] = await widgets.list();
    expect(installed!.record).toMatchObject({ name: '@workspace/sales-bars', source: 'github.com/ada/dagboards' });
    expect(installed!.pkg).toMatchObject({ script: 'connect(() => {});\n', stylesheet: 'svg { width: 100%; }\n' });
  });
});

describe('a source in a cloud drive', () => {
  const fill = (folder: FakeDriveFolder, files: Map<string, Uint8Array> = ADA) => files.forEach((bytes, path) => folder.put(path, bytes));

  it.each(DRIVE_PROVIDERS)('in %s, is a folder there, read where the app looks, by the drive\'s id for it', async (provider) => {
    const drive = new FakeDrive(provider);
    const folder = drive.folder('ada-dagboards');
    fill(folder);
    const read = await new SourceReader({ drives: drive.drives() }).read({ kind: 'drive', drive: provider, id: folder.id });
    expect(read.origin).toEqual({ kind: 'drive', drive: provider, id: folder.id, name: 'ada-dagboards' });
    expect(paths(read)).toEqual(READ);
    // It writes nothing there
    expect(folder.take()).toEqual([]);
  });

  it("in Google Drive, shared with the user, is out of the app's reach until the user picks it, and then read with all it holds", async () => {
    const drive = new FakeDrive('google-drive');
    const folder = drive.shared('ada-dagboards');
    fill(folder);
    const reader = new SourceReader({ drives: drive.drives() });
    expect((await rejection(reader.read({ kind: 'drive', drive: 'google-drive', id: folder.id }))).code).toBe(Code.NOT_FOUND);
    drive.pick(folder.id);
    expect(paths(await reader.read({ kind: 'drive', drive: 'google-drive', id: folder.id }))).toEqual(READ);
    // And what's added to it later
    folder.put('data/2026/q2.csv', 'close\n3\n');
    expect(paths(await reader.read({ kind: 'drive', drive: 'google-drive', id: folder.id }))).toContain('data/2026/q2.csv');
  });

  it('in Google Drive, is read without the Sheets, Docs and shortcuts it holds, which have no bytes to read', async () => {
    const drive = new FakeDrive('google-drive');
    const folder = drive.folder('ada-dagboards');
    fill(folder);
    const data = drive.child(folder.id, 'data')!;
    drive.add({ name: 'budget', kind: 'file', parent: data.id, native: 'application/vnd.google-apps.spreadsheet' });
    drive.add({ name: 'rates.csv', kind: 'file', parent: data.id, native: 'application/vnd.google-apps.shortcut' });
    drive.add({ name: 'Notes', kind: 'file', parent: drive.child(folder.id, 'ada')!.id, native: 'application/vnd.google-apps.document' });

    const read = await new SourceReader({ drives: drive.drives() }).read({ kind: 'drive', drive: 'google-drive', id: folder.id });

    expect(paths(read)).toEqual(READ);
    expect(read.skipped).toEqual([]);
    expect(unzip(read.bundle).get('data/prices.csv')).toEqual(ADA.get('data/prices.csv'));
  });

  it('is pinned by the SHA-256 of each file once trusted, and read again, its update shows the diff of what changed in the drive', async () => {
    const author = workspace();
    await saveBrick(author, '_private/double', 'def handle(x):\n    return 2 * x\n');
    await author.store.save({ type: DAGBOARD, id: 'Doubling', object: dagboardUsing('_private/double') });
    const drive = new FakeDrive('dropbox');
    const folder = drive.folder('ada-dagboards');
    fill(folder, fromTopFolder(unzip(await author.bundles.exportRepo())));
    const reader = new SourceReader({ drives: drive.drives() });
    const read = await reader.read({ kind: 'drive', drive: 'dropbox', id: folder.id });

    const user = workspace({ now: () => new Date('2026-10-21T08:00:00.000Z') });
    await user.bundles.import(read.bundle, 'replace', { source: read.origin });
    expect(await user.bundles.source('Doubling')).toMatchObject({ file: 'ada-dagboards', origin: read.origin, trusted: '2026-10-21T08:00:00.000Z' });
    const sources = JSON.parse(new TextDecoder().decode(unzip(await user.bundles.export()).get('.dagboard/sources.json'))).dagboards.Doubling;
    expect(sources.origin).toEqual({ kind: 'drive', drive: 'dropbox', id: folder.id, name: 'ada-dagboards' });
    expect(sources.pin).toEqual({ bricks: { double: expect.any(String) }, dagboard: expect.any(String), data: {} });

    folder.put('workspace/double.py', 'def handle(x):\n    return 3 * x\n');
    const again = await reader.read({ kind: 'drive', drive: 'dropbox', id: folder.id });
    expect(await user.bundles.update(['Doubling'], again.bundle, again.origin, { untrusted: true })).toMatchObject({
      origin: again.origin,
      files: [{
        path: 'workspace/double.py', kind: 'brick', change: 'changed', kept: false,
        diff: '--- a/workspace/double.py\n+++ b/workspace/double.py\n@@ -1,2 +1,2 @@\n def handle(x):\n-    return 2 * x\n+    return 3 * x\n',
      }],
    });
  });

  it("is refused where the app offers no drive, until the user signs in, and for a file, a folder that isn't a workspace or one in the bin", async () => {
    const drive = new FakeDrive('onedrive');
    const folder = drive.folder('ada-dagboards');
    fill(folder);
    const request = { kind: 'drive', drive: 'onedrive', id: folder.id } as const;
    expect(await rejection(new SourceReader().read(request))).toMatchObject({ code: Code.FAILED_PRECONDITION, message: "This app doesn't read sources from cloud drives" });
    const reader = new SourceReader({ drives: drive.drives() });
    const file = drive.child(folder.id, 'pyproject.toml')!;
    expect(await rejection(reader.read({ ...request, id: file.id }))).toMatchObject({
      code: Code.FAILED_PRECONDITION, message: "pyproject.toml in OneDrive isn't a folder: a source is a folder that holds a workspace as the app writes it",
    });
    expect((await rejection(reader.read({ ...request, id: drive.folder('notes').id }))).code).toBe(Code.FAILED_PRECONDITION);
    folder.detach();
    expect((await rejection(reader.read(request))).code).toBe(Code.NOT_FOUND);
    folder.attach();
    drive.allow(false);
    expect((await rejection(reader.read(request))).code).toBe(Code.UNAUTHENTICATED);
  });
});

describe('a source too large', () => {
  const MB = 1024 * 1024;
  const sized = (data: Record<string, number>) => new Map([...ADA, ...Object.entries(data).map(([path, size]) => [path, new Uint8Array(size)] as const)]);

  it('keeps each data file that fits, in path order, and doesn\'t download one GitHub says won\'t', async () => {
    const files = sized({ 'data/a.bin': 15 * MB, 'data/b.bin': 10 * MB, 'data/c.bin': MB });
    const host = github(files);
    const read = await reader(host).read({ kind: 'git', repo: ADA_REPO });
    expect(read.skipped).toEqual(['data/b.bin']);
    expect(paths(read)).toEqual(expect.arrayContaining(['data/a.bin', 'data/c.bin']));
    expect(host.asked.some((url) => url.endsWith('/data/b.bin'))).toBe(false);
  });

  it('stops downloading a data file from GitLab, which gives no sizes, once it passes the limit', async () => {
    const host = gitlab(sized({ 'data/a.bin': 15 * MB, 'data/b.bin': 10 * MB, 'data/c.bin': MB }));
    const read = await reader(host).read({ kind: 'git', repo: TEAM_REPO });
    expect(read.skipped).toEqual(['data/b.bin']);
    const b = [...host.sent].find(([url]) => url.includes('data%2Fb.bin'))![1];
    expect(b).toBeLessThan(10 * MB);
  });

  it('is refused when its code and dagboards pass the limit, or it has too many files to read', async () => {
    const code = await rejection(reader(github(sized({ 'ada/big.py': SOURCE_LIMIT_BYTES }))).read({ kind: 'git', repo: ADA_REPO }));
    expect(code).toMatchObject({ code: Code.RESOURCE_EXHAUSTED });
    expect(code.message).toContain('20 MB');
    const unsized = await rejection(reader(gitlab(sized({ 'ada/big.py': SOURCE_LIMIT_BYTES }))).read({ kind: 'git', repo: TEAM_REPO }));
    expect(unsized.code).toBe(Code.RESOURCE_EXHAUSTED);
    const many = new Map([...ADA, ...Array.from({ length: SOURCE_LIMIT_FILES }, (_, i) => [`ada/m${i}.py`, encode('')] as const)]);
    const host = github(many);
    expect(await rejection(reader(host).read({ kind: 'git', repo: ADA_REPO }))).toMatchObject({ code: Code.RESOURCE_EXHAUSTED });
    // Refused before reading its files, but those that tell its format and name its library: its pyproject.toml and its lock
    expect(host.asked.filter((url) => url.startsWith('https://raw.githubusercontent.com/'))).toHaveLength(2);
  });
});

describe('a source that can\'t be read', () => {
  it('isn\'t a repo of dagboards and bricks without a pyproject.toml naming its library', async () => {
    const without = new Map([...ADA].filter(([path]) => path !== 'pyproject.toml'));
    expect(await rejection(reader(github(without)).read({ kind: 'git', repo: ADA_REPO }))).toMatchObject({ code: Code.FAILED_PRECONDITION });
    const unnamed = new Map([...ADA, ['pyproject.toml', encode('[project]\nname = "ada"\n')]]);
    expect(await rejection(reader(github(unnamed)).read({ kind: 'git', repo: ADA_REPO }))).toMatchObject({ code: Code.INVALID_ARGUMENT });
  });

  it('answers as the host does: a repo or ref that isn\'t there, the limit without an account, a host that fails or can\'t be reached', async () => {
    const missing = await rejection(reader(github(ADA)).read({ kind: 'git', repo: { host: 'github.com', path: 'ada/gone' } }));
    expect(missing).toMatchObject({ code: Code.NOT_FOUND });
    expect(missing.message).toContain('public repo');
    const ref = await rejection(reader(github(ADA)).read({ kind: 'git', repo: ADA_REPO, ref: 'nope' }));
    expect(ref).toMatchObject({ code: Code.NOT_FOUND });
    expect(ref.message).toContain('"nope"');
    const limited = fakeHost(() => ({ status: 403, headers: { 'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': '1792483200' }, body: '{}' }));
    expect(await rejection(reader(limited).read({ kind: 'git', repo: ADA_REPO }))).toMatchObject({ code: Code.RESOURCE_EXHAUSTED });
    // GitHub's secondary limits, with requests left in the hour
    const tooFast = fakeHost(() => ({ status: 403, headers: { 'X-RateLimit-Remaining': '50', 'Retry-After': '120' }, body: '{}' }));
    expect(await rejection(reader(tooFast).read({ kind: 'git', repo: ADA_REPO }))).toMatchObject({
      code: Code.RESOURCE_EXHAUSTED,
      message: 'github.com takes only so many requests at once, and has had more than that from this computer without an account. Try again in 2 minutes.',
    });
    const named = fakeHost(() => ({ status: 403, headers: { 'X-RateLimit-Remaining': '50' }, body: '{"message":"You have exceeded a secondary rate limit."}' }));
    expect(await rejection(reader(named).read({ kind: 'git', repo: ADA_REPO }))).toMatchObject({
      code: Code.RESOURCE_EXHAUSTED, message: expect.stringContaining('Try again in a minute.'),
    });
    const busy = fakeHost(() => ({ status: 429, body: '{}' }));
    expect(await rejection(reader(busy).read({ kind: 'git', repo: TEAM_REPO }))).toMatchObject({ code: Code.RESOURCE_EXHAUSTED });
    const forbidden = fakeHost(() => ({ status: 403, body: '{}' }));
    expect(await rejection(reader(forbidden).read({ kind: 'git', repo: ADA_REPO }))).toMatchObject({ code: Code.UNAVAILABLE });
    expect(await rejection(reader(fakeHost(() => 'offline')).read({ kind: 'git', repo: ADA_REPO }))).toMatchObject({ code: Code.UNAVAILABLE });
    expect(await rejection(reader(github(ADA, { truncated: true })).read({ kind: 'git', repo: ADA_REPO }))).toMatchObject({ code: Code.RESOURCE_EXHAUSTED });
    const odd = fakeHost((url) => (url.includes('/commits/') ? { body: '<html>' } : json({ default_branch: 'main' })));
    expect(await rejection(reader(odd).read({ kind: 'git', repo: ADA_REPO }))).toMatchObject({ code: Code.UNAVAILABLE });
  });

  it('is refused as empty for a repo with no commit yet, on GitHub, which answers 409, and on GitLab, whose project says so', async () => {
    const emptyInfo = (repo: string) => [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: EMPTY_REPO, domain: GIT_HOSTS_ERROR_DOMAIN, metadata: { repo } }];
    const githubApi = 'https://api.github.com/repos/ada/dagboards';
    const onGithub = fakeHost((url) => (url === githubApi ? json({ default_branch: 'main' }) : { status: 409, body: '{"message":"Git Repository is empty."}' }));
    for (const ref of [undefined, 'v1']) {
      const empty = await rejection(reader(onGithub).read({ kind: 'git', repo: ADA_REPO, ...(ref !== undefined && { ref }) }));
      expect(empty).toMatchObject({ code: Code.FAILED_PRECONDITION, message: 'The repo github.com/ada/dagboards is empty: it has no commit yet.' });
      expect(empty.details).toEqual(emptyInfo('github.com/ada/dagboards'));
    }
    const gitlabApi = 'https://gitlab.com/api/v4/projects/team%2Ffinance%2Fdagboards';
    const gitlabEmpty = emptyInfo('gitlab.com/team/finance/dagboards');
    // Asked without a token, GitLab leaves out empty_repo, and an empty project's default branch is null
    const onGitlab = fakeHost((url) => (url === gitlabApi ? json({ default_branch: null, path_with_namespace: 'team/finance/dagboards' }) : undefined));
    const atDefault = await rejection(reader(onGitlab).read({ kind: 'git', repo: TEAM_REPO }));
    expect(atDefault).toMatchObject({ code: Code.FAILED_PRECONDITION, message: 'The repo gitlab.com/team/finance/dagboards is empty: it has no commit yet.' });
    expect(atDefault.details).toEqual(gitlabEmpty);
    expect(onGitlab.asked).toEqual([gitlabApi]);
    // GitLab answers an empty project's ref as one it hasn't, so the project is asked after it
    onGitlab.asked.length = 0;
    const atRef = await rejection(reader(onGitlab).read({ kind: 'git', repo: TEAM_REPO, ref: 'main' }));
    expect(atRef).toMatchObject({ code: Code.FAILED_PRECONDITION, details: gitlabEmpty });
    expect(onGitlab.asked).toEqual([`${gitlabApi}/repository/commits/main`, gitlabApi]);
    // Asked with a token, GitLab says empty_repo, which decides
    const withToken = fakeHost((url) => (url === gitlabApi ? json({ default_branch: null, empty_repo: true }) : undefined));
    for (const ref of [undefined, 'main']) {
      const empty = await rejection(readTree(TEAM_REPO, ref, { fetch: withToken.fetch }, 'glpat-test'));
      expect(empty).toMatchObject({ code: Code.FAILED_PRECONDITION, details: gitlabEmpty });
    }
    const disabled = fakeHost((url) => (url === gitlabApi ? json({ default_branch: null, empty_repo: false }) : undefined));
    expect(await rejection(readTree(TEAM_REPO, undefined, { fetch: disabled.fetch }, 'glpat-test'))).toMatchObject({ code: Code.NOT_FOUND, details: [] });
    // A project with commits, or one GitLab doesn't show, still has no such ref
    for (const host of [gitlab(ADA), fakeHost(() => undefined)]) {
      const ref = await rejection(reader(host).read({ kind: 'git', repo: TEAM_REPO, ref: 'nope' }));
      expect(ref).toMatchObject({ code: Code.NOT_FOUND, details: [] });
      expect(ref.message).toContain('has no branch, tag or commit "nope"');
    }
  });
});

describe('ReadSource', () => {
  const context = { metadata: {}, signal: new AbortController().signal };
  const service = (host: FakeHost) => (body: unknown) => new BundleService(workspace().bundles, reader(host)).methods()[READ_SOURCE]!(body, context);

  it('reads the source its request names', async () => {
    await expect(service(github(ADA))({ kind: 'git', repo: ADA_REPO, ref: 'v1' })).resolves.toMatchObject({ origin: { ref: 'v1', commit: TAGGED }, skipped: [] });
    const folder = new MemoryFolder();
    folder.put('pyproject.toml', pyprojectText('ada'));
    await expect(service(github(ADA))({ kind: 'folder', folder })).resolves.toMatchObject({ origin: { kind: 'folder', name: 'workspace' } });
    expect(sourceRequest({ kind: 'drive', drive: 'google-drive', id: 'g1', name: 'ignored' })).toEqual({ kind: 'drive', drive: 'google-drive', id: 'g1' });
  });

  it('refuses a request that names no source it reads', () => {
    for (const body of [
      {}, { kind: 'url', url: 'https://example.com/x.zip' }, { kind: 'git', repo: { host: 'example.com', path: 'ada/dagboards' } },
      { kind: 'git', repo: { host: 'github.com', path: 'ada' } }, { kind: 'git', repo: ADA_REPO, ref: 'a..b' }, { kind: 'git', repo: ADA_REPO, ref: 1 },
      { kind: 'git', repo: ADA_REPO, since: 'main' },
      { kind: 'folder', folder: { name: 'x' } },
      { kind: 'drive', drive: 'gdrive', id: 'g1' }, { kind: 'drive', drive: 'onedrive' }, { kind: 'drive', drive: 'onedrive', id: '' },
    ]) {
      expect(() => sourceRequest(body), JSON.stringify(body)).toThrow(expect.objectContaining({ code: Code.INVALID_ARGUMENT }));
    }
  });

  it('refuses a zip, saying where sources come from', () => {
    const zipped = zip(new Map([...ADA].map(([path, bytes]) => [`dagboards-main/${path}`, bytes])));
    expect(() => service(github(ADA))({ kind: 'zip', name: 'dagboards-main.zip', bundle: zipped })).toThrow(expect.objectContaining({
      code: Code.INVALID_ARGUMENT,
      message: "a .zip isn't a source: dagboards and bricks open only from a repo on GitHub or GitLab, or from a folder",
    }));
  });
});

describe('a zip source added by an older release', () => {
  it('keeps the record of the dagboards it wrote, which loads, lists and survives a backup', async () => {
    const author = workspace();
    await saveBrick(author, '_private/double', 'def handle(x):\n    return 2 * x\n');
    await author.store.save({ type: DAGBOARD, id: 'Doubling', object: dagboardUsing('_private/double') });
    const bundle = await author.bundles.exportRepo();
    const origin = { kind: 'file', name: 'dagboards-main.zip' } as const;
    // As trusting a zip source recorded it then
    const target = workspace({ now: () => new Date('2026-10-20T08:00:00.000Z') });
    await target.bundles.import(bundle, 'replace', { source: origin });
    const recorded = { dagboard: 'Doubling', origin, trusted: '2026-10-20T08:00:00.000Z', changed: [] };
    expect(await target.bundles.source('Doubling')).toMatchObject(recorded);
    expect(await target.bundles.listSources()).toEqual([expect.objectContaining(recorded)]);
    expect((await target.store.get(DAGBOARD, 'Doubling')).object).toMatchObject({ tabs: [{ name: 'Main' }] });
    // A backup restored elsewhere keeps it too
    const restored = workspace();
    await restored.bundles.import(await target.bundles.export(), 'replace');
    expect(await restored.bundles.source('Doubling')).toMatchObject({ dagboard: 'Doubling', origin });
  });
});
