// Renders the first visit's home for the build (vite/prerender-home.ts), in a process of its
// own, since it gives Node a browser's globals: jsdom's window, with what the app reads of it that
// jsdom lacks, and a fake IndexedDB. Vite loads the app's src/prerender.tsx with the build's
// defines and the browser's builds of its packages, and the app fetches its own files, such as the
// samples' index, from the folder the build wrote. Its config has the build's default sources, or
// none, as the defines say, so the samples it counts are the ones the build packed. It renders the
// home once in each colour scheme, with reduced motion, so the prompt's suggestion shows whole, and
// writes both, with the styles Emotion put in the head, as JSON:
//   node --experimental-strip-types build/prerender-home.ts '<options as JSON>' <output file>
import 'fake-indexeddb/auto';
import { writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { IDBFactory } from 'fake-indexeddb';
import { JSDOM } from 'jsdom';
import { createServer, mergeConfig } from 'vite';
import { appConfig } from '../vite.config.ts';
import type { PrerenderedHome, PrerenderOptions, Scheme } from '../vite/prerender-home.ts';

/** Where the page is, in jsdom: a host of its own, which the app's own files resolve against. */
const PAGE_ORIGIN = 'http://prerender.invalid';

const TYPES: Record<string, string> = { '.json': 'application/json', '.svg': 'image/svg+xml', '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' };

/** Gives Node jsdom's window as its globals, where Node has none of its own, and what the app reads that jsdom lacks. */
function browserGlobals(dom: JSDOM, scheme: { current: Scheme }, outDir: string) {
  const window = dom.window as unknown as Window & typeof globalThis;
  const globals = globalThis as Record<string, unknown>;
  for (const name of Object.getOwnPropertyNames(window)) {
    if (!(name in globalThis)) {
      globals[name] = (window as unknown as Record<string, unknown>)[name];
    }
  }
  // The DOM's events, rather than Node's, which jsdom's targets refuse
  for (const name of Object.getOwnPropertyNames(window)) {
    if (/Event$/.test(name) && typeof (window as unknown as Record<string, unknown>)[name] === 'function') {
      globals[name] = (window as unknown as Record<string, unknown>)[name];
    }
  }
  globals.window = window;
  globals.self = window;
  globals.document = window.document;
  globals.addEventListener = window.addEventListener.bind(window);
  globals.removeEventListener = window.removeEventListener.bind(window);
  // The fake IndexedDB that fake-indexeddb/auto put on Node's globals
  window.indexedDB = globalThis.indexedDB;
  window.IDBKeyRange = globalThis.IDBKeyRange;
  const matchMedia = (query: string) => ({
    matches: query.includes('min-width') || query.includes('prefers-reduced-motion: reduce') || (query.includes('prefers-color-scheme: dark') && scheme.current === 'dark'),
    media: query,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => false,
  });
  window.matchMedia = matchMedia as never;
  globals.matchMedia = matchMedia;
  class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  window.ResizeObserver = ResizeObserver;
  globals.ResizeObserver = ResizeObserver;
  window.scrollTo = () => {};
  window.Element.prototype.scrollIntoView = () => {};
  Object.defineProperty(window.document, 'fonts', {
    configurable: true,
    value: { ready: Promise.resolve(), load: async () => [], check: () => true, addEventListener() {}, removeEventListener() {} },
  });
  // The app's own files from the build; nothing from another host
  const fetchFile = async (input: RequestInfo | URL): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
    if (url.origin !== PAGE_ORIGIN) {
      throw new TypeError(`The prerendered home fetched ${url.href}, from another host`);
    }
    const path = normalize(decodeURIComponent(url.pathname)).replace(/^\/+/, '');
    try {
      const body = await readFile(join(outDir, path));
      return new Response(body, { headers: { 'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream' } });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  };
  window.fetch = fetchFile as typeof fetch;
  globals.fetch = fetchFile;
}

/** The rules of the styles in the page's head, as Emotion inserted them, by rule or as text. */
function headStyles(document: Document): string {
  return [...document.head.querySelectorAll('style')]
    .map((style) => {
      const rules = [...(style.sheet?.cssRules ?? [])].map((rule) => rule.cssText);
      return rules.length > 0 ? rules.join('\n') : (style.textContent ?? '');
    })
    .filter((css) => css.trim() !== '')
    .join('\n');
}

/** Renders the first visit's home in each scheme. */
export async function prerenderHome({ root, outDir, base, define }: PrerenderOptions): Promise<PrerenderedHome> {
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', { url: new URL(base, PAGE_ORIGIN).href, pretendToBeVisual: true });
  const scheme = { current: 'light' as Scheme };
  browserGlobals(dom, scheme, outDir);
  const server = await createServer(
    mergeConfig(appConfig({ ...(define.__DEFAULT_SOURCES__ !== undefined && { defaultSources: define.__DEFAULT_SOURCES__ !== 'null' }) }), {
      root,
      configFile: false,
      define,
      logLevel: 'error',
      appType: 'custom',
      server: { middlewareMode: true, hmr: false, ws: false },
      // The browser's builds of the router's packages, which render as a page does rather than as a server
      ssr: { noExternal: [/^@tanstack\//], resolve: { conditions: ['browser', 'module', 'import', 'default'], externalConditions: ['browser'] } },
    }),
  );
  try {
    const markup = {} as Record<Scheme, string>;
    for (const current of ['light', 'dark'] as const) {
      scheme.current = current;
      // Each render has the app's modules anew, as a new page does
      server.moduleGraph.invalidateAll();
      const { renderFirstVisitHome } = (await server.ssrLoadModule('/src/prerender.tsx')) as typeof import('../src/prerender.tsx');
      const container = dom.window.document.createElement('div');
      dom.window.document.body.append(container);
      markup[current] = await renderFirstVisitHome(container, new IDBFactory());
      container.remove();
    }
    return { markup, css: headStyles(dom.window.document) };
  } finally {
    await server.close();
    dom.window.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [options, output] = process.argv.slice(2);
  if (options === undefined || output === undefined) {
    throw new Error("Usage: node --experimental-strip-types build/prerender-home.ts '<options as JSON>' <output file>");
  }
  // The app's own logs, which the build has no use for
  for (const level of ['log', 'info', 'debug', 'warn'] as const) {
    console[level] = () => {};
  }
  writeFileSync(output, JSON.stringify(await prerenderHome(JSON.parse(options) as PrerenderOptions)));
  // The app's timers, which a page's end would stop
  process.exit(0);
}
