// The release's sizes, by part, and its budgets: what a first visit and the install set download
// with Brotli, and the first load's JavaScript.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';
import { APP_FILE, INDEX_FILE, isExternal, navigationFile } from '@microquant/release';
import type { Compressed } from '@microquant/release/build';
import type { ReleaseBuild } from '../release.ts';
import { isWebR } from './files.ts';

/** What each file is sent as: its .br's size, or its own when Brotli doesn't make it smaller. */
const sentSizes = (compressed: Compressed[]) => new Map(compressed.map((file) => [file.path, file.brotli ?? file.size]));

/**
 * The release's sizes, by part: as stored, and as sent with Brotli, but for Pyodide's own files from
 * jsDelivr, as stored. webR's files, and its host's worker script, are a part of their own,
 * as are the earlier environment releases' folders, Pyodide's and webR's.
 */
export function sizes({ release, pyodidePath: path, earlierReleases: earlier, earlierWebRReleases: rEarlier = {}, compressed }: ReleaseBuild) {
  const sent = sentSizes(compressed);
  const part = () => ({ files: 0, bytes: 0, sent: 0 });
  const parts = { app: part(), pyodideInstall: part(), pyodideLater: part(), pyodideLazy: part(), pyodideCdn: part(), webr: part(), pyodideEarlier: part() };
  const folders = [...Object.values(earlier), ...Object.values(rEarlier)];
  for (const file of release.files) {
    const into = isExternal(file.path) ? parts.pyodideCdn : folders.some((folder) => file.path.startsWith(folder)) ? parts.pyodideEarlier
      : isWebR(file.path) ? parts.webr : !file.path.startsWith(path) ? parts.app
      : file.install ? parts.pyodideInstall : file.lazy ? parts.pyodideLazy : parts.pyodideLater;
    into.files += 1;
    into.bytes += file.size;
    into.sent += sent.get(file.path) ?? file.size;
  }
  return parts;
}

/**
 * The release's budgets with Brotli, which test/pyodide/release.test.ts checks at
 * quality 5. The release's quality 11 compresses more, so it keeps within them too.
 */
export const BUDGETS = {
  /** The initial JavaScript: the app's page's scripts and the modules it preloads. */
  initialJavaScript: 1.5e6,
  /**
   * A first visit to Python ready: the app's page, the initial JavaScript and CSS, both
   * workers' scripts and Pyodide's install files. 16.25 MiB at quality 5, so what ships at
   * quality 11, 13.53 MiB then, stays under 14.4 MiB.
   */
  pythonFirstVisit: 16.25 * 2 ** 20,
  /**
   * The install set, every file a tab needs before the release works offline: the app's files and
   * Pyodide's install files, which a first visit doesn't wait for. 21.5 MiB at quality 5, so
   * what ships at quality 11, 18.21 MiB then, stays under 19.4 MiB.
   */
  installSet: 21.5 * 2 ** 20,
};

type BudgetName = keyof typeof BUDGETS;

/** The app's page in the release or the build in `out`: app.html, or index.html where the site's landing page isn't there. */
export const appPage = (out: string): string => (existsSync(join(out, APP_FILE)) ? APP_FILE : INDEX_FILE);

/** The files the app's page, `html`, loads first, as paths in the release: its scripts, the modules it preloads, and its stylesheets. */
export function initialFiles(html: string, base = '/'): { scripts: string[]; styles: string[] } {
  const paths = (pattern: RegExp) =>
    [...html.matchAll(pattern)].map((match) => match[1]!).filter((path) => path.startsWith(base)).map((path) => path.slice(base.length));
  return {
    scripts: paths(/<(?:script type="module" crossorigin src|link rel="modulepreload" crossorigin href)="([^"]+\.js)"/g),
    styles: paths(/<link rel="stylesheet" crossorigin href="([^"]+\.css)"/g),
  };
}

/**
 * The first load's JavaScript at the app's home: what initialJavaScript counts, its page's scripts
 * and the modules it preloads, with Brotli at quality 11. A release with SENTRY_DSN keeps within it too, since Sentry's SDK loads
 * after the first load (src/error-reports.ts). test/first-load-budget.slow.test.ts checks it.
 */
export const FIRST_LOAD_JAVASCRIPT = 400 * 2 ** 10;

/** The first load's JavaScript in the build in `out`, whose app's page is `html`, with Brotli at quality 11. */
export function firstLoadJavaScript(out: string, html = readFileSync(join(out, appPage(out)), 'utf8'), base = '/'): BudgetSize {
  const { scripts } = initialFiles(html, base);
  const brotli = (file: string) => brotliCompressSync(readFileSync(join(out, file)), { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length;
  return { files: scripts, sent: scripts.reduce((total, file) => total + brotli(file), 0) };
}

/** The scripts of the monoserver's worker and of the Pyodide host's (src/workers.ts). */
export const WORKER_SCRIPT = /^assets\/(monoserver|pyodide)\.worker-[\w-]+\.js$/;

/** A budget's files, and what they're sent as with Brotli. */
interface BudgetSize {
  files: string[];
  sent: number;
}

/** What each budget counts, for the release whose app's page is `html`. */
export function budgetSizes({ release, pyodidePath: path, compressed }: ReleaseBuild, html: string, base = '/'): Record<BudgetName, BudgetSize> {
  const sent = sentSizes(compressed);
  const sentAs = (file: string) => {
    const bytes = sent.get(file);
    if (bytes === undefined) {
      throw new Error(`the app's page loads ${file}, which the release doesn't have`);
    }
    return bytes;
  };
  const size = (files: string[]): BudgetSize => ({ files, sent: files.reduce((total, file) => total + sentAs(file), 0) });
  const { scripts, styles } = initialFiles(html, base);
  const workers = release.files.filter((file) => WORKER_SCRIPT.test(file.path)).map((file) => file.path);
  const pyodide = release.files.filter((file) => file.install && file.path.startsWith(path)).map((file) => file.path);
  // What the app's host sends: Pyodide's own files from jsDelivr aren't
  return {
    initialJavaScript: size(scripts),
    pythonFirstVisit: size([navigationFile((path) => sent.has(path)) ?? INDEX_FILE, ...scripts, ...styles, ...workers, ...pyodide]),
    installSet: size(release.files.filter((file) => file.install && !isExternal(file.path)).map((file) => file.path)),
  };
}
