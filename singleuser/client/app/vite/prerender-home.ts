// The first visit's home in index.html: once the build has written its files, it renders the
// app at its home on a new, empty workspace (build/prerender-home.ts, src/prerender.tsx), and puts
// that markup where index.html's placeholder is, once for each colour scheme, with the styles
// Emotion inserted in the head, and preloads the fonts, so a first visit paints the welcome before
// the app's JavaScript or the monoserver's worker has started. The page's inline script, whose hash
// the CSP names (vite/headers.ts), keeps the copy only at the app's home on a first visit, which no
// Service Worker controls yet and whose home hasn't shown dagboards, in English, since the copy is,
// removes the other scheme's,
// and shows it once its fonts have loaded, so its text doesn't move when they swap in, or after
// FONTS_WAIT. Until then nothing shows: the page's background, not the splash. The copy is hidden
// from its markup until the script shows it, since the parser can paint a long copy before it
// reaches the script, as on a busy device: a page the script then removes it from would show a
// frame of the welcome. Enter in its prompt,
// without Shift, adds no line, as in the app's, and marks the copy with data-go when the prompt has
// text, until the text changes again, so the app sends it once it takes over. A press on the copy
// marks it with data-pressed until its release, so the app takes over after the click. Elsewhere, the copy
// goes and the splash shows, as before. The copy covers the app, which stays hidden behind it,
// until the app takes over (src/prerendered-home.ts). Without JavaScript, the copy shows in the
// light scheme, from a style in the head's noscript.
// A build whose index.html has no placeholder, such as a test's fixture, has no copy.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { SPLASH_ID } from '@microquant/ui-kit/core/common/common-loaders/brand-loader.ts';
import type { Plugin, ResolvedConfig } from 'vite';
import { HOME_SEGMENT } from '../src/home-path.ts';
import { LOCALE_KEY } from '../src/locale-key.ts';
import { PRERENDERED_HOME_ID, PRERENDERED_HOME_KEY } from '../src/prerendered-home.ts';

/** What build/prerender-home.ts renders with: the build's settings. */
export interface PrerenderOptions {
  /** The app's root, whose src/prerender.tsx renders the home. */
  root: string;
  /** The folder the build wrote, whose files the app fetches. */
  outDir: string;
  /** The app's base. */
  base: string;
  /** The build's defines, as Vite's config names them. */
  define: Record<string, string>;
}

export type Scheme = 'light' | 'dark';

/** What the renderer writes: the home's markup in each scheme, and the styles of both. */
export interface PrerenderedHome {
  markup: Record<Scheme, string>;
  css: string;
}

/** Where index.html has the copy of the home. */
export const PLACEHOLDER = '<!-- the first visit\'s home (vite/prerender-home.ts) -->';

/** How long the copy waits for its fonts before it shows, in ms. */
export const FONTS_WAIT = 1000;

/** The fonts the copy waits for and the page preloads: fonts.css's files, as the build names them. */
const PRELOADED_FONTS = [/^assets\/geist-latin-wght-normal-[\w-]+\.woff2$/, /^assets\/geist-mono-latin-wght-normal-[\w-]+\.woff2$/];

/** The page's inline script, which keeps the copy only where it's right, in the system's scheme. */
export const PRERENDER_SCRIPT = `(function () {
  var copy = document.getElementById('${PRERENDERED_HOME_ID}');
  var page = document.documentElement;
  var worker = navigator.serviceWorker;
  var dagboards;
  var translated;
  try { dagboards = localStorage.getItem('${PRERENDERED_HOME_KEY}') === 'off'; } catch (e) { dagboards = false; }
  try { translated = JSON.parse(localStorage.getItem('${LOCALE_KEY}')).language !== 'en'; } catch (e) { translated = false; }
  if (location.pathname !== copy.getAttribute('data-path') || (worker && worker.controller) || dagboards || translated) {
    copy.remove();
    page.removeAttribute('data-mantine-color-scheme');
    return;
  }
  var dark = matchMedia('(prefers-color-scheme: dark)').matches;
  page.setAttribute('data-mantine-color-scheme', dark ? 'dark' : 'light');
  copy.querySelector('[data-scheme="' + (dark ? 'light' : 'dark') + '"]').remove();
  var field = copy.querySelector('textarea');
  if (field) {
    field.addEventListener('keydown', function (event) {
      if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      if (field.value.trim() !== '') copy.setAttribute('data-go', '');
    });
    field.addEventListener('input', function () { copy.removeAttribute('data-go'); });
  }
  copy.addEventListener('pointerdown', function () { copy.setAttribute('data-pressed', ''); });
  var released = function () { copy.removeAttribute('data-pressed'); };
  document.addEventListener('pointerup', released);
  document.addEventListener('pointercancel', released);
  var splash = document.getElementById('${SPLASH_ID}');
  if (splash) splash.remove();
  var show = function () { copy.removeAttribute('data-waiting'); };
  if (!document.fonts) return show();
  Promise.all([document.fonts.load("1em 'Geist'"), document.fonts.load("1em 'Geist Mono'")]).then(show, show);
  setTimeout(show, ${FONTS_WAIT});
})();`;

/** The inline script's hash, as the page's CSP names it. */
export const PRERENDER_SCRIPT_HASH = `'sha256-${createHash('sha256').update(PRERENDER_SCRIPT).digest('base64')}'`;

/** The copy's own styles: where it shows, in which scheme, hidden until the script shows it, and the app hidden behind it. */
const COPY_CSS = `#${PRERENDERED_HOME_ID} > [data-scheme] { position: fixed; inset: 0; z-index: 10001; background-color: var(--mantine-color-body); }
#${PRERENDERED_HOME_ID} > [data-scheme="dark"], :root[data-mantine-color-scheme="dark"] #${PRERENDERED_HOME_ID} > [data-scheme="light"] { display: none; }
:root[data-mantine-color-scheme="dark"] #${PRERENDERED_HOME_ID} > [data-scheme="dark"] { display: block; }
#${PRERENDERED_HOME_ID}[data-waiting] { visibility: hidden; }
#${PRERENDERED_HOME_ID} ~ #root { visibility: hidden; }
#${PRERENDERED_HOME_ID} [data-prompt]:has(textarea:not(:placeholder-shown)) [data-prerendered-suggestion] { visibility: hidden; }`;

/**
 * `html`, the built index.html, with `home` at its placeholder, under `base`, and `fonts`, paths
 * under the base, preloaded; or `html` as it is without a placeholder.
 */
export function withPrerenderedHome(html: string, home: PrerenderedHome, { base = '/', fonts = [] }: { base?: string; fonts?: string[] } = {}): string {
  if (!html.includes(PLACEHOLDER)) {
    return html;
  }
  const copy = [
    `<div id="${PRERENDERED_HOME_ID}" data-path="${base}${HOME_SEGMENT}" data-waiting>`,
    `<div data-scheme="light" data-mantine-color-scheme="light">${home.markup.light}</div>`,
    `<div data-scheme="dark" data-mantine-color-scheme="dark">${home.markup.dark}</div>`,
    '</div>',
    `<script>${PRERENDER_SCRIPT}</script>`,
  ].join('');
  const preloads = fonts.map((font) => `<link rel="preload" href="${base}${font}" as="font" type="font/woff2" crossorigin>`).join('');
  const styles = `<style data-prerendered-home>${COPY_CSS}\n${home.css}</style>`;
  // Without JavaScript, nothing would show the copy
  const noScript = `<noscript><style>#${PRERENDERED_HOME_ID}[data-waiting] { visibility: visible; }</style></noscript>`;
  return html
    .replace(PLACEHOLDER, () => copy)
    .replace(/<html\b/, '<html data-mantine-color-scheme="light"')
    .replace('</head>', () => `${preloads}${styles}${noScript}</head>`);
}

const RENDERER = fileURLToPath(new URL('../build/prerender-home.ts', import.meta.url));

/** Renders the home with build/prerender-home.ts, in a process of its own. */
async function renderHome(options: PrerenderOptions): Promise<PrerenderedHome> {
  const folder = mkdtempSync(join(tmpdir(), 'prerender-home-'));
  try {
    const output = join(folder, 'home.json');
    await promisify(execFile)(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', RENDERER, JSON.stringify(options), output], {
      env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=4096' },
      maxBuffer: 64 * 2 ** 20,
    });
    return JSON.parse(readFileSync(output, 'utf8')) as PrerenderedHome;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** Puts the first visit's home into the built index.html. `render` renders it. */
export function prerenderHome(render: (options: PrerenderOptions) => Promise<PrerenderedHome> = renderHome): Plugin {
  let config: ResolvedConfig;
  let fonts: string[] = [];
  return {
    name: 'microquant:prerender-home',
    apply: 'build',
    configResolved(resolved) {
      config = resolved;
    },
    generateBundle(_, bundle) {
      fonts = PRELOADED_FONTS.flatMap((font) => Object.keys(bundle).filter((file) => font.test(file)));
    },
    // Once the files it fetches are written, and before the artifact scan reads index.html
    writeBundle: {
      order: 'post',
      sequential: true,
      async handler(output) {
        const outDir = output.dir ?? resolve(config.root, config.build.outDir);
        const index = join(outDir, 'index.html');
        const html = readFileSync(index, 'utf8');
        if (!html.includes(PLACEHOLDER)) {
          return;
        }
        const define = Object.fromEntries(Object.entries(config.define ?? {}).filter(([name]) => name.startsWith('__'))) as Record<string, string>;
        try {
          const home = await render({ root: config.root, outDir, base: config.base, define });
          writeFileSync(index, withPrerenderedHome(html, home, { base: config.base, fonts }));
        } catch (err) {
          const stderr = (err as { stderr?: string }).stderr;
          this.error(`The first visit's home didn't render: ${err instanceof Error ? err.message : String(err)}${stderr ? `\n${stderr}` : ''}`);
        }
      },
    },
  };
}
