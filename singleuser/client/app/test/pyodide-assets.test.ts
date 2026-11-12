// The Pyodide host's assets in the app: Vite's dev server serves a fixture folder at
// <base>pyodide/ and nothing outside it, the build copies it to pyodide/, and a folder with no
// assets makes the build warn and go on.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { build, createServer, type Rollup } from 'vite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PYODIDE_ASSETS, pyodideAssets } from '../vite/pyodide-assets.ts';

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pyodide-assets-'));
  write('app/index.html', '<!doctype html><script type="module" src="./main.js"></script>');
  write('app/main.js', 'console.log("app");');
  write('app/secret.txt', 'not an asset');
  write('assets/pyodide-lock.json', '{"packages":{}}');
  write('assets/nested/index.json', '["examples"]');
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function write(path: string, contents: string) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), contents);
}

describe('the Pyodide assets plugin', () => {
  it("is the host's dist folder by default", () => {
    expect(PYODIDE_ASSETS).toMatch(/singleuser\/workers\/pyodide-host\/dist$/);
  });

  it('serves the folder at <base>pyodide/ in dev, and nothing outside it', async () => {
    const server = await createServer({
      root: join(root, 'app'), base: '/app/', configFile: false, logLevel: 'silent', server: { port: 0, host: '127.0.0.1' },
      plugins: [pyodideAssets(join(root, 'assets'))],
    });
    await server.listen();
    try {
      const url = server.resolvedUrls!.local[0]!;
      const lock = await fetch(`${url}pyodide/pyodide-lock.json`);
      expect(lock.headers.get('content-type')).toBe('application/json');
      expect(await lock.text()).toBe('{"packages":{}}');
      expect(await (await fetch(`${url}pyodide/nested/index.json`)).json()).toEqual(['examples']);
      expect((await fetch(`${url}pyodide/missing.json`)).status).toBe(404);
      expect((await fetch(`${url}pyodide/..%2fapp%2fsecret.txt`)).status).toBe(404);
    } finally {
      await server.close();
    }
  });

  it('copies the folder into the build, under pyodide/', async () => {
    const outDir = join(root, 'dist');
    await build({ root: join(root, 'app'), configFile: false, logLevel: 'silent', plugins: [pyodideAssets(join(root, 'assets'))], build: { outDir } });
    expect(readFileSync(join(outDir, 'pyodide/pyodide-lock.json'), 'utf8')).toBe('{"packages":{}}');
    expect(readFileSync(join(outDir, 'pyodide/nested/index.json'), 'utf8')).toBe('["examples"]');
  });

  it('warns, and builds without them, when the folder has no assets', async () => {
    const outDir = join(root, 'dist');
    const warnings: string[] = [];
    await build({
      root: join(root, 'app'), configFile: false, logLevel: 'silent', plugins: [pyodideAssets(join(root, 'none'))],
      build: { outDir, rolldownOptions: { onwarn: (warning: Rollup.RollupLog) => void warnings.push(warning.message) } },
    });
    expect(warnings.join('\n')).toContain(`${join(root, 'none')} has no Pyodide assets, so no brick will run`);
    expect(existsSync(join(outDir, 'index.html'))).toBe(true);
    expect(existsSync(join(outDir, 'pyodide'))).toBe(false);
  });
});
