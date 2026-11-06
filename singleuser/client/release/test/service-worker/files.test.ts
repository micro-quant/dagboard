// A release's files as they download: the copy key, the fallback sources and the fetch options.

import { describe, expect, it } from 'vitest';
import { copyKey, downloadInit, downloadSources, extension } from '../../src/service-worker/files.ts';

const file = (path: string, immutable = false) => ({ path, size: 1, sha256: 'a'.repeat(64), immutable, install: true });

describe('extension', () => {
  it("is the file name's last extension, with its dot, and none for a name without one", () => {
    expect(extension('assets/app-1111.js')).toBe('.js');
    expect(extension('pyodide/numpy.tar.gz')).toBe('.gz');
    expect(extension('folder.d/LICENSE')).toBe('');
    expect(extension('https://cdn.test/pyodide/pyodide.asm.wasm')).toBe('.wasm');
  });
});

it('finds copies by hash and extension', () => {
  expect(copyKey(file('assets/a.js'))).toBe(`${'a'.repeat(64)} .js`);
  expect(copyKey(file('other/b.js'))).toBe(copyKey(file('assets/a.js')));
  expect(copyKey(file('assets/a.css'))).not.toBe(copyKey(file('assets/a.js')));
});

describe('downloadSources', () => {
  const fallbacks = { 'https://cdn.test/pyodide/': 'https://mirror.test/py/' };

  it("tries an external file's folder's fallback after its own URL", () => {
    expect(downloadSources('https://cdn.test/pyodide/numpy.whl', fallbacks)).toEqual(['https://cdn.test/pyodide/numpy.whl', 'https://mirror.test/py/numpy.whl']);
  });

  it('downloads only from its own URL a file outside every folder, or of the app', () => {
    expect(downloadSources('https://other.test/numpy.whl', fallbacks)).toEqual(['https://other.test/numpy.whl']);
    expect(downloadSources('https://cdn.test/pyodide/numpy.whl', {})).toEqual(['https://cdn.test/pyodide/numpy.whl']);
  });
});

describe('downloadInit', () => {
  it('lets a hashed name come from the HTTP cache, and revalidates the rest', () => {
    expect(downloadInit(file('assets/app-1111.js', true), 'https://app.test/assets/app-1111.js').cache).toBe('default');
    expect(downloadInit(file('index.html'), 'https://app.test/index.html').cache).toBe('no-cache');
  });

  it('fetches an https source in CORS mode, and leaves the mode of another alone', () => {
    expect(downloadInit(file('https://cdn.test/a.whl', true), 'https://mirror.test/a.whl')).toEqual({ cache: 'default', mode: 'cors' });
    expect(downloadInit(file('index.html'), 'https://app.test/index.html')).toEqual({ cache: 'no-cache', mode: 'cors' });
    expect(downloadInit(file('index.html'), 'http://localhost:5173/index.html')).toEqual({ cache: 'no-cache' });
  });
});
