// The default library's release when it's the published releases that default-sources.json pins
// (build/library.ts), on archives made here, laid out as the libraries' repos lay out their
// source.zip, and a fake fetch: the pins, the fetch and its cache, the zips, the unpacked
// folders that the libraries and the samples are read from, the repos the tests serve from them,
// and the pin script (build/pin.ts). Nothing here reaches the network.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type DefaultTree, defaultSourceRepos, descriptionPath, fetchDefaultSources, fetchDefaultTree, formatDefaultTrees, LIBRARIES_CACHE, parseDefaultTrees,
  readDefaultTrees, pinnedRelease, plannedRLibraries, readZip, releasedLibraries, releasedRLibraries,
  releasedSamples, rLibraryFolder, type ReleaseSource, unpackRelease,
} from '../build/library.ts';
import { formatPins, pinRelease, type PinFiles } from '../build/pin.ts';
import { defaultPython } from '../build/python.ts';

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'library-releases-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/**
 * A zip of `files`, by their paths, as the repos' release script writes source.zip: with Python's
 * zipfile, deflated, each entry at 1980-01-01 with a Unix mode, 0755 for the paths in `executable`.
 */
function zipOf(files: Record<string, string>, executable: string[] = []): Uint8Array {
  const out = join(root, `zip-${Object.keys(files).length}-${Math.random().toString(16).slice(2)}.zip`);
  const script = `import json, sys, zipfile
files, executable = json.load(sys.stdin)
with zipfile.ZipFile(sys.argv[1], "w") as archive:
    for path in sorted(files):
        info = zipfile.ZipInfo(path, date_time=(1980, 1, 1, 0, 0, 0))
        info.create_system = 3
        info.external_attr = (0o100755 if path in executable else 0o100644) << 16
        info.compress_type = zipfile.ZIP_DEFLATED
        archive.writestr(info, files[path].encode(), compresslevel=6)
`;
  const result = spawnSync(defaultPython(), ['-c', script, out], { input: JSON.stringify([files, executable]), encoding: 'utf8' });
  expect(result.status, result.stderr).toBe(0);
  const bytes = new Uint8Array(readFileSync(out));
  rmSync(out);
  return bytes;
}

const PYPROJECT = (name: string, version: string) => `[project]\nname = "microquant-${name}"\nversion = "${version}"\n\n[tool.bricks]\nname = "${name}"\n`;
const DESCRIPTION = (name: string, version: string) => `Package: ${name}\nVersion: ${version}\n`;

// brickutils' repo: its library at the top, with the repo's own files
const BRICKUTILS = (version = '1.4.3') => zipOf({
  'AGENTS.md': '# Agents\n', 'README.md': '# brickutils\n', 'pyproject.toml': PYPROJECT('brickutils', version), 'requirements.txt': 'pandas\n',
  'brickutils/__init__.py': '', 'brickutils/txt/upper.py': 'def handle(x):\n    return x.upper()\n',
});

// The samples' repo: its libraries in py/ and r/, and the samples
const SAMPLES = (version = '1.4.3', rVersion = version) => zipOf({
  'answers/upper.json': '{}\n', 'dagboards/index.json': '{"samples": []}\n', 'dagboards/Upper.dgb': '{}\n',
  'py/pyproject.toml': PYPROJECT('examples', version), 'py/gendevenv.sh': '#!/bin/sh\n', 'py/examples/__init__.py': '', 'py/examples/txt/lower.py': 'def handle(x):\n    return x.lower()\n',
  'r/DESCRIPTION': DESCRIPTION('rexamples', rVersion), 'r/inst/bricks/txt/upper.R': 'handle <- function(x) toupper(x)\n',
}, ['py/gendevenv.sh']);

// The same two repos in workspace format 4: settings.json names their libraries and gives their
// version, and their packages are in logicbricks/
const SETTINGS = (name: string, version: string | null, library: object) => JSON.stringify({ format: 4, name, ...(version !== null && { version }), library });
const BRICKUTILS_4 = (version: string | null = '1.5.0') => zipOf({
  'README.md': '# brickutils\n', 'settings.json': SETTINGS('brickutils', version, { python: 'brickutils' }),
  'pyenv.json': JSON.stringify({ format: 4, release: 'py-2026.10', packages: { numpy: '>=2.1.2', scipy: '*' } }),
  'logicbricks/python/brickutils/__init__.py': '', 'logicbricks/python/brickutils/txt/upper.py': 'def handle(x):\n    return x.upper()\n',
});
const SAMPLES_4 = (version = '1.5.0', rVersion = version) => zipOf({
  'answers/upper.json': '{}\n', 'dagboards/index.json': '{"samples": []}\n', 'dagboards/Upper.dgb': '{}\n',
  'settings.json': SETTINGS('Samples', version, { python: 'examples', r: 'rexamples' }), 'requirements.txt': 'pandas\n',
  'logicbricks/python/examples/__init__.py': '', 'logicbricks/python/examples/txt/lower.py': 'def handle(x):\n    return x.lower()\n',
  'logicbricks/r/rexamples/DESCRIPTION': DESCRIPTION('rexamples', rVersion), 'logicbricks/r/rexamples/inst/bricks/txt/upper.R': 'handle <- function(x) toupper(x)\n',
});

const ENTRY = {
  brickutils: { name: 'brickutils', title: 'brickutils', repo: 'github.com/example/brickutils', libraries: ['brickutils'] },
  examples: { name: 'examples', title: 'Samples', repo: 'github.com/example/samples', libraries: ['examples', 'rexamples'] },
};

/** default-sources.json with `sources`, in the release's root. */
function pinsFile(sources: unknown[]): string {
  const file = join(root, 'default-sources.json');
  writeFileSync(file, formatPins({ format: 'default-sources/2', sources }));
  return file;
}

/** The release of `archives`, by their source's name, kept in a cache here, as fetchDefaultSources keeps them. */
function released(archives: Partial<Record<keyof typeof ENTRY, Uint8Array>>): ReleaseSource {
  const sources = Object.entries(archives).map(([name, bytes]) => ({ ...ENTRY[name as keyof typeof ENTRY], ref: 'v1.4.3', sha256: sha256(bytes) }));
  const cache = join(root, 'cache');
  mkdirSync(cache, { recursive: true });
  for (const bytes of Object.values(archives)) {
    writeFileSync(join(cache, `${sha256(bytes)}.zip`), bytes);
  }
  return pinnedRelease(pinsFile(sources), { cache, unpacked: join(root, 'libraries') });
}

/** A fetch that answers `routes`' URLs, and records each request with its headers. */
function server(routes: Record<string, (() => Response)[]>) {
  const asked: { url: string; headers: unknown }[] = [];
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    asked.push({ url: String(url), headers: init?.headers });
    return routes[String(url)]?.shift()?.() ?? new Response('Not Found', { status: 404, statusText: 'Not Found' });
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, asked };
}

const BRICKUTILS_URL = 'https://github.com/example/brickutils/releases/download/v1.4.3/source.zip';
const quiet = { log: () => {}, retryDelay: 0 };

describe("the listings of the default sources' trees", () => {
  const TREE = {
    name: 'brickutils', repo: 'github.com/example/brickutils', ref: 'v1.4.3', commit: 'a'.repeat(40),
    entries: [['brickutils', '040000', 'b'.repeat(40)], ['brickutils/__init__.py', '100644', 'c'.repeat(40), 0], ['run.sh', '100755', 'd'.repeat(40), 12]],
  } as DefaultTree;

  it('read back as they were written, each entry on a line of its own, and as none without a file', () => {
    const file = join(root, 'default-trees.json');
    writeFileSync(file, formatDefaultTrees([TREE]));
    expect(readDefaultTrees(file)).toEqual([TREE]);
    expect(readFileSync(file, 'utf8').split('\n').filter((line) => line.startsWith('      ["'))).toHaveLength(3);
    expect(readDefaultTrees(join(root, 'none.json'))).toEqual([]);
  });

  it('refuse another format, a commit that is not a SHA-1, and an entry with no mode or SHA-1', () => {
    expect(() => parseDefaultTrees({ format: 'default-trees/0', trees: [] })).toThrow(/isn't in format default-trees\/1/);
    expect(() => parseDefaultTrees({ format: 'default-trees/1', trees: [{ ...TREE, commit: 'v1.4.3' }] })).toThrow(/names its commit's SHA-1/);
    expect(() => parseDefaultTrees({ format: 'default-trees/1', trees: [{ ...TREE, entries: [['README.md', 'file', 'c'.repeat(40)]] }] })).toThrow(/isn't \[path, mode, sha, size\]/);
  });

  it("are fetched from GitHub's API without a token, and refused where GitHub lists the tree only in part, or has no such tag", async () => {
    const commit = 'a'.repeat(40);
    const { fetch, asked } = server({
      'https://api.github.com/repos/example/brickutils/commits/v1.4.3': [() => new Response(commit), () => new Response(commit)],
      [`https://api.github.com/repos/example/brickutils/git/trees/${commit}?recursive=1`]: [
        () => Response.json({ truncated: false, tree: TREE.entries.map(([path, mode, sha, size]) => ({ path, mode, sha, type: mode === '040000' ? 'tree' : 'blob', ...(size !== undefined && { size }) })) }),
        () => Response.json({ truncated: true, tree: [] }),
      ],
    });
    expect(await fetchDefaultTree(TREE, fetch)).toEqual(TREE);
    expect(asked.every(({ headers }) => !JSON.stringify(headers).includes('Authorization'))).toBe(true);
    await expect(fetchDefaultTree(TREE, fetch)).rejects.toThrow("GitHub lists github.com/example/brickutils's tree at v1.4.3 only in part");
    await expect(fetchDefaultTree({ ...TREE, ref: 'v9.9.9' }, fetch)).rejects.toThrow(/GitHub answered 404 Not Found for .*commits\/v9\.9\.9$/);
    await expect(fetchDefaultTree({ ...TREE, repo: 'gitlab.com/example/brickutils' }, fetch)).rejects.toThrow("only GitHub's trees are listed");
  });
});

describe('the pins', () => {
  it("give a release of their archives, unpacked into a folder named by the pins, with no archive read", () => {
    const file = pinsFile([{ ...ENTRY.brickutils, ref: 'v1.4.3', sha256: 'a'.repeat(64) }, { ...ENTRY.examples, ref: 'v1.4.3', sha256: 'b'.repeat(64) }]);
    const release = pinnedRelease(file, { cache: join(root, 'cache'), unpacked: join(root, 'libraries') });
    expect(release).toMatchObject({ kind: 'release', cache: join(root, 'cache') });
    expect(release.archives).toEqual([
      { name: 'brickutils', repo: 'github.com/example/brickutils', ref: 'v1.4.3', sha256: 'a'.repeat(64) },
      { name: 'examples', repo: 'github.com/example/samples', ref: 'v1.4.3', sha256: 'b'.repeat(64) },
    ]);
    expect(release.root).toMatch(new RegExp(`^${join(root, 'libraries')}/[0-9a-f]{16}$`));
    // Pins that move unpack afresh
    const moved = pinsFile([{ ...ENTRY.brickutils, ref: 'v1.4.4', sha256: 'c'.repeat(64) }, { ...ENTRY.examples, ref: 'v1.4.3', sha256: 'b'.repeat(64) }]);
    expect(pinnedRelease(moved).root).not.toBe(release.root);
    expect(pinnedRelease(moved).root.startsWith(LIBRARIES_CACHE)).toBe(true);
  });

  it("refuse an entry that names no SHA-256 of its release's archive", () => {
    const file = pinsFile([{ ...ENTRY.brickutils, ref: 'v1.4.3' }]);
    expect(() => pinnedRelease(file)).toThrow("The default source brickutils names no SHA-256 of its release's source.zip: pin it with npm run pin -- brickutils v1.4.3");
  });

  it("keep default-sources.json's layout when they're written", () => {
    const file = fileURLToPath(new URL('../../../client/app/default-sources.json', import.meta.url));
    const text = readFileSync(file, 'utf8');
    expect(formatPins(JSON.parse(text) as Parameters<typeof formatPins>[0])).toBe(text);
  });
});

describe("a pinned release's archive", () => {
  it("is fetched from the release's public download URL, with no token, checked, and kept, so it isn't fetched again", async () => {
    const archive = BRICKUTILS();
    const file = pinsFile([{ ...ENTRY.brickutils, ref: 'v1.4.3', sha256: sha256(archive) }, { ...ENTRY.examples, ref: 'v1.4.3' }]);
    const cache = join(root, 'cache');
    const { fetch, asked } = server({ [BRICKUTILS_URL]: [() => new Response(archive as Uint8Array<ArrayBuffer>)] });
    await fetchDefaultSources({ file, cache, fetch, ...quiet });
    expect(asked).toEqual([{ url: BRICKUTILS_URL, headers: undefined }]);
    expect(readdirSync(cache)).toEqual([`${sha256(archive)}.zip`]);
    await fetchDefaultSources({ file, cache, fetch, ...quiet });
    expect(asked).toHaveLength(1);
    // A kept archive whose bytes changed is fetched again
    writeFileSync(join(cache, `${sha256(archive)}.zip`), 'changed');
    const again = server({ [BRICKUTILS_URL]: [() => new Response(archive as Uint8Array<ArrayBuffer>)] });
    await fetchDefaultSources({ file, cache, fetch: again.fetch, ...quiet });
    expect(again.asked).toHaveLength(1);
    expect(sha256(readFileSync(join(cache, `${sha256(archive)}.zip`)))).toBe(sha256(archive));
  });

  it('is tried again when the network or the server fails, a few times in all', async () => {
    const archive = BRICKUTILS();
    const file = pinsFile([{ ...ENTRY.brickutils, ref: 'v1.4.3', sha256: sha256(archive) }]);
    const cache = join(root, 'cache');
    const flaky = server({
      [BRICKUTILS_URL]: [
        () => { throw new TypeError('fetch failed'); },
        () => new Response('', { status: 503, statusText: 'Service Unavailable' }),
        () => new Response(archive as Uint8Array<ArrayBuffer>),
      ],
    });
    await fetchDefaultSources({ file, cache, fetch: flaky.fetch, ...quiet });
    expect(flaky.asked).toHaveLength(3);
    rmSync(cache, { recursive: true });
    const down = server({ [BRICKUTILS_URL]: [0, 1, 2, 3].map(() => () => new Response('', { status: 502, statusText: 'Bad Gateway' })) });
    await expect(fetchDefaultSources({ file, cache, fetch: down.fetch, ...quiet })).rejects.toThrow(/in 3 tries: 502 Bad Gateway$/);
    expect(down.asked).toHaveLength(3);
  });

  it("is refused at once when the release isn't there, or isn't the archive pinned, and kept only when it is", async () => {
    const archive = BRICKUTILS();
    const file = pinsFile([{ ...ENTRY.brickutils, ref: 'v1.4.3', sha256: sha256(archive) }]);
    const cache = join(root, 'cache');
    const none = server({});
    await expect(fetchDefaultSources({ file, cache, fetch: none.fetch, ...quiet }))
      .rejects.toThrow('Could not fetch the source.zip of github.com/example/brickutils\'s release v1.4.3, the default source brickutils: 404 Not Found: is the release published, with source.zip, in a public repo?');
    expect(none.asked).toHaveLength(1);
    const other = server({ [BRICKUTILS_URL]: [() => new Response(BRICKUTILS('1.4.4') as Uint8Array<ArrayBuffer>)] });
    await expect(fetchDefaultSources({ file, cache, fetch: other.fetch, ...quiet })).rejects.toThrow(/isn't the one default-sources.json pins: its SHA-256 is [0-9a-f]{64}, not/);
    expect(existsSync(cache)).toBe(false);
  });

  it("is fetched only from GitHub's releases", async () => {
    const file = pinsFile([{ ...ENTRY.brickutils, repo: 'gitlab.com/example/brickutils', ref: 'v1.4.3', sha256: 'a'.repeat(64) }]);
    await expect(fetchDefaultSources({ file, cache: join(root, 'cache'), fetch: server({}).fetch, ...quiet })).rejects.toThrow("only GitHub's releases are fetched");
  });

  it('is read as a zip, with its executable files, and refused where a path would leave its folder', () => {
    const files = readZip(SAMPLES(), 'source.zip');
    expect(files.map(({ path }) => path)).toContain('dagboards/index.json');
    expect(files.filter(({ executable }) => executable).map(({ path }) => path)).toEqual(['py/gendevenv.sh']);
    expect(new TextDecoder().decode(files.find(({ path }) => path === 'r/DESCRIPTION')!.bytes)).toBe(DESCRIPTION('rexamples', '1.4.3'));
    expect(() => readZip(zipOf({ '../escape.txt': 'x' }), 'bad.zip')).toThrow('bad.zip holds "../escape.txt", which isn\'t a relative path inside it');
    expect(() => readZip(new TextEncoder().encode('not a zip'), 'text.zip')).toThrow("text.zip isn't a zip");
  });
});

describe('a release of the pinned archives', () => {
  it("unpacks each archive into the layout libraryFolders() reads: a library at its top to py/<name>, and a repo's py/ and r/ to <name>/", () => {
    const release = released({ brickutils: BRICKUTILS(), examples: SAMPLES() });
    const unpacked = unpackRelease(release);
    expect(unpacked.map(({ archive, folder, samples }) => [archive.name, folder, samples])).toEqual([
      ['brickutils', join(release.root, 'py', 'brickutils'), false], ['examples', join(release.root, 'examples'), true],
    ]);
    expect(readdirSync(join(release.root, 'py', 'brickutils')).sort()).toEqual(['AGENTS.md', 'README.md', 'brickutils', 'pyproject.toml', 'requirements.txt']);
    expect(readdirSync(join(release.root, 'examples')).sort()).toEqual(['answers', 'dagboards', 'py', 'r']);
    expect(statSync(join(release.root, 'examples', 'py', 'gendevenv.sh')).mode & 0o777).toBe(0o755);
    expect(statSync(join(release.root, 'examples', 'py', 'pyproject.toml')).mode & 0o111).toBe(0);
    // Nothing but the unpacked folders is left beside them
    expect(readdirSync(join(root, 'libraries'))).toEqual([release.root.split('/').at(-1)]);
  });

  it('is read through the same functions as the tree, unpacked the first time, and not again', () => {
    const release = released({ brickutils: BRICKUTILS(), examples: SAMPLES() });
    expect(existsSync(release.root)).toBe(false);
    expect(releasedLibraries(release)).toEqual([
      { name: 'brickutils', distribution: 'microquant-brickutils', version: '1.4.3', source: join(release.root, 'py', 'brickutils') },
      { name: 'examples', distribution: 'microquant-examples', version: '1.4.3', source: join(release.root, 'examples', 'py') },
    ]);
    expect(plannedRLibraries(release)).toEqual([{ name: 'rexamples', version: '1.4.3' }]);
    expect(releasedRLibraries(release).map(({ name, version, bricks }) => [name, version, bricks.map(({ path }) => path)])).toEqual([['rexamples', '1.4.3', ['txt.upper']]]);
    expect(rLibraryFolder('rexamples', release)).toBe(join(release.root, 'examples', 'r'));
    expect(releasedSamples(release)).toBe(join(release.root, 'examples'));
    expect(readFileSync(join(releasedSamples(release), 'dagboards', 'index.json'), 'utf8')).toBe('{"samples": []}\n');
    // Kept as it is, once unpacked
    writeFileSync(join(release.root, 'examples', 'answers', 'upper.json'), 'kept');
    releasedSamples(release);
    expect(readFileSync(join(release.root, 'examples', 'answers', 'upper.json'), 'utf8')).toBe('kept');
  });

  it('unpacks a repo in workspace format 4 to a folder of its own, and reads its libraries as its settings.json names them, at its version', () => {
    const release = released({ brickutils: BRICKUTILS_4(), examples: SAMPLES_4() });
    expect(unpackRelease(release).map(({ archive, folder, samples }) => [archive.name, folder, samples])).toEqual([
      ['brickutils', join(release.root, 'brickutils'), false], ['examples', join(release.root, 'examples'), true],
    ]);
    const libraries = releasedLibraries(release);
    // A library's distribution is named after it, as format 4 names none
    expect(libraries).toEqual([
      { name: 'brickutils', distribution: 'brickutils', version: '1.5.0', source: join(release.root, 'brickutils') },
      { name: 'examples', distribution: 'examples', version: '1.5.0', source: join(release.root, 'examples') },
    ]);
    expect(plannedRLibraries(release)).toEqual([{ name: 'rexamples', version: '1.5.0' }]);
    expect(releasedRLibraries(release).map(({ name, version, bricks }) => [name, version, bricks.map(({ path }) => path)])).toEqual([['rexamples', '1.5.0', ['txt.upper']]]);
    expect(rLibraryFolder('rexamples', release)).toBe(join(release.root, 'examples', 'logicbricks', 'r', 'rexamples'));
    expect(releasedSamples(release)).toBe(join(release.root, 'examples'));
  });

  it('refuses a repo in workspace format 4 whose settings.json gives no version, or whose R library carries another', () => {
    expect(() => releasedLibraries(released({ brickutils: BRICKUTILS_4(null) }))).toThrow(/settings\.json gives no version, which its library brickutils's release needs/);
    expect(() => releasedRLibraries(released({ examples: SAMPLES_4('1.5.0', '1.4.2') })))
      .toThrow("github.com/example/samples's release v1.4.3 holds its Python library at 1.5.0, but its R libraries carry rexamples 1.4.2");
  });

  it("says to fetch an archive that isn't fetched, or isn't the one pinned", () => {
    const release = released({ brickutils: BRICKUTILS() });
    rmSync(release.cache, { recursive: true });
    expect(() => releasedLibraries(release)).toThrow("The source archive of github.com/example/brickutils's release v1.4.3, the default source brickutils, isn't fetched: run npm run fetch:libraries");
    mkdirSync(release.cache);
    writeFileSync(join(release.cache, `${release.archives[0]!.sha256}.zip`), 'other');
    expect(() => releasedSamples(release)).toThrow(/isn't the source archive of .* that's pinned: run npm run fetch:libraries, which fetches it again/);
  });

  it('refuses an R library at another version than the Python library of its own archive, whatever the other archives carry', () => {
    expect(releasedRLibraries(released({ brickutils: BRICKUTILS('1.5.0'), examples: SAMPLES('1.4.3') })).map(({ name }) => name)).toEqual(['rexamples']);
    expect(() => releasedRLibraries(released({ examples: SAMPLES('1.4.3', '1.4.2') })))
      .toThrow("github.com/example/samples's release v1.4.3 holds its Python library at 1.4.3, but its R libraries carry rexamples 1.4.2");
  });

  it('needs one archive that holds the samples', () => {
    expect(() => releasedSamples(released({ brickutils: BRICKUTILS() }))).toThrow("No pinned release holds the samples' dagboards/index.json");
  });

  it("serves each archive as its repo, with each Python library's description where the archive keeps none", () => {
    const release = released({ brickutils: BRICKUTILS(), examples: SAMPLES() });
    const asked: string[][] = [];
    const repos = defaultSourceRepos(release, {
      file: pinsFile([ENTRY.brickutils, ENTRY.examples].map((entry) => ({ ...entry, ref: 'v1.4.3', sha256: release.archives.find(({ name }) => name === entry.name)!.sha256 }))),
      describe: (only) => {
        asked.push([...only].sort());
        return new Map([...only].map((name) => [name, `{"name":"${name}"}\n`]));
      },
    });
    expect([...repos.get('brickutils')!.keys()]).toEqual(expect.arrayContaining(['pyproject.toml', 'brickutils/__init__.py', descriptionPath('brickutils')]));
    expect([...repos.get('examples')!.keys()]).toEqual(expect.arrayContaining(['py/pyproject.toml', 'r/DESCRIPTION', 'dagboards/index.json', descriptionPath('examples')]));
    expect(asked).toEqual([['brickutils', 'examples']]);
  });
});

describe('a pin', () => {
  /** The files a pin sets, here, as they are before it. */
  function pinFiles(): PinFiles {
    const files = {
      pins: pinsFile([{ ...ENTRY.brickutils, ref: 'v1.4.2' }, { ...ENTRY.examples, ref: 'v1.4.2' }]),
      samplesIndex: join(root, 'index.json'),
      trees: join(root, 'default-trees.json'),
    };
    return files;
  }

  // GitHub's API's answers for the commit `commit` at a tag of `repo`, and its tree, which lists `files`
  const treeRoutes = (repo: string, ref: string, commit: string, files: Record<string, number>) => ({
    [`https://api.github.com/repos/${repo}/commits/${ref}`]: [() => new Response(commit)],
    [`https://api.github.com/repos/${repo}/git/trees/${commit}?recursive=1`]: [() => Response.json({
      sha: commit, truncated: false,
      tree: [{ path: 'py', mode: '040000', type: 'tree', sha: 'f'.repeat(40) }, ...Object.entries(files).map(([path, size], i) => ({ path, mode: '100644', type: 'blob', sha: String(i).repeat(40), size }))],
    })],
  });

  it("sets the source's tag and SHA-256 and the samples' index from the release's archive, which it keeps", async () => {
    const files = pinFiles();
    const cache = join(root, 'cache');
    const archive = SAMPLES('1.4.3');
    const brickutilsTree = { name: 'brickutils', repo: ENTRY.brickutils.repo, ref: 'v1.4.2', commit: 'c'.repeat(40), entries: [['README.md', '100644', 'd'.repeat(40), 9]] };
    writeFileSync(files.trees, formatDefaultTrees([brickutilsTree as DefaultTree]));
    const { fetch, asked } = server({
      'https://github.com/example/samples/releases/download/v1.4.3/source.zip': [() => new Response(archive as Uint8Array<ArrayBuffer>)],
      ...treeRoutes('example/samples', 'v1.4.3', 'a'.repeat(40), { 'py/pyproject.toml': 80 }),
    });
    const pinned = await pinRelease('examples', 'v1.4.3', { files, cache, fetch, ...quiet });
    expect(asked.map(({ url }) => url)).toEqual([
      'https://github.com/example/samples/releases/download/v1.4.3/source.zip', 'https://api.github.com/repos/example/samples/commits/v1.4.3',
      `https://api.github.com/repos/example/samples/git/trees/${'a'.repeat(40)}?recursive=1`,
    ]);
    // The tag's tree, as GitHub lists it, after the other sources' listings, in the pins' order
    expect(readDefaultTrees(files.trees)).toEqual([brickutilsTree, {
      name: 'examples', repo: ENTRY.examples.repo, ref: 'v1.4.3', commit: 'a'.repeat(40),
      entries: [['py', '040000', 'f'.repeat(40)], ['py/pyproject.toml', '100644', '0'.repeat(40), 80]],
    }]);
    expect(pinned).toEqual({
      entry: { ...ENTRY.examples, ref: 'v1.4.3', sha256: sha256(archive) },
      python: [{ distribution: 'microquant-examples', version: '1.4.3' }], r: [{ name: 'rexamples', version: '1.4.3' }], samples: true,
    });
    expect(readFileSync(files.pins, 'utf8')).toBe(formatPins({
      format: 'default-sources/2', sources: [{ ...ENTRY.brickutils, ref: 'v1.4.2' }, { ...ENTRY.examples, ref: 'v1.4.3', sha256: sha256(archive) }],
    }));
    expect(readFileSync(files.samplesIndex, 'utf8')).toBe('{"samples": []}\n');
    expect(readdirSync(cache)).toEqual([`${sha256(archive)}.zip`]);
  });

  it("refuses a source that isn't listed, and a release whose libraries don't carry its tag's version, and changes nothing then", async () => {
    const files = pinFiles();
    const before = Object.values(files).filter(existsSync).map((path) => readFileSync(path, 'utf8'));
    const cache = join(root, 'cache');
    await expect(pinRelease('other', 'v1.4.3', { files, cache, fetch: server({}).fetch, ...quiet })).rejects.toThrow(/has no default source other, but brickutils, examples$/);
    const untagged = server({ [BRICKUTILS_URL]: [() => new Response(BRICKUTILS('1.4.2') as Uint8Array<ArrayBuffer>)] });
    await expect(pinRelease('brickutils', 'v1.4.3', { files, cache, fetch: untagged.fetch, ...quiet }))
      .rejects.toThrow("github.com/example/brickutils's release v1.4.3 holds microquant-brickutils 1.4.2: a release's libraries carry its tag's version");
    expect(Object.values(files).filter(existsSync).map((path) => readFileSync(path, 'utf8'))).toEqual(before);
    expect(existsSync(cache)).toBe(false);
  });
});
