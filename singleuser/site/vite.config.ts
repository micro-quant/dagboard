// The dagboard.ai site's Vite build: its docs, legal pages and gallery, every HTML file in src/,
// which the app's release holds beside the app's files, with one hashed stylesheet, the app's logos
// and favicons, and their own files in site/.
//
// The pages plugin gives the pages their layout and gallery and checks their links; the headers
// plugin sends the site's headers in `vite dev` and `vite preview`.
//
// From the environment:
// - SITE_APP_URL names the app whose host the docs name;
// - SITE_PLAUSIBLE_DOMAIN names the Plausible site that its page views count for: with it, each
//   page loads the site's analytics script, from site/, the only script but the gallery's;
// - SITE_PRIVACY_EMAIL names the address that the Your data page gives for privacy requests.
//
// The gallery shows the samples of @microquant/samples' index, or those the app's release build
// gives, which are the samples' default source's when the app has default sources.
import { readdirSync } from 'node:fs';
import type { Sample } from '@microquant/samples';
import { fileURLToPath } from 'node:url';
import { defineConfig, type UserConfig } from 'vite';
import { headers } from './vite/headers.ts';
import { APP_URL, pages, IN_APP_ASSETS, PRIVACY_EMAIL } from './vite/pages.ts';

const SRC = fileURLToPath(new URL('./src/', import.meta.url));

interface SiteOptions {
  /** The app's URL, ending in `/`, whose host the docs name. Default: SITE_APP_URL, or https://dagboard.ai/. */
  app?: string;
  /**
   * Where the build goes, such as the app's release's folder, which holds the app's build
   * and isn't emptied. Default: dist/, which is.
   */
  outDir?: string;
  /** The Plausible site the pages count for, such as `dagboard.ai`. Default: SITE_PLAUSIBLE_DOMAIN, or none, and no page has its script. */
  plausible?: string;
  /** The address the Your data page gives for privacy requests. Default: SITE_PRIVACY_EMAIL, or PRIVACY_EMAIL. */
  privacy?: string;
  /** The samples the gallery shows. Default: @microquant/samples' index. */
  samples?: Sample[];
}

/** A host name, such as `dagboard.ai`. */
const DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** SITE_PLAUSIBLE_DOMAIN in `env`, checked: an empty value is unset. */
export function plausibleDomain(env: Readonly<Record<string, string | undefined>> = process.env): string | undefined {
  const domain = env.SITE_PLAUSIBLE_DOMAIN?.trim().toLowerCase() || undefined;
  if (domain !== undefined && !DOMAIN.test(domain)) {
    throw new Error(`SITE_PLAUSIBLE_DOMAIN must be the site's domain, as Plausible names it, such as dagboard.ai: ${domain}`);
  }
  return domain;
}

/** The name of an entry's script: a page's, such as samples/index.html, its folder's, samples, or the entry's own. */
export const pageScriptName = (name: string): string =>
  name.endsWith('.html') ? name.replace(/(^|\/)index\.html$/, '').replace(/\.html$/, '').replaceAll('/', '-') || 'index' : name;

/** Every page in src/, by its path there, such as legal/privacy/index.html. */
function inputs(): Record<string, string> {
  const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => file.endsWith('.html'));
  return Object.fromEntries(files.map((file) => [file, `${SRC}${file}`]));
}

/** The site's config, which `vite`, `vite build` and `vite preview` take with no options. */
export function siteConfig({
  app = process.env.SITE_APP_URL || APP_URL, outDir, plausible = plausibleDomain(), privacy = process.env.SITE_PRIVACY_EMAIL?.trim() || PRIVACY_EMAIL, samples,
}: SiteOptions = {}): UserConfig {
  const analytics = plausible !== undefined;
  const assets = IN_APP_ASSETS;
  return {
    root: SRC,
    base: '/',
    // A folder's path serves its index.html, and any other missing path is a 404
    appType: 'mpa',
    // The brand files come from the app's public/, through the pages plugin
    publicDir: false,
    plugins: [pages({ app, analytics, privacy, ...(samples && { samples }) }), headers({ analytics })],
    define: { __SITE_PLAUSIBLE_DOMAIN__: JSON.stringify(plausible ?? null) },
    build: {
      outDir: outDir ?? fileURLToPath(new URL('./dist/', import.meta.url)),
      emptyOutDir: outDir === undefined,
      // No data: URL, so the policy needs none, and the logos stay one file each
      assetsInlineLimit: 0,
      // The pages' scripts, the analytics and the gallery's, need no preload polyfill
      modulePreload: { polyfill: false },
      rolldownOptions: {
        input: inputs(),
        // The one stylesheet keeps its name, which it would otherwise take from the analytics
        // script, the chunk that the pages' stylesheet and script share
        output: {
          assetFileNames: ({ names }) => (names.some((name) => name.endsWith('.css')) ? `${assets}${names.some((name) => name.startsWith('landing') || name.startsWith('index')) ? 'landing' : 'site'}-[hash][extname]` : `${assets}[name]-[hash][extname]`),
          // A page's own script, the gallery's, takes its page's folder's name, such as samples-<hash>.js
          entryFileNames: ({ name }) => `${assets}${pageScriptName(name)}-[hash].js`,
          chunkFileNames: `${assets}[name]-[hash].js`,
        },
      },
    },
  };
}

export default defineConfig(siteConfig());
