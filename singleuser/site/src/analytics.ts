// The site's analytics: when the build names a Plausible site
// (SITE_PLAUSIBLE_DOMAIN), every page loads this script, bundled with Plausible's tracker from npm.
// It counts the page's view, how long it was open and how far it
// was scrolled: aggregate counts with no cookie, no storage and no personal data. The page's URL
// keeps only the parameters Plausible reads a visit's source from, and the referrer only its
// origin. The tracker sends nothing from localhost, from a browser under automation, or while
// localStorage's plausible_ignore is "true". With no site, as in dev and the tests, the pages don't
// load it, and it starts nothing.
import { init, type PlausibleRequestPayload } from '@plausible-analytics/tracker';

/** The query parameters Plausible reads a visit's source from: a page's URL keeps only these. */
const SOURCE_PARAMS = ['ref', 'source', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];

/** `href` with no hash, and only SOURCE_PARAMS in its query. */
export function pageUrl(href: string): string {
  const url = new URL(href);
  const kept = new URLSearchParams([...url.searchParams].filter(([name]) => SOURCE_PARAMS.includes(name)));
  const query = kept.toString();
  return `${url.origin}${url.pathname}${query && `?${query}`}`;
}

/** The referrer's origin, or nothing for the site's own, `origin`, or none. */
export function referrerOrigin(referrer: string | null | undefined, origin: string): string | null {
  if (!referrer) return null;
  try {
    const { origin: from } = new URL(referrer);
    return from === origin ? null : from;
  } catch {
    return null;
  }
}

/** What an event says, on the page at `origin`: the page's URL, as pageUrl keeps it, and the referrer's origin. */
export const scrub = (payload: PlausibleRequestPayload, origin: string): PlausibleRequestPayload => ({
  ...payload,
  u: pageUrl(payload.u),
  r: referrerOrigin(payload.r, origin),
});

if (__SITE_PLAUSIBLE_DOMAIN__ !== null) {
  init({
    domain: __SITE_PLAUSIBLE_DOMAIN__,
    bindToWindow: false,
    logging: false,
    transformRequest: (payload) => scrub(payload, location.origin),
  });
}
