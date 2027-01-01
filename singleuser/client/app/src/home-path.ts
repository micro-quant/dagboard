// Where the app's home is. The site's landing page has the root, `/`, and the app has every other
// path, so a visitor who hasn't used the app meets the landing first. A device that has opened the
// app is marked, and the landing sends it straight to the app's home
// (singleuser/site/vite/landing.ts). The mark is in localStorage, not a cookie: only the page reads
// it, and it never leaves the browser. It imports nothing, since the site's build reads it too.

/** The app's home, under its base. */
export const HOME_SEGMENT = '~';

/** The app's home, where the base is `/`. */
export const HOME_PATH = `/${HOME_SEGMENT}`;

/**
 * The site's landing page, as the app's Visit website and the site's own logo link it, for a device
 * that has opened the app too, which `/` alone sends to the app's home. The fragment is what keeps it
 * there, since the referrer doesn't in every browser: in Firefox, a page that a Service Worker
 * fetched has none. Every page has a `#top`, its start, and no element of the landing page has that
 * id: the browser would move the focus to it, from the prompt.
 */
export const LANDING_PATH = '/#top';

/** What localStorage has once the app has started on this device. */
export const RETURNING_KEY = 'dagboard.returning';

/** Marks this device as one that has opened the app, so the landing page leads straight back to it. */
export function rememberDevice(storage: () => Storage = () => localStorage): void {
  try {
    storage().setItem(RETURNING_KEY, '1');
  } catch {
    // Without storage, the landing page shows each time
  }
}
