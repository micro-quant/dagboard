// The app's default sources, on unless APP_DEFAULT_SOURCES is off: the switch, which gives the
// monoserver's worker default-sources.json's list, the git sources a new workspace starts with,
// with nothing fetched and nothing served for them, and the samples' picture the app's pages show,
// read from the frozen copy of the libraries in this tree, or from the samples' release, where the
// build takes it from there.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { LIBRARY_RELEASE } from '@microquant/pyodide-host/library';
import { SAMPLES } from '@microquant/samples';
import { zipSync } from 'fflate';
import { build, resolveConfig } from 'vite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultSourcePins as workerPins } from '../src/default-sources.ts';
import {
  defaultSamples, defaultSourcePins, defaultSourcesLibraries, defaultSourcesOn, readDefaultSources, SAMPLES_PICTURE,
} from '../vite/default-sources.ts';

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

describe('the switch', () => {
  it('is on unless APP_DEFAULT_SOURCES is off, and refuses anything else', () => {
    expect(defaultSourcesOn({})).toBe(true);
    expect(defaultSourcesOn({ APP_DEFAULT_SOURCES: ' ' })).toBe(true);
    expect(defaultSourcesOn({ APP_DEFAULT_SOURCES: 'on' })).toBe(true);
    expect(defaultSourcesOn({ APP_DEFAULT_SOURCES: 'off' })).toBe(false);
    expect(defaultSourcesOn({ APP_DEFAULT_SOURCES: ' off ' })).toBe(false);
    expect(() => defaultSourcesOn({ APP_DEFAULT_SOURCES: 'yes' })).toThrow(/APP_DEFAULT_SOURCES must be on, off or unset: yes/);
  });

  it("gives the app's config the default sources unless it's off, each a repo at its release tag, and no plugin serves anything for them", async () => {
    const config = (value: string) => {
      vi.stubEnv('APP_DEFAULT_SOURCES', value);
      return resolveConfig({ configFile: join(APP, 'vite.config.ts'), logLevel: 'silent' }, 'build');
    };
    const off = await config('off');
    expect(off.define?.__DEFAULT_SOURCES__).toBe('null');
    const pins = [
      { name: 'brickutils', title: 'brickutils', repo: 'github.com/micro-quant/brickutils', ref: 'v1.4.12', libraries: ['brickutils'] },
      { name: 'examples', title: 'Samples', repo: 'github.com/micro-quant/samples', ref: 'v1.4.12', libraries: ['examples', 'rexamples'] },
    ];
    const on = await config('on');
    expect(JSON.parse(on.define!.__DEFAULT_SOURCES__ as string)).toEqual(pins);
    const unset = await config('');
    expect(JSON.parse(unset.define!.__DEFAULT_SOURCES__ as string)).toEqual(pins);
    expect([...off.plugins, ...on.plugins].map(({ name }) => name)).not.toContain('default-sources');
  });

  it("gives the monoserver's worker no default sources where the build has none, as the tests' has", () => {
    expect(workerPins()).toBeUndefined();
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

describe("the samples' picture", () => {
  it("is read from the frozen copy in this tree, as the build reads it now, which needs no network", () => {
    expect(SAMPLES_PICTURE).toEqual({ source: 'examples', from: 'tree' });
    const samples = defaultSamples();
    expect(samples).toMatchObject({ name: 'examples', folder: LIBRARY_RELEASE.root, libraries: ['brickutils', 'examples', 'rexamples'] });
    expect(samples.samples.map(({ id }) => id)).toEqual(SAMPLES.map(({ id }) => id));
  });

  it("is read from the samples' release once the build takes it from there, its dagboards written beside its archive once", () => {
    const sample = { id: 'Upper', file: 'upper', line: 'Upper case.', tags: ['text'], credit: 'Made up.', licence: 'None needed.', category: 'Finance' };
    const index = JSON.stringify({ samples: [sample] });
    const archive = zipSync({ 'dagboards/index.json': encode(index), 'dagboards/Upper.dgb': encode('{}'), 'py/pyproject.toml': encode('') });
    const sha256 = createHash('sha256').update(archive).digest('hex');
    const cache = join(root, 'cache');
    write({ [`cache/${sha256}.zip`]: archive });
    const file = pinsFile([{ ...ENTRY, sha256 }]);
    const samples = defaultSamples({ file, picture: { source: 'examples', from: 'release' }, cache });
    expect(samples).toMatchObject({ name: 'examples', folder: join(cache, sha256), samples: [sample] });
    expect(readdirSync(join(cache, sha256, 'dagboards')).sort()).toEqual(['Upper.dgb', 'index.json']);
    expect(readdirSync(join(cache, sha256))).toEqual(['dagboards']);
  });

  it("is refused where the source isn't listed, its release isn't pinned or fetched, or its index can't be shown", () => {
    const picture = { source: 'examples', from: 'release' } as const;
    expect(() => defaultSamples({ file: pinsFile([]), picture })).toThrow(/has no default source examples/);
    expect(() => defaultSamples({ file: pinsFile([ENTRY]), picture })).toThrow(/names no SHA-256 of its release's archive.*npm run pin -- examples v1\.4\.3/);
    expect(() => defaultSamples({ file: pinsFile([{ ...ENTRY, sha256: 'ab'.repeat(32) }]), picture, cache: join(root, 'none') })).toThrow(/isn't fetched/);
    write({ 'tree/dagboards/index.json': '{"samples": [{"line": "no id"}]}' });
    expect(() => defaultSamples({ file: pinsFile([ENTRY]), picture: { source: 'examples', from: 'tree' }, root: join(root, 'tree') })).toThrow();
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
