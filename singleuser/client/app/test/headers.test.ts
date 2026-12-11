// The app's headers: cross-origin isolation and the page's CSP on every response of
// `vite dev` and `vite preview`, the Pyodide host's worker's CSP on its script in dev only, a nonce
// in dev for the scripts that Vite and React's refresh write into the page, one inline script in the
// app's page, by its hash, which keeps the first visit's home only where it shows, and the frames' own policies on their files: the outside widgets' and the
// Pyodide hosts'. The page reaches npm's registry, the only source of widget packages,
// and the relay of the user's MCP server on their computer, on its one port, 8787, and
// frames only the app's own frames, since the legal pages are the site's. The monoserver's
// worker script, and it alone, may call any host, for the git servers the user names.
// The page's connect-src adds the error reports' and the analytics' hosts when the build names
// them, and only then. And CORS and CORP `cross-origin` on the
// files the app loads in an AI client's frame.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { NPM_REGISTRY } from '@microquant/contracts/widget-packages';
import { FRAME_POLICY as PYODIDE_FRAME_POLICY } from '@microquant/pyodide-host/frame-document';
import { FRAME_POLICY } from '@microquant/widget-sdk/frame-document.ts';
import react from '@vitejs/plugin-react';
import { build, createServer, preview, resolveConfig, type InlineConfig } from 'vite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  appHeaders, FOR_AI_CLIENTS, headers, isMonoserverWorker, isPyodideFrame, isPyodideWorker, isWidgetFrame, ISOLATION, loadedByAiClients, monoserverPolicy,
  PACKAGE_REGISTRIES, pagePolicy, webrWorkerPolicy, workerPolicy,
} from '../vite/headers.ts';
import { pyodideAssets } from '../vite/pyodide-assets.ts';
import { pyodideFrame } from '../vite/pyodide-frame.ts';
import { PRERENDER_SCRIPT, PRERENDER_SCRIPT_HASH } from '../vite/prerender-home.ts';

const APP = new URL('..', import.meta.url).pathname;
const REPORTS = { sentryDsn: 'https://0123456789abcdef@o42.ingest.us.sentry.io/4507', plausibleDomain: 'dagboard.ai' };
const ISOLATED = { 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp', 'cross-origin-resource-policy': 'same-origin' };
// A file that an AI client's frame loads
const LOADED = { ...ISOLATED, 'cross-origin-resource-policy': 'cross-origin', 'access-control-allow-origin': '*' };

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'headers-'));
  // A page that starts a Pyodide host's worker as src/workers.ts does in dev, and names its script for the frame
  write('app/index.html', '<!doctype html><html><head></head><body><script type="module" src="/src/main.js"></script></body></html>');
  write('app/src/main.js', "import url from './pyodide.worker.ts?worker&url';\nnew Worker(url, { type: 'module' });\n");
  write('app/src/pyodide.worker.ts', 'self.postMessage(1);\n');
  write('assets/pyodide-lock.json', '{"packages":{}}');
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function write(path: string, contents: string) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), contents);
}

const config = (): InlineConfig => ({
  root: join(root, 'app'),
  configFile: false,
  logLevel: 'silent',
  plugins: [react(), pyodideAssets(join(root, 'assets')), headers(), pyodideFrame()],
  build: { outDir: join(root, 'dist') },
  server: { port: 0, host: '127.0.0.1' },
  preview: { port: 0, host: '127.0.0.1' },
});

const FRAMED = { csp: PYODIDE_FRAME_POLICY, isolation: { ...ISOLATED, 'cross-origin-resource-policy': 'cross-origin' } };

/** The headers that count here, by lower-case name. */
async function headersOf(url: string) {
  const response = await fetch(url);
  await response.arrayBuffer();
  expect(response.status).toBe(200);
  const { 'content-security-policy': csp, ...isolation } = Object.fromEntries(
    [...response.headers].filter(([name]) => name.startsWith('cross-origin-') || name === 'access-control-allow-origin' || name === 'content-security-policy'),
  );
  return { csp, isolation };
}

describe('the policies', () => {
  it("let the page load the app's files, run index.html's one inline script, compile WebAssembly, call the AI vendors, the git hosts' APIs, npm's registry, the local relay and the hosted one, frame its own frames, and be framed by none", () => {
    expect(pagePolicy()).toBe(
      `default-src 'self'; script-src 'self' 'wasm-unsafe-eval' ${PRERENDER_SCRIPT_HASH}; style-src` +
        " 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
        "connect-src 'self' https://api.anthropic.com https://api.openai.com https://generativelanguage.googleapis.com https://api.x.ai https://api.github.com https://raw.githubusercontent.com https://gitlab.com/api/v4/ https://gitlab.com/oauth/token https://registry.npmjs.org ws://127.0.0.1:8787 wss://relay.dagboard.ai; " +
        "frame-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
    );
    expect(pagePolicy('abc')).toContain(`script-src 'self' 'wasm-unsafe-eval' ${PRERENDER_SCRIPT_HASH} 'nonce-abc';`);
    // The script's own hash
    expect(PRERENDER_SCRIPT_HASH).toBe(`'sha256-${createHash('sha256').update(PRERENDER_SCRIPT).digest('base64')}'`);
    // The registries the sources may name
    expect(PACKAGE_REGISTRIES).toEqual([NPM_REGISTRY]);
  });

  it("add the error reports' Sentry ingest host and Plausible's to the page's connect-src, when the build names them", () => {
    expect(pagePolicy(undefined, REPORTS)).toBe(
      pagePolicy().replace(/connect-src [^;]+/, (sources) => `${sources} https://o42.ingest.us.sentry.io https://plausible.io`),
    );
    expect(pagePolicy(undefined, { plausibleDomain: 'dagboard.ai' })).toBe(
      pagePolicy().replace(/connect-src [^;]+/, (sources) => `${sources} https://plausible.io`),
    );
    expect(pagePolicy('abc', REPORTS)).toContain(`script-src 'self' 'wasm-unsafe-eval' ${PRERENDER_SCRIPT_HASH} 'nonce-abc';`);
    expect(appHeaders('/', { reports: REPORTS })['Content-Security-Policy']).toBe(pagePolicy(undefined, REPORTS));
    // The frames and the hosts' worker keep their own
    expect(appHeaders('/widget-frame.html', { reports: REPORTS })['Content-Security-Policy']).toBe(FRAME_POLICY);
    expect(appHeaders('/pyodide-frame.html', { reports: REPORTS })['Content-Security-Policy']).toBe(PYODIDE_FRAME_POLICY);
    expect(appHeaders('/src/pyodide.worker.ts', { reports: REPORTS })['Content-Security-Policy']).toBe(workerPolicy());
  });

  it("let the page frame no other host, since the legal pages that frame Termly's documents are the site's", () => {
    const frameSources = (policy: string) => /(?:^|; )frame-src ([^;]+)/.exec(policy)?.[1].split(' ');
    expect(frameSources(pagePolicy())).toEqual(["'self'"]);
    // Whatever the build reports to, and in vite dev
    expect(frameSources(pagePolicy('abc', REPORTS))).toEqual(["'self'"]);
  });

  it("let the Pyodide host's worker in vite dev call any host as well, and run no inline script", () => {
    expect(workerPolicy()).toBe(pagePolicy().replace(/connect-src [^;]+/, "connect-src 'self' https: http:").replace(` ${PRERENDER_SCRIPT_HASH}`, ''));
  });

  it("let the webR host's worker in vite dev start webR's worker, and its scripts, from blob: and data: URLs, in dev only", () => {
    expect(webrWorkerPolicy()).toBe(`${workerPolicy().replace(/script-src [^;]+/, "script-src 'self' 'wasm-unsafe-eval' blob: data:")}; worker-src 'self' blob: data:`);
    expect(appHeaders('/src/webr.worker.ts')['Content-Security-Policy']).toBe(webrWorkerPolicy());
    expect(appHeaders('/app/src/webr.worker.ts', { base: '/app/' })['Content-Security-Policy']).toBe(webrWorkerPolicy());
    expect(appHeaders('/assets/webr.worker-BW5b9q4t.js')['Content-Security-Policy']).toBe(pagePolicy());
  });

  it("let the monoserver's worker, in dev and in the build, call any host, for the git servers the user names, which the page can't", () => {
    expect(monoserverPolicy()).toBe(pagePolicy().replace(/connect-src [^;]+/, "connect-src 'self' https: http:").replace(` ${PRERENDER_SCRIPT_HASH}`, ''));
    for (const [path, base] of [['/src/monoserver.worker.ts', '/'], ['/assets/monoserver.worker-BW5b9q4t.js', '/'], ['/app/assets/monoserver.worker-B_-9.js', '/app/']]) {
      expect(isMonoserverWorker(path!, base), path).toBe(true);
      expect(appHeaders(path!, { base, nonce: 'abc', reports: REPORTS })['Content-Security-Policy'], path).toBe(monoserverPolicy());
    }
    for (const path of ['/assets/monoserver.worker-BW5b9q4t.css', '/assets/monoserver.worker-x/y.js', '/assets/monoserver-BW5b9q4t.js', '/app/assets/monoserver.worker-1.js', '/src/monoserver.worker.js']) {
      expect(isMonoserverWorker(path), path).toBe(false);
      expect(appHeaders(path)['Content-Security-Policy'], path).toBe(pagePolicy());
    }
    // The page itself still reaches only the hosts it names
    expect(pagePolicy()).not.toMatch(/connect-src[^;]* https?:[ ;]/);
    // In the build, an AI client's frame loads the worker's script too
    expect(appHeaders('/assets/monoserver.worker-BW5b9q4t.js')).toMatchObject(FOR_AI_CLIENTS);
  });

  it("give the worker's policy to its script in dev only, under the base, and the page's to the build's, which the frame runs", () => {
    expect(isPyodideWorker('/src/pyodide.worker.ts')).toBe(true);
    expect(isPyodideWorker('/app/src/pyodide.worker.ts', '/app/')).toBe(true);
    for (const path of ['/', '/index.html', '/assets/index-BW5b9q4t.js', '/assets/monoserver.worker-BW5b9q4t.js', '/assets/pyodide.worker-BW5b9q4t.js', '/pyodide/pyodide.asm.mjs', '/app/src/pyodide.worker.ts']) {
      expect(isPyodideWorker(path), path).toBe(false);
    }
    expect(appHeaders('/src/pyodide.worker.ts')['Content-Security-Policy']).toBe(workerPolicy());
    expect(appHeaders('/assets/pyodide.worker-BW5b9q4t.js')['Content-Security-Policy']).toBe(pagePolicy());
    expect(appHeaders('/', { nonce: 'abc' })).toEqual({
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Security-Policy': pagePolicy('abc'),
    });
  });
});

describe("the files an AI client's frame loads", () => {
  it("get CORS and CORP cross-origin, under the base, and the pages and frames don't", () => {
    const loaded = [
      'mcp-app/app.js', 'mcp-app/app.css', 'assets/index-BW5b9q4t.js', 'assets/monoserver.worker-BW5b9q4t.js',
      'pyodide/pyodide.asm.wasm', 'pyodide/0123456789ab/pyodide-lock.json', 'samples/index.json', 'samples/co2-at-mauna-loa.zip',
      'licenses.txt', 'logo-light.svg', 'logo-dark.svg',
    ];
    for (const file of loaded) {
      expect(loadedByAiClients(`/${file}`), file).toBe(true);
      expect(loadedByAiClients(`/app/${file}`, '/app/'), file).toBe(true);
      expect(appHeaders(`/${file}`), file).toMatchObject({ ...FOR_AI_CLIENTS, 'Content-Security-Policy': isMonoserverWorker(`/${file}`) ? monoserverPolicy() : pagePolicy() });
    }
    for (const path of ['/', '/index.html', '/dagboards/x', '/widget-frame.html', '/pyodide-frame.html', '/favicon-light.ico', '/app/assets/x.js', '/src/main.js']) {
      expect(loadedByAiClients(path), path).toBe(false);
      expect(appHeaders(path), path).not.toHaveProperty('Access-Control-Allow-Origin');
    }
    expect(loadedByAiClients('/assets/x.js', '/app/')).toBe(false);
    // The page can't be framed, even by a client: the frame is the client's own page
    expect(appHeaders('/')['Content-Security-Policy']).toContain("frame-ancestors 'none'");
  });
});

describe("the outside widgets' frame", () => {
  it('gets its own policy, which lets it run its bootstrap and the blobs it makes, and call nothing, and a CORP its opaque origin passes', () => {
    expect(appHeaders('/widget-frame.html')).toEqual({ ...ISOLATION, 'Cross-Origin-Resource-Policy': 'cross-origin', 'Content-Security-Policy': FRAME_POLICY });
    expect(appHeaders('/app/widget-frame.html', { base: '/app/' })['Content-Security-Policy']).toBe(FRAME_POLICY);
    expect(FRAME_POLICY).not.toContain('connect-src');
    for (const path of ['/', '/assets/widget-frame.html', '/widget-frame.html/', '/app/widget-frame.html']) {
      expect(isWidgetFrame(path), path).toBe(false);
    }
    expect(appHeaders('/', { nonce: 'abc' })['Content-Security-Policy']).toBe(pagePolicy('abc'));
  });
});

describe("the Pyodide hosts' frame", () => {
  it('gets its own policy, which sandboxes it and lets its workers call any host, and a CORP its opaque origin passes', () => {
    expect(appHeaders('/pyodide-frame.html')).toEqual({ ...ISOLATION, 'Cross-Origin-Resource-Policy': 'cross-origin', 'Content-Security-Policy': PYODIDE_FRAME_POLICY });
    expect(appHeaders('/app/pyodide-frame.html', { base: '/app/' })['Content-Security-Policy']).toBe(PYODIDE_FRAME_POLICY);
    expect(PYODIDE_FRAME_POLICY).toContain('connect-src https: http:');
    expect(PYODIDE_FRAME_POLICY).toContain('sandbox allow-scripts');
    expect(isPyodideFrame('/pyodide-frame.html')).toBe(true);
    for (const path of ['/', '/assets/pyodide-frame.html', '/pyodide-frame.html/', '/app/pyodide-frame.html', '/widget-frame.html']) {
      expect(isPyodideFrame(path), path).toBe(false);
    }
  });
});

describe('the headers plugin', () => {
  it("sends them on every response of vite dev, with a nonce on the page's scripts, and the worker's policy on its script", async () => {
    const server = await createServer(config());
    await server.listen();
    try {
      const url = server.resolvedUrls!.local[0]!;
      const page = await fetch(url);
      const html = await page.text();
      const nonce = /'nonce-([^']+)'/.exec(page.headers.get('content-security-policy') ?? '')?.[1];
      expect(nonce).toBeDefined();
      expect(page.headers.get('content-security-policy')).toBe(pagePolicy(nonce));
      // React's refresh writes an inline script, which only its nonce lets run
      const scripts = [...html.matchAll(/<script\b[^>]*>/g)].map(([tag]) => tag);
      expect(scripts.some((tag) => !tag.includes(' src='))).toBe(true);
      expect(scripts.every((tag) => tag.includes(` nonce="${nonce}"`))).toBe(true);

      for (const path of ['', 'src/main.js', '@vite/client']) {
        expect(await headersOf(`${url}${path}`), path).toEqual({ csp: pagePolicy(nonce), isolation: ISOLATED });
      }
      expect(await headersOf(`${url}pyodide/pyodide-lock.json`)).toEqual({ csp: pagePolicy(nonce), isolation: LOADED });
      expect(await headersOf(`${url}src/pyodide.worker.ts?worker_file&type=module`)).toEqual({ csp: workerPolicy(), isolation: ISOLATED });
      expect(await headersOf(`${url}pyodide-frame.html`)).toEqual(FRAMED);
    } finally {
      await server.close();
    }
  });

  it('sends the policy with the hosts that the build names', async () => {
    const server = await createServer({ ...config(), plugins: [headers(REPORTS)] });
    await server.listen();
    try {
      const page = (await fetch(server.resolvedUrls!.local[0]!)).headers.get('content-security-policy') ?? '';
      const nonce = /'nonce-([^']+)'/.exec(page)?.[1];
      expect(page).toBe(pagePolicy(nonce, REPORTS));
    } finally {
      await server.close();
    }
  });

  it("sends them on every response of vite preview, with no nonce, and the page's policy on the hosts' worker script, which the frame runs", async () => {
    await build(config());
    const assets = readdirSync(join(root, 'dist', 'assets'));
    const workers = assets.filter((file) => file.startsWith('pyodide.worker-'));
    expect(workers).toHaveLength(1);
    expect(readFileSync(join(root, 'dist', 'index.html'), 'utf8')).not.toContain('nonce');

    const server = await preview(config());
    try {
      const url = server.resolvedUrls!.local[0]!;
      expect(await headersOf(url)).toEqual({ csp: pagePolicy(), isolation: ISOLATED });
      for (const path of [`assets/${assets.find((file) => file.startsWith('index-'))}`, 'pyodide/pyodide-lock.json', `assets/${workers[0]}`]) {
        expect(await headersOf(`${url}${path}`), path).toEqual({ csp: pagePolicy(), isolation: LOADED });
      }
      expect(await headersOf(`${url}pyodide-frame.html`)).toEqual(FRAMED);
    } finally {
      await server.close();
    }
  });

  it("is in the app's config, with the Pyodide hosts' frame, whose page has no inline script and whose Pyodide host is the worker it names", async () => {
    const app = await resolveConfig({ configFile: join(APP, 'vite.config.ts'), logLevel: 'silent' }, 'build');
    expect(app.plugins.map(({ name }) => name)).toEqual(expect.arrayContaining(['app-headers', 'pyodide-frame']));
    const scripts = [...readFileSync(join(APP, 'index.html'), 'utf8').matchAll(/<script\b[^>]*>/g)].map(([tag]) => tag);
    expect(scripts).toHaveLength(2);
    expect(scripts.every((tag) => / src="[^"]+"/.test(tag))).toBe(true);
    expect(readFileSync(join(APP, 'src', 'workers.ts'), 'utf8')).toContain("from './pyodide.worker.ts?worker&url'");
  });
});
