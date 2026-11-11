// The app's default sources, which APP_DEFAULT_SOURCES turns on: the switch, the archives the
// build makes from the libraries' folders as they are, or from a published release's archive,
// which it fetches, checks and keeps first, with their libraries' files from the
// Pyodide host's assets, the same bytes for the same files, their pins at the libraries' release
// tag and the archive's SHA-256, which the monoserver reads their samples, their libraries'
// bricks, their Python libraries' packages and their R libraries at, the config's define and
// plugin only with the switch on, and the plugin, which serves each archive in dev, writes it into
// the build, and warns where the archives hold no libraries' files. The samples' default source
// gives the samples the app's pages show.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PYODIDE_PYTHON, WEBR_R } from '@microquant/monoserver/runtimes';
import { defaultSourcesCode, defaultSourcesLibrary, readArchive } from '@microquant/monoserver/sources';
import { LIBRARY_RELEASE, releasedRLibraries } from '@microquant/pyodide-host/library';
import { SAMPLES } from '@microquant/samples';
import { unzipSync } from 'fflate';
import { build, createLogger, createServer, resolveConfig } from 'vite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultSourcePins } from '../src/default-sources.ts';
import {
  archiveOf, buildDefaultSources, defaultSamples, defaultSources, defaultSourcesLibraries, defaultSourcesOn, fetchDefaultSources, libraryFiles, readDefaultSources, releaseArchive,
  treeFiles, treeLibraries, type DefaultSourcesBuild,
} from '../vite/default-sources.ts';
import { PYODIDE_ASSETS } from '../vite/pyodide-assets.ts';

const APP = new URL('..', import.meta.url).pathname;
const encode = (text: string) => new TextEncoder().encode(text);

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'default-sources-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

/** Writes `files` under the root, by their paths from it. */
function write(files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

const PYPROJECT = (name: string, version: string) => `[project]\nname = "microquant-${name}"\nversion = "${version}"\n\n[tool.bricks]\nname = "${name}"\n`;

// A library's file as the assets' build writes it, with one brick
const LIBRARY_FILE = (name: string, version: string, language?: string) => `${JSON.stringify({
  bricks: [{ info: { metadata: { inputs: [], outputs: [] } }, path: 'txt.upper' }], distribution: `microquant-${name}`, name, package: name, version,
  ...(language !== undefined && { language }),
})}\n`;

// Whether the Pyodide host's assets are built here, whose libraries' files the real archives hold
const ASSETS_BUILT = existsSync(join(PYODIDE_ASSETS, 'libraries', 'index.json'));

describe('the switch', () => {
  it('is off unless APP_DEFAULT_SOURCES is on, and refuses anything else', () => {
    expect(defaultSourcesOn({})).toBe(false);
    expect(defaultSourcesOn({ APP_DEFAULT_SOURCES: ' ' })).toBe(false);
    expect(defaultSourcesOn({ APP_DEFAULT_SOURCES: 'off' })).toBe(false);
    expect(defaultSourcesOn({ APP_DEFAULT_SOURCES: 'on' })).toBe(true);
    expect(() => defaultSourcesOn({ APP_DEFAULT_SOURCES: 'yes' })).toThrow(/APP_DEFAULT_SOURCES must be on, off or unset: yes/);
  });

  it("gives the app's config the pins and the plugin only when it's on", async () => {
    const config = (value: string) => {
      vi.stubEnv('APP_DEFAULT_SOURCES', value);
      return resolveConfig({ configFile: join(APP, 'vite.config.ts'), logLevel: 'silent' }, 'build');
    };
    const off = await config('');
    expect(off.define?.__DEFAULT_SOURCES__).toBe('null');
    expect(off.plugins.map(({ name }) => name)).not.toContain('default-sources');
    const on = await config('on');
    const pins = JSON.parse(on.define!.__DEFAULT_SOURCES__ as string) as { name: string; path: string }[];
    expect(pins.map(({ name }) => name)).toEqual(['brickutils', 'examples']);
    expect(pins.every(({ path }) => /^default-sources\/[a-z]+-[0-9a-f]{12}\.zip$/.test(path))).toBe(true);
    expect(on.plugins.map(({ name }) => name)).toContain('default-sources');
  });

  it("gives the monoserver's worker no pins where the build has none, as the tests' has", () => {
    expect(defaultSourcePins('https://app.example/')).toBeUndefined();
  });
});

describe("a default source's archive", () => {
  it("holds its folders' files by their paths from the libraries' root, without tools', caches' or builds' files", () => {
    write({
      'py/brickutils/pyproject.toml': PYPROJECT('brickutils', '1.4.3'), 'py/brickutils/brickutils/txt/upper.py': 'def handle(x): ...\n',
      'py/brickutils/brickutils/__pycache__/upper.cpython-314.pyc': '', 'py/brickutils/.venv/lib/x.py': '', 'py/brickutils/.vscode/settings.json': '{}',
      'py/brickutils/brickutils.egg-info/PKG-INFO': '', 'py/other/pyproject.toml': PYPROJECT('other', '1.4.3'),
    });
    const files = treeFiles(root, ['py/brickutils']);
    expect([...files.keys()]).toEqual(['py/brickutils/brickutils/txt/upper.py', 'py/brickutils/pyproject.toml']);
    expect(() => treeFiles(root, ['py/missing'])).toThrow(/a default source's folder, isn't there/);
  });

  it('is a zip with the same bytes for the same files, in path order', () => {
    const files = new Map([['b.txt', encode('b')], ['a/c.txt', encode('c')]]);
    const archive = archiveOf(files);
    expect(archiveOf(new Map([...files].reverse()))).toEqual(archive);
    expect(Object.keys(unzipSync(archive))).toEqual(['a/c.txt', 'b.txt']);
  });

  it("names the libraries its folders hold, Python's and R's, and their release's tag", () => {
    write({
      'py/brickutils/pyproject.toml': PYPROJECT('brickutils', '1.4.3'),
      'examples/py/pyproject.toml': PYPROJECT('examples', '1.4.3'), 'examples/r/DESCRIPTION': 'Package: rexamples\nVersion: 1.4.3\n',
      'dagboards/index.json': '{"samples": []}',
    });
    expect(treeLibraries(root, ['py/brickutils'])).toEqual({ libraries: ['brickutils'], version: '1.4.3', ref: 'library/v1.4.3' });
    expect(treeLibraries(root, ['examples', 'dagboards'])).toEqual({ libraries: ['examples', 'rexamples'], version: '1.4.3', ref: 'library/v1.4.3' });
    expect(() => treeLibraries(root, ['dagboards'])).toThrow(/hold no Python library/);
  });
});

describe("a default source's libraries' files", () => {
  it("are the assets' own, byte for byte, at .dagboard/libraries/<name>.json", () => {
    write({ 'assets/libraries/examples.json': LIBRARY_FILE('examples', '1.4.3'), 'assets/libraries/rexamples.json': LIBRARY_FILE('rexamples', '1.4.3', 'r') });
    const files = libraryFiles(join(root, 'assets', 'libraries'), ['examples', 'rexamples'], '1.4.3');
    expect([...files.keys()]).toEqual(['.dagboard/libraries/examples.json', '.dagboard/libraries/rexamples.json']);
    expect(new TextDecoder().decode(files.get('.dagboard/libraries/rexamples.json'))).toBe(LIBRARY_FILE('rexamples', '1.4.3', 'r'));
  });

  it("are refused where the assets have none of a library, or another library's or release's, as assets built from another tree", () => {
    write({ 'assets/libraries/examples.json': LIBRARY_FILE('examples', '1.4.2'), 'assets/libraries/other.json': LIBRARY_FILE('examples', '1.4.3') });
    const folder = join(root, 'assets', 'libraries');
    expect(() => libraryFiles(folder, ['brickutils'], '1.4.3')).toThrow(/has no file of the library brickutils, which a default source holds: build them/);
    expect(() => libraryFiles(folder, ['examples'], '1.4.3')).toThrow(/is the file of examples at 1\.4\.2, not of examples at 1\.4\.3/);
    expect(() => libraryFiles(folder, ['other'], '1.4.3')).toThrow(/is the file of examples at 1\.4\.3, not of other/);
  });

  it("go in each archive, which the monoserver lists the libraries' bricks from, and in none where the assets aren't built, which the build says", async () => {
    write({
      'libs/py/brickutils/pyproject.toml': PYPROJECT('brickutils', '1.4.3'), 'libs/py/brickutils/brickutils/txt/upper.py': 'def handle(x):\n    return x\n',
      'libs/examples/py/pyproject.toml': PYPROJECT('examples', '1.4.3'), 'libs/examples/py/examples/txt/upper.py': 'def handle(x):\n    return x\n',
      'libs/examples/r/DESCRIPTION': 'Package: rexamples\nVersion: 1.4.3\n', 'libs/examples/r/inst/bricks/txt/upper.R': 'handle <- function(x) toupper(x)\n',
      'assets/libraries/index.json': '["brickutils","examples","rexamples"]\n', 'assets/libraries/brickutils.json': LIBRARY_FILE('brickutils', '1.4.3'),
      'assets/libraries/examples.json': LIBRARY_FILE('examples', '1.4.3'), 'assets/libraries/rexamples.json': LIBRARY_FILE('rexamples', '1.4.3', 'r'),
      'default-sources.json': JSON.stringify({
        format: 'default-sources/1', archives: { url: 'default-sources/', fetch: 'precache' },
        sources: [
          { name: 'brickutils', title: 'brickutils', repo: 'github.com/example/brickutils', tree: ['py/brickutils'] },
          { name: 'examples', title: 'Samples', repo: 'github.com/example/samples', tree: ['examples'] },
        ],
      }),
    });
    const inputs = { file: join(root, 'default-sources.json'), root: join(root, 'libs') };
    const built = buildDefaultSources({ ...inputs, assets: join(root, 'assets') });
    expect(built.withoutLibraries).toBeUndefined();
    const [brickutils, examples] = built.sources;
    expect(Object.keys(unzipSync(brickutils!.bytes))).toEqual([
      '.dagboard/libraries/brickutils.json', 'py/brickutils/brickutils/txt/upper.py', 'py/brickutils/pyproject.toml',
    ]);
    const files = unzipSync(examples!.bytes);
    expect(Object.keys(files)).toEqual([
      '.dagboard/libraries/examples.json', '.dagboard/libraries/rexamples.json', 'examples/py/examples/txt/upper.py', 'examples/py/pyproject.toml',
      'examples/r/DESCRIPTION', 'examples/r/inst/bricks/txt/upper.R',
    ]);
    expect(new TextDecoder().decode(files['.dagboard/libraries/examples.json'])).toBe(LIBRARY_FILE('examples', '1.4.3'));

    const pins = built.sources.map(({ define: { path, ...pin } }) => ({ ...pin, url: `https://app.example/${path}` }));
    const fetch = async (url: string) => new Response(built.sources.find(({ define }) => url.endsWith(define.path))!.bytes as Uint8Array<ArrayBuffer>);
    const library = await defaultSourcesLibrary([], pins, { fetch, runtime: PYODIDE_PYTHON.id!, languages: { r: WEBR_R.id! }, onError: (_, err) => { throw err; } });
    expect(library.map(({ library: name, path, info }) => `${name}/${path} ${info.metadata!.runtimeEnvId!.name}`)).toEqual([
      'brickutils/txt.upper pyodide', 'examples/txt.upper pyodide', 'rexamples/txt.upper r',
    ]);
    // And the Python libraries' packages, which every Python worker gets, and the R library, which every R worker gets
    const { packages, rLibraries } = await defaultSourcesCode([], pins, { fetch, runtime: PYODIDE_PYTHON.id!, languages: { r: WEBR_R.id! }, onError: (_, err) => { throw err; } });
    expect(packages.map(({ path }) => path)).toEqual(['brickutils/txt/upper.py', 'examples/txt/upper.py']);
    expect(rLibraries).toEqual([{ name: 'rexamples', version: '1.4.3', packages: [], sources: [], bricks: [{ path: 'txt.upper', code: 'handle <- function(x) toupper(x)\n' }] }]);

    const without = buildDefaultSources({ ...inputs, assets: join(root, 'none') });
    expect(without.withoutLibraries).toMatch(/has no libraries' files, so the default sources' archives hold none/);
    expect(without.sources.flatMap(({ bytes }) => Object.keys(unzipSync(bytes))).filter((path) => path.startsWith('.dagboard/'))).toEqual([]);
  });

  it.skipIf(!ASSETS_BUILT)("give, in the real archives, each Python library's package, without its tests or the modules a browser can't run, with its data files", async () => {
    const built = buildDefaultSources();
    const pins = built.sources.map(({ define: { path, ...pin } }) => ({ ...pin, url: `https://app.example/${path}` }));
    const fetch = async (url: string) => new Response(built.sources.find(({ define }) => url.endsWith(define.path))!.bytes as Uint8Array<ArrayBuffer>);
    const { packages } = await defaultSourcesCode([], pins, { fetch, runtime: PYODIDE_PYTHON.id!, languages: { r: WEBR_R.id! }, onError: (_, err) => { throw err; } });
    const paths = packages.map(({ path }) => path);
    expect(new Set(paths.map((path) => path.split('/')[0]))).toEqual(new Set(['brickutils', 'examples']));
    expect(paths).toEqual(expect.arrayContaining(['brickutils/__init__.py', 'examples/__init__.py', 'examples/stats/ols.py', 'examples/data/positions.csv']));
    expect(paths.filter((path) => path.includes('/tests/') || path.endsWith('_test.py') || path.includes('__pycache__'))).toEqual([]);
    expect(paths.filter((path) => path.startsWith('examples/feeds/yfinance'))).toEqual([]);
  }, 60_000);

  it.skipIf(!ASSETS_BUILT)("give, in the real archives, each R library as the tree's folder gives it to the webR host's assets", async () => {
    const built = buildDefaultSources();
    const pins = built.sources.map(({ define: { path, ...pin } }) => ({ ...pin, url: `https://app.example/${path}` }));
    const fetch = async (url: string) => new Response(built.sources.find(({ define }) => url.endsWith(define.path))!.bytes as Uint8Array<ArrayBuffer>);
    const { rLibraries } = await defaultSourcesCode([], pins, { fetch, runtime: PYODIDE_PYTHON.id!, languages: { r: WEBR_R.id! }, onError: (_, err) => { throw err; } });
    expect(rLibraries.map(({ name }) => name)).toEqual(['rexamples']);
    expect(rLibraries).toEqual(releasedRLibraries());
  }, 60_000);

  it.skipIf(!ASSETS_BUILT)("are, in the real archives, the files of the assets the build serves, byte for byte", async () => {
    const built = buildDefaultSources();
    expect(built.withoutLibraries).toBeUndefined();
    for (const { define, bytes } of built.sources) {
      const files = unzipSync(bytes);
      for (const name of define.libraries) {
        expect(files[`.dagboard/libraries/${name}.json`], name).toEqual(new Uint8Array(readFileSync(join(PYODIDE_ASSETS, 'libraries', `${name}.json`))));
      }
    }
  }, 60_000);
});

describe('the default sources the build makes', () => {
  it("are default-sources.json's, from the libraries' folders, whose samples the monoserver reads from the archive", async () => {
    expect(readDefaultSources().archives).toEqual({ url: 'default-sources/', fetch: 'precache' });
    const built = buildDefaultSources();
    expect(built.fetch).toBe('precache');
    const [brickutils, examples] = built.sources;
    expect(brickutils!.define).toMatchObject({ name: 'brickutils', repo: 'github.com/micro-quant/brickutils', libraries: ['brickutils'] });
    expect(examples!.define).toMatchObject({ name: 'examples', title: 'Samples', repo: 'github.com/micro-quant/samples', libraries: ['examples', 'rexamples'] });
    expect(examples!.define.ref).toMatch(/^library\/v\d+\.\d+\.\d+$/);
    expect(examples!.define.path).toBe(`default-sources/examples-${examples!.define.sha256.slice(0, 12)}.zip`);
    // The libraries' folders as they are
    const paths = Object.keys(unzipSync(examples!.bytes));
    expect(paths).toContain('examples/py/pyproject.toml');
    expect(paths).toContain('examples/r/DESCRIPTION');
    expect(paths).toContain('dagboards/index.json');
    // None of the tree's own dot-files: the only one is the libraries' files the build adds, where the assets are built
    const own = paths.filter((path) => !path.startsWith('.dagboard/libraries/'));
    expect(own.filter((path) => path.includes('__pycache__') || path.split('/').some((part) => part.startsWith('.')))).toEqual([]);
    expect(Object.keys(unzipSync(brickutils!.bytes))).toContain('py/brickutils/pyproject.toml');
    // The same tree, the same archive
    expect(buildDefaultSources().sources[1]!.define.sha256).toBe(examples!.define.sha256);

    const read = await readArchive({ ...examples!.define, url: 'https://app.example/x.zip' }, async () => new Response(examples!.bytes as Uint8Array<ArrayBuffer>));
    expect(read.samples.map(({ id }) => id)).toEqual(SAMPLES.map(({ id }) => id));
  }, 60_000);

  it("give the app's pages the samples of the samples' source, whose tree is the libraries' root", () => {
    expect(defaultSamples()).toEqual({ name: 'examples', samples: SAMPLES, folder: LIBRARY_RELEASE.root, libraries: ['brickutils', 'examples', 'rexamples'] });
  });

  it('are refused for the pages where none holds the samples', () => {
    const file = join(root, 'default-sources.json');
    writeFileSync(file, JSON.stringify({
      format: 'default-sources/1', archives: { url: 'default-sources/', fetch: 'precache' },
      sources: [{ name: 'brickutils', title: 'brickutils', repo: 'github.com/micro-quant/brickutils', tree: ['py/brickutils'] }],
    }));
    expect(() => defaultSamples({ file })).toThrow(/No default source of .* holds the samples' dagboards\/index.json/);
  });

  it("refuses archives at another host's URL", () => {
    const file = join(root, 'default-sources.json');
    writeFileSync(file, JSON.stringify({ format: 'default-sources/1', archives: { url: 'https://cdn.example/', fetch: 'precache' }, sources: [] }));
    expect(() => buildDefaultSources({ file, root })).toThrow(/serves them from the app's own hosting for now/);
  });
});

describe("a published release's default source", () => {
  // The samples repo's source archive, as its release script writes it: its libraries in py/ and r/, and its samples
  const RELEASED = (version: string) => archiveOf(new Map(Object.entries({
    'answers/mean.json': '{}\n',
    'dagboards/index.json': '{"samples": []}\n',
    'py/examples/txt/upper.py': 'def handle(x):\n    return x\n',
    'py/pyproject.toml': PYPROJECT('examples', version),
    'r/DESCRIPTION': `Package: rexamples\nVersion: ${version}\n`,
    'r/inst/bricks/txt/upper.R': 'handle <- function(x) toupper(x)\n',
  }).map(([path, text]) => [path, encode(text)])));
  const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
  const ENTRY = { name: 'examples', title: 'Samples', repo: 'github.com/example/samples', ref: 'v1.4.3' };

  /** default-sources.json with the release of `archive` at `ref`, and the libraries' files of the assets at `version`. */
  function release(archive: Uint8Array, ref = 'v1.4.3', version = '1.4.3') {
    write({
      'assets/libraries/index.json': '["examples","rexamples"]\n', 'assets/libraries/examples.json': LIBRARY_FILE('examples', version),
      'assets/libraries/rexamples.json': LIBRARY_FILE('rexamples', version, 'r'),
      'default-sources.json': JSON.stringify({
        format: 'default-sources/1', archives: { url: 'default-sources/', fetch: 'precache' }, sources: [{ ...ENTRY, ref, sha256: sha256(archive) }],
      }),
    });
    return { file: join(root, 'default-sources.json'), cache: join(root, 'cache'), assets: join(root, 'assets') };
  }

  /** A fetch that answers `routes`' URLs, and records each request with its headers. */
  function server(routes: Record<string, () => Response>) {
    const asked: { url: string; headers: Record<string, string> }[] = [];
    const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      asked.push({ url: String(url), headers: { ...(init?.headers as Record<string, string>) } });
      return routes[String(url)]?.() ?? new Response('Not Found', { status: 404, statusText: 'Not Found' });
    });
    return { fetch: fetch as unknown as typeof globalThis.fetch, asked };
  }

  it("is fetched from the release's public download URL without a token, checked, and kept, so the next build doesn't fetch it", async () => {
    const archive = RELEASED('1.4.3');
    const inputs = release(archive);
    const { fetch, asked } = server({ 'https://github.com/example/samples/releases/download/v1.4.3/source.zip': () => new Response(archive as Uint8Array<ArrayBuffer>) });
    await fetchDefaultSources({ ...inputs, fetch, log: () => {} });
    expect(asked).toEqual([{ url: 'https://github.com/example/samples/releases/download/v1.4.3/source.zip', headers: {} }]);
    expect(readdirSync(inputs.cache)).toEqual([`${sha256(archive)}.zip`]);
    await fetchDefaultSources({ ...inputs, fetch, log: () => {} });
    expect(asked).toHaveLength(1);
  });

  it("is refused when it isn't the archive pinned, or can't be fetched, which says why", async () => {
    const inputs = release(RELEASED('1.4.3'));
    const other = server({ 'https://github.com/example/samples/releases/download/v1.4.3/source.zip': () => new Response(RELEASED('1.4.4') as Uint8Array<ArrayBuffer>) });
    await expect(fetchDefaultSources({ ...inputs, fetch: other.fetch, log: () => {} })).rejects.toThrow(/isn't the one default-sources.json pins: its SHA-256 is [0-9a-f]{64}/);
    expect(existsSync(inputs.cache) ? readdirSync(inputs.cache) : []).toEqual([]);
    const none = server({});
    await expect(fetchDefaultSources({ ...inputs, fetch: none.fetch, log: () => {} })).rejects.toThrow(/404 Not Found: is the release published, with source.zip, in a public repo\?/);
  });

  it("serves the release's files with the libraries' files added, pinned at the release's tag, which the monoserver lists the bricks of", async () => {
    const archive = RELEASED('1.4.3');
    const inputs = release(archive);
    mkdirSync(inputs.cache);
    writeFileSync(join(inputs.cache, `${sha256(archive)}.zip`), archive);
    const built = buildDefaultSources(inputs);
    const [examples] = built.sources;
    expect(examples!.define).toMatchObject({ ...ENTRY, libraries: ['examples', 'rexamples'] });
    expect(Object.keys(unzipSync(examples!.bytes))).toEqual([
      '.dagboard/libraries/examples.json', '.dagboard/libraries/rexamples.json', 'answers/mean.json', 'dagboards/index.json',
      'py/examples/txt/upper.py', 'py/pyproject.toml', 'r/DESCRIPTION', 'r/inst/bricks/txt/upper.R',
    ]);
    expect(defaultSourcesLibraries(inputs.file, root, inputs.cache)).toEqual(['examples', 'rexamples']);

    const pins = built.sources.map(({ define: { path, ...pin } }) => ({ ...pin, url: `https://app.example/${path}` }));
    const fetch = async () => new Response(examples!.bytes as Uint8Array<ArrayBuffer>);
    const library = await defaultSourcesLibrary([], pins, { fetch, runtime: PYODIDE_PYTHON.id!, languages: { r: WEBR_R.id! }, onError: (_, err) => { throw err; } });
    expect(library.map(({ library: name, path }) => `${name}/${path}`)).toEqual(['examples/txt.upper', 'rexamples/txt.upper']);
    const { packages } = await defaultSourcesCode([], pins, { fetch, runtime: PYODIDE_PYTHON.id!, languages: { r: WEBR_R.id! }, onError: (_, err) => { throw err; } });
    expect(packages.map(({ path }) => path)).toEqual(['examples/txt/upper.py']);
  });

  it("is refused when it isn't fetched, or its libraries' version isn't its tag's or the assets'", () => {
    const archive = RELEASED('1.4.3');
    const unfetched = release(archive);
    expect(() => buildDefaultSources(unfetched)).toThrow(/isn't fetched: the build fetches it first/);
    const tagged = release(archive, 'v1.4.4');
    mkdirSync(tagged.cache, { recursive: true });
    writeFileSync(join(tagged.cache, `${sha256(archive)}.zip`), archive);
    expect(() => releaseArchive({ ...ENTRY, ref: 'v1.4.4', sha256: sha256(archive) }, tagged.cache)).toThrow(/holds examples 1\.4\.3, rexamples 1\.4\.3: a release's libraries carry its tag's version/);
    const older = release(archive, 'v1.4.3', '1.4.2');
    expect(() => buildDefaultSources(older)).toThrow(/is the file of examples at 1\.4\.2, not of examples at 1\.4\.3/);
  });

  it("gives the app's pages its samples, from its dagboards written once beside its archive, and refuses an index they can't show", () => {
    const sample = { id: 'Upper', file: 'upper', line: 'Text in capitals.', tags: ['sample'], credit: 'Made up.', licence: 'None needed.', category: 'Statistics', featured: 1 };
    const archiveWith = (index: unknown) => archiveOf(new Map(Object.entries({
      'dagboards/index.json': JSON.stringify(index), 'dagboards/Upper.dgb': '{}\n', 'py/examples/txt/upper.py': 'def handle(x):\n    return x\n',
      'py/pyproject.toml': PYPROJECT('examples', '1.4.3'),
    }).map(([path, text]) => [path, encode(text)])));
    const archive = archiveWith({ samples: [sample] });
    const inputs = release(archive);
    mkdirSync(inputs.cache);
    writeFileSync(join(inputs.cache, `${sha256(archive)}.zip`), archive);
    const folder = join(inputs.cache, sha256(archive));
    expect(defaultSamples({ ...inputs, root })).toEqual({ name: 'examples', samples: [sample], folder, libraries: ['examples'] });
    expect(readdirSync(join(folder, 'dagboards')).sort()).toEqual(['Upper.dgb', 'index.json']);
    expect(readdirSync(inputs.cache).sort()).toEqual([sha256(archive), `${sha256(archive)}.zip`]);
    // Kept, and read again as it is
    writeFileSync(join(folder, 'dagboards', 'Upper.dgb'), 'kept');
    defaultSamples({ ...inputs, root });
    expect(readFileSync(join(folder, 'dagboards', 'Upper.dgb'), 'utf8')).toBe('kept');

    const wrong = archiveWith({ samples: [{ ...sample, category: 'Astrology' }] });
    const refused = release(wrong);
    writeFileSync(join(refused.cache, `${sha256(wrong)}.zip`), wrong);
    expect(() => defaultSamples({ ...refused, root })).toThrow('The sample 1, "Upper", of dagboards/index.json of the default source examples has a missing or wrong category');
  });

  it('is fetched only from GitHub', async () => {
    write({ 'default-sources.json': JSON.stringify({ format: 'default-sources/1', archives: { url: 'default-sources/', fetch: 'precache' }, sources: [{ ...ENTRY, repo: 'gitlab.com/example/samples', sha256: 'a'.repeat(64) }] }) });
    await expect(fetchDefaultSources({ file: join(root, 'default-sources.json'), cache: join(root, 'cache'), fetch: server({}).fetch })).rejects.toThrow(/only GitHub's releases are fetched/);
  });
});

describe('the plugin', () => {
  const made = (): DefaultSourcesBuild => ({
    fetch: 'precache', folder: 'default-sources/',
    sources: [{ define: { name: 'examples', title: 'Samples', repo: 'github.com/micro-quant/samples', ref: 'library/v1.4.3', sha256: 'ab'.repeat(32), libraries: ['examples'], path: 'default-sources/examples-abababababab.zip' }, bytes: encode('zip') }],
  });

  it('writes each archive into the build at its path', async () => {
    mkdirSync(join(root, 'app'));
    writeFileSync(join(root, 'app', 'index.html'), '<!doctype html><p>app</p>');
    await build({ root: join(root, 'app'), configFile: false, logLevel: 'silent', plugins: [defaultSources(made())], build: { outDir: join(root, 'dist') } });
    expect(readdirSync(join(root, 'dist', 'default-sources'))).toEqual(['examples-abababababab.zip']);
    expect(readFileSync(join(root, 'dist', 'default-sources', 'examples-abababababab.zip'), 'utf8')).toBe('zip');
  });

  it("warns where the archives hold no libraries' files", async () => {
    mkdirSync(join(root, 'app'));
    writeFileSync(join(root, 'app', 'index.html'), '<!doctype html><p>app</p>');
    const logger = createLogger('silent');
    const warned: string[] = [];
    logger.warn = (message) => void warned.push(message);
    const plugin = defaultSources({ ...made(), withoutLibraries: 'no libraries here' });
    await build({ root: join(root, 'app'), configFile: false, customLogger: logger, plugins: [plugin], build: { outDir: join(root, 'dist'), emptyOutDir: true } });
    expect(warned).toContain('no libraries here');
    warned.length = 0;
    await build({ root: join(root, 'app'), configFile: false, customLogger: logger, plugins: [defaultSources(made())], build: { outDir: join(root, 'dist'), emptyOutDir: true } });
    expect(warned).toEqual([]);
  });

  it('serves each archive in dev under the base, and leaves other paths to the rest', async () => {
    mkdirSync(join(root, 'app'));
    writeFileSync(join(root, 'app', 'index.html'), '<!doctype html><p>app</p>');
    const server = await createServer({
      root: join(root, 'app'), base: '/app/', configFile: false, logLevel: 'silent', plugins: [defaultSources(made())], server: { port: 0, host: '127.0.0.1' },
    });
    await server.listen();
    try {
      const url = server.resolvedUrls!.local[0]!;
      const archive = await fetch(`${url}default-sources/examples-abababababab.zip`);
      expect(archive.headers.get('content-type')).toBe('application/zip');
      expect(await archive.text()).toBe('zip');
      expect((await fetch(`${url}default-sources/other-000000000000.zip`)).headers.get('content-type')).not.toBe('application/zip');
    } finally {
      await server.close();
    }
  });
});
