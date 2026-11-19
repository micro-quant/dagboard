// The hosts' files, fetched by the window. In the app's frame (frame-document.ts) a host's
// worker is in an opaque origin, where the app's files are another origin's and the app's Service
// Worker serves nothing, so it couldn't start Pyodide offline or from the release's cache. The
// window fetches them for it instead, from its caches, and passes their bytes on a port: the frame
// gives each worker it starts RELAY with that port, before CONNECT, and the worker's fetch then asks
// the window for any URL under the assets' folder, and the network for the rest, as a brick's own
// requests. The window answers only for URLs under that folder. Both ends are here. A worker can ask
// for files before it needs them, as the Pyodide host does for the files that start Pyodide, which
// its loader would fetch only once it has run Pyodide's script.
//
// Where Pyodide's own files come from outside the app, from jsDelivr, RELAY names their
// folder too, as `core`, and the window fetches those files for the worker as well: through the
// app's Service Worker, which caches them for offline use, and checked against the SHA-256 that
// the release pins for each, so a file that isn't the one pinned never reaches the worker. Where
// the folder fails, the window tries again, and then the release's fallback folder, if any, with
// the same checks.

/** What the frame posts to a host's worker, with the port its files come on, before CONNECT. */
export const RELAY = 'mq-pyodide:relay';

export interface RelayMessage {
  type: typeof RELAY;
  /** The URL of the folder whose files the window fetches, ending in `/`. */
  assets: string;
  /** `'data'` where the worker can import no script from a blob: URL, as in WebKit's frame: from a data: URL then. Default: blob: URLs. */
  scripts?: 'data';
  /** The URL of the folder of Pyodide's own files, ending in `/`, where it isn't the assets', such as jsDelivr's. */
  core?: string;
}

/** What a worker learns from RELAY: how it imports scripts, and the folder of Pyodide's own files where it isn't the assets'. */
export interface Relayed {
  scripts: ScriptURLs;
  core?: string;
}

/**
 * Pyodide's own files from outside the app, which the window fetches and checks for the
 * workers: their folder, a fallback folder with the same files, and the SHA-256 the release pins
 * for each, by its name under the folder.
 */
export interface PinnedFiles {
  /** The folder's URL, ending in `/`. */
  url: string;
  /** A second folder with the same files, ending in `/`, which the window tries when the first fails. Default: none. */
  fallback?: string;
  /** In lower-case hex, by name. */
  sha256: Record<string, string>;
}

/** How long the window waits before it fetches a pinned file again, after each failure to reach its folder. */
export const RETRY_MILLISECONDS = [1_000, 4_000];

/** How a relayed worker imports a script it has the bytes of: from a blob: URL, or a data: URL. */
export type ScriptURLs = 'blob' | 'data';

/** A worker's request for a file. */
export interface FileRequest {
  id: number;
  url: string;
  /** The Subresource Integrity metadata that Pyodide gives a package's fetch. */
  integrity?: string;
}

/** The window's answer: the response, or why there's none. */
export type FileAnswer =
  | { id: number; status: number; statusText: string; contentType: string | null; body: ArrayBuffer }
  | { id: number; error: string };

/** A MessagePort, as both ends use it. */
export interface FilePort {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
  start(): void;
}

type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

const seconds = (ms: number): string => `${Math.round(ms / 1000)} s`;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function sha256(body: ArrayBuffer): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', body)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Fetches the pinned file `name`, from its folder or else the fallback, and answers its bytes once
 * they match the SHA-256 pinned for it: a folder that fails to answer is tried again after each of
 * `retries`, and one that answers another file isn't.
 */
async function pinnedFile(id: number, name: string, pinned: PinnedFiles, fetch: Fetch, retries: readonly number[]): Promise<FileAnswer> {
  const expected = Object.hasOwn(pinned.sha256, name) ? pinned.sha256[name] : undefined;
  if (expected === undefined) {
    return { id, error: `${pinned.url}${name} is not one of the files this release pins` };
  }
  const failures: string[] = [];
  for (const folder of [pinned.url, ...(pinned.fallback === undefined ? [] : [pinned.fallback])]) {
    const url = `${folder}${name}`;
    for (let attempt = 0; ; attempt++) {
      try {
        const response = await fetch(url);
        if (!response.ok) {
          throw new Error(`HTTP ${response.status} ${response.statusText}`.trimEnd());
        }
        const body = await response.arrayBuffer();
        const actual = await sha256(body);
        if (actual !== expected) {
          failures.push(`${url} isn't the file this release pins, so it won't run: its SHA-256 is ${actual}, not ${expected}`);
          break;
        }
        return { id, status: 200, statusText: 'OK', contentType: response.headers.get('content-type'), body };
      } catch (err) {
        if (attempt >= retries.length) {
          failures.push(`could not reach ${url} after ${attempt + 1} ${attempt === 0 ? 'try' : 'tries'}: ${messageOf(err)}`);
          break;
        }
        await sleep(retries[attempt]!);
      }
    }
  }
  return { id, error: failures.join('; ') };
}

/**
 * Why a fetch of `url` with an integrity failed, or undefined where the network failed. A fetch
 * with an integrity fails as the network does, with no response, whatever the host answered: a
 * missing file's 404, a sign-in's redirect to another origin, or another file under the name. So
 * it asks again, without the integrity and without following a redirect, and says which it was.
 */
async function integrityFailure(url: string, fetch: Fetch): Promise<string | undefined> {
  let response: Response;
  try {
    response = await fetch(url, { redirect: 'manual', cache: 'no-store' });
    await response.arrayBuffer();
  } catch {
    return undefined;
  }
  if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
    return 'the host redirects it elsewhere, as a sign-in in front of the app does: reload the app, or sign in to it again';
  }
  if (!response.ok) {
    return `the host answers HTTP ${response.status} ${response.statusText}`.trimEnd();
  }
  return "the host serves another file under its name, whose bytes don't match the integrity the release's lock gives";
}

/**
 * What a file's error adds when the app's own server didn't answer at all: no response, not even
 * once asked without the integrity. The browser may be offline, or the address may no longer
 * serve the app, while the Service Worker still opens the copy it keeps of it.
 */
export const UNREACHABLE = "the app's server doesn't answer: check the connection, then reload the app";

/**
 * The window's end: answers each request on `port` for a file under `assets`, with `fetch`, and
 * for one of `pinned`'s files, checked, where Pyodide's own files come from outside the app.
 * `onUnreachable` is called with the URL of each file under `assets` for which the app's server
 * gave no response.
 */
export function serveFiles(
  port: FilePort, assets: string, fetch: Fetch = globalThis.fetch.bind(globalThis), pinned?: PinnedFiles, retries: readonly number[] = RETRY_MILLISECONDS,
  onUnreachable?: (url: string) => void,
): void {
  const answer = async ({ id, url, integrity }: FileRequest): Promise<FileAnswer> => {
    // Under a folder, once . and .. are resolved
    const known = typeof url === 'string' && URL.canParse(url) && new URL(url).href === url;
    if (known && pinned !== undefined && url.startsWith(pinned.url)) {
      return pinnedFile(id, url.slice(pinned.url.length), pinned, fetch, retries);
    }
    if (!known || !url.startsWith(assets)) {
      return { id, error: `${String(url)} is not one of the Pyodide host's files` };
    }
    try {
      const response = await fetch(url, integrity === undefined ? {} : { integrity });
      const body = await response.arrayBuffer();
      return { id, status: response.status, statusText: response.statusText, contentType: response.headers.get('content-type'), body };
    } catch (err) {
      const why = integrity === undefined ? undefined : await integrityFailure(url, fetch);
      if (why !== undefined) {
        return { id, error: `${messageOf(err)}: ${why}` };
      }
      onUnreachable?.(url);
      return { id, error: `${messageOf(err)}: ${UNREACHABLE}` };
    }
  };
  port.addEventListener('message', (event) => {
    void answer(event.data as FileRequest).then((reply) => port.postMessage(reply, 'body' in reply ? [reply.body] : []));
  });
  port.start();
}

/** A relayed fetch, which can ask for a file before it's fetched. */
export interface RelayedFetch extends Fetch {
  /** Asks for the file at `url`, under one of its folders, which the next fetch of `url` with no integrity gets. */
  prefetch(url: string): void;
  /** The files it asked the window for that haven't come, by name under their folder, with how long each has waited, as for a stalled worker. */
  waiting(): string[];
  /**
   * Waits for the file a prefetch asked for, and throws as its fetch would where the window
   * couldn't give it, such as one that isn't the file the release pins. The next fetch still gets it.
   */
  settled(url: string): Promise<void>;
}

// Throws, as a fetch does, where the window couldn't give the file
function failOn(url: string, answer: FileAnswer): asserts answer is Exclude<FileAnswer, { error: string }> {
  if ('error' in answer) {
    throw new TypeError(`could not fetch ${url}: ${answer.error}`);
  }
}

/** The worker's end: a fetch that asks `port` for the URLs under `folders`, the assets' and any other, and `fetch` for the rest. */
export function relayFetch(port: FilePort, folders: string | readonly string[], fetch: Fetch): RelayedFetch {
  const under = typeof folders === 'string' ? [folders] : folders;
  const folderOf = (url: string): string | undefined => under.find((folder) => url.startsWith(folder));
  let next = 1;
  const waiting = new Map<number, { url: string; since: number; resolve: (answer: FileAnswer) => void }>();
  const prefetched = new Map<string, Promise<FileAnswer>>();
  port.addEventListener('message', (event) => {
    const answer = event.data as FileAnswer;
    waiting.get(answer.id)?.resolve(answer);
    waiting.delete(answer.id);
  });
  port.start();
  const ask = (url: string, integrity?: string): Promise<FileAnswer> => {
    const id = next++;
    return new Promise<FileAnswer>((resolve) => {
      waiting.set(id, { url, since: Date.now(), resolve });
      port.postMessage({ id, url, ...(integrity !== undefined && { integrity }) } satisfies FileRequest);
    });
  };
  const relayed = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (folderOf(url) === undefined) {
      return fetch(input, init);
    }
    const early = init?.integrity === undefined ? prefetched.get(url) : undefined;
    prefetched.delete(url);
    const answer = await (early ?? ask(url, init?.integrity));
    failOn(url, answer);
    const { status, statusText, contentType, body } = answer;
    return new Response(body, { status, statusText, headers: contentType === null ? {} : { 'Content-Type': contentType } });
  };
  return Object.assign(relayed, {
    prefetch: (url: string) => {
      if (folderOf(url) !== undefined && !prefetched.has(url)) {
        prefetched.set(url, ask(url));
      }
    },
    waiting: () => [...waiting.values()].map(({ url, since }) => `${url.slice(folderOf(url)?.length ?? 0)} for ${seconds(Date.now() - since)}`),
    settled: async (url: string) => {
      const early = prefetched.get(url);
      if (early !== undefined) {
        failOn(url, await early);
      }
    },
  });
}

/** A worker's global scope, as useRelay changes it. */
export interface RelayScope {
  fetch: Fetch;
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
}

/**
 * Replaces the scope's fetch with relayFetch when RELAY brings the port, once, and asks at once for
 * the files `prefetch` names, under the assets' folder, and `prefetchCore` names, under the folder
 * of Pyodide's own files, the assets' unless RELAY names another. Gives what RELAY said once it has
 * come, or undefined: a worker the frame didn't start never gets RELAY, and fetches as before.
 */
export function useRelay(scope: RelayScope, prefetch: readonly string[] = [], prefetchCore: readonly string[] = []): () => Relayed | undefined {
  let relayed: Relayed | undefined;
  scope.addEventListener('message', (event) => {
    const data = event.data as Partial<RelayMessage> | undefined;
    if (relayed !== undefined || data?.type !== RELAY || typeof data.assets !== 'string' || event.ports.length !== 1) {
      return;
    }
    const core = typeof data.core === 'string' ? data.core : undefined;
    relayed = { scripts: data.scripts === 'data' ? 'data' : 'blob', ...(core !== undefined && { core }) };
    const fetch = relayFetch(event.ports[0]!, core === undefined ? data.assets : [data.assets, core], scope.fetch.bind(scope));
    scope.fetch = fetch;
    for (const name of prefetch) {
      fetch.prefetch(`${data.assets}${name}`);
    }
    for (const name of prefetchCore) {
      fetch.prefetch(`${core ?? data.assets}${name}`);
    }
  });
  return () => relayed;
}

/**
 * Imports the module at `url`, which the scope's fetch gets, from a blob: URL, or from a data: URL
 * with `urls` 'data', where the worker can import none from a blob: URL, and gives its exports:
 * Pyodide's loader would import its own module, pyodide.asm.mjs, from its URL, which a relayed
 * worker can't.
 */
export async function importScript(url: string, fetch: Fetch = globalThis.fetch, urls: ScriptURLs = 'blob'): Promise<Record<string, unknown>> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`could not fetch ${url}: ${response.status} ${response.statusText}`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (urls === 'data') {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return import(/* @vite-ignore */ `data:text/javascript;base64,${btoa(binary)}`);
  }
  const blob = URL.createObjectURL(new Blob([bytes], { type: 'text/javascript' }));
  try {
    return await import(/* @vite-ignore */ blob);
  } finally {
    URL.revokeObjectURL(blob);
  }
}
