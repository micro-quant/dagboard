// The app's default sources, which hold its libraries: the app's config gives the monoserver's
// worker default-sources.json's list, the git sources a new workspace starts with, with nothing
// fetched and nothing served for them, and the samples' picture the app's pages show, read from
// the samples' release that default-sources.json pins.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { SAMPLES } from '@microquant/samples';
import { zipSync } from 'fflate';
import { build, resolveConfig } from 'vite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultSourcePins as workerPins } from '../src/default-sources.ts';
import {
  DEFAULT_SOURCES_CACHE, defaultSamples, defaultSourcePins, defaultSourcesLibraries, defaultSourceTrees, readDefaultSources, SAMPLES_PICTURE,
} from '../vite/default-sources.ts';

const APP = new URL('..', import.meta.url).pathname;
const encode = (text: string) => new TextEncoder().encode(text);

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'default-sources-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** Writes `files` under the root, by their paths from it. */
function write(files: Record<string, string | Uint8Array>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

const ENTRY = { name: 'examples', title: 'Samples', repo: 'github.com/example/samples', ref: 'v1.4.3', libraries: ['examples', 'rexamples'] };
const pinsFile = (sources: unknown[]) => {
  write({ 'default-sources.json': JSON.stringify({ format: 'default-sources/2', sources }) });
  return join(root, 'default-sources.json');
};

describe("the app's config", () => {
  it('gives the default sources, each a repo at its release tag, and no plugin serves anything for them', async () => {
    const config = await resolveConfig({ configFile: join(APP, 'vite.config.ts'), logLevel: 'silent' }, 'build');
    const pins = readDefaultSources().sources.map(({ name, title, repo, ref, libraries }) => ({ name, title, repo, ref, libraries }));
    expect(pins.map(({ name }) => name)).toEqual(['brickutils', 'examples']);
    expect(JSON.parse(config.define!.__DEFAULT_SOURCES__ as string)).toEqual(pins);
    // With the listing of each one's tree at that tag, so a new workspace asks GitHub's API nothing
    const trees = JSON.parse(config.define!.__DEFAULT_SOURCE_TREES__ as string) as Record<string, { ref: string; commit: string; entries: unknown[] }>;
    expect(Object.keys(trees)).toEqual(['brickutils', 'examples']);
    expect(pins.map(({ name, ref }) => trees[name]!.ref === ref && /^[0-9a-f]{40}$/.test(trees[name]!.commit) && trees[name]!.entries.length > 0)).toEqual([true, true]);
    expect(config.plugins.map(({ name }) => name)).not.toContain('default-sources');
  });

  it("gives the unit tests' worker no default sources, since their pages run on a monoserver of their own", () => {
    expect(workerPins()).toEqual([]);
  });
});

describe('default-sources.json', () => {
  it('names the libraries the default sources hold, and gives the worker no SHA-256, which only the tools that read the release use', () => {
    expect(defaultSourcesLibraries()).toEqual(['brickutils', 'examples', 'rexamples']);
    const file = pinsFile([{ ...ENTRY, sha256: 'ab'.repeat(32) }]);
    expect(readDefaultSources(file).sources[0]).toHaveProperty('sha256');
    expect(defaultSourcePins(file)).toEqual([ENTRY]);
  });
});

describe('default-trees.json', () => {
  const TREE = { name: 'examples', repo: 'github.com/example/samples', ref: 'v1.4.3', commit: 'a'.repeat(40), entries: [['README.md', '100644', 'b'.repeat(40), 9]] };
  const treesFile = (trees: unknown[]) => {
    write({ 'default-trees.json': JSON.stringify({ format: 'default-trees/1', trees }) });
    return join(root, 'default-trees.json');
  };

  it("gives the worker a source's listing only where it's of the source's repo at the tag it pins", () => {
    const file = pinsFile([ENTRY]);
    expect(defaultSourceTrees(file, treesFile([TREE]))).toEqual({ examples: { ref: 'v1.4.3', commit: TREE.commit, entries: TREE.entries } });
    expect(defaultSourceTrees(file, treesFile([{ ...TREE, ref: 'v1.4.2' }]))).toEqual({});
    expect(defaultSourceTrees(file, treesFile([{ ...TREE, repo: 'github.com/example/other' }]))).toEqual({});
    expect(defaultSourceTrees(file, join(root, 'none.json'))).toEqual({});
  });
});

describe("the samples' picture", () => {
  it("is the samples' default source's, whose pinned release lists the samples @microquant/samples keeps", () => {
    expect(SAMPLES_PICTURE).toEqual({ source: 'examples' });
    const samples = defaultSamples();
    const { sha256 } = readDefaultSources().sources.find(({ name }) => name === 'examples')!;
    expect(samples).toMatchObject({ name: 'examples', folder: join(DEFAULT_SOURCES_CACHE, sha256!), libraries: ['brickutils', 'examples', 'rexamples'] });
    expect(samples.samples.map(({ id }) => id)).toEqual(SAMPLES.map(({ id }) => id));
  });

  it("is read from the samples' release, its dagboards written beside its archive once", () => {
    const sample = { id: 'Upper', file: 'upper', line: 'Upper case.', tags: ['text'], credit: 'Made up.', licence: 'None needed.', category: 'Finance' };
    const index = JSON.stringify({ samples: [sample] });
    const archive = zipSync({ 'dagboards/index.json': encode(index), 'dagboards/Upper.dgb': encode('{}'), 'py/pyproject.toml': encode('') });
    const sha256 = createHash('sha256').update(archive).digest('hex');
    const cache = join(root, 'cache');
    write({ [`cache/${sha256}.zip`]: archive });
    const file = pinsFile([{ ...ENTRY, sha256 }]);
    const samples = defaultSamples({ file, picture: { source: 'examples' }, cache });
    expect(samples).toMatchObject({ name: 'examples', folder: join(cache, sha256), samples: [sample] });
    expect(readdirSync(join(cache, sha256, 'dagboards')).sort()).toEqual(['Upper.dgb', 'index.json']);
    expect(readdirSync(join(cache, sha256))).toEqual(['dagboards']);
  });

  it("is refused where the source isn't listed, its release isn't pinned or fetched, or its index can't be shown", () => {
    const picture = { source: 'examples' };
    expect(() => defaultSamples({ file: pinsFile([]), picture })).toThrow(/has no default source examples/);
    expect(() => defaultSamples({ file: pinsFile([ENTRY]), picture })).toThrow(/names no SHA-256 of its release's archive.*npm run pin -- examples v1\.4\.3/);
    expect(() => defaultSamples({ file: pinsFile([{ ...ENTRY, sha256: 'ab'.repeat(32) }]), picture, cache: join(root, 'none') })).toThrow(/isn't fetched/);
    const archive = zipSync({ 'dagboards/index.json': encode('{"samples": [{"line": "no id"}]}') });
    const sha256 = createHash('sha256').update(archive).digest('hex');
    write({ [`cache/${sha256}.zip`]: archive });
    expect(() => defaultSamples({ file: pinsFile([{ ...ENTRY, sha256 }]), picture, cache: join(root, 'cache') })).toThrow(/dagboards\/index\.json of the default source examples/);
  });
});

describe('a build with the default sources', () => {
  it('writes nothing of them: no archive, and no folder of them', async () => {
    mkdirSync(join(root, 'app'));
    writeFileSync(join(root, 'app', 'index.html'), '<!doctype html><p>app</p>');
    await build({ root: join(root, 'app'), configFile: false, logLevel: 'silent', build: { outDir: join(root, 'dist') } });
    expect(readdirSync(join(root, 'dist'))).not.toContain('default-sources');
  });
});
