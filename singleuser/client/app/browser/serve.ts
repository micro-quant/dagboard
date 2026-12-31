// The servers for browser/pyodide.ts: the app's build from a folder, with the headers the host
// sends (vite/headers.ts): cross-origin isolated, so pages get SharedArrayBuffer and the pool its
// interrupt buffers, and the CSP; and a second origin, which answers a brick's request with CORS
// headers. For browser/csp.ts, the app's build with the CSP's violations reported to the server.
// And for browser/release.ts and the browser tests (e2e/), a release build, as its README says to
// serve one (serveRelease), with the site's pages that it holds as Firebase Hosting serves them.
//
// A file goes out with brotli when that makes it at least 10% smaller,
// as a static host serving precompressed files would; everything but the HTML is cached as
// immutable, so a repeat visit comes from the HTTP cache; `mbps` and `rttMs` share one link
// between all requests, as a real connection would; and the server counts the bytes it sends.
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';
import { INDEX_FILE } from '@microquant/release';
import { siteHeaders } from '../../../site/vite/headers.ts';
import { isSitePath, IN_APP_ASSETS } from '../../../site/vite/pages.ts';
import { appPage } from '../build/release/sizes.ts';
import { appHeaders, frameHeaders } from '../vite/headers.ts';
import type { PyodideCdn } from '../vite/pyodide-source.ts';

const TYPES: Record<string, string> = {
  '.css': 'text/css',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.mjs': 'text/javascript',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
  '.whl': 'application/zip',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml',
  '.zip': 'application/zip',
};
const CHUNK = 16 * 1024;
// Shared by every server, so only the first request for a file pays for brotli
const compressed = new Map<string, Buffer | null>();

export interface Server {
  url: string;
  /** The bytes sent for each request since the last reset. */
  sent(reset?: boolean): { path: string; bytes: number }[];
  close(): Promise<void>;
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, Math.max(0, ms)));

/** Where a server that collects the CSP's violations has the browser report them. */
const REPORTS = '/csp-report';

/** A violation of the CSP, as the browser reports it: `document-uri`, `violated-directive`, `blocked-uri`, `source-file` and so on. */
export type Violation = Record<string, unknown>;

/**
 * Sets the app's headers for `path` on `res`, with the CSP's violations reported to `REPORTS` when
 * `report` is set, and naming the folders of Pyodide's own files that `pyodide` names.
 */
function setAppHeaders(res: ServerResponse, path: string, report = false, pyodide?: PyodideCdn) {
  for (const [name, value] of Object.entries(appHeaders(path, { pyodide }))) {
    res.setHeader(name, report && name === 'Content-Security-Policy' ? `${value}; report-uri ${REPORTS}` : value);
  }
}

/** Keeps the violation that `req` reports, and answers whether it was one. */
async function reported(req: IncomingMessage, res: ServerResponse, violations: Violation[] | undefined): Promise<boolean> {
  if (violations === undefined || req.method !== 'POST' || new URL(req.url ?? '/', 'http://app').pathname !== REPORTS) {
    return false;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk as Buffer);
  }
  violations.push((JSON.parse(Buffer.concat(chunks).toString('utf8')) as { 'csp-report': Violation })['csp-report']);
  res.writeHead(204).end();
  return true;
}

async function listen(handle: (req: IncomingMessage, res: ServerResponse) => Promise<void>, sent: { path: string; bytes: number }[]) {
  const server = createServer((req, res) => {
    handle(req, res).catch((err: unknown) => {
      res.statusCode = 500;
      res.end(String(err));
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    sent: (reset = false) => (reset ? sent.splice(0) : [...sent]),
    close: () => new Promise<void>((done) => server.close(() => done())),
  } satisfies Server;
}

/** A link between the server and the browser. */
export interface Link {
  /** The link's speed, or as fast as it can with 0, the default. */
  mbps?: number;
  /** The link's round trip, in ms. Default: 0. */
  rttMs?: number;
}

/** Sends a response's body over the link that `link` gives at the time, which every response of the server shares. */
function linkSender(link: () => Link): (res: ServerResponse, body: Buffer) => Promise<void> {
  let linkFreeAt = 0;
  return async (res, body) => {
    const { mbps = 0, rttMs = 0 } = link();
    if (mbps === 0) {
      res.end(body);
      return;
    }
    await sleep(rttMs);
    const bytesPerMs = (mbps * 1e6) / 8 / 1000;
    for (let i = 0; i < body.length; i += CHUNK) {
      const chunk = body.subarray(i, i + CHUNK);
      const now = performance.now();
      linkFreeAt = Math.max(now, linkFreeAt) + chunk.length / bytesPerMs;
      await sleep(linkFreeAt - now);
      res.write(chunk);
    }
    res.end();
  };
}

interface AppServerOptions extends Link {
  /**
   * Whether it sends the app's headers, or `'frames'` for only the frames' own, with their files, as
   * a host that isn't cross-origin isolated would: the Pyodide hosts' frame runs no host without
   * its sandbox. Default: true.
   */
  headers?: boolean | 'frames';
  /** Where it keeps the CSP's violations, which the browser then reports to it. Default: none. */
  violations?: Violation[];
}

/**
 * Whether a path that names no file is one of the app's routes, which get the app's page: every path
 * but those under assets/ and pyodide/, whose missing files stay 404s. A route can hold a dot, as a
 * library brick's does, such as /microquant/brickutils/bricks/txt.uppercase.
 */
export const isRoute = (path: string): boolean => !/^\/(assets|pyodide)\//.test(path);

/**
 * Serves `root` with the app's headers, over a link of `mbps` with `rttMs`. The app's routes,
 * the paths that name no file, get the app's page (`isRoute()`).
 */
export function serveApp(root: string, { mbps = 0, rttMs = 0, headers = true, violations }: AppServerOptions = {}): Promise<Server> {
  const sent: { path: string; bytes: number }[] = [];
  const send = linkSender(() => ({ mbps, rttMs }));
  return listen(async (req, res) => {
    if (await reported(req, res, violations)) {
      return;
    }
    let path = decodeURIComponent(new URL(req.url ?? '/', 'http://app').pathname);
    if (path.endsWith('/')) {
      path = `${path}index.html`;
    } else if (isRoute(path) && !(await stat(join(root, path)).catch(() => undefined))?.isFile()) {
      // The app's routes get its page
      path = `/${appPage(root)}`;
    }
    const file = resolve(root, normalize(`.${path}`));
    if (!file.startsWith(resolve(root) + sep) || !(await stat(file).catch(() => undefined))?.isFile()) {
      res.writeHead(404).end();
      return;
    }
    res.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream');
    res.setHeader('Cache-Control', extname(file) === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable');
    if (headers === true) {
      setAppHeaders(res, path, violations !== undefined);
    } else if (headers === 'frames') {
      for (const [name, value] of Object.entries(frameHeaders(path) ?? {})) {
        res.setHeader(name, value);
      }
    }
    let body: Buffer = await readFile(file);
    if (/\bbr\b/.test(req.headers['accept-encoding'] ?? '')) {
      if (!compressed.has(file)) {
        const br = brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } });
        compressed.set(file, br.length < 0.9 * body.length ? br : null);
      }
      const br = compressed.get(file);
      if (br) {
        body = br;
        res.setHeader('Content-Encoding', 'br');
      }
    }
    res.setHeader('Content-Length', body.length);
    sent.push({ path, bytes: body.length });
    await send(res, body);
  }, sent);
}

export interface ReleaseServer extends Server {
  /** The release folder it serves, which a test can change. */
  root: string;
  /** Whether it refuses every request, as a machine offline would find. */
  offline: boolean;
  /** The link it sends over, which a test can change. */
  link: Link;
  /**
   * Answers a request in place of the release where it resolves with true: the fakes a test serves
   * on the app's own origin, as the cloud drives' (e2e/drives.ts). Default: none.
   */
  fake?: (req: IncomingMessage, res: ServerResponse) => Promise<boolean>;
}

/**
 * Serves a release build as its README says: a file's .br with Content-Encoding br when the
 * request accepts it, Cache-Control immutable for the files release.json marks immutable and
 * no-cache for the rest, with an ETag so a revalidation that finds no change sends no body, and
 * with the app's headers, over `link`, with a CSP that names Pyodide's folders for a release that
 * takes its files from them (`pyodide`). The root gets the site's landing page, where the release has
 * one, and the app's routes, the paths that name no file, get the app's page (`isRoute()`). The
 * site's pages and files get the site's headers, those in site/ as immutable: a folder's path gets its index.html, the path without its `/` a redirect to
 * it, and a path under the site's folders that names nothing a 404.
 */
export async function serveRelease(root: string, link: Link = {}, pyodide?: PyodideCdn): Promise<ReleaseServer> {
  const sent: { path: string; bytes: number }[] = [];
  const send = linkSender(() => served.link);
  const immutable = new Map<string, Set<string>>();
  const immutableIn = async (dir: string) => {
    if (!immutable.has(dir)) {
      const { files } = JSON.parse(await readFile(join(dir, 'release.json'), 'utf8')) as { files: { path: string; immutable: boolean }[] };
      immutable.set(dir, new Set(files.filter((file) => file.immutable).map((file) => `/${file.path}`)));
    }
    return immutable.get(dir)!;
  };
  const server = await listen(async (req, res) => {
    if (served.offline) {
      req.socket.destroy();
      return;
    }
    if (served.fake !== undefined && (await served.fake(req, res))) {
      return;
    }
    const dir = served.root;
    const url = new URL(req.url ?? '/', 'http://app');
    const asked = decodeURIComponent(url.pathname);
    const app = `/${appPage(dir)}`;
    // The root and its index are the app's in a release with no landing page
    const site = isSitePath(asked) && !(app === `/${INDEX_FILE}` && (asked === '/' || asked === app));
    const isFile = async (path: string) => (await stat(join(dir, path)).catch(() => undefined))?.isFile() === true;
    let path = asked;
    if (path.endsWith('/') && (await isFile(`${path}index.html`))) {
      path = `${path}index.html`;
    } else if (!path.endsWith('/') && !(await isFile(path)) && (await isFile(`${path}/index.html`))) {
      // A folder's path without its `/`, such as the site's /docs, as Firebase redirects it
      sent.push({ path, bytes: 0 });
      res.writeHead(301, { Location: `${path}/${url.search}` }).end();
      return;
    } else if (!site && (path.endsWith('/') || (isRoute(path) && !(await isFile(path))))) {
      // The app's routes get its page
      path = app;
    }
    const file = resolve(dir, normalize(`.${path}`));
    if (!file.startsWith(resolve(dir) + sep) || !(await stat(file).catch(() => undefined))?.isFile()) {
      res.writeHead(404).end();
      return;
    }
    let body: Buffer = await readFile(file);
    res.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream');
    const immutable = (await immutableIn(dir)).has(path) || path.startsWith(`/${IN_APP_ASSETS}`);
    res.setHeader('Cache-Control', immutable ? 'public, max-age=31536000, immutable' : 'no-cache');
    res.setHeader('ETag', `"${createHash('sha256').update(body).digest('hex').slice(0, 32)}"`);
    if (site) {
      for (const [name, value] of Object.entries(siteHeaders())) {
        res.setHeader(name, value);
      }
    } else {
      setAppHeaders(res, path, false, pyodide);
    }
    res.setHeader('Vary', 'Accept-Encoding');
    if (req.headers['if-none-match'] === res.getHeader('ETag')) {
      sent.push({ path, bytes: 0 });
      res.writeHead(304).end();
      return;
    }
    const br = `${file}.br`;
    if (/\bbr\b/.test(req.headers['accept-encoding'] ?? '') && (await stat(br).catch(() => undefined))?.isFile()) {
      body = await readFile(br);
      res.setHeader('Content-Encoding', 'br');
    }
    res.setHeader('Content-Length', body.length);
    sent.push({ path, bytes: body.length });
    await send(res, body);
  }, sent);
  const served: ReleaseServer = { ...server, root, offline: false, link };
  return served;
}

/** Answers every GET with a line naming its path, and the CORS header that lets any origin read it. */
export function serveCors(): Promise<Server> {
  const sent: { path: string; bytes: number }[] = [];
  return listen(async (req, res) => {
    const body = Buffer.from(`hello from ${req.url}`);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', 'text/plain');
    sent.push({ path: req.url ?? '/', bytes: body.length });
    res.end(body);
  }, sent);
}

