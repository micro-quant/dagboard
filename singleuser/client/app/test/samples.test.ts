// The sample dagboards in the app: Vite's dev server serves samples/index.json and each
// sample's bundle and picture under <base>samples/, packed from @microquant/samples, and the
// build writes the same files to samples/. Given another copy of the library's samples, such as
// the samples' default source's, it packs that copy's, and @microquant/samples' index is that copy's.
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { readBundle } from '@microquant/monoserver/bundles';
import { SAMPLES } from '@microquant/samples';
import { libraryBricks } from '@microquant/samples/bricks';
import { bundleName, dagboardFile, packIndex, previewName, readDagboard, samplePreview } from '@microquant/samples/pack';
import { build, createServer } from 'vite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { samples, type SamplesSource } from '../vite/samples.ts';

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'samples-'));
  write('app/index.html', '<!doctype html><script type="module" src="./main.js"></script>');
  write('app/main.js', 'console.log("app");');
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function write(path: string, contents: string) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), contents);
}

// An assets folder whose libraries describe the bricks the samples name, but those `without` filters out
function writeAssets(without: (brick: string) => boolean = () => false): string {
  const bricks: Record<string, { path: string }[]> = {};
  for (const brick of SAMPLES.flatMap((sample) => libraryBricks(readDagboard(sample))).filter((brick) => !without(brick))) {
    const [, library, path] = /^_root\.lib\/([^/]+)\/(.+)$/.exec(brick)!;
    (bricks[library!] ??= []).push({ path: path! });
  }
  write('assets/libraries/index.json', JSON.stringify(Object.keys(bricks)));
  for (const [name, paths] of Object.entries(bricks)) {
    write(`assets/libraries/${name}.json`, JSON.stringify({ name, bricks: paths }));
  }
  return join(root, 'assets');
}

// The bundle's dagboard ids and build
const contents = (bytes: Uint8Array) => {
  const { build: built, dagboards } = readBundle(bytes);
  return { build: built, dagboards: dagboards.map(({ id, snapshot }) => ({ id, snapshot: snapshot !== undefined })) };
};

describe('the samples plugin', () => {
  it('serves the index and the bundles at <base>samples/ in dev, and nothing else there', async () => {
    const server = await createServer({
      root: join(root, 'app'), base: '/app/', configFile: false, logLevel: 'silent', server: { port: 0, host: '127.0.0.1' },
      plugins: [samples({ build: '1.2.3' })],
    });
    await server.listen();
    try {
      const url = server.resolvedUrls!.local[0]!;
      const index = await fetch(`${url}samples/index.json`);
      expect(index.headers.get('content-type')).toBe('application/json');
      expect(new Uint8Array(await index.arrayBuffer())).toEqual(packIndex());
      const sample = SAMPLES[0]!;
      const bundle = await fetch(`${url}samples/${bundleName(sample)}`);
      expect(bundle.headers.get('content-type')).toBe('application/zip');
      expect(contents(new Uint8Array(await bundle.arrayBuffer()))).toEqual({ build: '1.2.3', dagboards: [{ id: sample.id, snapshot: true }] });
      const preview = await fetch(`${url}samples/${previewName(sample)}`);
      expect(preview.headers.get('content-type')).toBe('image/svg+xml');
      expect(await preview.text()).toBe(samplePreview(sample)!.svg);
      expect((await fetch(`${url}samples/missing.zip`)).status).toBe(404);
      expect((await fetch(`${url}samples/..%2findex.html`)).status).toBe(404);
    } finally {
      await server.close();
    }
  });

  it('writes the index and every bundle and picture to samples/ in the build', async () => {
    const outDir = join(root, 'dist');
    await build({ root: join(root, 'app'), configFile: false, logLevel: 'silent', plugins: [samples({ build: '1.2.3' })], build: { outDir } });
    expect(new Uint8Array(readFileSync(join(outDir, 'samples/index.json')))).toEqual(packIndex());
    for (const sample of SAMPLES) {
      expect(contents(new Uint8Array(readFileSync(join(outDir, 'samples', bundleName(sample)))))).toEqual({ build: '1.2.3', dagboards: [{ id: sample.id, snapshot: true }] });
      expect(readFileSync(join(outDir, 'samples', previewName(sample)), 'utf8')).toBe(samplePreview(sample)!.svg);
    }
  });

  it("fails the build when a sample names a library brick that the assets' libraries don't describe", async () => {
    const options = (assets: string) => ({
      root: join(root, 'app'), configFile: false as const, logLevel: 'silent' as const, plugins: [samples({ build: '1.2.3', assets })],
      build: { outDir: join(root, 'dist') },
    });
    await expect(build(options(writeAssets()))).resolves.toBeDefined();
    const assets = writeAssets((brick) => brick === '_root.lib/examples/db.sqlite.query');
    await expect(build(options(assets))).rejects.toThrow(
      `"SQL on sample data" names _root.lib/examples/db.sqlite.query, which the libraries in ${join(assets, 'libraries')} don't describe`,
    );
  });
});

describe("the samples plugin, with another copy of the library's samples", () => {
  // Two of the samples, in another order, in a folder of their own
  function copy(): SamplesSource {
    const listed = SAMPLES.slice(0, 2).reverse();
    for (const sample of listed) {
      mkdirSync(dirname(dagboardFile(sample, join(root, 'copy'))), { recursive: true });
      copyFileSync(dagboardFile(sample), dagboardFile(sample, join(root, 'copy')));
    }
    return { samples: listed, folder: join(root, 'copy'), libraries: ['brickutils', 'examples', 'rexamples'] };
  }

  it("packs that copy's samples into the build, and checks their bricks, and builds @microquant/samples' index as the copy's", async () => {
    const source = copy();
    const outDir = join(root, 'dist');
    write('app/main.js', `import { SAMPLES } from ${JSON.stringify(new URL('../../../samples/src/index.ts', import.meta.url).pathname)};\nconsole.log(SAMPLES.map(({ id }) => id).join('|'));`);
    await build({ root: join(root, 'app'), configFile: false, logLevel: 'silent', plugins: [samples({ build: '1.2.3', assets: writeAssets(), source })], build: { outDir } });
    expect(new Uint8Array(readFileSync(join(outDir, 'samples/index.json')))).toEqual(packIndex(source.samples));
    for (const sample of source.samples) {
      expect(contents(new Uint8Array(readFileSync(join(outDir, 'samples', bundleName(sample)))))).toEqual({ build: '1.2.3', dagboards: [{ id: sample.id, snapshot: true }] });
    }
    expect(() => readFileSync(join(outDir, 'samples', bundleName(SAMPLES[2]!)))).toThrow();
    const script = readdirSync(join(outDir, 'assets')).find((name) => name.endsWith('.js'))!;
    const code = readFileSync(join(outDir, 'assets', script), 'utf8');
    expect(code).toContain(source.samples[0]!.id);
    expect(code).not.toContain(SAMPLES[2]!.id);
  });

  it("serves that copy's index in dev, and gives it as the library's, which @microquant/samples imports", async () => {
    const source = copy();
    const server = await createServer({
      root: join(root, 'app'), base: '/app/', configFile: false, logLevel: 'silent', server: { port: 0, host: '127.0.0.1' },
      plugins: [samples({ build: '1.2.3', source })],
    });
    await server.listen();
    try {
      const index = await fetch(`${server.resolvedUrls!.local[0]!}samples/index.json`);
      expect(new Uint8Array(await index.arrayBuffer())).toEqual(packIndex(source.samples));
      const library = (await server.ssrLoadModule(new URL('../../../samples/src/index.ts', import.meta.url).pathname)) as typeof import('@microquant/samples');
      expect(library.SAMPLES).toEqual(source.samples);
    } finally {
      await server.close();
    }
  });
});
