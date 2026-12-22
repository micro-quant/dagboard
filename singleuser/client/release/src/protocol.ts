// What a release is: release.json, which build/release.ts writes over a folder and the
// Service Worker reads, and the messages between the Service Worker and the app's windows. Shared
// by the window, the Service Worker and the build, so it imports nothing.

/** The version of release.json's format. */
export const RELEASE_FORMAT = 1;

/** The release's manifest, at the folder's root. */
export const RELEASE_FILE = 'release.json';

/** The host's page of a folder, and the app's page in a release with no landing page. */
export const INDEX_FILE = 'index.html';

/**
 * The app's page in a release whose host has a landing page of its own at the root, as INDEX_FILE,
 * which the release leaves out, as it does the host's other pages.
 */
export const APP_FILE = 'app.html';

/**
 * The page a navigation gets, of the paths a release lists: APP_FILE, or INDEX_FILE where there's no
 * landing page, or undefined for neither. It's always an install file.
 */
export function navigationFile(has: (path: string) => boolean): string | undefined {
  return [APP_FILE, INDEX_FILE].find(has);
}

/** One of a release's files. */
export interface ReleaseFile {
  /**
   * From the folder's root, with `/` between folders, or, for an external file outside the app's
   * origin, such as Pyodide's own files on jsDelivr, its https URL.
   */
  path: string;
  size: number;
  /** In lower-case hex. */
  sha256: string;
  /** Its name holds its hash, so another release with the same name has the same file. */
  immutable: boolean;
  /** Needed before a window can switch to the release. The rest are cached afterwards. */
  install: boolean;
  /**
   * Cached when a window first fetches it, rather than in the background, such as a library that
   * few windows load. Never an install file. Absent when false.
   */
  lazy?: boolean;
}

/** release.json: what a release holds, which the Service Worker precaches. */
export interface Release {
  format: typeof RELEASE_FORMAT;
  /** Names the release's files: by default the SHA-256 of their sorted paths and hashes. */
  id: string;
  /** The code it was built from, such as `0.1.0+0123456789ab`. */
  build: string;
  /** The workspace store's schema version, which an older release can't open. */
  schema: number;
  /** Sorted by path. */
  files: ReleaseFile[];
  /**
   * For the external files under a folder's URL, a second folder with the same files, which the
   * Service Worker tries when the first fails, by the first's URL. Both end in `/`. Absent when none.
   */
  fallbacks?: Record<string, string>;
  /**
   * The host's own pages beside the release, which it isn't, each the folder whose index.html the
   * host serves, from the folder's root and ending in `/`, such as the site's docs in the app's
   * release. A navigation to one goes to the network, by the folder's path, without its
   * `/` or with its index.html too. Sorted. Absent when none.
   */
  pages?: string[];
}

/** A release, as windows are told of it. */
export interface ReleaseInfo {
  id: string;
  build: string;
  schema: number;
}

/**
 * What a window asks the Service Worker, posted to it with a MessagePort for the answer. `check`
 * reads release.json first, and answers once a new release is ready or has failed.
 */
export interface ReleaseRequest {
  type: 'mq-release:status' | 'mq-release:check';
}

/** The Service Worker's answer to a ReleaseRequest. */
export interface ReleaseStatus {
  /** The release that served the asking window, or null when the network did. */
  running: ReleaseInfo | null;
  /** The newest ready release, which a navigation gets now. */
  ready: ReleaseInfo | null;
}

/** Posted on releaseChannel() when a release becomes the one navigations get. */
export interface ReleaseReady {
  type: 'mq-release:ready';
  release: ReleaseInfo;
}

/** The BroadcastChannel on which the Service Worker of `scope` announces releases. */
export function releaseChannel(scope: string): string {
  return `mq-release:${scope}`;
}

/** The fields of a release that windows are told. */
export function releaseInfo({ id, build, schema }: ReleaseInfo): ReleaseInfo {
  return { id, build, schema };
}

/** Whether a release's `path` names an external file, by its https URL. */
export const isExternal = (path: string): boolean => path.startsWith('https://');

// An https URL as the URL parser writes it, with no credentials, query or fragment
function isPlainUrl(url: string): boolean {
  if (!URL.canParse(url)) {
    return false;
  }
  const parsed = new URL(url);
  return parsed.protocol === 'https:' && parsed.href === url && parsed.username === '' && parsed.password === '' && !url.includes('?') && !url.includes('#');
}

/**
 * Throws unless `path` can name a release's file: relative, with `/` between non-empty folders,
 * no `.` or `..`, and none of `\ ? # %` or control characters, so that its URL is the scope's
 * URL followed by the path, and maps back to it; or an external file's https URL, as the URL
 * parser writes it, with no credentials, query or fragment.
 */
export function checkPath(path: string): void {
  if (isExternal(path)) {
    if (!isPlainUrl(path) || path.endsWith('/')) {
      throw new Error(`${JSON.stringify(path)} can't name an external file of a release`);
    }
    return;
  }
  // eslint-disable-next-line no-control-regex
  if (/[\\?#%\u0000-\u001f\u007f]/.test(path) || path.split('/').some((part) => part === '' || part === '.' || part === '..')) {
    throw new Error(`${JSON.stringify(path)} can't name a file of a release`);
  }
}

/** Reads release.json, or throws saying what's wrong with it. Fields it doesn't know are dropped. */
export function parseRelease(value: unknown): Release {
  const fail = (what: string): never => {
    throw new Error(`${RELEASE_FILE}: ${what}`);
  };
  if (!isRecord(value) || value.format !== RELEASE_FORMAT) {
    return fail(`not a release of format ${RELEASE_FORMAT}`);
  }
  const { id, build, schema, files, fallbacks, pages } = value;
  if (typeof id !== 'string' || id === '' || typeof build !== 'string' || !Number.isSafeInteger(schema) || (schema as number) < 0 || !Array.isArray(files)) {
    return fail('needs an id, a build, a schema and files');
  }
  const paths = new Set<string>();
  const parsed = files.map((file: unknown): ReleaseFile => {
    if (!isRecord(file)) {
      return fail('a file that is not an object');
    }
    const { path, size, sha256, immutable, install, lazy } = file;
    if (typeof path !== 'string' || !Number.isSafeInteger(size) || (size as number) < 0 || typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)
      || typeof immutable !== 'boolean' || typeof install !== 'boolean') {
      return fail(`file ${JSON.stringify(path)} needs a path, a size, a sha256 in lower-case hex, immutable and install`);
    }
    if (lazy !== undefined && (typeof lazy !== 'boolean' || (lazy && install))) {
      return fail(`file ${JSON.stringify(path)} has lazy ${JSON.stringify(lazy)}, which must be a boolean, and false for an install file`);
    }
    checkPath(path);
    if (paths.has(path)) {
      fail(`${path} is listed twice`);
    }
    paths.add(path);
    return { path, size: size as number, sha256, immutable, install, ...(lazy ? { lazy } : {}) };
  });
  if (navigationFile((path) => paths.has(path)) === undefined) {
    fail(`no ${APP_FILE} or ${INDEX_FILE}, which navigations get`);
  }
  const folder = (url: unknown): boolean => typeof url === 'string' && isPlainUrl(url) && url.endsWith('/');
  if (fallbacks !== undefined && (!isRecord(fallbacks) || Object.entries(fallbacks).some(([from, to]) => !folder(from) || !folder(to)))) {
    fail("fallbacks must map folders' https URLs, ending in /, to others");
  }
  const mapped = fallbacks as Record<string, string> | undefined;
  if (pages !== undefined && (!Array.isArray(pages) || pages.some((page) => typeof page !== 'string' || !page.endsWith('/') || !isPagePath(page)))) {
    fail('pages must be the paths of folders, each ending in /');
  }
  const own = pages as string[] | undefined;
  return {
    format: RELEASE_FORMAT, id, build, schema: schema as number, files: parsed,
    ...(mapped && Object.keys(mapped).length > 0 && { fallbacks: { ...mapped } }),
    ...(own && own.length > 0 && { pages: [...own].sort() }),
  };
}

// Whether `page`, ending in `/`, can name a folder of the release's
function isPagePath(page: string): boolean {
  try {
    checkPath(page.slice(0, -1));
    return !isExternal(page);
  } catch {
    return false;
  }
}

/**
 * Whether a navigation to `path`, from the scope's URL with no `/` before it, is to one of the
 * host's own `pages`: its folder's path, with or without its `/`, or its index.html.
 */
export function isHostPage(path: string, pages: readonly string[] = []): boolean {
  return pages.some((page) => path === page || path === page.slice(0, -1) || path === `${page}${INDEX_FILE}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
