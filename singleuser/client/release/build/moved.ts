// A site for an address that no longer serves the app, such as a test deployment's old host
// name. A browser that opened the app there keeps a copy of it: its Service Worker answers every
// navigation from its cache, offline too, so the app still opens there, but the files it never
// cached, such as the Python packages it loads on first import, fail with the network's error,
// and closing and reopening the tab changes nothing. Browsers check the Service Worker's script
// against the network at each visit, bypassing the HTTP cache, so serving this site's sw.js at
// the old address replaces it: it deletes the app's caches, unregisters itself and sends each
// open tab to the same page at the app's new address. Its index.html sends a browser without the
// app's copy there too. The user's workspace, in that origin's IndexedDB, stays as it is.
//
//   npm run moved --workspace @microquant/release -- --to https://dagboard.ai/ --out <folder>

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

/** The files of the site, by path. */
export type MovedSite = Record<string, string>;

/**
 * Checks `to`, the app's new base: an https URL, or http on this machine, with a path ending in
 * `/` and no query, fragment or credentials. Returns it as the URL parser writes it.
 */
export function movedTarget(to: string): string {
  if (!URL.canParse(to)) {
    throw new Error(`${to} isn't a URL`);
  }
  const url = new URL(to);
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new Error(`${to} isn't an https URL`);
  }
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '' || !url.pathname.endsWith('/')) {
    throw new Error(`${to} must be the app's base: a URL whose path ends in /, with no query, fragment or credentials`);
  }
  return url.href;
}

/**
 * The Service Worker, a classic script, served as sw.js where the app's was: it takes over from
 * the app's at once, deletes every cache of its origin, which only the app's Service Worker filled,
 * sends each window to the same path at `to`, and unregisters. A navigation that reaches it
 * meanwhile is redirected there too.
 */
export function movedServiceWorkerScript(to: string): string {
  const target = JSON.stringify(movedTarget(to));
  return `// Sends the app's tabs at this address to its new one, ${movedTarget(to)}, and removes the copy of the app
// that this browser keeps here. Built by @microquant/release (singleuser/client/release/build/moved.ts).
(function () {
  "use strict";
  var TO = ${target};
  // The same page at the new address: the path under the scope, its query and its fragment
  function moved(url) {
    var from = new URL(url);
    var scope = new URL(self.registration.scope);
    var path = from.pathname.indexOf(scope.pathname) === 0 ? from.pathname.slice(scope.pathname.length) : from.pathname.replace(/^\\//, "");
    return new URL(path + from.search + from.hash, TO).href;
  }
  self.addEventListener("install", function () {
    self.skipWaiting();
  });
  self.addEventListener("activate", function (event) {
    event.waitUntil((async function () {
      var names = await self.caches.keys();
      await Promise.all(names.map(function (name) { return self.caches.delete(name); }));
      await self.clients.claim();
      var windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      await Promise.all(windows.map(function (client) {
        return Promise.resolve(client.navigate ? client.navigate(moved(client.url)) : null).catch(function () { return null; });
      }));
      await self.registration.unregister();
    })());
  });
  self.addEventListener("fetch", function (event) {
    if (event.request.mode === "navigate") {
      event.respondWith(Response.redirect(moved(event.request.url), 302));
    }
  });
})();
`;
}

const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * The page every other path gets: it registers nothing, and sends the browser to the same page at
 * `to`, with a link for a browser that runs no script.
 */
export function movedPage(to: string): string {
  const target = movedTarget(to);
  const shown = escapeHtml(target);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta http-equiv="refresh" content="3; url=${shown}">
<title>The app has moved</title>
<style>
  :root { color-scheme: light dark; }
  body { font: 16px/1.5 system-ui, sans-serif; margin: 0; padding: 48px 16px; display: flex; justify-content: center; }
  main { max-width: 32rem; }
</style>
</head>
<body>
<main>
<h1>The app has moved</h1>
<p>It's at <a id="to" href="${shown}">${shown}</a> now. Your browser is going there.</p>
</main>
<script>
  (function () {
    var to = new URL(location.pathname.replace(/^\\//, "") + location.search + location.hash, ${JSON.stringify(target)}).href;
    document.getElementById("to").href = to;
    location.replace(to);
  })();
</script>
</body>
</html>
`;
}

/**
 * Firebase Hosting's settings for the site, deployed from its folder: every path but sw.js gets
 * index.html, and nothing is cached, so a browser always gets the files the site serves now.
 */
export function movedFirebaseJson(): string {
  return `${JSON.stringify({
    hosting: {
      public: '.',
      ignore: ['firebase.json', '.firebaserc', '**/.*'],
      rewrites: [{ source: '**', destination: '/index.html' }],
      headers: [{ source: '**', headers: [{ key: 'Cache-Control', value: 'no-cache' }] }],
    },
  }, null, 2)}\n`;
}

/** The site's files: sw.js, index.html and firebase.json. */
export function movedSite(to: string): MovedSite {
  return { 'sw.js': movedServiceWorkerScript(to), 'index.html': movedPage(to), 'firebase.json': movedFirebaseJson() };
}

/** Writes the site's files to `dir`. */
export function writeMovedSite(dir: string, to: string): void {
  mkdirSync(dir, { recursive: true });
  for (const [path, body] of Object.entries(movedSite(to))) {
    writeFileSync(join(dir, path), body);
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const { values } = parseArgs({ options: { to: { type: 'string' }, out: { type: 'string' } } });
  if (values.to === undefined || values.out === undefined) {
    console.error('Usage: npm run moved --workspace @microquant/release -- --to <the app\'s new base URL> --out <folder>');
    process.exit(2);
  }
  writeMovedSite(values.out, values.to);
  console.log(`Wrote the moved site for ${movedTarget(values.to)} to ${values.out}`);
}
