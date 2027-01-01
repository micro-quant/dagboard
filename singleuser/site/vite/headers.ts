// The site's response headers, which a Vite plugin sends on every response of
// `vite dev` and `vite preview`, and the app's host sends on the site's pages and files in its
// release. The site runs only its own script, when the build counts page views:
// the analytics script, which sends its counts to Plausible, and the gallery's and the landing page's. So its policy denies everything
// but its own files and the legal pages' Termly frames, and with analytics, adds only
// Plausible. It is stricter than the app's, whose Pyodide workers and cross-origin
// isolation it doesn't need, and it sets no COOP or COEP, so Termly's frames load. In dev only,
// Vite's client needs its WebSocket, and a nonce for its script and its error overlay's styles.
import { randomBytes } from 'node:crypto';
import type { Connect, Plugin } from 'vite';
import { RETURNING_SCRIPT_HASH } from './landing.ts';
import { TERMLY } from './pages.ts';

type Policy = Record<string, string[]>;

/** Where Plausible's tracker sends its counts, `/api/event`. */
const PLAUSIBLE = 'https://plausible.io';

/** The site's Content-Security-Policy, by directive, with no analytics. */
const CSP: Policy = {
  'default-src': ["'none'"],
  'style-src': ["'self'"],
  'img-src': ["'self'"],
  // The app's fonts, which the build copies into the site's own files
  'font-src': ["'self'"],
  'base-uri': ["'none'"],
  'form-action': ["'none'"],
  'frame-ancestors': ["'none'"],
  'frame-src': [TERMLY],
  // The landing page's inline script, by its hash, which sends a device that has opened the app to it
  'script-src': ["'self'", RETURNING_SCRIPT_HASH],
};

const policy = (directives: Policy) =>
  Object.entries(directives)
    .map(([name, sources]) => `${name} ${sources.join(' ')}`)
    .join('; ');

/** The policy when the build counts page views: the counts go to Plausible. */
const ANALYTICS_CSP: Policy = { ...CSP, 'connect-src': [PLAUSIBLE] };

/** The headers on every file of the site, for a build that counts page views or not. */
export const siteHeaders = (analytics = false): Record<string, string> => ({
  'Content-Security-Policy': policy(analytics ? ANALYTICS_CSP : CSP),
  'X-Content-Type-Options': 'nosniff',
});

/** The headers on every file of the site, with no analytics. */
export const HEADERS = siteHeaders();

/** The headers in `vite dev`, where `host` is the request's, for the client's WebSocket. */
export function devHeaders(nonce: string, host: string, analytics = false): Record<string, string> {
  const dev: Policy = {
    ...CSP,
    'script-src': [...CSP['script-src']!, `'nonce-${nonce}'`],
    'style-src': [...CSP['style-src']!, `'nonce-${nonce}'`],
    'connect-src': ["'self'", `ws://${host}`, `wss://${host}`, ...(analytics ? [PLAUSIBLE] : [])],
  };
  return { ...HEADERS, 'Content-Security-Policy': policy(dev) };
}

const send = (headers: (req: Connect.IncomingMessage) => Record<string, string>): Connect.NextHandleFunction =>
  (req, res, next) => {
    for (const [name, value] of Object.entries(headers(req))) res.setHeader(name, value);
    next();
  };

/**
 * Sends siteHeaders on `vite preview`, and devHeaders on `vite dev` with a nonce new at each start,
 * for a build that counts page views or not.
 */
export function headers({ analytics = false }: { analytics?: boolean } = {}): Plugin {
  const nonce = randomBytes(16).toString('base64');
  return {
    name: 'site-headers',
    config(_, { command, isPreview }) {
      // Vite puts the nonce on the tags it injects, and in a meta tag its client reads
      if (command === 'serve' && !isPreview) return { html: { cspNonce: nonce } };
    },
    configureServer(server) {
      server.middlewares.use(send((req) => devHeaders(nonce, req.headers.host ?? 'localhost', analytics)));
    },
    configurePreviewServer(server) {
      server.middlewares.use(send(() => siteHeaders(analytics)));
    },
  };
}
