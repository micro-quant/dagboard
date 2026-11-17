// The app's own build, for its first load: index.html holds the first visit's home
// as the app renders it, with its headline, the welcome's samples and the styles of its CSS
// modules, and none of the tests' ids; and the JavaScript that `/` loads first is within its 400 KiB
// with Brotli at quality 11, without SENTRY_DSN and with it, since Sentry's SDK loads after, with no
// language's catalog in it, and no pseudo-locale anywhere.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SAMPLES } from '@microquant/samples';
import { JSDOM } from 'jsdom';
import { build, mergeConfig, type PluginOption } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { APP, FIRST_LOAD_JAVASCRIPT, firstLoadJavaScript } from '../build/release.ts';
import { PRERENDERED_HOME_ID } from '../src/prerendered-home.ts';
import { sampleLink, welcomeSamples } from '../src/samples.ts';
import { appConfig } from '../vite.config.ts';
import type { ReportSettings } from '../vite/reports.ts';

const DSN = 'https://0123456789abcdef@o1.ingest.us.sentry.io/1';
const CATALOGS = fileURLToPath(new URL('../../../../common/client/model/src/core/i18n/catalogs', import.meta.url));

/** The app built into a new folder with `reports`, and with the first visit's home or without it. */
async function buildApp(reports: ReportSettings, { home }: { home: boolean }): Promise<string> {
  const out = mkdtempSync(join(tmpdir(), 'first-load-'));
  const config = appConfig({ reports });
  const plugins = [config.plugins ?? []].flat(Infinity as 1) as PluginOption[];
  config.plugins = home ? plugins : plugins.filter((plugin) => !(plugin !== null && typeof plugin === 'object' && 'name' in plugin && plugin.name === 'microquant:prerender-home'));
  // A production build, as `vite build` makes it, rather than Vitest's NODE_ENV's, which has React's development build
  const env = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    await build(mergeConfig(config, { root: APP, configFile: false, logLevel: 'silent', mode: 'production', build: { outDir: out, emptyOutDir: true } }));
  } finally {
    process.env.NODE_ENV = env;
  }
  return out;
}

describe("the app's build", () => {
  let plain: string;
  let withReports: string;

  beforeAll(async () => {
    plain = await buildApp({}, { home: true });
    withReports = await buildApp({ sentryDsn: DSN }, { home: false });
  }, 300_000);

  afterAll(() => {
    for (const out of [plain, withReports]) {
      if (out !== undefined) rmSync(out, { recursive: true, force: true });
    }
  });

  it("has the first visit's home in index.html, as the app renders it, in each scheme", () => {
    const { document } = new JSDOM(readFileSync(join(plain, 'index.html'), 'utf8')).window;
    const copy = document.getElementById(PRERENDERED_HOME_ID)!;
    const css = readdirSync(join(plain, 'assets')).filter((file) => file.endsWith('.css')).map((file) => readFileSync(join(plain, 'assets', file), 'utf8')).join('\n');
    for (const scheme of ['light', 'dark']) {
      const home = copy.querySelector(`[data-scheme="${scheme}"]`)!;
      expect(home.querySelector('main h1')?.textContent, scheme).toBe('Build intelligible apps by assembling code bricks.');
      const samples = welcomeSamples(SAMPLES, 4).map(sampleLink);
      expect(samples.every((link) => home.querySelector(`a[href="${link}"]`) !== null), scheme).toBe(true);
      expect(home.querySelector('textarea'), scheme).not.toBeNull();
      expect(home.querySelector('[data-testid]'), scheme).toBeNull();
      expect(home.querySelector('input[type="file"]'), scheme).toBeNull();
      const buttons = [...home.querySelectorAll('button')];
      expect(buttons.length, scheme).toBeGreaterThan(0);
      expect(buttons.filter((button) => button.getAttribute('aria-disabled') !== 'true'), scheme).toEqual([]);
      // Its CSS modules' classes are the built CSS's
      const modules = [...new Set([...home.querySelectorAll('[class]')].flatMap((element) => [...element.classList].filter((name) => /^_\w+_[a-z0-9]{5}_\d+$/.test(name))))];
      expect(modules.length, scheme).toBeGreaterThan(0);
      expect(modules.filter((name) => !css.includes(`.${name}`)), scheme).toEqual([]);
    }
    // Emotion's rules, which Mantine's components need
    expect(document.head.querySelector('style[data-prerendered-home]')?.textContent).toMatch(/\.css-[a-z0-9]+\s*\{/);
  });

  it(`loads at most ${FIRST_LOAD_JAVASCRIPT / 2 ** 10} KiB of JavaScript first, with Brotli at quality 11, with error reports and without`, () => {
    for (const [name, out] of [['without SENTRY_DSN', plain], ['with SENTRY_DSN', withReports]] as const) {
      const { files, sent } = firstLoadJavaScript(out);
      expect(files.length, name).toBeGreaterThan(0);
      expect(sent, `${name}: ${(sent / 2 ** 10).toFixed(1)} KiB in ${files.join(', ')}`).toBeLessThanOrEqual(FIRST_LOAD_JAVASCRIPT);
    }
    // The catalogs of the languages besides English load only when one is chosen: none of
    // their sentences is in the first load, where a short word, such as German's Nie, may be anyway
    const catalogs = existsSync(CATALOGS) ? readdirSync(CATALOGS).filter((file) => file.endsWith('.json')) : [];
    const firstLoad = firstLoadJavaScript(plain).files.map((file) => readFileSync(join(plain, file), 'utf8')).join('\n');
    for (const file of catalogs) {
      const catalog = JSON.parse(readFileSync(join(CATALOGS, file), 'utf8')) as Record<string, string>;
      const translated = Object.entries(catalog).filter(([message, text]) => text !== message && text.length >= 20).map(([, text]) => text);
      expect(translated.filter((text) => firstLoad.includes(JSON.stringify(text).slice(1, -1))), file).toEqual([]);
    }
    // Sentry's SDK is a chunk of its own, which only the build with a DSN has
    expect(readdirSync(join(withReports, 'assets')).some((file) => /^sentry-client-[\w-]+\.js$/.test(file))).toBe(true);
    expect(readdirSync(join(plain, 'assets')).some((file) => file.startsWith('sentry-client-'))).toBe(false);
  });

  it('has no pseudo-locale, which only dev and test builds offer', () => {
    const assets = readdirSync(join(plain, 'assets')).filter((file) => file.endsWith('.js'));
    expect(assets.filter((file) => readFileSync(join(plain, 'assets', file), 'utf8').match(/áƀçđéƒ|\\u00e1\\u0180\\u00e7/i))).toEqual([]);
  });
});
