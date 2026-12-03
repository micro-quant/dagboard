// Firebase Hosting's config: for every path, the headers that firebase.json's rules send,
// as superstatic, Firebase's emulator, matches them, are appHeaders() for that path, with no two
// rules setting one header, Cache-Control immutable for assets/ and pyodide/ and no-cache for the
// rest, and the types the README names. Every path but those under assets/ and pyodide/ gets
// index.html. The site's pages and files in the release get the site's headers, and no index.html.
// A local source can't be named after a folder whose paths the host answers otherwise, since its
// pages, /<name>/dagboards/<id>, wouldn't reload.
// The regexes are RE2's, with no lookahead. The repo's firebase.json is what
// `npm run firebase:config` writes, and keeps its other sections.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CONTENT_TYPES, FIREBASE_JSON, firebaseConfig, firebaseHosting, type HostingConfig, IMMUTABLE, NO_CACHE, outside, TARGET,
} from '../build/firebase-config.ts';
import type { AccountSettings } from '../vite/account.ts';
import { siteHeaders } from '../../../site/vite/headers.ts';
import { appHeaders, frameHeaders, LOADED_FOLDERS } from '../vite/headers.ts';
import { IN_APP_FOLDERS, IN_APP_PAGES } from '../../../site/vite/pages.ts';
import { localNameProblem } from '@microquant/contracts/sources';
import { hashed, PATHS, SITE_PATHS, siteAsset } from './hosting-paths.ts';

const APP = new URL('..', import.meta.url).pathname;
// By its URL, so that a change to it reaches this package's tests (a change-based test runner reads imports by URL)
const COMMITTED = new URL('../../../../firebase.json', import.meta.url);
const REPORTS = { sentryDsn: 'https://0123456789abcdef@o42.ingest.us.sentry.io/4507', plausibleDomain: 'dagboard.ai' };
const ACCOUNT: AccountSettings = { apiKey: 'AIzaSyA-fake-key-0123456789', projectId: 'dagboard-test', service: 'https://api.dagboard.ai' };

// What the config sends for `path`: every rule whose regex matches it, unanchored, as superstatic
// matches them, and no two that set one header, since Firebase doesn't say which would win
function served({ headers }: HostingConfig, path: string): Record<string, string> {
  const sent: Record<string, string> = {};
  for (const { regex, headers: set } of headers) {
    if (new RegExp(regex, 'u').test(path)) {
      for (const { key, value } of set) {
        expect(Object.keys(sent), `${path}: ${key}, from ${regex}`).not.toContain(key);
        sent[key] = value;
      }
    }
  }
  return sent;
}

// Where the config sends `path` when no file has it, as the first rewrite that matches it says
const rewritten = ({ rewrites }: HostingConfig, path: string) => rewrites.find(({ regex }) => new RegExp(regex, 'u').test(path))?.destination;

describe('firebaseHosting', () => {
  it("sends each path appHeaders(), its frame's own for a frame, with one rule per header", () => {
    for (const reports of [{}, REPORTS]) {
      const hosting = firebaseHosting(reports);
      for (const path of PATHS) {
        const { 'Cache-Control': cache, 'Content-Type': type, ...headers } = served(hosting, path);
        expect(headers, path).toEqual(appHeaders(path, { reports }));
        expect(cache, path).toBe(hashed(path) ? IMMUTABLE : NO_CACHE);
        expect(type, path).toBe(CONTENT_TYPES[extname(path)]);
      }
    }
    const frames = PATHS.filter((path) => frameHeaders(path) !== undefined);
    expect(frames).toEqual(['/pyodide-frame.html', '/widget-frame.html', '/handoff.html', '/drive-sign-in.html', '/git-sign-in.html']);
    // Google's sign-in page for subscribers gets its own in place of the isolation
    const unisolated = PATHS.filter((path) => served(firebaseHosting(), path)['Cross-Origin-Embedder-Policy'] === undefined);
    expect(unisolated).toEqual(['/account-sign-in.html']);
  });

  it("sends the site's pages and files in the release the site's headers, with no isolation, its files under site/ immutable", () => {
    for (const analytics of [false, true]) {
      const hosting = firebaseHosting({}, FIREBASE_JSON, undefined, undefined, analytics);
      for (const path of SITE_PATHS) {
        const { 'Cache-Control': cache, 'Content-Type': type, ...headers } = served(hosting, path);
        expect(headers, path).toEqual(siteHeaders(analytics));
        expect(cache, path).toBe(siteAsset(path) ? IMMUTABLE : NO_CACHE);
        expect(type, path).toBe(CONTENT_TYPES[extname(path)]);
      }
      // And the app's paths beside them keep the app's
      for (const path of PATHS) expect(served(hosting, path)['Content-Security-Policy'], path).toBe(appHeaders(path)['Content-Security-Policy']);
    }
    expect(served(firebaseHosting(), '/docs/')['Content-Security-Policy']).toContain('frame-src https://app.termly.io');
    expect(served(firebaseHosting({}, FIREBASE_JSON, undefined, undefined, true), '/docs/')['Content-Security-Policy']).toContain('connect-src https://plausible.io');
  });

  it("gives no site's path the app's page, so a missing one is a 404", () => {
    for (const path of SITE_PATHS) expect(rewritten(firebaseHosting(), path), path).toBeUndefined();
  });

  it("sends none of the app's headers on Firebase Hosting's own pages under /__/, which the sign-in's redirect uses", () => {
    for (const path of ['/__/auth/handler', '/__/auth/iframe', '/__/firebase/init.json']) {
      expect(served(firebaseHosting(), path), path).toEqual({});
    }
    // A route of the app that only starts like it keeps them
    expect(served(firebaseHosting(), '/__x')['Cross-Origin-Embedder-Policy']).toBe('require-corp');
  });

  it("names Firebase Auth's hosts and the account service in the page's CSP only when the release offers sign-in", () => {
    const csp = (account?: AccountSettings) => served(firebaseHosting({}, undefined, undefined, account), '/')['Content-Security-Policy'];
    expect(csp()).not.toMatch(/identitytoolkit|securetoken/);
    expect(csp(ACCOUNT)).toContain('https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://api.dagboard.ai');
    for (const path of PATHS) {
      const sent = served(firebaseHosting({}, undefined, undefined, ACCOUNT), path);
      const headers = Object.fromEntries(Object.entries(sent).filter(([key]) => key !== 'Cache-Control' && key !== 'Content-Type'));
      expect(headers, path).toEqual(appHeaders(path, { account: ACCOUNT }));
    }
  });

  it('names the page CSP\'s report hosts only when the release sends reports', () => {
    const csp = (reports = {}) => served(firebaseHosting(reports), '/')['Content-Security-Policy'];
    expect(csp()).not.toContain('sentry.io');
    expect(csp(REPORTS)).toContain('https://o42.ingest.us.sentry.io https://plausible.io');
  });

  it("names jsDelivr's folder of Pyodide's files in the page's CSP only for a release that takes them from there", () => {
    const pyodide = { url: 'https://cdn.jsdelivr.net/pyodide/v314.0.7/full/' };
    const hosting = firebaseHosting({}, FIREBASE_JSON, pyodide);
    expect(served(firebaseHosting(), '/')['Content-Security-Policy']).not.toContain('jsdelivr');
    for (const path of PATHS) {
      expect(served(hosting, path)['Content-Security-Policy'], path).toBe(appHeaders(path, { pyodide })['Content-Security-Policy']);
    }
    expect(served(hosting, '/')['Content-Security-Policy']).toContain(`${pyodide.url};`);
  });

  it('gives the app\'s page to every path that names no file, but under assets/ and pyodide/, which get a 404', () => {
    const hosting = firebaseHosting();
    for (const path of PATHS) {
      expect(rewritten(hosting, path), path).toBe(hashed(path) ? undefined : '/index.html');
    }
  });

  it("keeps a local source from a name whose pages, /<name>/dagboards/<id>, the host answers without the app's page", () => {
    const hosting = firebaseHosting();
    const page = (name: string) => `/${name}/dagboards/prices`;
    const answered = (name: string) =>
      rewritten(hosting, page(name)) !== '/index.html' || JSON.stringify(served(hosting, page(name))) !== JSON.stringify(served(hosting, '/dagboards/prices'));
    const folders = [...LOADED_FOLDERS, ...IN_APP_FOLDERS, ...IN_APP_PAGES].map((folder) => folder.split('/')[0]!).filter(answered);
    expect(folders).toEqual(expect.arrayContaining(['assets', 'pyodide', 'site', 'docs']));
    for (const name of folders) {
      expect(localNameProblem(name, [], []), name).toBeDefined();
    }
    expect(answered('rates')).toBe(false);
  });

  it('serves the release build, with no .br file', () => {
    const hosting = firebaseHosting();
    expect(join(dirname(FIREBASE_JSON), hosting.public)).toBe(join(APP, 'dist'));
    expect(hosting.ignore).toContain('**/*.br');
  });

  it("writes regexes in RE2's syntax: no lookaround or backreference", () => {
    const { headers, rewrites } = firebaseHosting(REPORTS, FIREBASE_JSON, undefined, undefined, true);
    for (const { regex } of [...headers, ...rewrites]) {
      expect(regex).not.toMatch(/\(\?[=!<]|\\[1-9]/);
    }
  });
});

describe('outside', () => {
  it("matches the paths that are neither under a folder nor one of the files", () => {
    const folders = ['assets/', 'pyodide/', 'a/b/'];
    const files = ['pyodide-frame.html', 'logo-light.svg', 'logo-dark.svg', 'a'];
    const regex = new RegExp(outside(folders, files), 'u');
    const expected = (path: string) => {
      const name = path.slice(1);
      return !folders.some((folder) => name.startsWith(folder)) && !files.includes(name);
    };
    // Every start of each name, then nothing, or one character that does or doesn't go on, and more
    const names = [...folders, ...files];
    const starts = new Set(names.flatMap((name) => [...name].map((_, i) => name.slice(0, i + 1))));
    const paths = [...starts].flatMap((start) => ['', '/', 'x', '-', '.', '/x', 'x/y', '^', ']'].map((end) => `/${start}${end}`));
    for (const path of ['/', '/x', ...paths]) {
      expect(regex.test(path), path).toBe(expected(path));
    }
  });
});

describe("the repo's firebase.json", () => {
  let dir: string | undefined;

  afterEach(() => {
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // A deploy config at the repo's root, which this repo doesn't keep, so the test runs only where one is
  it.skipIf(!existsSync(COMMITTED))('is what npm run firebase:config writes, with neither SENTRY_DSN nor PLAUSIBLE_DOMAIN', () => {
    expect(fileURLToPath(COMMITTED)).toBe(FIREBASE_JSON);
    expect(readFileSync(COMMITTED, 'utf8'), 'run npm run firebase:config --workspace @microquant/app').toBe(firebaseConfig());
  });

  it('keeps its other sections', () => {
    dir = mkdtempSync(join(tmpdir(), 'firebase-'));
    const file = join(dir, 'firebase.json');
    writeFileSync(file, JSON.stringify({ hosting: { public: 'old' }, firestore: { rules: 'firestore.rules' } }));
    const written = JSON.parse(firebaseConfig({}, file)) as { hosting: HostingConfig[]; firestore: unknown };
    expect(written.firestore).toEqual({ rules: 'firestore.rules' });
    expect(written.hosting).toEqual([{ target: TARGET, ...firebaseHosting({}, file) }]);
  });

  it("writes the app's target in its place, and keeps another's", () => {
    dir = mkdtempSync(join(tmpdir(), 'firebase-'));
    const file = join(dir, 'firebase.json');
    const other = { target: 'other', public: 'elsewhere' };
    writeFileSync(file, JSON.stringify({ hosting: [{ target: TARGET, public: 'old' }, other] }));
    const written = JSON.parse(firebaseConfig({}, file)) as { hosting: unknown[] };
    expect(written.hosting).toEqual([{ target: TARGET, ...firebaseHosting({}, file) }, other]);
  });
});
