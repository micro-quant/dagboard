// The landing page, src/index.html, at the release's root: the parts that the build adds to it.
//
// Its hero is a full screen with a prompt and, for a visitor with no AI, a few samples. Under it, for a visitor who
// scrolls, are the sections that say what the app is, which this renders from src/landing/ into the
// page. The header and footer are its own, not the other pages' layout.
//
// A device that has opened the app goes from the root straight to the app's home, by an inline script
// in the head, before anything paints. The site's policy names the script by its hash (headers.ts).
// It stays on the landing page when a page of this origin leads there: the app's Visit website and
// the site's logo link WEBSITE_PATH, whose fragment the script takes out of the address, keeping the
// mark in the history entry's state, so that Back and a reload stay too. A browser may leave the
// referrer out, as Firefox does for a page that a Service Worker answers, so the fragment says so
// where the referrer can't, and a referrer from this origin still counts for the other links. It
// stays for an address with another fragment too, such as /#features. An address with
// ?settings=<id>, which opens the app's Settings, always goes to the app. The query goes along, so a
// campaign's parameters count for the app's page view.
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { mixedSamples, type Sample } from '@microquant/samples';
import { runnerImport } from 'vite';
import { HOME_PATH, RETURNING_KEY, WEBSITE_PATH } from '../../client/app/src/home-path.ts';
import type { LandingProps, LandingSample } from '../src/landing/Landing.tsx';

/** The landing page's stylesheet and script, from src/. */
export const LANDING_STYLES = '/landing/landing.css';
export const LANDING_SCRIPT = '/landing/landing.ts';

/** How many samples the page shows. */
const SAMPLE_CARDS = 8;

/** WEBSITE_PATH's fragment, with its `#`. */
const WEBSITE_HASH = WEBSITE_PATH.slice(WEBSITE_PATH.indexOf('#'));

/** The inline script that sends a device that has opened the app to its home. */
export const RETURNING_SCRIPT = `(function () {
  var query = location.search;
  if (!/[?&]settings=/.test(query)) {
    var state = history.state;
    if (location.hash === '${WEBSITE_HASH}') {
      state = { website: true };
      history.replaceState(state, '', location.pathname + query);
    }
    if ((state && state.website) || location.hash || document.referrer.indexOf(location.origin + '/') === 0) return;
    var worker = navigator.serviceWorker;
    var returning = !!(worker && worker.controller);
    try { returning = returning || localStorage.getItem('${RETURNING_KEY}') !== null; } catch (e) {}
    if (!returning) return;
  }
  document.documentElement.hidden = true;
  location.replace('${HOME_PATH}' + query);
})();`;

/** The inline script's hash, as the site's policy names it. */
export const RETURNING_SCRIPT_HASH = `'sha256-${createHash('sha256').update(RETURNING_SCRIPT).digest('base64')}'`;

/** The samples the page shows, mixed across the categories as the app's home shows them. */
export const landingSamples = (samples: readonly Sample[], card: (sample: Sample) => LandingSample): LandingSample[] =>
  mixedSamples([...samples]).slice(0, SAMPLE_CARDS).map(card);

/** The samples that the hero links, for a visitor with no AI to try: each has inputs to play with. */
const HERO_SAMPLES = ['home-solar', 'premier-league-2023-24', 'co2-at-mauna-loa'];

/** The samples the hero links, of `samples`. */
export const heroSamples = (samples: readonly Sample[]): Sample[] =>
  HERO_SAMPLES.flatMap((file) => samples.find((sample) => sample.file === file) ?? []);

const SECTIONS = join(import.meta.dirname, '..', 'src', 'landing', 'Landing.tsx');

/** The sections' HTML. Vite loads their module, since the build's own Node reads no JSX. */
export async function landingSections(props: LandingProps): Promise<string> {
  const { module } = await runnerImport<typeof import('../src/landing/Landing.tsx')>(SECTIONS, { configFile: false, logLevel: 'warn' });
  return module.renderLanding(props);
}
