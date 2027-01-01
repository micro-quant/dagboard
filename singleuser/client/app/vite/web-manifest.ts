// A Vite plugin for the release build's web manifest: manifest.webmanifest, with the
// app's name, its icons from public/, its scope from the base and its start at the app's home
// there, so the browser can install the app, and the links to it and to the icon in each page's head. The browser's bar and
// the installed app's follow the page's body in each scheme, as index.html's first paint does:
// a theme-color meta for each, which the app sets to the scheme it shows (theme-color.tsx),
// and the manifest's colours in the light scheme, with the dark scheme's as its user_preferences,
// which the browsers that support dark manifests read.
import type { Plugin } from 'vite';
import { APP_MARK } from '../src/brand-mark.ts';
import { HOME_SEGMENT } from '../src/home-path.ts';

/** The manifest's file, at the base. */
const MANIFEST_FILE = 'manifest.webmanifest';

/** The icons' sizes, in px: public/icon-<size>.png. */
export const ICON_SIZES = [192, 512];

/** The page's body in each scheme, for the browser's bar and the installed app's splash. */
export const SCHEME_COLORS = { light: APP_MARK.colors.light.background, dark: APP_MARK.colors.dark.background };

/** The theme-color metas: one for each scheme of the system's. */
export const THEME_COLOR_METAS = (['light', 'dark'] as const).map((scheme) => ({
  name: 'theme-color',
  media: `(prefers-color-scheme: ${scheme})`,
  content: SCHEME_COLORS[scheme],
}));

/** The manifest of an app served from `base`. */
export function webManifest(base: string) {
  return {
    name: 'dagboard.ai',
    short_name: 'dagboard.ai',
    description: 'Turn a notebook, script or spreadsheet into a data app that runs in your browser.',
    // The app's identity, which an app installed when it started at the base has too
    id: base,
    start_url: `${base}${HOME_SEGMENT}`,
    scope: base,
    display: 'standalone',
    background_color: SCHEME_COLORS.light,
    theme_color: SCHEME_COLORS.light,
    user_preferences: { color_scheme: { dark: { background_color: SCHEME_COLORS.dark, theme_color: SCHEME_COLORS.dark } } },
    // The mark sits in the middle 80%, so each icon is maskable too
    icons: ICON_SIZES.flatMap((size) => ['any', 'maskable'].map((purpose) => ({ src: `${base}icon-${size}.png`, sizes: `${size}x${size}`, type: 'image/png', purpose }))),
  };
}

/** Writes manifest.webmanifest, and links each page to it and to its icon. */
export function webManifestFile(): Plugin {
  let base = '/';
  return {
    name: 'web-manifest',
    apply: 'build',
    configResolved(config) {
      base = config.base;
    },
    transformIndexHtml: () => [
      { tag: 'link', attrs: { rel: 'manifest', href: `${base}${MANIFEST_FILE}` }, injectTo: 'head' },
      { tag: 'link', attrs: { rel: 'apple-touch-icon', href: `${base}icon-${ICON_SIZES[0]}.png` }, injectTo: 'head' },
      ...THEME_COLOR_METAS.map((attrs) => ({ tag: 'meta', attrs, injectTo: 'head' as const })),
    ],
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: MANIFEST_FILE, source: `${JSON.stringify(webManifest(base), null, 2)}\n` });
    },
  };
}
