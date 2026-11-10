// The static server's config: for every path, the headers that nginx sends from the files
// that `npm run nginx:config` writes are appHeaders() for that path, with Cache-Control immutable
// for assets/ and pyodide/ and no-cache for the rest, and the types the README names, as
// firebase.json's rules send them. The maps are read back from the text, as nginx reads
// them, and matched as its map does: the first regex that matches. The static server's
// 40-mq-release.sh points it at a release, or stops the container when the release, or its
// pyodide/<h>/, isn't there. When nginx is installed, it
// serves a release laid out as in the bucket, with these files, and answers each path as above,
// with index.html for the routes and a 404 for a missing file under assets/ and pyodide/, and the
// site's pages and files with the site's headers, a folder's path without its `/` redirecting to
// it, and a 404 for a path that names nothing there. A 404 carries no Cache-Control.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { request } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONTENT_TYPES, IMMUTABLE, NO_CACHE } from '../build/firebase-config.ts';
import { headerMaps, nginxConfig, writeNginxConfig } from '../build/nginx-config.ts';
import { siteHeaders } from '../../../site/vite/headers.ts';
import { appHeaders } from '../vite/headers.ts';
import { FILES, hashed, PATHS, SITE_FILES, SITE_PATHS, siteAsset, siteFile, slashed } from './hosting-paths.ts';

const REPORTS = { sentryDsn: 'https://0123456789abcdef@o42.ingest.us.sentry.io/4507', plausibleDomain: 'dagboard.ai' };
const STATIC_SERVER = new URL('../../release/static-server/', import.meta.url).pathname;

// nginx's quoted string, unquoted: a backslash before " or \ is dropped
const unquote = (text: string) => text.slice(1, -1).replace(/\\([\\"])/g, '$1');

interface Parsed {
  maps: Map<string, { regex: RegExp; value: string }[]>;
  added: { header: string; variable: string; always: boolean }[];
  types: Map<string, string>;
}

// The maps, add_headers and types in the two files, as nginx reads them
function parse({ http, server }: { http: string; server: string }): Parsed {
  const maps = new Map<string, { regex: RegExp; value: string }[]>();
  const types = new Map<string, string>();
  let map: { regex: RegExp; value: string }[] | undefined;
  let inTypes = false;
  for (const line of http.split('\n').map((text) => text.trim())) {
    const opened = /^map \$mq_path (\$\w+) \{$/.exec(line);
    if (opened) {
      map = [];
      maps.set(opened[1]!, map);
    } else if (line === 'types {') {
      inTypes = true;
    } else if (line === '}') {
      map = undefined;
      inTypes = false;
    } else if (map && line === 'default "";') {
      continue;
    } else if (map) {
      const rule = /^("(?:[^"\\]|\\.)*") ("(?:[^"\\]|\\.)*");$/.exec(line);
      expect(rule, line).not.toBeNull();
      const key = unquote(rule![1]!);
      expect(key.startsWith('~'), line).toBe(true);
      map.push({ regex: new RegExp(key.slice(1), 'u'), value: unquote(rule![2]!) });
    } else if (inTypes) {
      const [type, ...extensions] = line.replace(/;$/, '').split(/\s+/);
      extensions.forEach((extension) => types.set(`.${extension}`, type!));
    } else {
      expect(line === '' || line.startsWith('#'), line).toBe(true);
    }
  }
  const added = server.split('\n').filter((line) => line.startsWith('add_header')).map((line) => {
    const [, header, variable, always, ...more] = line.replace(/;$/, '').split(' ');
    expect([always ?? 'always', ...more], line).toEqual(['always']);
    return { header: header!, variable: variable!, always: always !== undefined };
  });
  return { maps, added, types };
}

// What nginx sends for `path`: each add_header whose map gives a value, the first regex that matches
function served({ maps, added }: Parsed, path: string): Record<string, string> {
  const sent: Record<string, string> = {};
  for (const { header, variable } of added) {
    const value = maps.get(variable)?.find(({ regex }) => regex.test(path))?.value ?? '';
    if (value !== '') {
      sent[header] = value;
    }
  }
  return sent;
}

describe('nginxConfig', () => {
  it("sends each path appHeaders(), its frame's own for a frame, and the types the README names", () => {
    for (const reports of [{}, REPORTS]) {
      const parsed = parse(nginxConfig(reports));
      for (const path of PATHS) {
        const { 'Cache-Control': cache, ...headers } = served(parsed, path);
        expect(headers, path).toEqual(appHeaders(path, { reports }));
        expect(cache, path).toBe(hashed(path) ? IMMUTABLE : NO_CACHE);
      }
      for (const path of SITE_PATHS) {
        const { 'Cache-Control': cache, ...headers } = served(parsed, path);
        expect(headers, path).toEqual(siteHeaders());
        expect(cache, path).toBe(siteAsset(path) ? IMMUTABLE : NO_CACHE);
      }
      expect(Object.fromEntries(parsed.types)).toEqual(CONTENT_TYPES);
      expect(parsed.added.map(({ header }) => header)).not.toContain('Content-Type');
    }
  });

  it('sends Cache-Control with found files only, and every other header with errors too', () => {
    // nginx adds a header without `always` to successes, redirects and 304s only, so a 404 under
    // a hashed folder, for a file that isn't there yet, isn't cached as immutable
    const { added } = parse(nginxConfig(REPORTS));
    expect(added.filter(({ always }) => !always).map(({ header }) => header)).toEqual(['Cache-Control']);
    expect(added.length).toBeGreaterThan(1);
  });

  it('names the page CSP\'s report hosts only when the release sends reports', () => {
    const csp = (reports = {}) => served(parse(nginxConfig(reports)), '/')['Content-Security-Policy'];
    expect(csp()).not.toContain('sentry.io');
    expect(csp(REPORTS)).toContain('https://o42.ingest.us.sentry.io https://plausible.io');
  });

  it("names jsDelivr's folder of Pyodide's files in the page's CSP only for a release that takes them from there", () => {
    const pyodide = { url: 'https://cdn.jsdelivr.net/pyodide/v314.0.7/full/' };
    expect(served(parse(nginxConfig()), '/')['Content-Security-Policy']).not.toContain('jsdelivr');
    expect(served(parse(nginxConfig({}, pyodide)), '/')['Content-Security-Policy']).toBe(appHeaders('/', { pyodide })['Content-Security-Policy']);
  });

  it('gives each header one map, which no two rules that match a path set', () => {
    const maps = headerMaps(REPORTS);
    expect(new Set(maps.map(({ header }) => header)).size).toBe(maps.length);
    for (const { rules } of maps) {
      for (const path of [...PATHS, ...SITE_PATHS]) {
        expect(rules.filter(({ regex }) => new RegExp(regex, 'u').test(path)).length, path).toBeLessThanOrEqual(1);
      }
    }
  });
});

// The static server's files, with its fixed paths moved under `dir`
function staticServer(dir: string, port = 8080) {
  const moved = (text: string) => {
    expect(text).toContain('/etc/nginx/mq');
    return text.replaceAll('/etc/nginx/mq', join(dir, 'mq')).replaceAll('/srv', join(dir, 'srv'));
  };
  return {
    entrypoint: moved(readFileSync(join(STATIC_SERVER, '40-mq-release.sh'), 'utf8')),
    conf: moved(readFileSync(join(STATIC_SERVER, 'default.conf'), 'utf8')).replace('listen 8080', `listen 127.0.0.1:${port}`),
  };
}

// A release laid out as in the bucket: the shared folders at the top, and the rest in releases/su/RELEASE/site
function layOut(dir: string, release: string) {
  for (const path of [...FILES, ...SITE_FILES]) {
    const file = hashed(path) ? join(dir, 'srv', path) : join(dir, 'srv', 'releases', 'su', release, 'site', path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `file ${path}`);
  }
  writeNginxConfig(join(dir, 'srv', 'releases', 'su', release, 'nginx'));
}

const start = (script: string, env: Record<string, string>) =>
  spawnSync('sh', ['-c', script], { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' });

describe("the static server's 40-mq-release.sh", () => {
  let dir: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'static-server-'));
    layOut(dir, 't-abc');
  });

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('points nginx at the release, with the bucket\'s shared folders when mounted, and the release\'s when baked', () => {
    const { entrypoint } = staticServer(dir);
    const mounted = start(entrypoint, { RELEASE: 't-abc' });
    expect(mounted.status, mounted.stderr).toBe(0);
    const site = join(dir, 'srv', 'releases', 'su', 't-abc');
    const conf = (name: string) => readFileSync(join(dir, 'mq', name), 'utf8');
    expect(conf('root.conf')).toBe(`root ${site}/site;\n`);
    expect([conf('assets.conf'), conf('pyodide.conf')]).toEqual([`root ${join(dir, 'srv')};\n`, `root ${join(dir, 'srv')};\n`]);
    expect(conf('http.conf')).toBe(nginxConfig().http);
    expect(conf('server.conf')).toBe(nginxConfig().server);
    const baked = start(entrypoint, { RELEASE: 't-abc', CONTENT: 'baked' });
    expect(baked.status, baked.stderr).toBe(0);
    expect([conf('assets.conf'), conf('pyodide.conf')]).toEqual([`root ${site}/site;\n`, `root ${site}/site;\n`]);
  });

  it("stops the container when the shared folders lack the release's pyodide/<h>/", () => {
    const { entrypoint } = staticServer(dir);
    const releaseJson = join(dir, 'srv', 'releases', 'su', 't-abc', 'site', 'release.json');
    const before = readFileSync(releaseJson, 'utf8');
    try {
      writeFileSync(releaseJson, '{"files": [{"path": "pyodide/0123456789abcdef/pyodide.asm.wasm"}]}');
      expect(start(entrypoint, { RELEASE: 't-abc' }).status).toBe(0);
      writeFileSync(releaseJson, '{"files": [{"path": "pyodide/fedcba9876543210/pyodide.asm.wasm"}]}');
      const missing = start(entrypoint, { RELEASE: 't-abc' });
      expect(missing.status).not.toBe(0);
      expect(missing.stderr).toContain('pyodide/fedcba9876543210/');
    } finally {
      writeFileSync(releaseJson, before);
    }
  });

  it('stops the container on a release that isn\'t there, a name that isn\'t one, or another CONTENT', () => {
    const { entrypoint } = staticServer(dir);
    const envs: Record<string, string>[] = [{ RELEASE: 't-none' }, { RELEASE: '' }, { RELEASE: '../t-abc' }, { RELEASE: 't-abc', APP: '..' }, { RELEASE: 't-abc', CONTENT: 'other' }];
    for (const env of envs) {
      const result = start(entrypoint, env);
      expect(result.status, JSON.stringify(env)).not.toBe(0);
      expect(result.stderr, JSON.stringify(env)).not.toBe('');
    }
  });
});

const nginx = spawnSync('nginx', ['-v']).status === 0;

const freePort = () => new Promise<number>((resolve, reject) => {
  const server = createServer();
  server.on('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address() as { port: number };
    server.close(() => resolve(port));
  });
});

describe.skipIf(!nginx)('the static server, in nginx', () => {
  let dir: string;
  let port: number;
  let server: ChildProcess;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'static-server-nginx-'));
    layOut(dir, 't-abc');
    port = await freePort();
    const { entrypoint, conf } = staticServer(dir, port);
    expect(start(entrypoint, { RELEASE: 't-abc' }).status).toBe(0);
    mkdirSync(join(dir, 'conf.d'));
    writeFileSync(join(dir, 'conf.d', 'default.conf'), conf);
    // As the nginx image's own nginx.conf, which includes conf.d/ at the http level
    // Its workers run as root when it does, so that they read the temporary folder that only it may
    writeFileSync(join(dir, 'nginx.conf'), [
      ...(process.getuid?.() === 0 ? ['user root;'] : []), 'daemon off;', `pid ${join(dir, 'nginx.pid')};`, `error_log ${join(dir, 'error.log')};`, 'events {}',
      `http { include /etc/nginx/mime.types; default_type application/octet-stream; access_log off; include ${join(dir, 'conf.d')}/*.conf; }`,
    ].join('\n'));
    server = spawn('nginx', ['-c', join(dir, 'nginx.conf'), '-p', dir], { stdio: 'ignore' });
    for (let tries = 0; ; tries++) {
      if (await fetch(`http://127.0.0.1:${port}/`).then(() => true, () => false)) {
        break;
      }
      if (tries === 50) {
        throw new Error(`nginx didn't start: ${existsSync(join(dir, 'error.log')) ? readFileSync(join(dir, 'error.log'), 'utf8') : 'no error.log'}`);
      }
      await new Promise((wait) => setTimeout(wait, 100));
    }
  });

  afterAll(() => {
    server?.kill();
    rmSync(dir, { recursive: true, force: true });
  });

  it("answers each of the site's paths with its file, a redirect to its folder's path or a 404, and the site's headers", async () => {
    for (const path of SITE_PATHS) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, { redirect: 'manual' });
      const file = siteFile(path);
      expect(response.status, path).toBe(slashed(path) ? 301 : file ? 200 : 404);
      if (slashed(path)) expect(response.headers.get('Location'), path).toBe(slashed(path));
      if (file) expect(await response.text(), path).toBe(`file ${file}`);
      for (const [name, value] of Object.entries(siteHeaders())) {
        expect(response.headers.get(name), `${path}: ${name}`).toBe(value);
      }
      expect(response.headers.get('Cross-Origin-Embedder-Policy'), path).toBeNull();
      // A 404 is never cached, an immutable folder's least of all: the file may be there next time
      expect(response.headers.get('Cache-Control'), path).toBe(response.status === 404 ? null : siteAsset(path) ? IMMUTABLE : NO_CACHE);
    }
  });

  it("answers a file missing under a hashed folder with a 404 that isn't cached", async () => {
    // The file may be there at the next request, such as a release's assets reaching the bucket
    // after it goes live: an immutable 404 would keep the browser from loading it for a year
    for (const path of ['/assets/index-Missing0.js', '/pyodide/0123456789abcdef/missing.whl', '/site/missing-Bx1c2d3e.css']) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, { redirect: 'manual' });
      expect(response.status, path).toBe(404);
      expect(response.headers.get('Cache-Control'), path).toBeNull();
    }
  });

  it('answers every path with its file, or index.html for a route, and its headers', async () => {
    for (const path of PATHS) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, { redirect: 'manual' });
      if (slashed(path)) {
        // A folder of the site's pages, such as /docs, redirects to its path with its `/`
        expect([response.status, response.headers.get('Location')], path).toEqual([301, slashed(path)]);
        continue;
      }
      const route = !FILES.includes(path);
      const body = await response.text();
      expect(response.status, path).toBe(route && hashed(path) ? 404 : 200);
      if (response.status === 200) {
        expect(body, path).toBe(`file ${route || path === '/' ? '/index.html' : path}`);
      }
      for (const [name, value] of Object.entries(appHeaders(path))) {
        expect(response.headers.get(name), `${path}: ${name}`).toBe(value);
      }
      expect(response.headers.get('Cache-Control'), path).toBe(response.status === 404 ? null : hashed(path) ? IMMUTABLE : NO_CACHE);
      const type = CONTENT_TYPES[extname(path)];
      if (type !== undefined && response.status === 200) {
        expect(response.headers.get('Content-Type'), path).toBe(type);
      }
    }
  });

  it('refuses a path with a dot segment or a doubled slash, whose headers would go by another path than its file', async () => {
    for (const path of ['/assets/../index.html', '/a/%2e%2e/index.html', '/x//index.html', '/./index.html']) {
      // fetch() would remove the dot segments
      const status = await new Promise<number | undefined>((resolve, reject) => {
        request({ host: '127.0.0.1', port, path }, (response) => resolve(response.resume().statusCode)).on('error', reject).end();
      });
      expect(status, path).toBe(400);
    }
  });
});
