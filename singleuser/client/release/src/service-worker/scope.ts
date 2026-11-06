// What the Service Worker uses of its global scope and of the events it handles. The browser's
// ServiceWorkerGlobalScope and its events have all of it, and the tests fake it.

/** What the Service Worker uses of its global scope: ServiceWorkerGlobalScope has it, and tests fake it. */
export interface ServiceWorkerScope {
  readonly registration: { readonly scope: string };
  readonly caches: CacheStorage;
  readonly clients: {
    matchAll(options: ClientQueryOptions): Promise<readonly { readonly id: string }[]>;
    claim(): Promise<void>;
  };
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
  skipWaiting(): Promise<void>;
  addEventListener(type: 'install' | 'activate', listener: (event: Extendable) => void): void;
  addEventListener(type: 'fetch', listener: (event: ReleaseFetchEvent) => void): void;
  addEventListener(type: 'message', listener: (event: ReleaseMessageEvent) => void): void;
  /**
   * Given the work that holds no event, such as the precache that activating starts: the browser
   * runs it while it has the Service Worker's events to handle. Tests fake it to wait for that work.
   */
  background?(work: Promise<void>): void;
}

/** What it uses of an ExtendableEvent. */
export interface Extendable {
  waitUntil(promise: Promise<unknown>): void;
}

/** What it reads of a FetchEvent. */
export interface ReleaseFetchEvent extends Extendable {
  readonly request: Request;
  readonly clientId: string;
  readonly resultingClientId: string;
  respondWith(response: Promise<Response>): void;
}

/** What it reads of an ExtendableMessageEvent. */
export interface ReleaseMessageEvent extends Extendable {
  readonly data: unknown;
  readonly source: unknown;
  readonly ports: readonly { postMessage(message: unknown): void }[];
}
