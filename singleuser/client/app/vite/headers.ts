// The app's response headers: cross-origin isolation, so pages get SharedArrayBuffer and
// the Pyodide hosts' interrupt buffers, and a CSP that lets the page load only the app's own files
// and call only the AI vendor, the git hosts' APIs for the repos the user adds, npm's
// registry for the widget packages the user installs by name, the relay of the user's
// own MCP server on their computer (LOOPBACK_RELAY), the error reports'
// and analytics' hosts when the build names them (vite/reports.ts), and the folders of
// Pyodide's own files in a release that takes them from jsDelivr (vite/pyodide-source.ts),
// which the window fetches for the Pyodide hosts and runs from blob: URLs, and frame only the
// app's own frames and the legal pages' Termly documents (src/legal.ts). `vite
// dev` and `vite preview` send them on every response (headers()), as do browser/serve.ts's
// servers, and the host sends the same ones (README, "Hosting it"). A Service Worker sets headers
// only on what it serves, so the host sends them, and the release's keeps
// the headers of the responses it caches. Two frames get their own headers, with CORP
// `cross-origin`, which Firefox needs to frame them in an opaque origin: the outside widgets' (vite/widget-frame.ts),
// @microquant/widget-sdk's FRAME_HEADERS, and the Pyodide hosts'
// (vite/pyodide-frame.ts), @microquant/pyodide-host's, whose hosts call the hosts a brick's
// code names. The hand-off page, which another origin of ours opens (vite/handoff-page.ts),
// gets its own too, which let it keep its opener, and so does the page that the cloud drives' sign-ins
// send the user back to (vite/drives.ts), and the git hosts', the same page. In `vite dev`, where the Pyodide hosts start in
// the app's origin, their worker script gets the worker's policy, which does the same, and so do
// the webR hosts', whose policy also lets them start webR's worker from a blob: or data:
// URL and run its scripts from them, as in their frame. The files
// that the app loads in an AI client's frame, whose page is on the client's origin, also get CORS
// and CORP `cross-origin`: its entry and every chunk, worker and asset of the build,
// the Pyodide host's assets, the samples, the logos and the licences. The monoserver's worker
// script gets the page's policy with any host in its connect-src, since the worker keeps the
// workspace in a repo on a git server the user names by its URL, which no policy can name
// ahead: its git client checks each request against the servers the user named, and the page
// itself still calls only the hosts above. The page itself keeps
// `frame-ancestors 'none'`, since no client frames dagboard.ai: the frame is the client's own
// page. Google's sign-in page for subscribers, account-sign-in.html, gets its own headers in place of
// the isolation, since Firebase's redirect sign-in needs Google's script and the /__/auth/ frame
// (vite/account.ts), and a build that names the Firebase project adds Firebase Auth's hosts
// and the account service to the page's connect-src.
import { randomBytes } from 'node:crypto';
import { AI_API_ORIGINS } from '@microquant/contracts/assistant';
import { DEFAULT_RELAY_PORT } from '@microquant/contracts/mcp-relay';
import { HOSTED_RELAY_SOURCE } from './relay.ts';
import { FRAME_FILE as PYODIDE_FRAME_FILE, FRAME_HEADERS as PYODIDE_FRAME_HEADERS } from '@microquant/pyodide-host/frame-document';
import { FRAME_FILE, FRAME_HEADERS } from '@microquant/widget-sdk/frame-document.ts';
import type { Connect, Plugin } from 'vite';
import { ACCOUNT_SIGN_IN_PAGE, accountOrigins, accountSignInHeaders, type AccountSettings } from './account.ts';
import { DRIVE_SIGN_IN_PAGE, SIGN_IN_PAGE_HEADERS } from './drives.ts';
import { GIT_SIGN_IN_PAGE } from './git-sign-in.ts';
import { HANDOFF_PAGE_FILE, HANDOFF_PAGE_HEADERS } from './handoff-page.ts';
import { PRERENDER_SCRIPT_HASH } from './prerender-home.ts';
import { pyodideOrigins, type PyodideCdn } from './pyodide-source.ts';
import { reportOrigins, type ReportSettings } from './reports.ts';

/** Cross-origin isolation, on every file, but the frame's CORP (FRAME_HEADERS). */
export const ISOLATION: Readonly<Record<string, string>> = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

/**
 * Where the monoserver reads a repo the user adds: GitHub's API and raw files, and GitLab's
 * API; and GitLab's token endpoint, where the window finishes the user's one-click sign-in to
 * GitLab, whose own window goes to the hosts' sign-in pages, which no policy names.
 */
const GIT_HOSTS = ['https://api.github.com', 'https://raw.githubusercontent.com', 'https://gitlab.com/api/v4/', 'https://gitlab.com/oauth/token'] as const;

/**
 * Where the monoserver downloads the outside widget packages the user installs by name, a
 * package's document and its tarball, only from a registry the user adds as a source:
 * npm's public registry, NPM_REGISTRY.
 */
export const PACKAGE_REGISTRIES = ['https://registry.npmjs.org'] as const;

/**
 * The relay of dagboard.ai's MCP server on the user's computer, on its one port. The page connects
 * to it only while the user lets local AI apps use the workspace (src/local-ai/), which is off by
 * default; the policy allows it always, since the host sends one policy to every visitor, the
 * setting is kept in the browser, which the host never sees, and a policy the page adds itself can
 * only narrow the host's, never widen it. The port is fixed, not the user's to pick: CSP Level 3
 * lets a ws: source match http: and https: URLs of its host and port too, and WebKit follows it,
 * so in Safari this source also lets the page call http(s)://127.0.0.1:8787, the relay's own
 * port, and a source for any port would let it reach every server on the user's machine.
 */
const LOOPBACK_RELAY = `ws://127.0.0.1:${DEFAULT_RELAY_PORT}`;

/**
 * dagboard.ai's hosted relay, wss://relay.dagboard.ai, which AI apps on the internet reach the tab
 * through (vite/relay.ts). The page connects to it only while the user lets those apps use the
 * workspace, which is off by default; the policy allows it always, for the same reasons as the
 * local relay's.
 */
const HOSTED_RELAY_SOURCES = [HOSTED_RELAY_SOURCE] as const;

/**
 * Where the monoserver's worker reaches the git servers the user names by their URLs: any
 * https: host, and http: ones, which an https page's mixed-content rules limit to the user's own
 * machine, as the contract's `gitServer` does. Only the worker's own policy names them.
 */
const GIT_SERVERS = ['https:', 'http:'] as const;

/** The page's policy, which every file but the frames, the monoserver's worker script and, in `vite dev`, the Pyodide host's worker script gets. */
const PAGE: Readonly<Record<string, readonly string[]>> = {
  'default-src': ["'self'"],
  // Pyodide compiles WebAssembly
  'script-src': ["'self'", "'wasm-unsafe-eval'"],
  // Emotion inserts style elements, and Mantine and the charts set style attributes
  'style-src': ["'self'", "'unsafe-inline'"],
  // Bricks' images reach widgets as data: URIs, and blob: URLs are objects the page made itself
  'img-src': ["'self'", 'data:', 'blob:'],
  // The assistant's calls to the AI vendors' APIs, with the user's key, the reads of a public repo
  // the user adds, or opens from a link, through GitHub's and GitLab's REST APIs, and the
  // downloads of widget packages from npm's registry, which the monoserver's worker
  // makes, under its own policy (MONOSERVER), which holds these hosts too, and, when the build
  // names them, the error reports' Sentry ingest host and Plausible's, and the folders of Pyodide's own files on jsDelivr:
  // only those folders, since jsDelivr serves any npm package (pagePolicy()), and the relay of the
  // user's MCP server on their computer, and the hosted relay
  'connect-src': ["'self'", ...AI_API_ORIGINS, ...GIT_HOSTS, ...PACKAGE_REGISTRIES, LOOPBACK_RELAY, ...HOSTED_RELAY_SOURCES],
  // The outside widgets' and the Pyodide hosts' frames, which are the app's files. The legal pages,
  // which frame Termly's documents, are the site's, with its own policy
  'frame-src': ["'self'"],
  'object-src': ["'none'"],
  'base-uri': ["'self'"],
  // No page may frame the app: in an AI client, the frame is the client's page, which loads the
  // app's files
  'frame-ancestors': ["'none'"],
};

/**
 * The Pyodide host's worker's in `vite dev`: a brick calls the hosts its code names,
 * over HTTP too, which an https page's mixed-content rules already limit to the user's own machine.
 */
const WORKER: Readonly<Record<string, readonly string[]>> = { ...PAGE, 'connect-src': ["'self'", 'https:', 'http:'] };

/**
 * The monoserver's worker's: the page's, with the git servers in its connect-src, which
 * hold every host the page's names, and no inline script. The worker's git client calls only the
 * servers the user named (@microquant/monoserver's store/repo/server.ts).
 */
const MONOSERVER: Readonly<Record<string, readonly string[]>> = { ...PAGE, 'connect-src': ["'self'", ...GIT_SERVERS] };

/** The monoserver's worker script's path in `vite dev`, and the start of its name in the build's assets/. */
const MONOSERVER_WORKER_DEV = 'src/monoserver.worker.ts';
export const MONOSERVER_WORKER_BUILT = 'assets/monoserver.worker-';

/** The Pyodide host's worker script's path in `vite dev`, which serves the module as it is. */
const PYODIDE_WORKER_DEV = 'src/pyodide.worker.ts';

/**
 * The webR host's worker's in `vite dev`: the worker's, and webR's own worker, which the
 * host starts from a blob: URL, or a data: one, with the scripts it imports and evaluates.
 */
const WEBR_WORKER: Readonly<Record<string, readonly string[]>> = {
  ...WORKER,
  'script-src': [...WORKER['script-src']!, 'blob:', 'data:'],
  'worker-src': ["'self'", 'blob:', 'data:'],
};

/** The webR host's worker script's path in `vite dev`. */
const WEBR_WORKER_DEV = 'src/webr.worker.ts';

const serialize = (policy: Readonly<Record<string, readonly string[]>>) =>
  Object.entries(policy)
    .map(([directive, sources]) => `${directive} ${sources.join(' ')}`)
    .join('; ');

/**
 * The page's CSP, with index.html's one inline script in its script-src, which keeps the first
 * visit's home only where it shows (vite/prerender-home.ts), and `nonce`, as `vite dev`
 * sends it, and in its connect-src the hosts that `reports` names, Sentry's ingest host and
 * Plausible's, the folders of Pyodide's own files that `pyodide` names, and Firebase Auth's hosts
 * and the account service, when `account` names them.
 */
export const pagePolicy = (nonce?: string, reports: ReportSettings = {}, pyodide?: PyodideCdn, account?: AccountSettings): string =>
  serialize({
    ...PAGE,
    'script-src': [...PAGE['script-src']!, PRERENDER_SCRIPT_HASH, ...(nonce === undefined ? [] : [`'nonce-${nonce}'`])],
    'connect-src': [...PAGE['connect-src']!, ...reportOrigins(reports), ...pyodideOrigins(pyodide), ...accountOrigins(account)],
  });

/** The monoserver's worker's CSP. */
export const monoserverPolicy = (): string => serialize(MONOSERVER);

/** The Pyodide host's worker's CSP, in `vite dev`. */
export const workerPolicy = (): string => serialize(WORKER);

/** The webR host's worker's CSP, in `vite dev`. */
export const webrWorkerPolicy = (): string => serialize(WEBR_WORKER);

/**
 * Whether `path`, the URL's path under `base`, is the Pyodide host's worker script in `vite dev`. The
 * build's, which the frame runs from its text, gets the page's policy, so a worker started from it
 * in the app's origin can call no more than the page can.
 */
export function isPyodideWorker(path: string, base = '/'): boolean {
  return path === `${base}${PYODIDE_WORKER_DEV}`;
}

/**
 * Whether `path`, the URL's path under `base`, is the monoserver's worker script: in `vite dev`, or
 * the build's, `assets/monoserver.worker-<hash>.js`. In an AI client's frame, the worker starts
 * from a blob: URL and keeps the client's policy (src/foreign-page.ts).
 */
export function isMonoserverWorker(path: string, base = '/'): boolean {
  if (!path.startsWith(base)) {
    return false;
  }
  const file = path.slice(base.length);
  return file === MONOSERVER_WORKER_DEV || (file.startsWith(MONOSERVER_WORKER_BUILT) && file.endsWith('.js') && !file.slice(MONOSERVER_WORKER_BUILT.length).includes('/'));
}

/** Whether `path`, the URL's path under `base`, is the webR host's worker script in `vite dev`, which the build's, as the Pyodide host's, isn't. */
function isWebRWorker(path: string, base = '/'): boolean {
  return path === `${base}${WEBR_WORKER_DEV}`;
}

interface HeadersOptions {
  /** The app's base. Default: /. */
  base?: string;
  /** The nonce of the page's inline scripts, in `vite dev` only. */
  nonce?: string;
  /** The build's error reports and analytics, whose hosts the page's connect-src names. Default: none. */
  reports?: ReportSettings;
  /** The folders of Pyodide's own files outside the app, which the page's connect-src names. Default: none. */
  pyodide?: PyodideCdn;
  /** Subscribers' accounts, whose hosts the page's connect-src names. Default: none. */
  account?: AccountSettings;
}

/** Whether `path`, the URL's path under `base`, is the outside widgets' frame. */
export function isWidgetFrame(path: string, base = '/'): boolean {
  return path === `${base}${FRAME_FILE}`;
}

/** Whether `path`, the URL's path under `base`, is the Pyodide hosts' frame. */
export function isPyodideFrame(path: string, base = '/'): boolean {
  return path === `${base}${PYODIDE_FRAME_FILE}`;
}

/** What an AI client's frame needs of the files it loads from the app's origin. */
export const FOR_AI_CLIENTS: Readonly<Record<string, string>> = {
  'Access-Control-Allow-Origin': '*',
  'Cross-Origin-Resource-Policy': 'cross-origin',
};

/**
 * Under the base, the folders whose files an AI client's frame loads: the build's chunks, workers
 * and assets, the frame's entry, the Pyodide host's assets, in pyodide/ or the release's
 * pyodide/<h>/, and the samples.
 */
export const LOADED_FOLDERS: readonly string[] = ['assets/', 'mcp-app/', 'pyodide/', 'samples/'];
/** Under the base, the files an AI client's frame loads that the app links by name. */
export const LOADED_FILES: ReadonlySet<string> = new Set(['licenses.txt', 'logo-light.svg', 'logo-dark.svg']);

/** Under the base, the files that get their own headers (frameHeaders()). */
export const OWN_HEADERS_FILES: readonly string[] = [PYODIDE_FRAME_FILE, FRAME_FILE, HANDOFF_PAGE_FILE, DRIVE_SIGN_IN_PAGE, GIT_SIGN_IN_PAGE, ACCOUNT_SIGN_IN_PAGE];

/** Whether `path`, the URL's path under `base`, is a file that the app loads in an AI client's frame. */
export function loadedByAiClients(path: string, base = '/'): boolean {
  if (!path.startsWith(base)) {
    return false;
  }
  const file = path.slice(base.length);
  return LOADED_FOLDERS.some((folder) => file.startsWith(folder)) || LOADED_FILES.has(file);
}

/** Whether `path`, the URL's path under `base`, is the hand-off page. */
function isHandOffPage(path: string, base = '/'): boolean {
  return path === `${base}${HANDOFF_PAGE_FILE}`;
}

/** Whether `path`, the URL's path under `base`, is the drives' sign-in page, or the git hosts', the same page under a second name. */
function isDriveSignInPage(path: string, base = '/'): boolean {
  return path === `${base}${DRIVE_SIGN_IN_PAGE}` || path === `${base}${GIT_SIGN_IN_PAGE}`;
}

/** Whether `path`, the URL's path under `base`, is Google's sign-in page for subscribers. */
function isAccountSignInPage(path: string, base = '/'): boolean {
  return path === `${base}${ACCOUNT_SIGN_IN_PAGE}`;
}

/** The file's own headers, if `path`, the URL's path under `base`, is one of the app's frames, the hand-off page or the drives' sign-in page. */
export function frameHeaders(path: string, base = '/'): Readonly<Record<string, string>> | undefined {
  if (isWidgetFrame(path, base)) {
    return FRAME_HEADERS;
  }
  if (isHandOffPage(path, base)) {
    return HANDOFF_PAGE_HEADERS;
  }
  if (isDriveSignInPage(path, base)) {
    return SIGN_IN_PAGE_HEADERS;
  }
  return isPyodideFrame(path, base) ? PYODIDE_FRAME_HEADERS : undefined;
}

// The policy of a worker's script that gets its own, or undefined for the page's
function scriptPolicy(path: string, base: string): string | undefined {
  if (isMonoserverWorker(path, base)) {
    return monoserverPolicy();
  }
  if (isPyodideWorker(path, base)) {
    return workerPolicy();
  }
  return isWebRWorker(path, base) ? webrWorkerPolicy() : undefined;
}

/** The headers for the file at `path`, the URL's path. */
export function appHeaders(path: string, { base = '/', nonce, reports, pyodide, account }: HeadersOptions = {}): Record<string, string> {
  if (isAccountSignInPage(path, base)) {
    // In place of the isolation, not over it
    return { ...accountSignInHeaders(account) };
  }
  const frame = frameHeaders(path, base);
  if (frame !== undefined) {
    return { ...ISOLATION, ...frame };
  }
  return {
    ...ISOLATION,
    'Content-Security-Policy': scriptPolicy(path, base) ?? pagePolicy(nonce, reports, pyodide, account),
    ...(loadedByAiClients(path, base) && FOR_AI_CLIENTS),
  };
}

/**
 * Sends the headers on every response of `vite dev` and `vite preview`, with the hosts that
 * `reports` and `account` name and the folders `pyodide` names. In dev, the page's script-src has a nonce, new
 * each time the server starts, which Vite writes on the scripts that it and React's refresh put in
 * the page (html.cspNonce).
 */
export function headers(reports: ReportSettings = {}, pyodide?: PyodideCdn, account?: AccountSettings): Plugin {
  const nonce = randomBytes(16).toString('base64');
  let dev = false;
  let base = '/';
  const send: Connect.NextHandleFunction = (req, res, next) => {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://app').pathname);
    for (const [name, value] of Object.entries(appHeaders(path, { base, nonce: dev ? nonce : undefined, reports, pyodide, account }))) {
      res.setHeader(name, value);
    }
    next();
  };
  return {
    name: 'app-headers',
    // Before the plugins that serve files, such as pyodideAssets
    enforce: 'pre',
    config(_, { command, isPreview }) {
      dev = command === 'serve' && !isPreview;
      return dev ? { html: { cspNonce: nonce } } : undefined;
    },
    configResolved(config) {
      base = config.base;
    },
    configureServer(server) {
      server.middlewares.use(send);
    },
    configurePreviewServer(server) {
      server.middlewares.use(send);
    },
  };
}
