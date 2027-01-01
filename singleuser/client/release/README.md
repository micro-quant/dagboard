# release

The single-user app's releases, as the `@microquant/release` workspace package: `release.json` and Brotli files written over the release build's folder, and a Service Worker that precaches each release and switches a tab to the next one when it reloads, never mid-session. A repeat visit then starts from the browser's cache, offline too. The app's release build uses it; `vite build` and `vite dev` don't.

```ts
import { compressFolder, serviceWorkerScript, writeRelease } from '@microquant/release/build';

writeFileSync(join(dir, 'sw.js'), serviceWorkerScript());
await writeRelease(dir, { build: '0.1.0+0123456789ab', schema: 2, immutable, install, include: (path) => path !== 'sw.js' });
await compressFolder(dir, { quality: 11 });
```

## release.json

`writeRelease(dir, options)` lists every file in `dir` but `release.json` itself and the `.br` files, sorted by path, and writes `dir/release.json`, one file per line:

| Field | What |
|---|---|
| `format` | 1 |
| `id` | Names the release's cache. By default the SHA-256 of the files' `<sha256>  <path>` lines, as `sha256sum` writes them, sorted by path, so a rebuild of the same files is no new release |
| `build` | The code it was built from, such as `0.1.0+0123456789ab` |
| `schema` | The workspace store's schema version (`SCHEMA_VERSION` in `singleuser/monoserver/src/store/database.ts`) |
| `files` | Each file's `path`, `size`, `sha256`, `immutable` (its name holds its hash) and `install` (a window needs it before it switches), and `lazy: true` for one that isn't fetched in the background but cached when first fetched, such as a library few windows load |
| `fallbacks` | Optional. For the external files under a folder's URL, a second folder with the same files, by the first's URL |
| `pages` | Optional. The host's own pages beside the release, each the folder whose `index.html` the host serves, ending in `/`, such as the site's `docs/` in the app's release. Sorted |

An external file, outside the app's origin, such as Pyodide's own files on jsDelivr, has its https URL as its `path`. The caller lists them with their marks in `external`, and their `fallbacks`.

The caller marks `immutable`, `install` and `lazy`, by path: by default no file is immutable or lazy, and every file is installed. An install file can't be lazy. `include` leaves files out, such as `sw.js` and the files of the `pages` the caller names. The folder needs an `app.html`, or else an `index.html`, which navigations get, and holds plain files whose paths a URL can hold as they are (no `%`, `?`, `#` or `\`). The same folder gives the same bytes. `parseRelease()` reads it back, as the Service Worker does. `hashFolder(dir, include)` gives each file's path, size and SHA-256, which `releaseId()` takes, such as for a folder named by its files' hash.

## Brotli

`compressFolder(dir, { quality, threads })` writes `<file>.br` beside each file Brotli makes smaller, and removes one left from an earlier build where it doesn't, so a host can serve it with `Content-Encoding: br`. It compresses at quality 11 by default, one file per core at once; a lower quality is quicker, for CI. Quality 11 took 24.7 s on one core for Pyodide's 8.25 MiB `pyodide.asm.wasm` and gave 2.02 MiB, against 2.33 MiB at quality 9. `release.json` gets one too when it's written first.

## The Service Worker

`serviceWorkerScript()` gives it as one classic script, and the package's `build` writes it to `dist/sw.js` (`npm run build --workspace @microquant/release`). It's served as `sw.js` at the app's base, and registered with that scope.
Its source is `src/service-worker.ts`, which keeps what it knows, its events' handlers and the order of their steps.
Its parts, which only the Service Worker imports, are in `src/service-worker/`: the global scope it uses, the caches' names, where a request goes, the lookups over the ready releases, a file's download, its check and its way into a release's cache, the precache's concurrency, serving from the caches, the clients' releases, the stored state and releases, the messages with the windows and its warnings.

- **Releases.** At each navigation, when it activates, and when a window asks, it reads `release.json` with `cache: 'no-cache'` and precaches the release it names into a cache of its own, `mq-release:<scope>:<id>`. It checks every file it downloads against its size and SHA-256, and copies a file that a ready release's cache holds with the same hash and extension instead of downloading it, under whichever name. A hashed name may come from the HTTP cache, as a first visit's files do; the rest revalidate. A release is **ready** once its install files are in, and `index.html` always is one; its `release.json` goes in last. The rest follow in the background, but for the lazy files, which only come from a ready release's cache; a listed file that isn't cached yet is cached when first fetched, once it matches. On a first install, with no release ready before, the rest wait until a window asks, by either message, or navigates: the window that registered the Service Worker is still loading from the network, and the rest would share its link.
  A window that asks before the first release is ready, as one whose Pyodide loaded first can, gets the rest once it is.
  Activating waits only for `clients.claim()` and the caches' state, since the browser holds every navigation and every claimed window's request until it ends; the precache that activating starts runs after, kept going by the navigations and asks that wait on it, so meanwhile those requests go to the network, and a release stopped mid-precache is ready at the next of them.
- **Serving.** A navigation in the scope gets the newest ready release's page, `app.html` or else `index.html`, or the listed file it names. In a release with an `app.html`, the root is the host's landing page, which comes from the network, and the app's page takes its place offline. That window then runs that release: a file it asks for comes from that release's cache, and a hashed name from any cache that has it. The host serves only the newest release, so a hashed file that the window's release names but no cache holds yet, such as a lazy Pyodide package after a deploy moved Pyodide's folder, comes from another name a ready release lists the same file under (same SHA-256 and extension): from its cache, or, when the network doesn't serve the window's name, from the network under that name, the newest release's first, checked and kept as the rest. A worker whose script a window's request names runs the window's release. Anything else goes to the network untouched: cross-origin requests but a release's external files, anything but a GET, a URL with a query, a URL outside the scope, and a file the window's release doesn't list.
  The hosting layer's reserved pages go to the network too, navigations included: any path at the host's root whose first part starts with an underscore, `/_…`, such as Firebase Hosting's under `/__/`, the subscribers' sign-in's `/__/auth/` handler and frame among them.
  They're the host's, or a proxy's that stands in front of it and answers its own pages, such as its sign-out, before the host sees them, never the app's: no route or file of the app's starts with an underscore at the root.
  So does a navigation to one of the release's `pages`, by its folder's path, with or without its `/`, or its `index.html`, such as the site's docs, whose files no release lists. So Monaco, Iconify, the AI vendor and bricks' requests stay live, and no third-party code hides from the app's checks. A window the network served, as on a first visit, gets only hashed names from the caches.
- **Switching.** It switches releases itself, by `release.json`, and a tab switches only when it navigates. Its own updates take over at once, with `skipWaiting()` and `clients.claim()`, since a waiting worker stays waiting through a one-tab reload.
- **Announcing.** When a release becomes the one navigations get, it posts `{ type: 'mq-release:ready', release: { id, build, schema } }` on the BroadcastChannel `releaseChannel(scope)`. `onReleaseReady(scope, listener)` hears it in a window, and `releaseStatus(navigator.serviceWorker.controller, { check })` asks which release the window runs and which is ready; with `check`, after reading `release.json`.
- **Keeping.** It keeps the newest release's cache, those being precached, and each release an open window or worker runs, and drops the rest at each check, once the newest release's rest has been cached, since that copies from their caches. A client keeps its release while it runs, and one a navigation or a worker's script just named for five minutes, until it makes a request or `clients.matchAll()` lists it, which it does only once the client runs. It deletes only caches it named.
- **Schema.** It never switches to a release whose `schema` is lower than one a navigation got, since an older release can't open a workspace a newer one upgraded. A rollback ships the current schema.
- **External files**. It precaches them by their URLs, in CORS mode, checked as the rest, and serves them by their URLs to the windows that run their release. Where the first folder fails, or serves another file, it tries the folder's fallback, checked the same. A Service Worker that the browser has just started serves no other origin's file until it has read its caches: that first request goes to the network.
- **Failures.** A precache that fails, on a missing file, a wrong hash, the quota or the network, drops the partial release, keeps the running one, and is tried again at the next check. A broken or unreachable `release.json` changes nothing. What the caches can't give comes from the network.
- **State.** A Service Worker is stopped when idle, so what it knows is in the Cache API: each ready release's cache and its `release.json`, and `mq-release-state:<scope>` with the release navigations get, the highest schema served and the release each client runs. A precache it was stopped in resumes at the next check.

## An address that no longer serves the app

A browser that opened the app at an address keeps its copy there: the Service Worker opens it from the cache, so when the address stops serving the app, as a test deployment's old host name does, the app still opens there, but the files it never cached, such as the Python packages it loads on first import, fail, and reopening the tab changes nothing.
`npm run moved --workspace @microquant/release -- --to <the app's new base URL> --out <folder>` writes a site to serve at the old address instead (`build/moved.ts`):

- `sw.js`, a Service Worker that browsers fetch in place of the app's when they check it at the next visit: it takes over at once, deletes the origin's caches, sends each open tab to the same page at the new address and unregisters, so the copy goes on its own;
- `index.html`, which every other path gets, and which sends the browser to the same page at the new address;
- `firebase.json`, Firebase Hosting's settings for the folder: `sw.js` as itself, every other path as `index.html`, and `Cache-Control: no-cache`, so browsers always check the files the site serves now.

Another host serves the same files with the same rules.
The site leaves the origin's IndexedDB and storage as they are: a workspace kept there stays in that browser, but the moved site can't open it.

## Tests

`npm test --workspace @microquant/release` runs, in Node:

- `test/service-worker.test.ts`: the Service Worker over an in-memory browser (`test/browser.ts`, with the Cache API in `test/caches.ts`): precaching and serving, offline too; a second release that downloads only its changed files; a window kept on its release while another reloads onto the new one, which gets a file the deploy moved under its new name; the old cache dropped after its last window; a lower schema ignored; each failure; and the requests it leaves to the network;
- `test/service-worker/`: the Service Worker's parts on their own: the caches' names, where a request goes, the lookups over the ready releases, the download sources and options with the fallbacks, the check of a download, a release's files going into its cache, serving from the caches, the precache's concurrency, the clients' releases, the stored state and releases, and the windows' requests;
- `test/bundle.test.ts`: `dist/sw.js` run as a classic script;
- `test/moved.test.ts`: the moved site's Service Worker, run as a classic script, its page and its hosting settings;
- `test/window.test.ts`: `releaseStatus()` and `onReleaseReady()` against it;
- `test/release.test.ts`: `release.json` and the `.br` files, the same for the same folder, decompressing to the originals.
