// The static server's config for a release: two nginx files that send the headers that
// firebase.json sends (build/firebase-config.ts), from the same rules, so vite/headers.ts
// stays their one source:
//   npm run nginx:config --workspace @microquant/app -- --out <dir>
// with the SENTRY_DSN, PLAUSIBLE_DOMAIN, PYODIDE_SOURCE and SITE_PLAUSIBLE_DOMAIN that the release was built with, whose
// hosts, and jsDelivr's folder of Pyodide's files for PYODIDE_SOURCE=cdn, the page's CSP names,
// and its APP_FIREBASE_API_KEY, APP_FIREBASE_PROJECT_ID and APP_ACCOUNT_SERVICE. It writes:
//   <dir>/http.conf    at nginx's http level: a map per header, from the request's path to the
//                      value of the one rule that sets it there, as firebaseHosting()'s rules give
//                      each path, and the types that CONTENT_TYPES names
//   <dir>/server.conf  in the server: an add_header for each, which nginx leaves out when the
//                      map gives the empty string, on every answer but Cache-Control (always())
// The static server (singleuser/client/release/static-server/) includes both. Its $mq_path is the
// request's path as sent, without the query, so a route that gets index.html keeps its own
// headers, as Firebase's do. No two rules that match a path set the same header, so the order of
// a map's regexes doesn't matter. Its other rules, index.html for the routes and a 404 under the
// hashed folders, are the server's own, as are the site's pages': a folder's index.html for
// its path, a redirect to it from the path without its `/`, and a 404 under the site's folders.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { plausibleDomain } from '../../../site/vite.config.ts';
import { accountSettings, type AccountSettings } from '../vite/account.ts';
import { pyodideCdn, type PyodideCdn } from '../vite/pyodide-source.ts';
import { reportSettings, type ReportSettings } from '../vite/reports.ts';
import { CONTENT_TYPES, firebaseHosting } from './firebase-config.ts';

const USAGE = 'Usage: npm run nginx:config --workspace @microquant/app -- --out <dir>';

/** The variable the static server sets to the request's path, which the maps read. */
const PATH_VARIABLE = '$mq_path';

/**
 * Whether nginx adds `header` to every answer, an error's too: each but Cache-Control, which goes
 * on successes, redirects and 304s only. A 404 under a hashed folder, for a file that isn't there
 * yet, must not be cached as immutable, or the browser would keep failing to load it once it is.
 */
const always = (header: string) => header !== 'Cache-Control';

/** One header's map: its name, its variable, and each rule's regex and value, in the rules' order. */
interface HeaderMap {
  header: string;
  variable: string;
  rules: { regex: string; value: string }[];
}

interface NginxConfig {
  /** At the http level. */
  http: string;
  /** In the server block. */
  server: string;
}

// nginx's quoted string: a backslash before " or \ escapes it, and any other stays as it is
const quote = (text: string) => `"${text.replace(/[\\"]/g, '\\$&')}"`;

/** The maps of the headers that firebase.json's rules send, but Content-Type, which the types send. */
export function headerMaps(reports: ReportSettings = {}, pyodide?: PyodideCdn, account?: AccountSettings, siteAnalytics = false): HeaderMap[] {
  const maps = new Map<string, HeaderMap>();
  for (const { regex, headers } of firebaseHosting(reports, undefined, pyodide, account, siteAnalytics).headers) {
    for (const { key, value } of headers) {
      if (key === 'Content-Type') {
        continue;
      }
      if (value.includes('$')) {
        throw new Error(`${key}'s value for ${regex} has a $, which nginx would read as a variable: ${value}`);
      }
      if (!maps.has(key)) {
        maps.set(key, { header: key, variable: `$mq_header_${maps.size}`, rules: [] });
      }
      maps.get(key)!.rules.push({ regex, value });
    }
  }
  return [...maps.values()];
}

/** The two files, for a release built with `reports`, `pyodide`, `account` and `siteAnalytics`. */
export function nginxConfig(reports: ReportSettings = {}, pyodide?: PyodideCdn, account?: AccountSettings, siteAnalytics = false): NginxConfig {
  const maps = headerMaps(reports, pyodide, account, siteAnalytics);
  const types = Object.entries(CONTENT_TYPES).map(([extension, type]) => `    ${type} ${extension.slice(1)};`);
  const http = [
    '# Written by npm run nginx:config --workspace @microquant/app (build/nginx-config.ts), from vite/headers.ts',
    'types {',
    ...types,
    '}',
    ...maps.flatMap(({ header, variable, rules }) => [
      `# ${header}`,
      `map ${PATH_VARIABLE} ${variable} {`,
      '    default "";',
      ...rules.map(({ regex, value }) => `    ${quote(`~${regex}`)} ${quote(value)};`),
      '}',
    ]),
  ];
  const server = [
    '# Written by npm run nginx:config --workspace @microquant/app (build/nginx-config.ts), from vite/headers.ts',
    ...maps.map(({ header, variable }) => `add_header ${header} ${variable}${always(header) ? ' always' : ''};`),
  ];
  return { http: `${http.join('\n')}\n`, server: `${server.join('\n')}\n` };
}

/** Writes http.conf and server.conf into `dir`. */
export function writeNginxConfig(dir: string, reports: ReportSettings = {}, pyodide?: PyodideCdn, account?: AccountSettings, siteAnalytics = false): void {
  const { http, server } = nginxConfig(reports, pyodide, account, siteAnalytics);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'http.conf'), http);
  writeFileSync(join(dir, 'server.conf'), server);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values } = parseArgs({ options: { out: { type: 'string' } } });
    if (values.out === undefined) {
      throw new Error(USAGE);
    }
    // npm runs scripts in this package's folder, and says in INIT_CWD where it was run
    const out = resolve(process.env.INIT_CWD ?? process.cwd(), values.out);
    const reports = reportSettings();
    const pyodide = pyodideCdn();
    const account = accountSettings();
    const siteAnalytics = plausibleDomain() !== undefined;
    writeNginxConfig(out, reports, pyodide, account, siteAnalytics);
    const set = [
      reports.sentryDsn && 'SENTRY_DSN', reports.plausibleDomain && 'PLAUSIBLE_DOMAIN', pyodide && 'PYODIDE_SOURCE=cdn', account && 'APP_FIREBASE_PROJECT_ID',
      siteAnalytics && 'SITE_PLAUSIBLE_DOMAIN',
    ].filter(Boolean);
    const named = set.length === 0
      ? 'with neither SENTRY_DSN, PLAUSIBLE_DOMAIN, PYODIDE_SOURCE=cdn, APP_FIREBASE_PROJECT_ID nor SITE_PLAUSIBLE_DOMAIN'
      : `with ${set.join(' and ')}`;
    console.log(`Wrote ${out}/http.conf and server.conf, ${named}. Serve the release built the same way.`);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}
