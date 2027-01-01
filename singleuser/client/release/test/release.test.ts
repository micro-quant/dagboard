// release.json and the .br files, written over a folder.

import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { brotliDecompressSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { compressFolder, formatRelease, hashFolder, releaseId, writeRelease } from '../build/index.ts';
import { parseRelease } from '../src/protocol.ts';

let dir: string;

const write = (path: string, body: string | Uint8Array): void => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), body);
};
const sha256 = (body: string | Uint8Array): string => createHash('sha256').update(body).digest('hex');

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'release-'));
  write('index.html', '<p>index</p>');
  write('assets/app-1a2b3c.js', 'console.log("app");\n'.repeat(50));
  write('favicon.ico', 'icon');
  write('pyodide/0123456789abcdef/numpy-2.2.5-cp313-cp313-pyodide_2025_0_wasm32.whl', 'numpy');
  write('sw.js', 'self;');
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('writeRelease', () => {
  const options = {
    build: '0.1.0+0123456789ab',
    schema: 2,
    immutable: (path: string) => path.startsWith('assets/') || path.startsWith('pyodide/'),
    install: (path: string) => !path.startsWith('pyodide/'),
    include: (path: string) => path !== 'sw.js',
  };

  it('lists each file with its size, hash and marks, sorted by path, under an id of their hashes', async () => {
    const release = await writeRelease(dir, options);
    expect(release).toEqual({
      format: 1,
      id: release.id,
      build: '0.1.0+0123456789ab',
      schema: 2,
      files: [
        { path: 'assets/app-1a2b3c.js', size: 1000, sha256: sha256('console.log("app");\n'.repeat(50)), immutable: true, install: true },
        { path: 'favicon.ico', size: 4, sha256: sha256('icon'), immutable: false, install: true },
        { path: 'index.html', size: 12, sha256: sha256('<p>index</p>'), immutable: false, install: true },
        { path: 'pyodide/0123456789abcdef/numpy-2.2.5-cp313-cp313-pyodide_2025_0_wasm32.whl', size: 5, sha256: sha256('numpy'), immutable: true, install: false },
      ],
    });
    // As sha256sum lists them
    const lines = release.files.map((file) => `${file.sha256}  ${file.path}\n`).join('');
    expect(release.id).toBe(sha256(lines));
    expect(releaseId([...release.files].reverse())).toBe(release.id);
    expect(await hashFolder(dir, options.include)).toEqual([...release.files.map(({ path, size, sha256 }) => ({ path, size, sha256 })), {
      path: 'release.json', size: readFileSync(join(dir, 'release.json')).length, sha256: sha256(readFileSync(join(dir, 'release.json'))),
    }].sort((a, b) => (a.path < b.path ? -1 : 1)));
    expect(parseRelease(JSON.parse(readFileSync(join(dir, 'release.json'), 'utf8')))).toEqual(release);
  });

  it('writes one file per line', async () => {
    const release = await writeRelease(dir, options);
    const text = readFileSync(join(dir, 'release.json'), 'utf8');
    expect(text).toBe(formatRelease(release));
    expect(text.split('\n').slice(0, 6)).toEqual(['{', '  "format": 1,', `  "id": "${release.id}",`, '  "build": "0.1.0+0123456789ab",', '  "schema": 2,', '  "files": [']);
    expect(text.split('\n').filter((line) => line.startsWith('    {"path":'))).toHaveLength(4);
    expect(formatRelease({ ...release, files: [] })).toContain('"files": []');
  });

  it('gives the same bytes for the same folder, ignoring its release.json and .br files, and another id when a file changes', async () => {
    const release = await writeRelease(dir, options);
    const text = readFileSync(join(dir, 'release.json'));
    await compressFolder(dir, { quality: 5 });
    expect(readdirSync(dir)).toContain('release.json.br');
    expect(await writeRelease(dir, options)).toEqual(release);
    expect(readFileSync(join(dir, 'release.json'))).toEqual(text);

    write('favicon.ico', 'icon 2');
    expect((await writeRelease(dir, options)).id).not.toBe(release.id);
    expect((await writeRelease(dir, { ...options, id: 'chosen' })).id).toBe('chosen');
  });

  it('marks the lazy files that the caller names, and refuses one that is installed too', async () => {
    const lazy = (path: string) => path.endsWith('.whl');
    const release = await writeRelease(dir, { ...options, lazy });
    expect(release.files.filter((file) => file.lazy).map((file) => file.path)).toEqual(['pyodide/0123456789abcdef/numpy-2.2.5-cp313-cp313-pyodide_2025_0_wasm32.whl']);
    expect(release.files.filter((file) => !file.lazy).every((file) => !('lazy' in file))).toBe(true);
    const text = readFileSync(join(dir, 'release.json'), 'utf8');
    expect(text.split('\n').filter((line) => line.includes('"lazy":true'))).toHaveLength(1);
    expect(parseRelease(JSON.parse(text))).toEqual(release);
    await expect(writeRelease(dir, { ...options, lazy: () => true })).rejects.toThrow('must be a boolean, and false for an install file');
  });

  it('lists the external files the caller gives by their URLs, sorted with the rest, and their fallbacks', async () => {
    const cdn = 'https://cdn.jsdelivr.net/pyodide/v314.0.7/full/';
    const external = [
      { path: `${cdn}pyodide.asm.wasm`, size: 4, sha256: sha256('wasm'), immutable: true, install: true },
      { path: `${cdn}scipy-1.18.0-cp314-cp314-pyemscripten_2026_0_wasm32.whl`, size: 5, sha256: sha256('scipy'), immutable: true, install: false, lazy: true },
    ];
    const fallbacks = { [cdn]: 'https://mirror.example.com/pyodide/314.0.7/' };
    const release = await writeRelease(dir, { ...options, external, fallbacks });
    expect(release.files.map((file) => file.path)).toEqual([
      'assets/app-1a2b3c.js', 'favicon.ico', ...external.map((file) => file.path), 'index.html', 'pyodide/0123456789abcdef/numpy-2.2.5-cp313-cp313-pyodide_2025_0_wasm32.whl',
    ]);
    expect(release.files.filter((file) => file.path.startsWith('https://'))).toEqual(external);
    expect(release.fallbacks).toEqual(fallbacks);
    expect(release.id).toBe(releaseId(release.files));
    const text = readFileSync(join(dir, 'release.json'), 'utf8');
    expect(parseRelease(JSON.parse(text))).toEqual(release);
    expect(text.endsWith(`  "fallbacks": {\n    "${cdn}": "https://mirror.example.com/pyodide/314.0.7/"\n  }\n}\n`)).toBe(true);
    expect('fallbacks' in (await writeRelease(dir, options))).toBe(false);
  });

  it("refuses an external file's URL that isn't plain https, and fallbacks that aren't folders' URLs", async () => {
    const file = { size: 1, sha256: sha256('x'), immutable: true, install: true };
    for (const path of ['http://cdn.example.com/a.whl', 'https://user@cdn.example.com/a.whl', 'https://cdn.example.com/a.whl?v=1', 'https://cdn.example.com/a/', 'https://cdn.example.com/a/../b.whl']) {
      await expect(writeRelease(dir, { ...options, external: [{ ...file, path }] }), path).rejects.toThrow(/can't name an? (external )?file of a release/);
    }
    for (const fallbacks of [{ 'https://cdn.example.com/a': 'https://mirror.example.com/a/' }, { 'https://cdn.example.com/a/': 'http://mirror.example.com/a/' }] as Record<string, string>[]) {
      await expect(writeRelease(dir, { ...options, fallbacks })).rejects.toThrow("fallbacks must map folders' https URLs");
    }
  });

  it("names the host's own pages beside the release, sorted, leaving their files to the caller's include", async () => {
    write('docs/index.html', '<p>docs</p>');
    write('samples/index.html', '<p>gallery</p>');
    const release = await writeRelease(dir, { ...options, pages: ['samples/', 'docs/'], include: (path) => !/^(docs|samples)\//.test(path) });
    expect(release.pages).toEqual(['docs/', 'samples/']);
    expect(release.files.map((file) => file.path).filter((path) => /^(docs|samples)\//.test(path))).toEqual([]);
    expect(parseRelease(JSON.parse(readFileSync(join(dir, 'release.json'), 'utf8')))).toEqual(release);
    expect('pages' in (await writeRelease(dir, options))).toBe(false);
    for (const pages of [['docs'], ['/docs/'], ['../docs/'], ['https://site.example.com/docs/'], ['docs//x/']]) {
      await expect(writeRelease(dir, { ...options, pages }), pages[0]).rejects.toThrow('pages must be the paths of folders, each ending in /');
    }
  });

  it('marks every file mutable and installed by default', async () => {
    const release = await writeRelease(dir, { build: 'dev', schema: 1 });
    expect(release.files.map((file) => file.path)).toContain('sw.js');
    expect(release.files.every((file) => !file.immutable && file.install)).toBe(true);
  });

  it('refuses a folder with no page, a name a URL can\'t hold, or a link', async () => {
    rmSync(join(dir, 'index.html'));
    await expect(writeRelease(dir, options)).rejects.toThrow('no app.html or index.html');
    write('index.html', '<p>index</p>');
    write('100%.txt', '');
    await expect(writeRelease(dir, options)).rejects.toThrow('"100%.txt" can\'t name a file of a release');
    rmSync(join(dir, '100%.txt'));
    symlinkSync(join(dir, 'favicon.ico'), join(dir, 'link.ico'));
    await expect(writeRelease(dir, options)).rejects.toThrow('link.ico is a symbolic link');
  });
});

describe('compressFolder', () => {
  it('writes a .br beside each file it makes smaller, which decompresses to the file', async () => {
    // Bytes Brotli can't shrink: a chain of hashes
    const noise = Buffer.concat(Array.from({ length: 128 }, (_, i) => createHash('sha256').update(String(i)).digest()));
    write('noise.bin', noise);
    write('noise.bin.br', 'left from an earlier build');
    await writeRelease(dir, { build: 'dev', schema: 1 });

    const compressed = await compressFolder(dir, { quality: 9, threads: 2 });
    expect(compressed.map((file) => file.path)).toEqual([
      'assets/app-1a2b3c.js', 'favicon.ico', 'index.html', 'noise.bin', 'pyodide/0123456789abcdef/numpy-2.2.5-cp313-cp313-pyodide_2025_0_wasm32.whl',
      'release.json', 'sw.js',
    ]);
    for (const { path, size, brotli } of compressed) {
      const body = readFileSync(join(dir, path));
      expect(size).toBe(body.length);
      if (brotli === null) {
        expect(readdirSync(dirname(join(dir, path)))).not.toContain(`${path.split('/').pop()}.br`);
      } else {
        const br = readFileSync(join(dir, `${path}.br`));
        expect(br.length).toBe(brotli);
        expect(brotli).toBeLessThan(size);
        expect(brotliDecompressSync(br)).toEqual(body);
      }
    }
    const byPath = new Map(compressed.map((file) => [file.path, file.brotli]));
    expect(byPath.get('assets/app-1a2b3c.js')).toBeLessThan(100);
    expect(byPath.get('release.json')).not.toBeNull();
    expect(byPath.get('noise.bin')).toBeNull();
  });

  it('compresses at quality 11 by default, and refuses another scale', async () => {
    const [app] = await compressFolder(dir);
    const [atZero] = await compressFolder(dir, { quality: 0 });
    expect(app.brotli).toBeLessThanOrEqual(atZero.brotli!);
    await expect(compressFolder(dir, { quality: 12 })).rejects.toThrow('from 0 to 11');
  });
});
