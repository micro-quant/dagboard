// The site for an address that no longer serves the app: its Service Worker, run as a classic
// script over a stand-in for a Service Worker's global scope, its page and its hosting settings.

import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { movedFirebaseJson, movedPage, movedServiceWorkerScript, movedSite, movedTarget } from '../build/moved.ts';

type Listener = (event: unknown) => void;

/** Runs the moved Service Worker with `scope` as its registration's scope, and windows open at `windows`. */
function run(to: string, scope: string, windows: string[]) {
  const listeners = new Map<string, Listener>();
  const caches = new Set(['mq-release:https://old.example/:1', 'mq-release-state:https://old.example/']);
  const navigated: string[] = [];
  const log: string[] = [];
  const self = {
    registration: {
      scope,
      unregister: () => {
        log.push('unregister');
        return Promise.resolve(true);
      },
    },
    caches: {
      keys: () => Promise.resolve([...caches]),
      delete: (name: string) => Promise.resolve(caches.delete(name)),
    },
    clients: {
      claim: () => {
        log.push('claim');
        return Promise.resolve();
      },
      matchAll: () => Promise.resolve(windows.map((url) => ({
        url,
        navigate: (to: string) => {
          navigated.push(to);
          log.push('navigate');
          return Promise.resolve(null);
        },
      }))),
    },
    skipWaiting: () => log.push('skipWaiting'),
    addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
  };
  runInNewContext(movedServiceWorkerScript(to), { self, URL, Response, Promise });
  const dispatch = async (type: string, event: Record<string, unknown> = {}): Promise<void> => {
    const waits: Promise<unknown>[] = [];
    listeners.get(type)!({ ...event, waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
  };
  return { dispatch, listeners, caches, navigated, log };
}

describe('the moved Service Worker', () => {
  it('takes over at once, deletes the caches, sends each window to its page at the new address and unregisters', async () => {
    const sw = run('https://dagboard.dev/', 'https://old.example/', ['https://old.example/dagboards/abc?x=1#y', 'https://old.example/']);
    await sw.dispatch('install');
    expect(sw.log).toEqual(['skipWaiting']);
    await sw.dispatch('activate');
    expect(sw.caches.size).toBe(0);
    expect(sw.navigated).toEqual(['https://dagboard.dev/dagboards/abc?x=1#y', 'https://dagboard.dev/']);
    expect(sw.log.slice(1)).toEqual(['claim', 'navigate', 'navigate', 'unregister']);
  });

  it('keeps the path under its scope, below the new base', async () => {
    const sw = run('https://example.org/app/', 'https://old.example/su/', ['https://old.example/su/functions/a.b']);
    await sw.dispatch('activate');
    expect(sw.navigated).toEqual(['https://example.org/app/functions/a.b']);
  });

  it('redirects a navigation that reaches it, and leaves other requests to the network', () => {
    const sw = run('https://dagboard.dev/', 'https://old.example/', []);
    const answers: Response[] = [];
    const respondWith = (response: Response) => answers.push(response);
    sw.listeners.get('fetch')!({ request: { mode: 'navigate', url: 'https://old.example/samples/co2' }, respondWith });
    sw.listeners.get('fetch')!({ request: { mode: 'cors', url: 'https://old.example/pyodide/1/requests.whl' }, respondWith });
    expect(answers).toHaveLength(1);
    expect(answers[0]!.status).toBe(302);
    expect(answers[0]!.headers.get('location')).toBe('https://dagboard.dev/samples/co2');
  });

  it('is a classic script with no imports', () => {
    expect(movedServiceWorkerScript('https://dagboard.dev/')).not.toMatch(/^\s*(import|export)\b|\brequire\(/m);
  });
});

describe('movedTarget', () => {
  it("takes the app's base as an https URL, or http on this machine", () => {
    expect(movedTarget('https://dagboard.dev/')).toBe('https://dagboard.dev/');
    expect(movedTarget('https://Example.org/app/')).toBe('https://example.org/app/');
    expect(movedTarget('http://localhost:4173/')).toBe('http://localhost:4173/');
  });

  it.each([
    'dagboard.dev',
    'http://dagboard.dev/',
    'https://dagboard.dev/app',
    'https://dagboard.dev/?x=1',
    'https://dagboard.dev/#x',
    'https://user:secret@dagboard.dev/',
    'javascript:alert(1)//',
  ])('refuses %s', (to) => {
    expect(() => movedTarget(to)).toThrow();
  });
});

describe('the moved page and its hosting', () => {
  it('sends the browser to the same page at the new address, with a link', () => {
    const page = movedPage('https://dagboard.dev/');
    expect(page).toContain('href="https://dagboard.dev/"');
    expect(page).toContain('"https://dagboard.dev/"');
    expect(page).toContain('location.replace(to)');
    expect(page).not.toContain('serviceWorker');
  });

  it('serves sw.js as itself, every other path as index.html, and caches nothing', () => {
    const hosting = (JSON.parse(movedFirebaseJson()) as { hosting: { public: string; rewrites: unknown[]; headers: unknown[] } }).hosting;
    expect(hosting.public).toBe('.');
    expect(hosting.rewrites).toEqual([{ source: '**', destination: '/index.html' }]);
    expect(hosting.headers).toEqual([{ source: '**', headers: [{ key: 'Cache-Control', value: 'no-cache' }] }]);
    expect(Object.keys(movedSite('https://dagboard.dev/')).sort()).toEqual(['firebase.json', 'index.html', 'sw.js']);
  });
});
