// The first visit's home in index.html: the build puts the home it renders at index.html's
// placeholder, a copy for each colour scheme, with their styles and the fonts preloaded, and leaves
// a page without the placeholder as it is; the page's inline script keeps the copy only at the
// app's home on a first visit, in the system's scheme, without the splash, and shows it once its
// fonts have loaded, or after a while, the copy hidden from its markup until then; Enter in its
// prompt adds no line, and marks it to be sent when the prompt has text; a press on it marks it until its release. The app's takeover is test/prerendered-home.test.ts's.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { SPLASH_ID } from '@microquant/ui-kit/core/common/common-loaders/brand-loader.ts';
import { JSDOM } from 'jsdom';
import { build, resolveConfig } from 'vite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PRERENDERED_HOME_ID, PRERENDERED_HOME_KEY } from '../src/prerendered-home.ts';
import { FONTS_WAIT, PLACEHOLDER, prerenderHome, withPrerenderedHome, type PrerenderedHome } from '../vite/prerender-home.ts';

const APP = new URL('..', import.meta.url).pathname;

const HOME: PrerenderedHome = {
  markup: {
    light: '<main><h1>What do you want to dagboard?</h1><div data-prompt="large"><textarea></textarea></div></main>',
    dark: '<main><h1>What do you want to dagboard?</h1><div data-prompt="large"><textarea></textarea></div></main>',
  },
  css: '.css-1 { color: red; }',
};

const PAGE = `<!doctype html><html lang="en"><head><title>dagboard.ai</title></head><body class="init"><div id="${SPLASH_ID}"></div>${PLACEHOLDER}<div id="root"></div></body></html>`;

describe('the page with the home', () => {
  it('has a copy for each scheme at the placeholder, then the script, with the styles and the fonts preloaded in the head', () => {
    const html = withPrerenderedHome(PAGE, HOME, { base: '/', fonts: ['assets/geist-latin-wght-normal-abc.woff2'] });
    const { document } = new JSDOM(html).window;
    const copy = document.getElementById(PRERENDERED_HOME_ID)!;
    expect(copy.getAttribute('data-path')).toBe('/~');
    expect([...copy.children].map((scheme) => [scheme.getAttribute('data-scheme'), scheme.getAttribute('data-mantine-color-scheme'), scheme.querySelector('h1')?.textContent])).toEqual([
      ['light', 'light', 'What do you want to dagboard?'],
      ['dark', 'dark', 'What do you want to dagboard?'],
    ]);
    // The script, right after the copy, and before the app's root
    expect(copy.nextElementSibling?.tagName).toBe('SCRIPT');
    expect(copy.nextElementSibling?.nextElementSibling?.id).toBe('root');
    expect(document.documentElement.getAttribute('data-mantine-color-scheme')).toBe('light');
    expect(document.head.querySelector('style[data-prerendered-home]')?.textContent).toContain('.css-1 { color: red; }');
    const font = document.head.querySelector('link[rel="preload"]')!;
    expect([font.getAttribute('href'), font.getAttribute('as'), font.getAttribute('type'), font.hasAttribute('crossorigin')]).toEqual(['/assets/geist-latin-wght-normal-abc.woff2', 'font', 'font/woff2', true]);
    expect(html).not.toContain(PLACEHOLDER);
  });

  it('hides the copy from its markup, until the script shows it, and shows it without JavaScript', () => {
    // A browser can paint a long copy before the parser reaches the script that removes it
    const { window } = new JSDOM(withPrerenderedHome(PAGE, HOME));
    const copy = window.document.getElementById(PRERENDERED_HOME_ID)!;
    expect(copy.hasAttribute('data-waiting')).toBe(true);
    // jsdom parses as a browser without JavaScript does, which reads the head's noscript
    expect(window.getComputedStyle(copy).visibility).toBe('visible');
    window.document.head.querySelector('noscript')!.remove();
    expect(window.getComputedStyle(copy).visibility).toBe('hidden');
  });

  it('is left as it is without the placeholder', () => {
    const page = PAGE.replace(PLACEHOLDER, '');
    expect(withPrerenderedHome(page, HOME)).toBe(page);
  });
});

/** The page with the home, loaded in jsdom at `path`, with its script run, as a browser with these settings has it. */
async function load(path: string, { dark = false, controlled = false, fonts = 'load', stored = {} }: { dark?: boolean; controlled?: boolean; fonts?: 'load' | 'never' | 'none'; stored?: Record<string, string> } = {}) {
  const dom = new JSDOM(withPrerenderedHome(PAGE, HOME), {
    url: `https://dagboard.ai${path}`,
    runScripts: 'dangerously',
    beforeParse(window) {
      window.matchMedia = ((query: string) => ({ matches: dark && query === '(prefers-color-scheme: dark)' })) as never;
      Object.defineProperty(window.navigator, 'serviceWorker', { value: { controller: controlled ? {} : null } });
      if (fonts !== 'none') {
        Object.defineProperty(window.document, 'fonts', { value: { load: () => (fonts === 'load' ? Promise.resolve([]) : new Promise(() => {})) } });
      }
      for (const [key, value] of Object.entries(stored)) {
        window.localStorage.setItem(key, value);
      }
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const { document } = dom.window;
  return {
    document,
    copy: () => document.getElementById(PRERENDERED_HOME_ID),
    schemes: () => [...(document.getElementById(PRERENDERED_HOME_ID)?.children ?? [])].map((scheme) => scheme.getAttribute('data-scheme')),
    scheme: () => document.documentElement.getAttribute('data-mantine-color-scheme'),
    splash: () => document.getElementById(SPLASH_ID) !== null,
  };
}

describe("the page's script", () => {
  it('keeps the light copy on a first visit at the home, without the splash, and shows it once the fonts have loaded', async () => {
    const page = await load('/~');
    expect(page.schemes()).toEqual(['light']);
    expect(page.scheme()).toBe('light');
    expect(page.splash()).toBe(false);
    expect(page.copy()!.hasAttribute('data-waiting')).toBe(false);
  });

  it("keeps the dark copy where the system's scheme is dark", async () => {
    const page = await load('/~', { dark: true });
    expect(page.schemes()).toEqual(['dark']);
    expect(page.scheme()).toBe('dark');
  });

  it("shows it after a while when the fonts don't load", async () => {
    const page = await load('/~', { fonts: 'never' });
    expect(page.copy()!.hasAttribute('data-waiting')).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, FONTS_WAIT + 100));
    expect(page.copy()!.hasAttribute('data-waiting')).toBe(false);
  });

  it('shows it at once in a browser without the font loading API', async () => {
    const page = await load('/~', { fonts: 'none' });
    expect(page.copy()!.hasAttribute('data-waiting')).toBe(false);
  });

  it("takes Enter, without Shift, in its prompt as a send, for the app to make once it takes over, when the prompt has text", async () => {
    const page = await load('/~');
    const { KeyboardEvent, Event } = page.document.defaultView!;
    const field = page.copy()!.querySelector('textarea')!;
    const press = (init: KeyboardEventInit) => field.dispatchEvent(new KeyboardEvent('keydown', { cancelable: true, ...init }));
    // Blank: no line, and nothing to send
    expect(press({ key: 'Enter' })).toBe(false);
    expect(page.copy()!.hasAttribute('data-go')).toBe(false);
    field.value = 'Prices of my portfolio';
    // Shift+Enter, or while composing: a new line
    expect(press({ key: 'Enter', shiftKey: true })).toBe(true);
    expect(press({ key: 'Enter', isComposing: true })).toBe(true);
    // Safari's, after the composition ends
    expect(press({ key: 'Enter', keyCode: 229 })).toBe(true);
    expect(page.copy()!.hasAttribute('data-go')).toBe(false);
    expect(press({ key: 'Enter' })).toBe(false);
    expect(page.copy()!.hasAttribute('data-go')).toBe(true);
    // Typing after it takes the send back
    field.dispatchEvent(new Event('input'));
    expect(page.copy()!.hasAttribute('data-go')).toBe(false);
  });

  it('marks the copy while a press on it lasts', async () => {
    const page = await load('/~');
    // jsdom has no PointerEvent
    const { Event } = page.document.defaultView!;
    const pointer = (type: string) => new Event(type, { bubbles: true });
    page.copy()!.querySelector('h1')!.dispatchEvent(pointer('pointerdown'));
    expect(page.copy()!.hasAttribute('data-pressed')).toBe(true);
    page.document.body.dispatchEvent(pointer('pointerup'));
    expect(page.copy()!.hasAttribute('data-pressed')).toBe(false);
    page.copy()!.dispatchEvent(pointer('pointerdown'));
    page.document.dispatchEvent(pointer('pointercancel'));
    expect(page.copy()!.hasAttribute('data-pressed')).toBe(false);
  });

  it('removes the copy at another page, once a Service Worker controls the page, and once the home has shown dagboards, leaving the splash and the scheme to the app', async () => {
    for (const page of [await load('/dagboards/prices'), await load('/~', { controlled: true }), await load('/~', { stored: { [PRERENDERED_HOME_KEY]: 'off' } })]) {
      expect(page.copy()).toBeNull();
      expect(page.scheme()).toBeNull();
      expect(page.splash()).toBe(true);
    }
  });
});

describe('the plugin', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'prerender-home-'));
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function write(path: string, contents: string) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), contents);
  }

  const buildWith = (render: () => Promise<PrerenderedHome>) =>
    build({ root: join(root, 'app'), configFile: false, logLevel: 'silent', define: { __THING__: '"it"' }, plugins: [prerenderHome(render)], build: { outDir: join(root, 'dist') } });

  it('puts the home it renders into the built index.html, once the build has written it, rendered with the build\'s defines', async () => {
    write('app/index.html', `<!doctype html><html><head></head><body>${PLACEHOLDER}<div id="root"></div><script type="module" src="./main.js"></script></body></html>`);
    write('app/main.js', 'console.log("app");');
    const render = vi.fn(async () => HOME);
    await buildWith(render);
    expect(render).toHaveBeenCalledWith({ root: join(root, 'app'), outDir: join(root, 'dist'), base: '/', define: { __THING__: '"it"' } });
    const html = readFileSync(join(root, 'dist', 'index.html'), 'utf8');
    expect(html).toContain(`<div id="${PRERENDERED_HOME_ID}" data-path="/~" data-waiting>`);
    expect(html).not.toContain(PLACEHOLDER);
  });

  it('renders nothing for a page without the placeholder', async () => {
    write('app/index.html', '<!doctype html><html><head></head><body><div id="root"></div><script type="module" src="./main.js"></script></body></html>');
    write('app/main.js', 'console.log("app");');
    const render = vi.fn(async () => HOME);
    await buildWith(render);
    expect(render).not.toHaveBeenCalled();
  });

  it("is in the app's config, and the app's index.html has the placeholder before its root", async () => {
    const app = await resolveConfig({ configFile: join(APP, 'vite.config.ts'), logLevel: 'silent' }, 'build');
    const names = app.plugins.map(({ name }) => name);
    expect(names).toContain('microquant:prerender-home');
    // Before the artifact scan, which reads index.html
    expect(names.indexOf('microquant:prerender-home')).toBeLessThan(names.indexOf('microquant:artifact-scan'));
    expect(readFileSync(join(APP, 'index.html'), 'utf8')).toMatch(new RegExp(`${PLACEHOLDER.replace(/[()]/g, '\\$&')}\\s*<div id="root"></div>`));
  });
});
