// Firebase Hosting's config for the release: the `hosting` section of the
// repo's firebase.json, which this writes from vite/headers.ts, so the host sends the headers that
// `vite dev`, `vite preview` and browser/serve.ts send:
//   npm run firebase:config --workspace @microquant/app
// with the SENTRY_DSN, PLAUSIBLE_DOMAIN and PYODIDE_SOURCE that the release was built with, whose
// hosts, and jsDelivr's folder of Pyodide's files for PYODIDE_SOURCE=cdn, the page's CSP names,
// and its SITE_PLAUSIBLE_DOMAIN, whose Plausible the site's pages' CSP names,
// and its APP_FIREBASE_API_KEY, APP_FIREBASE_PROJECT_ID and APP_ACCOUNT_SERVICE, whose Firebase Auth
// hosts and account service it names too. It is `hosting`'s entry for the `app` target, which
// .firebaserc maps to the app's Hosting site, the one target since the site's pages joined the
// release; the rest of firebase.json stays as it is.
// test/firebase-config.test.ts fails when the committed file, with none set, isn't what this writes.
//
// Firebase doesn't say which rule wins when two that match a path set the same header, so no two
// do: each path matches one rule of the app's headers, the frames' and hand-off's own files, the
// monoserver's worker script, whose policy is its own, the rest of the hashed folders, the
// other files an AI client's frame loads, or the rest, which a regex names by what it isn't, since
// RE2 has no lookahead. Each rule's headers are appHeaders() for its paths, with Cache-Control:
// immutable for the hashed folders, and no-cache, with Firebase's ETag, for the rest. Firebase picks a file's Content-Type by its extension; three rules,
// which set nothing else, name the types the README asks for, in case its table differs. Every
// path that names no file gets app.html, the app's page, its routes with a dot too, but under the
// hashed folders, where a missing file is a 404, not the page, which would fail as a script.
// Firebase Hosting's own pages under /__/, such as the subscribers' sign-in's /__/auth/ handler and
// frame, get none of the app's headers, which would block their scripts. The site's pages
// that the release holds, its landing page at the root, docs, legal pages and gallery, get the site's headers, with
// no isolation, so Termly's frames load, and its files under site/ are immutable. A path under
// their folders that names no file is a 404, and a folder's path without its `/` redirects to it.
// Firebase compresses with Brotli and gzip itself, so the release's .br files aren't uploaded.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { APP_FILE } from '@microquant/release';
import { accountSettings, type AccountSettings } from '../vite/account.ts';
import { plausibleDomain } from '../../../site/vite.config.ts';
import { siteHeaders } from '../../../site/vite/headers.ts';
import { IN_APP_ASSETS, IN_APP_FILES, IN_APP_FOLDERS, IN_APP_PAGES } from '../../../site/vite/pages.ts';
import { appHeaders, LOADED_FILES, LOADED_FOLDERS, MONOSERVER_WORKER_BUILT, OWN_HEADERS_FILES } from '../vite/headers.ts';
import { pyodideCdn, type PyodideCdn } from '../vite/pyodide-source.ts';
import { reportSettings, type ReportSettings } from '../vite/reports.ts';

const APP = fileURLToPath(new URL('..', import.meta.url));

/** The repo's firebase.json. */
export const FIREBASE_JSON = join(APP, '../../../firebase.json');

/** The release's folder, which `npm run build:release` writes. */
const DIST = join(APP, 'dist');

/**
 * Vite's assets/ and the release's pyodide/<h>/, whose files' names hold their hashes: immutable,
 * as release.json marks them, and a missing file there is a 404. A release has only pyodide/<h>/ in pyodide/.
 */
const HASHED_FOLDERS: readonly string[] = ['assets/', 'pyodide/'];

/**
 * The site's pages in folders of the app's, such as the gallery in samples/, by their paths and
 * their files, and its files at the root, such as robots.txt.
 */
export const SITE_FILES: readonly string[] = [...IN_APP_PAGES.flatMap((page) => [page, `${page}index.html`]), ...IN_APP_FILES];

/** Firebase Hosting's reserved folder, whose pages it serves itself, before any rule. */
const RESERVED_FOLDER = '__/';

/** The types that Firebase must send, by extension, as the README's "Hosting it" says. */
export const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.mjs': 'text/javascript',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
};

export const IMMUTABLE = 'public, max-age=31536000, immutable';
export const NO_CACHE = 'no-cache';

interface HostingHeader {
  key: string;
  value: string;
}

/** A rule of firebase.json's `headers`: the headers of the paths that `regex`, in RE2's syntax, matches. */
interface HostingHeaders {
  regex: string;
  headers: HostingHeader[];
}

export interface HostingConfig {
  public: string;
  ignore: string[];
  headers: HostingHeaders[];
  rewrites: { regex: string; destination: string }[];
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const escapeInClass = (text: string) => text.replace(/[\]\\^-]/g, '\\$&');

interface Node {
  next: Map<string, Node>;
  folder: boolean;
  file: boolean;
}

const node = (): Node => ({ next: new Map(), folder: false, file: false });

// What may follow a path's start, which led to `at`, for the path to be outside: the end, but at a
// file, any other character than those that go on, or one that does, then what may follow it
function rest(at: Node): string {
  const alternatives = [
    at.next.size === 0 ? '.+' : `[^${[...at.next.keys()].map(escapeInClass).join('')}].*`,
    ...[...at.next].filter(([, next]) => !next.folder).map(([char, next]) => `${escape(char)}${rest(next)}`),
    ...(at.file ? [] : ['']),
  ];
  return `(?:${alternatives.join('|')})`;
}

// What may follow `/` for a path to be neither under one of `folders` nor one of `files`
function besides(folders: readonly string[], files: Iterable<string>): string {
  const root = node();
  const add = (name: string) => [...name].reduce((at, char) => {
    if (!at.next.has(char)) {
      at.next.set(char, node());
    }
    return at.next.get(char)!;
  }, root);
  for (const folder of folders) {
    add(folder).folder = true;
  }
  for (const file of files) {
    add(file).file = true;
  }
  return rest(root);
}

/**
 * An RE2 regex, with no lookahead, that matches the paths under / that are neither under one of
 * `folders`, each ending in /, nor one of `files`.
 */
export const outside = (folders: readonly string[], files: Iterable<string> = []): string => `^/${besides(folders, files)}$`;

/**
 * An RE2 regex that matches the paths under one of `folders`, or that are one of `files`, but
 * those of `except`, from the root, under a folder, and those that start with one of `starts`.
 */
const inside = (folders: readonly string[], files: Iterable<string> = [], except: readonly string[] = [], starts: readonly string[] = []): string => {
  const under = (folder: string) => {
    const left = (paths: readonly string[]) => paths.filter((path) => path.startsWith(folder)).map((path) => path.slice(folder.length));
    const [files, prefixes] = [left(except), left(starts)];
    return `${escape(folder)}${files.length === 0 && prefixes.length === 0 ? '.*' : besides(prefixes, files)}`;
  };
  return `^/(?:${[...folders.map(under), ...[...files].map(escape)].join('|')})$`;
};

const rule = (regex: string, headers: Record<string, string>): HostingHeaders => ({
  regex,
  headers: Object.entries(headers).map(([key, value]) => ({ key, value })),
});

/**
 * firebase.json's `hosting`, with the page's CSP naming the hosts that `reports` and `account` add,
 * and the folders of Pyodide's own files that `pyodide` names, and the site's pages' naming
 * Plausible's with `siteAnalytics`, for a release whose site counts page views.
 */
export function firebaseHosting(
  reports: ReportSettings = {}, firebaseJson = FIREBASE_JSON, pyodide?: PyodideCdn, account?: AccountSettings, siteAnalytics = false,
): HostingConfig {
  const headersOf = (path: string, cache: string) => ({ ...appHeaders(path, { reports, pyodide, account }), 'Cache-Control': cache });
  const site = (cache: string) => ({ ...siteHeaders(siteAnalytics), 'Cache-Control': cache });
  const others = LOADED_FOLDERS.filter((folder) => !HASHED_FOLDERS.includes(folder));
  const pages = IN_APP_FOLDERS.filter((folder) => folder !== IN_APP_ASSETS);
  return {
    public: relative(dirname(firebaseJson), DIST),
    ignore: ['firebase.json', '**/.*', '**/node_modules/**', '**/*.br'],
    headers: [
      ...OWN_HEADERS_FILES.map((file) => rule(inside([], [file]), headersOf(`/${file}`, NO_CACHE))),
      rule(inside(HASHED_FOLDERS, [], [], [MONOSERVER_WORKER_BUILT]), headersOf(`/${HASHED_FOLDERS[0]}`, IMMUTABLE)),
      rule(inside([MONOSERVER_WORKER_BUILT]), headersOf(`/${MONOSERVER_WORKER_BUILT}0.js`, IMMUTABLE)),
      rule(inside(others, LOADED_FILES, SITE_FILES), headersOf(`/${others[0]}`, NO_CACHE)),
      rule(inside([IN_APP_ASSETS]), site(IMMUTABLE)),
      rule(inside(pages, SITE_FILES), site(NO_CACHE)),
      rule(outside([...LOADED_FOLDERS, RESERVED_FOLDER, ...IN_APP_FOLDERS], [...LOADED_FILES, ...OWN_HEADERS_FILES, ...IN_APP_FILES]), headersOf('/', NO_CACHE)),
      ...Object.entries(CONTENT_TYPES).map(([extension, type]) => rule(`${escape(extension)}$`, { 'Content-Type': type })),
    ],
    rewrites: [{ regex: outside([...HASHED_FOLDERS, ...IN_APP_FOLDERS], SITE_FILES), destination: `/${APP_FILE}` }],
  };
}

/** The app's target in firebase.json's `hosting`, which .firebaserc maps to its Hosting site. */
export const TARGET = 'app';

/**
 * `firebaseJson`'s text, with `hosting`'s entry for `target` set to `hosting`, in its place, or after
 * the others, which stay as they are.
 */
function withHostingTarget(firebaseJson: string, target: string, hosting: object): string {
  const config = JSON.parse(readFileSync(firebaseJson, 'utf8')) as Record<string, unknown>;
  const entries = Array.isArray(config.hosting) ? (config.hosting as { target?: string }[]) : [];
  const entry = { target, ...hosting };
  const at = entries.findIndex((other) => other.target === target);
  const written = at === -1 ? [...entries, entry] : entries.map((other, i) => (i === at ? entry : other));
  return `${JSON.stringify({ ...config, hosting: written }, null, 2)}\n`;
}

/** `firebaseJson`'s text, with the app's `hosting` target written for `reports`, `pyodide`, `account` and `siteAnalytics`. */
export function firebaseConfig(
  reports: ReportSettings = {}, firebaseJson = FIREBASE_JSON, pyodide?: PyodideCdn, account?: AccountSettings, siteAnalytics = false,
): string {
  return withHostingTarget(firebaseJson, TARGET, firebaseHosting(reports, firebaseJson, pyodide, account, siteAnalytics));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const reports = reportSettings();
    const pyodide = pyodideCdn();
    const account = accountSettings();
    const siteAnalytics = plausibleDomain() !== undefined;
    writeFileSync(FIREBASE_JSON, firebaseConfig(reports, FIREBASE_JSON, pyodide, account, siteAnalytics));
    const set = [
      reports.sentryDsn && 'SENTRY_DSN', reports.plausibleDomain && 'PLAUSIBLE_DOMAIN', pyodide && 'PYODIDE_SOURCE=cdn', account && 'APP_FIREBASE_PROJECT_ID',
      siteAnalytics && 'SITE_PLAUSIBLE_DOMAIN',
    ].filter(Boolean);
    const named = set.length === 0
      ? 'with neither SENTRY_DSN, PLAUSIBLE_DOMAIN, PYODIDE_SOURCE=cdn, APP_FIREBASE_PROJECT_ID nor SITE_PLAUSIBLE_DOMAIN'
      : `with ${set.join(' and ')}`;
    console.log(`Wrote ${FIREBASE_JSON}'s hosting for the app, ${named}. Deploy the release built the same way.`);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}
